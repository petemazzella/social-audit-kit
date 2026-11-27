// Paid-side extras (2026-11-16): landing-page check, Google Ads Transparency, organic-vs-paid gap.
// Each step writes its own JSON in data/; ads-analyze is untouched. Report reads them if present.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, db, DATA, ROOT, log, now, recordSpend, checkBudget, sh } from "./lib.ts";

const ADS = () => JSON.parse(readFileSync(join(DATA, "ads.json"), "utf8"));
const DAY = 86400000;

// ---------- 3. landing pages ----------
export async function adsLanding(_args: string[]) {
  const A = ADS();
  const links = [...new Set(A.creatives.map((g: any) => g.link).filter(Boolean))] as string[];
  const out: any[] = [];
  for (const link of links) {
    const brand = A.creatives.find((g: any) => g.link === link).brand;
    const ads = A.creatives.filter((g: any) => g.link === link).map((g: any) => g.id);
    const t0 = Date.now();
    let status = 0, final = link, html = "", err = null as string | null;
    try {
      const res = await fetch(link, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", "accept-language": "en-US" } });
      status = res.status; final = res.url; html = await res.text();
    } catch (e) { err = String(e).slice(0, 160); }
    const ms = Date.now() - t0;
    const title = (html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim().slice(0, 120);
    const notFound = status === 404 || /page not found|404|can.t find (that|the) page|no longer available/i.test(title);
    out.push({ brand, link, final, redirected: final.replace(/\/$/, "") !== link.replace(/\/$/, ""), status, ms, kb: Math.round(html.length / 1024), title, not_found: notFound, err,
      meta_pixel: /fbq\(|connect\.facebook\.net\/[^"']*fbevents/i.test(html), ga4: /gtag\/js\?id=G-|googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]+/i.test(html), tiktok_pixel: /analytics\.tiktok\.com|ttq\.load/i.test(html), ads });
    log("ads", `landing ${status} ${ms}ms ${link}`);
  }
  writeFileSync(join(DATA, "ads-landing.json"), JSON.stringify({ generated_at: now(), pages: out }, null, 2));
  log("ads", `ads-landing.json: ${out.length} pages, ${out.filter((p) => p.not_found || p.status >= 400 || p.err).length} broken`);
}

// ---------- 4. Google Ads Transparency (ScrapeCreators) ----------
const MAX_PAGES = 6;

export async function adsGoogle(_args: string[]) {
  const key = process.env.SCRAPECREATORS_API_KEY;
  if (!key) throw new Error("SCRAPECREATORS_API_KEY missing");
  const names: Record<string, string> = Object.fromEntries(config.brands.map((b: any) => [b.slug, b.name]));
  const brands: any[] = [];
  for (const b of config.brands.filter((x: any) => x.domain)) {
    const slug = b.slug, domain = b.domain;
    let cursor: string | undefined, estimate = null, ads: any[] = [];
    for (let p = 0; p < MAX_PAGES; p++) {
      checkBudget(0, 1);
      const qs = new URLSearchParams({ domain, ...(cursor ? { cursor } : {}) });
      const res = await fetch(`https://api.scrapecreators.com/v1/google/company/ads?${qs}`, { headers: { "x-api-key": key } });
      const body: any = await res.json().catch(() => ({}));
      recordSpend("scrapecreators", Number(body?.credits_charged ?? 1), "credit", 0, `/v1/google/company/ads ${domain}${cursor ? " +cursor" : ""} -> ${res.status}`);
      if (!res.ok) { log("ads", `google ${domain} ${res.status}`, "warn"); break; }
      estimate ??= body.number_of_ads_estimate ?? null;
      ads.push(...(body.ads ?? []));
      cursor = body.cursor; if (!cursor || !(body.ads ?? []).length) break;
    }
    const today = Date.now();
    const live = ads.filter((a) => a.lastShown && today - Date.parse(a.lastShown) < 3 * DAY);
    const fmt = (xs: any[]) => Object.fromEntries(["video", "image", "text"].map((f) => [f, xs.filter((a) => a.format === f).length]));
    brands.push({ brand: slug, name: names[slug], domain, advertisers: [...new Set(ads.map((a) => a.advertiserName))], estimate, pulled: ads.length, live: live.length,
      new_90d: ads.filter((a) => a.firstShown && today - Date.parse(a.firstShown) < 90 * DAY).length,
      first_seen: ads.map((a) => a.firstShown).filter(Boolean).sort()[0] ?? null, formats: fmt(ads), live_formats: fmt(live),
      sample: ads.slice(0, 6).map((a) => ({ format: a.format, url: a.adUrl, image: a.imageUrl ?? null, first: a.firstShown, last: a.lastShown })),
      shared: !!b.domain_shared, note: b.domain_shared ? `${domain} covers more than this category` : null });
    log("ads", `google ${domain}: est ${estimate}, pulled ${ads.length}, live ${live.length}`);
  }
  writeFileSync(join(DATA, "ads-google.json"), JSON.stringify({ generated_at: now(), brands }, null, 2));
}

// ---------- 2. organic vs paid gap ----------
async function ahash(file: string) {
  const tmp = `${file}.gray`;
  await sh("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", "scale=8:8,format=gray", "-f", "rawvideo", tmp], { timeoutMs: 20000 }).catch(() => null);
  const buf = existsSync(tmp) ? readFileSync(tmp) : null;
  if (existsSync(tmp)) (await import("node:fs")).unlinkSync(tmp);
  if (!buf || buf.length < 64) return null;
  const px = [...buf.subarray(0, 64)], avg = px.reduce((a, b) => a + b, 0) / 64;
  return px.map((p) => (p >= avg ? "1" : "0")).join("");
}
const ham = (a: string, b: string) => { let d = 0; for (let i = 0; i < 64; i++) if (a[i] !== b[i]) d++; return d; };

export async function adsGap(_args: string[]) {
  const A = ADS(), AN = JSON.parse(readFileSync(join(DATA, "analysis.json"), "utf8"));
  const client = A.client;
  // ad frame hashes (client ads only)
  const adRows = db().prepare(`SELECT id, collation_id, thumb, frames_json FROM ads WHERE brand=?`).all(client) as any[];
  const adHashes: { id: string; h: string }[] = [];
  for (const r of adRows) {
    const files = [...JSON.parse(r.frames_json ?? "[]"), ...(r.thumb ? [join(ROOT, "report", r.thumb)] : [])].filter((f: string) => existsSync(f));
    for (const f of files) { const h = await ahash(f); if (h) adHashes.push({ id: r.id, h }); }
  }
  const top = (AN.client_top ?? []).slice(0, 12);
  const posts: any[] = [];
  for (const t of top) {
    const p = db().prepare(`SELECT id FROM posts WHERE url=?`).get(t.url) as any;
    const m = p ? db().prepare(`SELECT keyframes_json FROM media WHERE post_id=?`).get(p.id) as any : null;
    const frames = JSON.parse(m?.keyframes_json ?? "[]").filter((f: string) => existsSync(f));
    let best = 64, bestAd = null as string | null;
    for (const f of frames) { const h = await ahash(f); if (!h) continue; for (const a of adHashes) { const d = ham(h, a.h); if (d < best) { best = d; bestAd = a.id; } } }
    posts.push({ url: t.url, surface: t.surface, date: t.date, views: t.views, lift: t.outlier, hook: t.hook_line, best_distance: best, match_ad: best <= 6 ? bestAd : null, frames: frames.length });
  }
  const creatorAds = A.creatives.filter((g: any) => g.brand === client && ((config.ads?.creator_values?.style ?? ["creator_ugc"]).includes(g.style) || (config.ads?.creator_values?.person ?? ["creator"]).includes(g.person))).length;
  const out = { generated_at: now(), client, top_checked: posts.length, in_ads: posts.filter((p) => p.match_ad).length, client_ads: A.creatives.filter((g: any) => g.brand === client).length, creator_ads: creatorAds, posts };
  writeFileSync(join(DATA, "ads-gap.json"), JSON.stringify(out, null, 2));
  log("ads", `ads-gap.json: ${out.in_ads}/${out.top_checked} top organic videos found in ads`);
}
