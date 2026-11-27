// Steps 5–6: performance math + pattern finding. All numbers are computed here, never by a model.
// Output: data/analysis.json (read by the report writer).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { db, log, config, brands, DATA, inWindow, keysOfType } from "./lib.ts";

const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const round = (x: number | null, d = 2) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const PLAT = (p: any) => (p.platform === "youtube" ? `youtube_${p.kind}` : p.platform); // shorts vs long split
const MIN_N = 8;

function labels(ans: any) {
  const out: Record<string, any> = {};
  for (const [k, a] of Object.entries<any>(ans ?? {})) {
    if (a.type === "choice") { const top = a.probabilities?.[a.choice] ?? 0; out[k] = top >= 0.35 ? a.choice : "unclear"; out[`${k}_p`] = round(top); }
    else if (a.type === "noul") out[k] = a.noul >= 0.5;
    else if (a.type === "score") out[k] = round((a.score / 4) * 9 + 1, 1); // 0–4 → 1–10
  }
  return out;
}

function spearman(x: number[], y: number[]) {
  const rank = (v: number[]) => { const idx = v.map((val, i) => [val, i]).sort((a, b) => a[0] - b[0]); const r = Array(v.length); idx.forEach(([, i], k) => (r[i] = k)); return r; };
  if (x.length < MIN_N) return null;
  const rx = rank(x), ry = rank(y), n = x.length;
  const mx = mean(rx)!, my = mean(ry)!;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
  return round(num / Math.sqrt(dx * dy));
}

export async function analyze(_args: string[]) {
  const names = Object.fromEntries(brands().map((b) => [b.slug, b.name]));
  const client = brands().find((b) => b.client)!.slug;
  const followers = Object.fromEntries((db().prepare("SELECT brand, platform, followers FROM accounts").all() as any[]).map((a) => [`${a.brand}:${a.platform}`, a.followers]));
  const rows = (db().prepare(`SELECT p.*, m.transcript, m.hook_transcript, m.speech, m.cuts_per_s, m.first_cut_s, m.hook_ocr, m.face_first_frame, s.answers_json
    FROM posts p LEFT JOIN media m ON m.post_id=p.id LEFT JOIN scores s ON s.post_id=p.id WHERE p.views IS NOT NULL`).all() as any[])
    .filter((p) => names[p.brand] && inWindow(p.posted_at)); // exact dates from the media step can move a post out of the window

  // Outlier score: views ÷ the median views of that account on that surface.
  const groups = new Map<string, any[]>();
  for (const p of rows) { const k = `${p.brand}:${PLAT(p)}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(p); }
  for (const [, g] of groups) {
    const med = median(g.map((p) => p.views)) || 1;
    for (const p of g) {
      p.surface = PLAT(p);
      p.outlier = p.views / med;
      p.log_outlier = Math.log(Math.max(p.views, 1) / med);
      p.followers = followers[`${p.brand}:${p.platform}`] ?? null;
      p.engagement = p.views ? ((p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0)) / p.views : null;
      p.L = labels(p.answers_json ? JSON.parse(p.answers_json) : null);
      p.hook_line = (p.hook_transcript || p.hook_ocr || (p.caption ?? "").split("\n")[0] || "").slice(0, 160);
    }
  }
  const weeks = (Date.parse(config.window.to) - Date.parse(config.window.from)) / (7 * 864e5);

  // 1. Scoreboard
  const scoreboard = [...groups.entries()].map(([k, g]) => {
    const [brand, surface] = k.split(":");
    return {
      brand: names[brand], slug: brand, surface, followers: g[0].followers, posts: g.length, posts_per_week: round(g.length / weeks),
      median_views: Math.round(median(g.map((p) => p.views))!), views_per_follower: g[0].followers ? round(median(g.map((p) => p.views))! / g[0].followers, 3) : null,
      hit_rate_2x: round(g.filter((p) => p.outlier >= 2).length / g.length), median_engagement: round(median(g.map((p) => p.engagement).filter((x) => x != null)), 4),
      median_duration_s: round(median(g.map((p) => p.duration_s).filter(Boolean)), 1), speech_share: round(mean(g.map((p) => (p.speech ? 1 : 0)))),
      face_first_frame_share: round(mean(g.map((p) => (p.face_first_frame ? 1 : 0)))), median_cuts_per_s: round(median(g.map((p) => p.cuts_per_s).filter((x) => x != null)), 2),
      top_post: g.sort((a, b) => b.views - a.views)[0]?.url,
    };
  }).sort((a, b) => a.surface.localeCompare(b.surface) || b.followers - a.followers);

  // 2. Lift of each label on the outlier score, per surface (geometric mean of views ÷ account median).
  const surfaces = [...new Set(rows.map((p) => p.surface))];
  const scored = rows.filter((p) => p.L && Object.keys(p.L).length);
  const choiceKeys = keysOfType("choice");
  const boolKeys = keysOfType("noul");
  const scoreKeys = keysOfType("score");
  const lift: any = {};
  for (const s of [...surfaces, "all"]) {
    // "all" leaves out YouTube long-form: its views are dominated by paid ad placements.
    const ps = scored.filter((p) => (s === "all" ? p.surface !== "youtube_long" : p.surface === s));
    // Baseline = this surface's overall geometric mean, so 1.0× means "an average post here".
    const base = Math.exp(mean(ps.map((p) => p.log_outlier)) ?? 0);
    const gl = (g: any[]) => round(Math.exp(mean(g.map((p) => p.log_outlier))!) / base);
    lift[s] = { n: ps.length, base: round(base) };
    for (const k of [...choiceKeys, ...boolKeys]) {
      const vals = [...new Set(ps.map((p) => String(p.L[k])))].filter((v) => v !== "unclear" && v !== "undefined");
      lift[s][k] = vals.map((v) => {
        const g = ps.filter((p) => String(p.L[k]) === v);
        return { value: v, n: g.length, lift: g.length >= MIN_N ? gl(g) : null,
          hit_rate_2x: g.length >= MIN_N ? round(g.filter((p) => p.outlier >= 2).length / g.length) : null, share: round(g.length / ps.length) };
      }).sort((a, b) => (b.lift ?? -1) - (a.lift ?? -1));
    }
    // Duration buckets
    const buckets: [string, number, number][] = [["<15s", 0, 15], ["15–30s", 15, 30], ["30–60s", 30, 60], ["60–90s", 60, 90], ["90s+", 90, 1e9]];
    lift[s].duration = buckets.map(([name, lo, hi]) => {
      const g = ps.filter((p) => p.duration_s >= lo && p.duration_s < hi);
      return { value: name, n: g.length, lift: g.length >= MIN_N ? gl(g) : null };
    });
    // Score correlations (Spearman with log outlier)
    lift[s].score_correlation = Object.fromEntries(scoreKeys.map((k) => {
      const g = ps.filter((p) => p.L[k] != null);
      return [k, { rho: spearman(g.map((p) => p.L[k]), g.map((p) => p.log_outlier)), n: g.length }];
    }));
    const c = ps.filter((p) => p.cuts_per_s != null);
    lift[s].score_correlation.cuts_per_s = { rho: spearman(c.map((p) => p.cuts_per_s), c.map((p) => p.log_outlier)), n: c.length };
  }

  // 3. Client vs the field: label mix per surface.
  const mix: any = {};
  for (const s of surfaces) {
    mix[s] = {};
    for (const k of choiceKeys) {
      const share = (ps: any[]) => { const o: any = {}; for (const p of ps) o[p.L[k]] = (o[p.L[k]] ?? 0) + 1 / ps.length; for (const x in o) o[x] = round(o[x]); return o; };
      const ps = scored.filter((p) => p.surface === s);
      mix[s][k] = { client: share(ps.filter((p) => p.brand === client)), field: share(ps.filter((p) => p.brand !== client)) };
    }
    const avg = (ps: any[], k: string) => round(mean(ps.map((p) => p.L[k]).filter((x: any) => x != null)), 1);
    const cs = scored.filter((p) => p.surface === s && p.brand === client), fs = scored.filter((p) => p.surface === s && p.brand !== client);
    mix[s].scores = Object.fromEntries(scoreKeys.map((k) => [k, { client: avg(cs, k), field: avg(fs, k) }]));
  }

  // 4. Post lists for the writer
  const brief = (p: any) => ({ brand: names[p.brand], surface: p.surface, url: p.url, date: p.posted_at?.slice(0, 10), views: p.views,
    outlier: round(p.outlier, 1), engagement: round(p.engagement, 4), duration_s: round(p.duration_s, 0), hook_line: p.hook_line,
    on_screen_text: (p.hook_ocr ?? "").slice(0, 160), caption: (p.caption ?? "").slice(0, 220), transcript: (p.transcript ?? "").slice(0, 600), labels: p.L });
  const eligible = rows.filter((p) => p.views >= 500 && p.surface !== "youtube_long");
  const paid_long = rows.filter((p) => p.surface === "youtube_long").sort((a, b) => b.views - a.views).slice(0, 10).map(brief);
  const top_category = eligible.filter((p) => p.outlier >= 2).sort((a, b) => b.log_outlier - a.log_outlier || b.views - a.views).slice(0, 40).map(brief);
  const top_views = [...rows].sort((a, b) => b.views - a.views).slice(0, 20).map(brief);
  const clientRows = rows.filter((p) => p.brand === client);
  const client_top = [...clientRows].sort((a, b) => b.log_outlier - a.log_outlier).slice(0, 12).map(brief);
  const client_bottom = [...clientRows].sort((a, b) => a.log_outlier - b.log_outlier).slice(0, 10).map(brief);

  // 5. Seasonality: category posts + median outlier by month
  const months: any = {};
  for (const p of rows) { const m = p.posted_at?.slice(0, 7); if (!m) continue; (months[m] ??= []).push(p); }
  const seasonality = Object.keys(months).sort().map((m) => ({ month: m, posts: months[m].length,
    client_posts: months[m].filter((p: any) => p.brand === client).length, median_outlier: round(median(months[m].map((p: any) => p.outlier))) }));

  const spend = db().prepare("SELECT provider, SUM(units) units, SUM(usd) usd FROM spend GROUP BY provider").all();
  const cov: Record<string, any> = {};
  for (const p of rows) { const k = `${p.brand}:${p.platform}`; const c = (cov[k] ??= { brand: p.brand, platform: p.platform, posts: 0, analyzed: 0, scored: 0 }); c.posts++; if (p.transcript != null) c.analyzed++; if (p.answers_json) c.scored++; }
  const coverage = Object.values(cov);
  const totals = { posts: rows.length, scored: scored.length, accounts: new Set(rows.map((p) => `${p.brand}:${p.platform}`)).size };
  const out = { totals, generated_at: new Date().toISOString(), window: config.window, client: names[client], brands: names,
    accounts: db().prepare("SELECT brand, platform, handle, followers FROM accounts").all(), coverage, spend,
    scoreboard, lift, mix, top_category, top_views, client_top, client_bottom, seasonality, paid_long };
  writeFileSync(join(DATA, "analysis.json"), JSON.stringify(out, null, 1));
  log("analyze", `wrote data/analysis.json: ${rows.length} posts, ${scored.length} scored, ${surfaces.length} surfaces`);
  console.table(scoreboard.map(({ top_post, ...r }) => r));
}
