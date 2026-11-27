// Step 0: check each brand's handle per platform and record follower counts.
// Instagram + TikTok: ScrapeCreators profile (1 credit each). YouTube: yt-dlp (free).
// Then apply the alternates rule (never to the client brand).
import { db, log, now, config, brands, retry, sh, ytUrl, type Brand, type Platform } from "./lib.ts";
import { scrapeCreators } from "./clients.ts";

const PLATFORMS: Platform[] = ["instagram", "tiktok", "youtube"];

async function followers(platform: Platform, handle: string): Promise<{ n: number | null; note: string }> {
  if (platform === "youtube") {
    const { stdout } = await retry(() => sh("yt-dlp", ["--no-update", "--flat-playlist", "--playlist-items", "0", "-J", ytUrl(handle)], { timeoutMs: 120_000 }));
    const j = JSON.parse(stdout);
    return { n: j.channel_follower_count ?? null, note: `${j.channel ?? j.title ?? ""} id=${j.channel_id ?? ""}`.trim() };
  }
  if (platform === "instagram") {
    const r = await retry(() => scrapeCreators("/v1/instagram/profile", { handle }));
    const u = r?.data?.user;
    if (!u) return { n: null, note: "profile not found" };
    return { n: u.edge_followed_by?.count ?? null, note: `${u.full_name ?? ""}${u.is_private ? " (private)" : ""}` };
  }
  const r = await retry(() => scrapeCreators("/v1/tiktok/profile", { handle }));
  if (!r?.user) return { n: null, note: "profile not found" };
  const n = Number(r.statsV2?.followerCount ?? r.stats?.followerCount);
  return { n: Number.isFinite(n) ? n : null, note: `${r.user.nickname ?? ""} videos=${r.stats?.videoCount ?? "?"}` };
}

export async function verifyBrand(b: Brand) {
  const up = db().prepare(`INSERT INTO accounts (brand, platform, handle, followers, verified_at, note)
    VALUES (?,?,?,?,?,?) ON CONFLICT(brand, platform) DO UPDATE SET
    handle=excluded.handle, followers=excluded.followers, verified_at=excluded.verified_at, note=excluded.note`);
  for (const p of PLATFORMS) {
    const h = b.handles[p];
    if (!h) continue;
    const done = db().prepare("SELECT followers FROM accounts WHERE brand=? AND platform=? AND handle=? AND followers IS NOT NULL").get(b.slug, p, h);
    if (done) continue;
    try {
      const { n, note } = await followers(p, h);
      up.run(b.slug, p, h, n, now(), note);
      log("handles", `${b.name} ${p} @${h}: ${n ?? "?"} followers (${note})`);
    } catch (e) {
      up.run(b.slug, p, h, null, now(), `error: ${String(e).slice(0, 200)}`);
      log("handles", `${b.name} ${p} @${h}: ERROR ${String(e).slice(0, 200)}`, "warn");
    }
  }
}

export async function handles(_args: string[]) {
  for (const b of brands()) await verifyBrand(b);
  // Alternates rule: a competitor that's missing or small on enough platforms is swapped for the next alternate.
  const rule = config.alternates_rule ?? { min_followers: 5000, min_platforms_failing: 3 };
  const used = new Set(brands().map((b) => b.slug));
  for (const b of brands()) {
    if (b.client) continue;
    const rows = db().prepare("SELECT followers FROM accounts WHERE brand=?").all(b.slug) as any[];
    const failing = PLATFORMS.length - rows.filter((r) => (r.followers ?? 0) >= rule.min_followers).length;
    if (failing < rule.min_platforms_failing) continue;
    const alt = ((config.alternates ?? []) as Brand[]).find((a) => !used.has(a.slug));
    if (!alt) { log("handles", `${b.name} is small on ${failing} platforms, but no alternates left; keeping it`, "warn"); continue; }
    await verifyBrand(alt);
    used.add(alt.slug);
    db().prepare("INSERT INTO log (at, step, level, msg) VALUES (?,?,?,?)").run(now(), "swap", "info", JSON.stringify({ out: b.slug, inn: alt.slug }));
    log("handles", `SWAP: ${b.name} (small on ${failing} platforms) -> ${alt.name}`);
  }
  const t = db().prepare("SELECT brand, platform, handle, followers, note FROM accounts ORDER BY brand, platform").all();
  console.table(t);
}
