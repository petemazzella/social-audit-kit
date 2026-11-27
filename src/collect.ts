// Step 1: collect every post in the window per account.
// TikTok + YouTube: yt-dlp (free). Instagram: ScrapeCreators (prepaid credits).
import { db, log, now, config, brands, retry, sh, inWindow, ytUrl, BudgetError } from "./lib.ts";
import { scrapeCreators } from "./clients.ts";

const CAP = config.max_posts_per_account_platform;
// Brands posting from a multi-product account (e.g. Garmin) keep only posts matching their filter.
const filterFor = (brand: string) => { const b = config.brands.find((x: any) => x.slug === brand); return b?.filter ? new RegExp(b.filter, "i") : null; };
const keep = (brand: string, text: string) => { const f = filterFor(brand); return !f || f.test(text ?? ""); };
const upsert = () => db().prepare(`INSERT INTO posts
  (id, brand, platform, kind, url, posted_at, duration_s, caption, views, likes, comments, shares, video_url, raw_json, collected_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET views=excluded.views, likes=excluded.likes, comments=excluded.comments,
    shares=excluded.shares, video_url=excluded.video_url, collected_at=excluded.collected_at`);

const iso = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);
const ymd = (s: string | null | undefined) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T00:00:00Z` : null);
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

function already(brand: string, platform: string, kind?: string) {
  const r = db().prepare(`SELECT COUNT(*) n FROM log WHERE step='collect-done' AND msg=?`).get(`${brand}:${platform}:${kind ?? ""}`) as any;
  return r.n > 0;
}
function markDone(brand: string, platform: string, kind: string | undefined, n: number) {
  db().prepare("INSERT INTO log (at, step, level, msg) VALUES (?,?,?,?)").run(now(), "collect-done", "info", `${brand}:${platform}:${kind ?? ""}`);
  log("collect", `${brand} ${platform}${kind ? "/" + kind : ""}: ${n} posts in window`);
}

async function instagram(brand: string, handle: string) {
  if (already(brand, "instagram")) return;
  const ins = upsert();
  let maxId: string | undefined, n = 0;
  for (let page = 0; page < 40 && n < CAP; page++) {
    const r = await retry(() => scrapeCreators("/v1/instagram/user/reels", { handle, ...(maxId ? { max_id: maxId } : {}) }));
    const items = (r.items ?? []).map((x: any) => x.media ?? x);
    let inWin = 0;
    for (const m of items) {
      const posted = iso(m.taken_at);
      if (!inWindow(posted)) continue;
      inWin++;
      if (!keep(brand, m.caption?.text ?? "")) continue;
      n++;
      const best = (m.video_versions ?? []).sort((a: any, b: any) => (a.height ?? 0) - (b.height ?? 0)).find((v: any) => (v.height ?? 0) >= 640) ?? m.video_versions?.[0];
      ins.run(`instagram:${m.code}`, brand, "instagram", "reel", `https://www.instagram.com/reel/${m.code}/`, posted,
        num(m.video_duration), m.caption?.text ?? "", num(m.play_count ?? m.ig_play_count), num(m.like_count),
        num(m.comment_count), num(m.reshare_count), best?.url ?? null,
        JSON.stringify({ is_paid_partnership: m.is_paid_partnership, coauthors: (m.coauthor_producers ?? []).map((c: any) => c.username), music: !!m.music_metadata }),
        now());
    }
    const allOld = items.length > 0 && items.every((m: any) => (iso(m.taken_at) ?? "") < config.window.from);
    const more = r.paging_info?.more_available;
    maxId = r.paging_info?.max_id;
    if (!items.length || !more || !maxId || (allOld && page > 0) || (inWin === 0 && page > 1)) break;
  }
  markDone(brand, "instagram", undefined, n);
}

async function ytdlpList(url: string, extra: string[] = []) {
  const { stdout } = await retry(() => sh("yt-dlp", ["--no-update", "--socket-timeout", "30", "--flat-playlist",
    "--playlist-end", String(CAP * 2), ...extra, "-J", url], { timeoutMs: 600_000 }));
  return (JSON.parse(stdout).entries ?? []) as any[];
}

async function tiktok(brand: string, handle: string) {
  if (already(brand, "tiktok")) return;
  const ins = upsert();
  const entries = await ytdlpList(`https://www.tiktok.com/@${handle}`);
  let n = 0;
  for (const e of entries) {
    const posted = iso(e.timestamp) ?? ymd(e.upload_date);
    if (!inWindow(posted) || n >= CAP || !keep(brand, e.description ?? e.title ?? "")) continue;
    n++;
    ins.run(`tiktok:${e.id}`, brand, "tiktok", "tiktok", e.url ?? `https://www.tiktok.com/@${handle}/video/${e.id}`, posted,
      num(e.duration), e.description ?? e.title ?? "", num(e.view_count), num(e.like_count), num(e.comment_count),
      num(e.repost_count), null, JSON.stringify({ track: e.track ?? null, artists: e.artists ?? null }), now());
  }
  markDone(brand, "tiktok", undefined, n);
}

async function youtube(brand: string, handle: string) {
  for (const [tab, kind] of [["shorts", "short"], ["videos", "long"]] as const) {
    if (already(brand, "youtube", kind)) continue;
    const ins = upsert();
    let entries: any[] = [];
    try {
      entries = await ytdlpList(ytUrl(handle, tab), ["--extractor-args", "youtubetab:approximate_date"]);
    } catch (e) {
      if (/does not have a (shorts|videos) tab/i.test(String(e))) { markDone(brand, "youtube", kind, 0); continue; }
      throw e;
    }
    let n = 0, oldStreak = 0;
    for (const e of entries) {
      if (n >= CAP || oldStreak >= 3) break;
      let posted = iso(e.timestamp) ?? ymd(e.upload_date);
      let duration = num(e.duration), likes = null as number | null, comments = null as number | null;
      if (!posted) {
        // Shorts listings carry no date: look each one up (free), newest first, and stop once past the window.
        const url = `https://www.youtube.com/shorts/${e.id}`;
        const { stdout } = await retry(() => sh("yt-dlp", ["--no-update", "--skip-download", "--print",
          "%(upload_date)s|%(duration)s|%(like_count)s|%(comment_count)s", url], { timeoutMs: 120_000 }));
        const [d, du, lk, cm] = stdout.trim().split("|");
        posted = ymd(d); duration = num(du === "NA" ? null : du);
        likes = num(lk === "NA" ? null : lk); comments = num(cm === "NA" ? null : cm);
      }
      if (!inWindow(posted)) { if ((posted ?? "") < config.window.from) oldStreak++; continue; }
      oldStreak = 0;
      if (!keep(brand, e.title ?? "")) continue;
      n++;
      ins.run(`youtube:${e.id}`, brand, "youtube", kind, kind === "short" ? `https://www.youtube.com/shorts/${e.id}` : `https://www.youtube.com/watch?v=${e.id}`,
        posted, duration, e.title ?? "", num(e.view_count), likes, comments, null, null, JSON.stringify({ date_approx: !likes }), now());
    }
    markDone(brand, "youtube", kind, n);
  }
}

export async function collect(args: string[]) {
  const only = args[0];
  const accts = db().prepare("SELECT brand, platform, handle FROM accounts WHERE followers IS NOT NULL").all() as any[];
  const active = new Set(brands().map((b) => b.slug));
  for (const a of accts) {
    if (!active.has(a.brand) || (only && a.brand !== only)) continue;
    try {
      if (a.platform === "instagram") await instagram(a.brand, a.handle);
      else if (a.platform === "tiktok") await tiktok(a.brand, a.handle);
      else await youtube(a.brand, a.handle);
    } catch (e) {
      if (e instanceof BudgetError) { log("collect", `STOP: ${e.message}`, "error"); throw e; }
      log("collect", `${a.brand} ${a.platform} FAILED: ${String(e).slice(0, 300)}`, "error");
    }
  }
  const t = db().prepare(`SELECT brand, platform, kind, COUNT(*) posts, CAST(AVG(views) AS INT) avg_views FROM posts GROUP BY 1,2,3 ORDER BY 1,2,3`).all();
  console.table(t);
}
