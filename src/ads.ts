// Meta ads (added 2026-11-16). Live US ads per brand from the Meta Ad Library via ScrapeCreators.
// Meta keeps non-political US ads public only while active, so this compares what each brand is running
// now. "Days running" (since start date) is the success signal: an ad that keeps running keeps working.
// The API's default order is impressions high to low, so `rank` within a brand is a rough reach signal.
//   npm run audit -- <audit> ads-collect   pull ads (1 credit per page of results)
//   npm run audit -- <audit> ads-media     thumbnails into report/ads/, 3 frames per video creative for scoring
//   npm run audit -- <audit> ads-score     label each creative with Clef (same model as the organic posts)
//   npm run audit -- <audit> ads-analyze   data/ads.json for the report
import { mkdirSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { db, log, now, config, pool, retry, sh, recordSpend, checkBudget, ROOT, DATA, MEDIA, BudgetError } from "./lib.ts";
import { clef } from "./clients.ts";

const ADS_DIR = join(ROOT, "report", "creatives");
const FRAMES = join(MEDIA, "ads");
const DAY = 86400;

function table() {
  db().exec(`CREATE TABLE IF NOT EXISTS ads (
    id TEXT PRIMARY KEY, brand TEXT, page_id TEXT, page_name TEXT, rank INTEGER,
    start_date TEXT, end_date TEXT, is_active INTEGER, collation_id TEXT, collation_count INTEGER,
    display_format TEXT, platforms TEXT, title TEXT, body TEXT, cta TEXT, link TEXT,
    thumb_url TEXT, video_url TEXT, n_videos INTEGER, n_images INTEGER, n_cards INTEGER,
    thumb TEXT, ahash TEXT, frames_json TEXT, answers_json TEXT, score_error TEXT,
    raw_json TEXT, collected_at TEXT)`);
}

// ScrapeCreators call; GET for the first page, POST JSON when paging (cursors get long).
async function sc(path: string, params: Record<string, string>) {
  checkBudget(0, 1);
  const key = process.env.SCRAPECREATORS_API_KEY;
  if (!key) throw new Error("SCRAPECREATORS_API_KEY missing");
  const url = `https://api.scrapecreators.com${path}`;
  const res = params.cursor
    ? await fetch(url, { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: JSON.stringify(params) })
    : await fetch(`${url}?${new URLSearchParams(params)}`, { headers: { "x-api-key": key } });
  const body: any = await res.json().catch(() => ({}));
  const { cursor, ...rest } = params;
  recordSpend("scrapecreators", Number(body?.credits_charged ?? 1), "credit", 0, `${path} ${JSON.stringify(rest)}${cursor ? " +cursor" : ""} -> ${res.status}`);
  if (!res.ok) throw new Error(`ScrapeCreators ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

const clean = (s: unknown) => (s == null || typeof s === "object" ? "" : String(s)).replace(/\{\{[^}]+\}\}/g, "").replace(/\s+/g, " ").trim();
function fields(a: any) {
  const s = a.snapshot ?? {}, c = (s.cards ?? [])[0] ?? {};
  const v = (s.videos ?? [])[0] ?? {}, im = (s.images ?? [])[0] ?? {};
  const title = clean(s.title) || clean(c.title);
  const body = clean(typeof s.body === "object" ? s.body?.text : s.body) || clean(typeof c.body === "object" ? c.body?.text : c.body);
  const videoCards = (s.cards ?? []).filter((x: any) => x.video_sd_url || x.video_hd_url);
  return {
    title, body, cta: s.cta_text ?? c.cta_text ?? "", link: s.link_url ?? c.link_url ?? "",
    thumb_url: v.video_preview_image_url ?? c.video_preview_image_url ?? im.resized_image_url ?? im.original_image_url ?? c.resized_image_url ?? c.original_image_url ?? null,
    video_url: v.video_sd_url ?? v.video_hd_url ?? videoCards[0]?.video_sd_url ?? videoCards[0]?.video_hd_url ?? null,
    n_videos: (s.videos ?? []).length + videoCards.length,
    n_images: (s.images ?? []).length + (s.cards ?? []).filter((x: any) => x.original_image_url || x.resized_image_url).length,
    n_cards: (s.cards ?? []).length,
    text: [title, body, c.link_description, s.link_description, s.caption, s.link_url, c.link_url].map(clean).join(" "),
  };
}

export async function adsCollect(_args: string[]) {
  table();
  const country = config.meta_ads?.country ?? "US";
  const save = db().prepare(`INSERT INTO ads (id, brand, page_id, page_name, rank, start_date, end_date, is_active, collation_id, collation_count,
      display_format, platforms, title, body, cta, link, thumb_url, video_url, n_videos, n_images, n_cards, raw_json, collected_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET rank=excluded.rank, end_date=excluded.end_date, is_active=excluded.is_active, thumb_url=excluded.thumb_url,
      video_url=excluded.video_url, raw_json=excluded.raw_json, collected_at=excluded.collected_at`);
  for (const b of config.brands) {
    for (const pg of b.meta_pages ?? []) {
      const re = pg.filter ? new RegExp(pg.filter, "i") : null;
      let cursor = "", page = 0, rank = 0, kept = 0, seen = 0;
      do {
        const r = await retry(() => sc("/v1/facebook/adLibrary/company/ads", { pageId: pg.id, country, ...(cursor ? { cursor } : {}) }));
        for (const a of r.results ?? []) {
          rank++; seen++;
          const f = fields(a);
          if (re && !re.test(f.text)) continue;
          kept++;
          const d = (t: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : null);
          save.run(String(a.ad_archive_id), b.slug, pg.id, a.page_name ?? a.snapshot?.page_name ?? "", rank, d(a.start_date), d(a.end_date), a.is_active ? 1 : 0,
            a.collation_id ?? null, a.collation_count ?? null, a.snapshot?.display_format ?? null, (a.publisher_platform ?? []).join(","),
            f.title, f.body, f.cta, f.link, f.thumb_url, f.video_url, f.n_videos, f.n_images, f.n_cards, JSON.stringify(a), now());
        }
        cursor = r.cursor || "";
        page++;
        if (page >= 25) { log("ads", `${b.slug} ${pg.id}: stopping at 25 pages`, "warn"); break; }
      } while (cursor);
      log("ads", `${b.slug} page ${pg.id}: ${seen} ads seen, ${kept} kept, ${page} request(s)`);
    }
  }
}

// average hash of a thumbnail, to spot the same creative run as several ads
async function ahash(file: string) {
  const tmp = `${file}.gray`;
  await sh("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", "scale=8:8,format=gray", "-f", "rawvideo", tmp], { timeoutMs: 20000 }).catch(() => null);
  const buf = existsSync(tmp) ? readFileSync(tmp) : null;
  if (existsSync(tmp)) (await import("node:fs")).unlinkSync(tmp);
  if (!buf || buf.length < 64) return null;
  const px = [...buf.subarray(0, 64)], avg = px.reduce((a, b) => a + b, 0) / 64;
  return px.map((p) => (p >= avg ? "1" : "0")).join("");
}

export async function adsMedia(_args: string[]) {
  table();
  mkdirSync(ADS_DIR, { recursive: true }); mkdirSync(FRAMES, { recursive: true });
  const todo = db().prepare(`SELECT id, brand, thumb_url, video_url, thumb, frames_json FROM ads WHERE thumb IS NULL OR (video_url IS NOT NULL AND frames_json IS NULL)`).all() as any[];
  log("ads", `${todo.length} ads need thumbnails/frames`);
  const upd = db().prepare(`UPDATE ads SET thumb=?, ahash=?, frames_json=? WHERE id=?`);
  await pool(todo, 4, async (a) => {
    let thumb = a.thumb, hash = null, frames: string[] = a.frames_json ? JSON.parse(a.frames_json) : [];
    try {
      if (!thumb && a.thumb_url) {
        const name = `${a.brand}-${a.id}.jpg`, raw = join(FRAMES, `${a.id}-raw`);
        const res = await fetch(a.thumb_url);
        if (res.ok) {
          writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
          await sh("ffmpeg", ["-v", "error", "-y", "-i", raw, "-vf", "scale=360:-2", "-q:v", "5", join(ADS_DIR, name)], { timeoutMs: 30000 });
          thumb = `creatives/${name}`;
          hash = await ahash(join(ADS_DIR, name));
        }
      }
      if (a.video_url && !frames.length) {
        for (const [i, t] of ["0.5", "2", "4"].entries()) {
          const f = join(FRAMES, `${a.id}-k${i}.jpg`);
          await sh("ffmpeg", ["-v", "error", "-y", "-ss", t, "-i", a.video_url, "-frames:v", "1", "-vf", "scale=480:-2", f], { timeoutMs: 45000 }).catch(() => null);
          if (existsSync(f)) frames.push(f);
        }
      }
    } catch (e) { log("ads", `${a.id} media error ${String(e).slice(0, 160)}`, "warn"); }
    upd.run(thumb ?? null, hash, frames.length ? JSON.stringify(frames) : (a.video_url ? "[]" : null), a.id);
  });
  const s = db().prepare(`SELECT COUNT(*) n, SUM(thumb IS NOT NULL) thumbs, SUM(frames_json IS NOT NULL AND frames_json!='[]') framed FROM ads`).get();
  log("ads", `media: ${JSON.stringify(s)}`);
}

// ---------- creatives: the same picture run as several ads counts once ----------
function hamming(a: string, b: string) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; }
export function creatives() {
  table();
  const rows = db().prepare(`SELECT * FROM ads ORDER BY brand, rank`).all() as any[];
  const groups: any[] = [];
  for (const a of rows) {
    const g = groups.find((g) => g.brand === a.brand && (
      (a.ahash && g.ahash && hamming(a.ahash, g.ahash) <= 4) ||
      (!a.ahash && g.title === a.title && g.body === a.body && g.display_format === a.display_format)));
    if (g) { g.ads.push(a); if (a.start_date && a.start_date < g.start_date) g.start_date = a.start_date; g.rank = Math.min(g.rank, a.rank); }
    else groups.push({ ...a, ads: [a] });
  }
  return groups;
}

// ---------- scoring ----------
// Ad questions come from config.json (ads.questions), like the organic ones.
const AD_QUESTIONS = () => Object.fromEntries(Object.entries<any>(config.ads?.questions ?? {}).map(([k, q]) => [k, {
  type: q.type, instructions: q.instructions,
  ...(q.criteria ? { criteria: Array.isArray(q.criteria) ? q.criteria : Object.fromEntries(Object.entries<any>(q.criteria).map(([v, c]) => [v, typeof c === "string" ? c : c.desc])) } : {}),
}]));

export async function adsScore(args: string[]) {
  table();
  if (args.includes("--redo")) { db().exec("UPDATE ads SET answers_json=NULL, score_error=NULL"); log("ads", "cleared earlier ad scores (--redo)"); }
  const groups = creatives().filter((g) => !g.answers_json || g.score_error);
  log("ads", `${groups.length} creatives to score`);
  const upd = db().prepare(`UPDATE ads SET answers_json=?, score_error=? WHERE id=?`);
  await pool(groups, config.scoring.concurrency, async (g) => {
    const frames: string[] = JSON.parse(g.frames_json ?? "[]").filter((f: string) => existsSync(f));
    if (!frames.length && g.thumb && existsSync(join(ROOT, "report", g.thumb))) frames.push(join(ROOT, "report", g.thumb));
    const images = frames.slice(0, 3).map((f) => `data:image/jpeg;base64,${readFileSync(f).toString("base64")}`);
    const state = { kind: "paid social ad on Facebook/Instagram", format: g.display_format, headline: g.title, copy: (g.body ?? "").slice(0, 1200), button: g.cta, landing_page: g.link, video: !!g.video_url };
    try {
      const r = await retry(() => clef({ state, questions: AD_QUESTIONS(), images: images.length ? images : undefined }));
      for (const a of g.ads) upd.run(JSON.stringify(r.answers), null, a.id);
    } catch (e) {
      if (e instanceof BudgetError) throw e;
      for (const a of g.ads) upd.run(null, String(e).slice(0, 300), a.id);
      log("ads", `${g.id} score error ${String(e).slice(0, 160)}`, "warn");
    }
  });
  const s = db().prepare(`SELECT COUNT(*) n, SUM(answers_json IS NOT NULL) scored, SUM(score_error IS NOT NULL) errors FROM ads`).get();
  log("ads", `scores: ${JSON.stringify(s)}`);
}

// ---------- analysis ----------
function label(ans: any, k: string) {
  const a = ans?.[k]; if (!a) return null;
  if (a.type === "choice") return (a.probabilities?.[a.choice] ?? 0) >= 0.35 ? a.choice : "unclear";
  if (a.type === "noul") return a.answer ?? a.choice ?? null;
  return a.score ?? a.value ?? null;
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// Which ad labels count as "creator-led" (config.ads.creator_values), for the organic-vs-paid comparison.
const CREATOR = { styles: config.ads?.creator_values?.style ?? ["creator_ugc"], people: config.ads?.creator_values?.person ?? ["creator"] };

export async function adsAnalyze(_args: string[]) {
  const today = Date.now() / 1000;
  const names: Record<string, string> = Object.fromEntries(config.brands.map((b: any) => [b.slug, b.name]));
  const client = config.brands.find((b: any) => b.client)?.slug;
  const G = creatives().map((g) => {
    const ans = g.answers_json ? JSON.parse(g.answers_json) : null;
    // days running = start to last delivery (end_date), capped at today; ads whose end_date is in the past have stopped delivering
    const endTs = Math.min(today, ...g.ads.map((a: any) => (a.end_date ? Date.parse(a.end_date) / 1000 + DAY : today)));
    const lastTs = Math.max(...g.ads.map((a: any) => (a.end_date ? Date.parse(a.end_date) / 1000 + DAY : today)));
    const days = g.start_date ? Math.max(0, Math.round((Math.min(today, lastTs) - Date.parse(g.start_date) / 1000) / DAY)) : null;
    const live = lastTs >= today - 3 * DAY; void endTs;
    const fmt = g.display_format === "VIDEO" || (g.display_format === "DCO" && g.video_url) ? "video"
      : g.display_format === "IMAGE" ? "image" : g.display_format === "CAROUSEL" ? "carousel" : g.display_format === "DPA" ? "catalog" : g.display_format === "DCO" ? "mixed" : (g.display_format ?? "other").toLowerCase();
    let product = ""; try { product = new URL(g.link).pathname.split("/").filter(Boolean).pop() ?? ""; } catch {}
    return { id: g.id, brand: g.brand, brand_name: names[g.brand], versions: g.ads.length, start: g.start_date, days, live, rank: g.rank, fmt,
      title: g.title, body: (g.body ?? "").slice(0, 220), cta: g.cta, link: g.link, product, thumb: g.thumb,
      url: `https://www.facebook.com/ads/library/?id=${g.id}`,
      style: label(ans, "style"), message: label(ans, "message"), person: label(ans, "person"), offer: label(ans, "offer"), hook: label(ans, "hook_strength") };
  });
  const brands = Object.keys(names).map((slug) => {
    const c = G.filter((g) => g.brand === slug);
    const ads = c.reduce((a, g) => a + g.versions, 0);
    const share = (f: (g: any) => boolean) => (c.length ? c.filter(f).length / c.length : null);
    return { brand: slug, name: names[slug], ads, creatives: c.length, median_days: median(c.map((g) => g.days ?? 0)),
      share_60d: share((g) => (g.days ?? 0) >= 60), share_90d: share((g) => (g.days ?? 0) >= 90), new_30d: c.filter((g) => (g.days ?? 999) <= 30).length,
      formats: Object.fromEntries(["video", "image", "mixed", "carousel", "catalog"].map((f) => [f, share((g) => g.fmt === f)])),
      creator_share: share((g) => CREATOR.styles.includes(g.style) || CREATOR.people.includes(g.person)),
      offer_share: share((g) => g.offer === true || g.offer === "yes"),
      longest: [...c].sort((a, b) => (b.days ?? 0) - (a.days ?? 0)).slice(0, 4) };
  });
  const scored = G.filter((g) => g.style && g.style !== "unclear");
  const styles = [...new Set(scored.map((g) => g.style))].map((s) => {
    const x = scored.filter((g) => g.style === s);
    return { style: s, n: x.length, median_days: median(x.map((g) => g.days ?? 0)), share_60d: x.filter((g) => (g.days ?? 0) >= 60).length / x.length,
      client_share: G.filter((g) => g.brand === client).length ? scored.filter((g) => g.brand === client && g.style === s).length / Math.max(1, scored.filter((g) => g.brand === client).length) : null,
      field_share: scored.filter((g) => g.brand !== client && g.style === s).length / Math.max(1, scored.filter((g) => g.brand !== client).length) };
  }).sort((a, b) => (b.median_days ?? 0) - (a.median_days ?? 0));
  const longest_field = [...G].sort((a, b) => (b.days ?? 0) - (a.days ?? 0)).slice(0, 12);
  const out = { generated_at: now(), country: config.meta_ads?.country ?? "US", client, totals: { ads: G.reduce((a, g) => a + g.versions, 0), creatives: G.length, scored: scored.length }, brands, styles, longest_field, creatives: G };
  writeFileSync(join(DATA, "ads.json"), JSON.stringify(out, null, 2));
  log("ads", `ads.json: ${out.totals.ads} ads, ${out.totals.creatives} creatives, ${out.totals.scored} scored`);
}
