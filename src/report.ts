// Step 8: build the report page from data/analysis.json (numbers) + data/narrative.json (words).
// Output: audits/<slug>/report/index.html. Charts are static SVG drawn here; hover tooltips come from SVG <title>.
// Design rules: docs/design-rules.md. Labels for every answer come from config.json (scoring.questions, ads.questions).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT, DATA, log, db, config, kit, brands, keysOfType, QUESTIONS, SC_USD_PER_CREDIT } from "./lib.ts";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmt = (n: number | null | undefined, d = 0) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(d));
const pct = (n: number | null | undefined, d = 0) => (n == null ? "–" : `${(n * 100).toFixed(d)}%`);
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
const x2 = (v: number) => `${v >= 10 ? v.toFixed(0) : v.toFixed(v >= 2 ? 1 : 2).replace(/0$/, "")}×`;
const pretty = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const SURFACE: Record<string, string> = { instagram: "Instagram Reels", tiktok: "TikTok", youtube_short: "YouTube Shorts", youtube_long: "YouTube long-form", all: "All platforms" };
// Display labels: criteria may be "description" or { desc, label, short, neutral }.
const LABEL: Record<string, string> = { true: "Yes", false: "No" };
const SHORTL: Record<string, string> = {};
const NEUTRAL = new Set<string>(["unclear"]);
const KEYNAME: Record<string, string> = { duration: "Length" };
for (const qs of [QUESTIONS, config.ads?.questions ?? {}]) for (const [k, q] of Object.entries<any>(qs)) {
  KEYNAME[k] ??= q.title ?? pretty(k);
  if (q.criteria && !Array.isArray(q.criteria)) for (const [v, c] of Object.entries<any>(q.criteria)) {
    const label = typeof c === "object" && c.label ? c.label : pretty(v);
    LABEL[v] ??= label;
    if (typeof c === "object" && c.short) SHORTL[label] = c.short;
    if (typeof c === "object" && c.neutral && qs === QUESTIONS) NEUTRAL.add(`${k}:${v}`);
  }
}
const sl = (l: string, narrow: boolean) => (narrow ? SHORTL[l] ?? l : l);
const SHORT_NAME: Record<string, string> = Object.fromEntries(brands().map((b) => [b.name, b.short_name ?? b.name]));
const GOLF = (config.report?.scorecard_style ?? "plain") === "golf";

// Diverging bars around 1× on a log scale. Above = blue, below = muted. Value label on every bar (few rows).
function liftChart(rows: { label: string; tag?: string; lift: number | null; n: number }[], aria = "Views compared with a typical post", W = 560) {
  const r = rows.filter((x) => x.lift != null) as { label: string; tag?: string; lift: number; n: number }[];
  if (!r.length) return `<p class="muted small">Not enough videos to measure.</p>`;
  const narrow = W < 500, rowH = narrow ? 34 : 30, labelW = W > 700 ? 330 : narrow ? 150 : 210, valW = narrow ? 46 : 52, plotW = W - labelW - valW, H = r.length * rowH + 24;
  const lim = Math.log(Math.min(Math.max(2, ...r.map((x) => Math.max(x.lift, 1 / x.lift))), 8));
  const x = (v: number) => labelW + plotW / 2 + (Math.max(-lim, Math.min(lim, Math.log(v))) / lim) * (plotW / 2);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(aria)}">`;
  for (const t of [0.5, 1, 2, 4].filter((t) => Math.abs(Math.log(t)) <= lim + 1e-9))
    s += `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${H - 18}" class="${t === 1 ? "axis" : "grid"}"/><text x="${x(t)}" y="${H - 4}" class="tick" text-anchor="middle">${t === 1 ? "typical" : t + "×"}</text>`;
  r.forEach((d, i) => {
    const y = i * rowH + 3, x0 = x(1), x1 = x(d.lift), up = d.lift >= 1;
    const tip = `${d.label}: ${x2(d.lift)} a typical post (${d.n} videos)`;
    s += `<g><title>${esc(tip)}</title><text x="${labelW - 10}" y="${y + 17}" class="lbl" text-anchor="end">${esc(sl(d.label, narrow))}${d.tag && !narrow ? ` <tspan class="tag">${esc(d.tag)}</tspan>` : ""}</text>`;
    s += `<rect x="${Math.min(x0, x1)}" y="${y + 6}" width="${Math.max(3, Math.abs(x1 - x0))}" height="${rowH - 14}" rx="3" class="${up ? "up" : "down"}"/>`;
    s += `<text x="${up ? x1 + 6 : x1 - 6}" y="${y + 17}" class="val" text-anchor="${up ? "start" : "end"}">${x2(d.lift)}</text></g>`;
  });
  return s + `</svg>`;
}

// Horizontal bars, one per brand, client highlighted. Value label on every bar.
function brandBars(rows: { brand: string; v: number }[], client: string, f: (v: number) => string, aria: string) {
  const W = 420, rowH = 26, labelW = 118, valW = 54, plotW = W - labelW - valW, H = rows.length * rowH + 4;
  const m = Math.max(...rows.map((r) => r.v), 1e-9);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(aria)}">`;
  rows.forEach((r, i) => {
    const y = i * rowH + 2, w = Math.max(3, (r.v / m) * plotW), me = r.brand === client;
    s += `<g><title>${esc(r.brand)}: ${f(r.v)}</title><text x="${labelW - 8}" y="${y + 16}" class="lbl${me ? " me" : ""}" text-anchor="end">${esc(r.brand)}</text>`;
    s += `<rect x="${labelW}" y="${y + 5}" width="${w}" height="${rowH - 10}" rx="3" class="${me ? "client" : "field"}"/>`;
    s += `<text x="${labelW + w + 6}" y="${y + 16}" class="val${me ? " me" : ""}">${f(r.v)}</text></g>`;
  });
  return s + `</svg>`;
}

// Paired bars (v7): posts per week and typical views side by side, one row per brand, so a brand reads across
// one line. Replaces two separately sorted charts per platform, where the brand order changed between them.
function pairBars(rows: { brand: string; ppw: number; views: number }[], client: string, W = 1000) {
  const narrow = W < 500, rowH = 30, labelW = narrow ? 104 : 150, gap = narrow ? 14 : 40, valW = narrow ? 34 : 50;
  const colW = (W - labelW - gap) / 2, plotW = colW - valW - 6, top = 26, H = rows.length * rowH + top + 2;
  const mp = Math.max(...rows.map((r) => r.ppw), 1e-9), mv = Math.max(...rows.map((r) => r.views), 1e-9);
  const x0 = labelW, x1 = labelW + colW + gap;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Posts per week and typical views per video, by brand">`;
  s += `<text x="${x0}" y="14" class="tick" font-weight="700">${narrow ? "POSTS / WEEK" : "POSTS PER WEEK"}</text><text x="${x1}" y="14" class="tick" font-weight="700">${narrow ? "VIEWS / VIDEO" : "TYPICAL VIEWS PER VIDEO"}</text>`;
  s += `<line x1="${x1 - gap / 2}" x2="${x1 - gap / 2}" y1="20" y2="${H}" class="grid"/>`;
  rows.forEach((r, i) => {
    const y = top + i * rowH, me = r.brand === client, wp = Math.max(3, (r.ppw / mp) * plotW), wv = Math.max(3, (r.views / mv) * plotW);
    const name = narrow ? SHORT_NAME[r.brand] ?? r.brand : r.brand;
    s += `<g><title>${esc(r.brand)}: ${r.ppw.toFixed(1)} posts a week, ${fmt(r.views)} typical views</title>`;
    s += `<text x="${labelW - 10}" y="${y + 16}" class="lbl${me ? " me" : ""}" text-anchor="end"${narrow ? ' style="font-size:13px"' : ""}>${esc(name)}</text>`;
    s += `<rect x="${x0}" y="${y + 6}" width="${wp}" height="${rowH - 12}" rx="3" class="${me ? "client" : "field"}"/><text x="${x0 + wp + 6}" y="${y + 16}" class="val${me ? " me" : ""}">${r.ppw.toFixed(1)}</text>`;
    s += `<rect x="${x1}" y="${y + 6}" width="${wv}" height="${rowH - 12}" rx="3" class="${me ? "client" : "field"}"/><text x="${x1 + wv + 6}" y="${y + 16}" class="val${me ? " me" : ""}">${fmt(r.views)}</text></g>`;
  });
  return s + `</svg>`;
}

// Dumbbell: share of the client's videos vs competitors' for one choice, plus how that choice performs.
function gapChart(rows: { label: string; client: number; field: number; lift: number | null }[], client: string, W = 640, unit = "videos") {
  const narrow = W < 500, rowH = 40, labelW = narrow ? 112 : 190, perfW = narrow ? 52 : 96, plotW = W - labelW - perfW - 24, H = rows.length * rowH + 30 + 22;
  const m = Math.max(0.1, ...rows.flatMap((r) => [r.client, r.field])) * (narrow ? 1.3 : 1.12);
  const x = (v: number) => labelW + (narrow ? 34 : 46) + (v / m) * (plotW - (narrow ? 30 : 40));
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(client)} share of videos vs competitors">`;
  s += `<text x="${labelW + 10}" y="12" class="tick">SHARE OF ${esc(unit.toUpperCase())} →</text><text x="${W - 4}" y="12" class="tick" text-anchor="end">${narrow ? "PERFORMS" : "HOW IT PERFORMS"}</text>`;
  rows.forEach((r, i) => {
    const y = i * rowH + 26, cy = y + 14, xc = x(r.client), xf = x(r.field);
    const good = r.lift != null && r.lift >= 1;
    s += `<g><title>${esc(r.label)}: ${pct(r.client)} of ${esc(client)}'s ${esc(unit)} vs ${pct(r.field)} of competitors'${r.lift != null ? `; performs ${x2(r.lift)} a typical post` : ""}</title>`;
    s += `<line x1="${labelW + 10}" x2="${labelW + 10 + plotW}" y1="${cy}" y2="${cy}" class="grid"/>`;
    s += `<text x="${labelW - 8}" y="${cy + 4}" class="lbl" text-anchor="end"${narrow ? ' style="font-size:13px"' : ""}>${esc(sl(r.label, narrow))}</text>`;
    s += `<line x1="${Math.min(xc, xf)}" x2="${Math.max(xc, xf)}" y1="${cy}" y2="${cy}" class="link"/>`;
    s += `<circle cx="${xf}" cy="${cy}" r="7" class="field ring"/><circle cx="${xc}" cy="${cy}" r="7" class="client ring"/>`;
    const lc = xc >= xf; // client label on its outer side, field label on the other: they never meet
    s += `<text x="${lc ? xc + 11 : xc - 11}" y="${cy + 4}" class="val sm me" text-anchor="${lc ? "start" : "end"}">${pct(r.client)}</text>`;
    s += `<text x="${lc ? xf - 11 : xf + 11}" y="${cy + 4}" class="val sm field-t" text-anchor="${lc ? "end" : "start"}">${pct(r.field)}</text>`;
    if (r.lift != null) s += `<rect x="${W - perfW}" y="${cy - 11}" width="${perfW}" height="22" rx="11" class="${good ? "pill-up" : "pill-down"}"/><text x="${W - perfW / 2}" y="${cy + 4}" class="pill-t" text-anchor="middle">${narrow ? "" : good ? "▲ " : "▼ "}${x2(r.lift)}</text>`;
    s += `</g>`;
  });
  const yb = rows.length * rowH + 26 + 8;
  for (let t = 0; t <= m + 1e-9; t += narrow ? 0.2 : m > 0.45 ? 0.1 : 0.05) { if (x(t) > labelW + 10 + plotW + 2) break; s += `<line x1="${x(t)}" x2="${x(t)}" y1="${yb - 4}" y2="${yb}" class="axis"/><text x="${x(t)}" y="${yb + 14}" class="tick" text-anchor="middle">${Math.round(t * 100)}%</text>`; }
  s += `<line x1="${x(0)}" x2="${labelW + 10 + plotW}" y1="${yb - 4}" y2="${yb - 4}" class="grid"/>`;
  return s + `</svg>`;
}

// The client's posts per month (all platforms), against the average competitor, to show the bursts and the gap.
// v7: years on the axis, the two partial months at the window's ends hatched, competitor average as a dashed line.
function monthBars(rows: { month: string; posts: number; client_posts: number }[], client: string, nComp: number, win: { from: string; to: string }, W = 1000) {
  const narrow = W < 500, H = narrow ? 200 : 220, padL = 8, padB = 34, padR = narrow ? 8 : 120, plotW = W - padL - padR, plotH = H - padB - 22;
  const comp = rows.map((r) => (r.posts - r.client_posts) / Math.max(1, nComp));
  const m = Math.max(1, ...rows.map((r) => r.client_posts), ...comp), bw = plotW / rows.length, base = 22 + plotH;
  const partial = (mo: string) => mo === win.from.slice(0, 7) || mo === win.to.slice(0, 7);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(client)} posts per month vs the average competitor"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--bn-wash)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--bn)" stroke-width="2.5"/></pattern></defs>`;
  s += `<line x1="${padL}" x2="${padL + plotW}" y1="${base}" y2="${base}" class="axis"/>`;
  rows.forEach((r, i) => {
    const xx = padL + i * bw, h = (r.client_posts / m) * plotH, d = new Date(r.month + "-15"), mon = d.toLocaleString("en-US", { month: "short" }), part = partial(r.month);
    s += `<g><title>${mon} ${r.month.slice(0, 4)}: ${r.client_posts} ${esc(client)} posts, competitor average ${comp[i].toFixed(1)}${part ? " (partial month)" : ""}</title><rect x="${xx + 3}" y="${base - h}" width="${bw - 6}" height="${Math.max(2, h)}" rx="3" class="${part ? "partial" : "client"}"/>`;
    s += `<text x="${xx + bw / 2}" y="${base - h - 6}" class="val sm" text-anchor="middle">${r.client_posts}</text>`;
    s += `<text x="${xx + bw / 2}" y="${H - 18}" class="tick" text-anchor="middle">${narrow ? mon[0] : mon}</text>`;
    if (i === 0 || r.month.endsWith("-01")) s += `<text x="${xx + bw / 2}" y="${H - 3}" class="sub" text-anchor="middle">${r.month.slice(0, 4)}</text>`;
    s += `</g>`;
  });
  const pts = comp.map((v, i) => `${(padL + i * bw + bw / 2).toFixed(1)},${(base - (v / m) * plotH).toFixed(1)}`);
  s += `<polyline points="${pts.join(" ")}" class="ref"/>`;
  comp.forEach((v, i) => (s += `<circle cx="${(padL + i * bw + bw / 2).toFixed(1)}" cy="${(base - (v / m) * plotH).toFixed(1)}" r="3" fill="var(--ink)"/>`));
  if (!narrow) { const ly = base - (comp[comp.length - 2] / m) * plotH; s += `<text x="${padL + plotW + 8}" y="${ly + 4}" class="ref-t">Competitor</text><text x="${padL + plotW + 8}" y="${ly + 19}" class="ref-t">average</text>`; }
  return s + `</svg>`;
}

// Signature: a scorecard. Rows = brands, columns = platforms, "par" = the category's median of brand medians.
// config.report.scorecard_style "golf" uses golf words (par, under par); "plain" uses "typical".
function scorecard(A: any) {
  const holes = ["instagram", "tiktok", "youtube_short"].filter((s) => A.scoreboard.some((r: any) => r.surface === s));
  const short: Record<string, string> = { instagram: "IG Reels", tiktok: "TikTok", youtube_short: "YT Shorts" };
  const par: Record<string, number> = {};
  for (const h of holes) {
    const meds = A.scoreboard.filter((r: any) => r.surface === h && r.posts >= 5).map((r: any) => r.median_views).sort((a: number, b: number) => a - b);
    par[h] = meds.length ? meds[Math.floor((meds.length - 1) / 2)] : 0;
  }
  const rows = (Object.values(A.brands) as string[]).map((name) => {
    let under = 0;
    const cells = holes.map((h) => {
      const r = A.scoreboard.find((x: any) => x.surface === h && x.brand === name);
      if (!r || r.posts < 5) return `<td class="sc-empty" title="Not active here">${name === A.client ? "Not posting" : "–"}</td>`;
      const q = par[h] ? r.median_views / par[h] : 1;
      const mark = q >= 2 ? "eagle" : q >= 1.25 ? "birdie" : q <= 0.5 ? "dbogey" : q <= 0.8 ? "bogey" : "par";
      if (q >= 1.25) under++;
      const word = GOLF ? { eagle: "well under par", birdie: "under par", par: "about par", bogey: "over par", dbogey: "well over par" }[mark]
        : { eagle: "2× typical or more", birdie: "beats typical", par: "about typical", bogey: "below typical", dbogey: "half of typical or less" }[mark];
      return `<td><span class="sc-mark ${mark}" title="${esc(name)} on ${short[h]}: ${fmt(r.median_views)} typical views, ${word} (${GOLF ? "par" : "category typical"} ${fmt(par[h])})">${fmt(r.median_views)}</span><small>${r.posts_per_week.toFixed(1)}/wk</small></td>`;
    }).join("");
    return `<tr class="${name === A.client ? "is-client" : ""}"><th scope="row">${esc(name)}</th>${cells}<td class="sc-total">${under}<small>of ${holes.length}</small></td></tr>`;
  }).join("");
  return `<div class="scorecard-wrap"><table class="scorecard">
    <thead><tr><th scope="col">Brand</th>${holes.map((h) => `<th scope="col">${short[h]}</th>`).join("")}<th scope="col">${GOLF ? "Beats par on" : "Beats typical on"}</th></tr>
    <tr class="par-row"><th scope="row">${GOLF ? "Par <span>(category typical)</span>" : "Category typical"}</th>${holes.map((h) => `<td>${fmt(par[h])}</td>`).join("")}<td></td></tr></thead>
    <tbody>${rows}</tbody></table></div>
    ${GOLF ? `<p class="sc-legend"><span><span class="sc-mark birdie">&nbsp;</span> beats par</span><span><span class="sc-mark eagle">&nbsp;</span> 2× par or better</span><span><span class="sc-mark bogey">&nbsp;</span> below par</span><span><span class="sc-mark dbogey">&nbsp;</span> half of par or less</span><span>Big number = typical views per video. Small = posts per week. Par = the category's typical views.</span></p>`
      : `<p class="sc-legend"><span><span class="sc-mark birdie">&nbsp;</span> beats the category</span><span><span class="sc-mark eagle">&nbsp;</span> 2× or better</span><span><span class="sc-mark bogey">&nbsp;</span> below</span><span><span class="sc-mark dbogey">&nbsp;</span> half or less</span><span>Big number = typical views per video. Small = posts per week. Category typical = the middle brand's typical views.</span></p>`}`;
}

// Faint contour lines for the cover background (deterministic).
function topo() {
  let s = `<svg class="topo" viewBox="0 0 600 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="none" stroke="#C9BBA6" stroke-width="1.1">`;
  const centers = [[150, 180, 9], [430, 420, 11], [180, 600, 7]];
  for (const [cx, cy, n] of centers) for (let k = 1; k <= n; k++) {
    const rr = k * 26, pts: string[] = [];
    for (let a = 0; a <= 64; a++) {
      const t = (a / 64) * Math.PI * 2, w = 1 + 0.16 * Math.sin(3 * t + k * 0.7 + cx) + 0.08 * Math.cos(5 * t + cy);
      pts.push(`${(cx + Math.cos(t) * rr * 1.25 * w).toFixed(1)},${(cy + Math.sin(t) * rr * w).toFixed(1)}`);
    }
    s += `<polygon points="${pts.join(" ")}"/>`;
  }
  return s + `</svg>`;
}

export async function report(_args: string[]) {
  const A = JSON.parse(readFileSync(join(DATA, "analysis.json"), "utf8"));
  const N = JSON.parse(readFileSync(join(DATA, "narrative.json"), "utf8"));
  const client = A.client as string;
  const CHOICE = keysOfType("choice");
  const T = N.takeaways ?? {};
  const surfaces = Object.keys(A.lift).filter((s) => s !== "all" && s !== "youtube_long" && A.lift[s].n >= 8);
  const totalPosts = A.totals.posts, scored = A.totals.scored;
  const credits = A.spend.find((s: any) => s.provider === "scrapecreators")?.units ?? 0;
  const clefList = A.spend.filter((s: any) => String(s.provider).startsWith("cloudflare")).reduce((a: number, s: any) => a + (s.usd ?? 0), 0);

  // 02 Scoreboard: posts per week + typical views per platform, as bars. Full tables folded.
  const sbHtml = ["instagram", "tiktok", "youtube_short"].map((s) => {
    const rows = A.scoreboard.filter((r: any) => r.surface === s && r.posts >= 3);
    if (!rows.length) return "";
    const pr = [...rows].sort((a: any, b: any) => b.median_views - a.median_views).map((r: any) => ({ brand: r.brand, ppw: r.posts_per_week, views: r.median_views }));
    return `<figure><figcaption>${SURFACE[s]}</figcaption><div class="only-wide">${pairBars(pr, client)}</div><div class="only-narrow">${pairBars(pr, client, 380)}</div></figure>`;
  }).join("");
  const sbTables = Object.keys(SURFACE).filter((s) => s !== "all").map((s) => {
    const rows = A.scoreboard.filter((r: any) => r.surface === s);
    if (!rows.length) return "";
    return `<h4>${SURFACE[s]}</h4><div class="tablewrap"><table><thead><tr><th>Brand</th><th>Followers</th><th>Posts / wk</th><th>Typical views</th><th>Hit 2× usual</th><th>Engagement</th><th>Length</th></tr></thead><tbody>
      ${rows.map((r: any) => `<tr class="${r.brand === client ? "is-client" : ""}"><td>${esc(r.brand)}</td><td>${fmt(r.followers)}</td><td>${r.posts_per_week?.toFixed(1)}</td><td>${fmt(r.median_views)}</td><td>${pct(r.hit_rate_2x)}</td><td>${pct(r.median_engagement, 1)}</td><td>${r.median_duration_s ? Math.round(r.median_duration_s) + "s" : "–"}</td></tr>`).join("")}
      </tbody></table></div>`;
  }).join("");

  // 03 What wins: one combined chart per platform (best 6 and worst 5 choices, 12+ videos each). Detail folded.
  const winsHtml = ["all", ...surfaces].map((s, i) => {
    const L = A.lift[s];
    const pool: any[] = [];
    for (const k of CHOICE) for (const r of L[k] ?? []) {
      if (r.lift == null || r.n < 12 || NEUTRAL.has(r.value) || NEUTRAL.has(`${k}:${r.value}`)) continue;
      pool.push({ label: LABEL[r.value] ?? r.value, tag: KEYNAME[k].toLowerCase(), lift: r.lift, n: r.n });
    }
    const seen = new Set<string>();
    const uniq = pool.sort((a, b) => b.lift - a.lift).filter((r) => (seen.has(r.label) ? false : (seen.add(r.label), true)));
    const best = uniq.filter((r) => r.lift >= 1.05).slice(0, 6), worst = uniq.filter((r) => r.lift <= 0.92).slice(-5);
    const detail = [...CHOICE, "duration"].map((k) => {
      const rows = (L[k] ?? []).map((r: any) => ({ label: LABEL[r.value] ?? r.value, lift: r.lift, n: r.n }));
      return `<figure><figcaption>${KEYNAME[k]}</figcaption>${liftChart(rows)}</figure>`;
    }).join("");
    const note = s === "all" && T.wins ? null : (N.wins_notes?.[s] ?? [])[0]; // v7: the All note repeated the section takeaway
    return `<section class="tabpanel" id="wins-${s}" ${i ? "hidden" : ""} role="tabpanel">
      ${note ? `<p class="panelnote">${md(note)}</p>` : ""}
      <figure class="wide"><figcaption>Best and worst choices · ${L.n.toLocaleString()} videos</figcaption>${`<div class="only-wide">${liftChart([...best, ...worst], "Best and worst choices", 920)}</div><div class="only-narrow">${liftChart([...best, ...worst], "Best and worst choices", 380)}</div>`}</figure>
      <details><summary>Break it down by ${esc([...CHOICE.map((k) => KEYNAME[k].toLowerCase()), "length"].join(", ").replace(/, ([^,]*)$/, " and $1"))}</summary><div class="chartgrid">${detail}</div></details></section>`;
  }).join("");
  const tabs = ["all", ...surfaces].map((s, i) => `<button role="tab" id="tab-${s}" aria-selected="${i === 0}" data-panel="wins-${s}">${{ all: "All", instagram: "Instagram", tiktok: "TikTok", youtube_short: "YouTube Shorts" }[s] ?? SURFACE[s]}</button>`).join("");

  // 04 Hooks: first 6 as cards, the rest folded.
  mkdirSync(join(ROOT, "report", "thumbs"), { recursive: true });
  const thumbFor = (url: string) => {
    const row = db().prepare(`SELECT p.id, m.keyframes_json FROM posts p JOIN media m ON m.post_id=p.id WHERE p.url=?`).get(url) as any;
    const frames: string[] = row?.keyframes_json ? JSON.parse(row.keyframes_json) : [];
    const src = frames[1] ?? frames[0];
    if (!src || !existsSync(src)) return null;
    const name = `thumbs/${String(row.id).replace(/[^a-zA-Z0-9_-]/g, "_")}.jpg`, out = join(ROOT, "report", name);
    if (!existsSync(out)) spawnSync("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "scale=360:-2", "-q:v", "5", out]);
    return existsSync(out) ? name : null;
  };
  const hookCard = (h: any) => {
    const p = [...A.top_category, ...A.top_views, ...A.client_top].find((x: any) => x.url === h.url) ?? {};
    const th = thumbFor(h.url);
    return `<article class="hook${p.brand === client ? " mine" : ""}">${th ? `<a class="thumb" href="${esc(h.url)}" target="_blank" rel="noopener"><img src="${th}" alt="" loading="lazy"></a>` : ""}<div class="hook-top"><span class="brand">${esc(p.brand ?? h.brand ?? "")}</span><span>${esc(SURFACE[p.surface] ?? "")}</span></div>
      <p class="hook-x"><strong>${p.outlier ? x2(p.outlier) : ""}</strong> <span>its usual views</span></p>
      <blockquote>“${esc(h.hook ?? p.hook_line)}”</blockquote><p class="small">${md(h.why)}</p><p class="meta">${fmt(p.views)} views · ${p.engagement != null ? pct(p.engagement, 1) + " engagement · " : ""}<a href="${esc(h.url)}" target="_blank" rel="noopener">Watch ↗</a></p></article>`;
  };
  const hooksAll = N.top_hooks ?? [];
  const hooksShown = hooksAll.slice(0, 6).map(hookCard).join(""), hooksMore = hooksAll.slice(6).map(hookCard).join("");

  // 05 Client vs field: gap chart on one platform + monthly posting.
  // Platform: config.report.gap_surface, else the one where the client has the most scored videos.
  const clientPosts = (s: string) => A.scoreboard.find((r: any) => r.surface === s && r.brand === client)?.posts ?? 0;
  const gapSurface: string = config.report?.gap_surface ?? [...surfaces].sort((a, b) => clientPosts(b) - clientPosts(a))[0] ?? "instagram";
  const IG = A.mix[gapSurface], LI = A.lift[gapSurface];
  const gapUnit = { instagram: "Reels", tiktok: "TikToks", youtube_short: "Shorts" }[gapSurface] ?? "videos";
  const liftOf = (k: string, v: string) => (LI?.[k] ?? []).find((r: any) => r.value === v)?.lift ?? null;
  // Rows: config.report.gap_rows ([[question, answer], ...]), else the 7 answers where the client's share differs most.
  const auto = CHOICE.flatMap((k) => Object.keys({ ...(IG?.[k]?.client ?? {}), ...(IG?.[k]?.field ?? {}) })
    .filter((v) => !NEUTRAL.has(v) && !NEUTRAL.has(`${k}:${v}`) && liftOf(k, v) != null).map((v) => [k, v]))
    .sort((a, b) => Math.abs((IG[b[0]].client[b[1]] ?? 0) - (IG[b[0]].field[b[1]] ?? 0)) - Math.abs((IG[a[0]].client[a[1]] ?? 0) - (IG[a[0]].field[a[1]] ?? 0))).slice(0, 7);
  const gapRows = ((config.report?.gap_rows as string[][]) ?? auto)
    .filter(([k]) => IG?.[k]).map(([k, v]) => ({ label: LABEL[v] ?? v, client: IG[k].client[v] ?? 0, field: IG[k].field[v] ?? 0, lift: liftOf(k, v) }))
    .sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0));
  const sc = IG?.scores ?? {};

  // Cost: what this run spent, at list prices.
  const sum = (pre: string) => A.spend.filter((x: any) => String(x.provider).startsWith(pre)).reduce((a: number, x: any) => a + (x.usd ?? 0), 0);
  const clefUsd = sum("cloudflare-clef"), whisperUsd = sum("cloudflare-whisper");
  const scUsd = credits * SC_USD_PER_CREDIT, totalUsd = scUsd + clefUsd + whisperUsd;
  const cents = (v: number) => (v < 1 ? `${Math.round(v * 100)}¢` : `$${v.toFixed(2)}`);
  const totalStr = `$${totalUsd.toFixed(2)}`;
  // What the same labeling would cost on a top model. Measured: ~3,300 input tokens per video (3 frames + questions + text);
  // assumed ~800 output tokens (answers + thinking). Claude Opus list price $4 / $20 per M tokens (update if prices change).
  const adCreatives = existsSync(join(DATA, "ads.json")) ? JSON.parse(readFileSync(join(DATA, "ads.json"), "utf8")).totals.creatives : 0;
  const labeled = totalPosts + adCreatives;
  const opusUsd = labeled * (3300 * 4 + 800 * 20) / 1e6;
  const footageHours = (db().prepare(`SELECT SUM(duration_s) s FROM posts WHERE posted_at >= ?`).get(A.window.from) as any).s / 3600;
  const footStr = `${Math.round(footageHours)} hour${Math.round(footageHours) === 1 ? "" : "s"}`;
  const costRows = [
    [existsSync(join(DATA, "ads.json")) ? "Instagram + paid ads data" : "Instagram data", cents(scUsd), `${credits} ScrapeCreators credits at $47 per 25,000`],
    [`AI scoring of ${(scored + adCreatives).toLocaleString()} videos and ads`, cents(clefUsd), "Cloudflare Workers AI, list price"],
    ...(whisperUsd > 0 ? [["Transcripts", cents(whisperUsd), "Whisper on Cloudflare Workers AI"]] : [["Transcripts", "$0", "Whisper, run on the computer"]]),
    ["TikTok + YouTube data", "$0", "open-source yt-dlp"],
    ["On-screen text, faces, cuts", "$0", "the computer's built-in text and face detection, plus ffmpeg"],
  ];
  const months = Math.max(1, Math.round((Date.parse(A.window.to) - Date.parse(A.window.from)) / (30.44 * 864e5)));
  const nBrands = Object.keys(A.brands).length;
  const by = kit.prepared_by ?? {};
  const byLine = [by.name, by.org].filter(Boolean).join(" · ");
  const logoFile = ["logo.png", "logo.svg", "logo.jpg"].find((f) => existsSync(join(ROOT, "report", f)));
  const hasCover = existsSync(join(ROOT, "report", "cover.jpg"));
  const R_ = config.report ?? {};

  const platformsHtml = (N.platforms ?? []).map((p: any) => `<article class="plat"><h3>${esc(p.name)}</h3>
    ${p.now ? `<div class="cadence"><span class="now"><small>Now</small>${esc(p.now)}</span><span class="arrow">→</span><span class="tgt"><small>Target</small>${esc(p.target)}</span></div>` : ""}
    <dl>${(p.rows ?? []).map((r: any) => `<div class="${r.k === "Avoid" ? "avoid" : ""}"><dt>${esc(r.k)}</dt><dd>${md(r.v)}</dd></div>`).join("")}</dl></article>`).join("");
  const phases = (N.plan?.phases ?? []).map((p: any, i: number) => `<article class="phase p${i}"><p class="eyebrow">${esc(p.weeks)}</p><h3>${esc(p.name)}</h3><p class="small">${md(p.body)}</p></article>`).join("");
  const ideasAll = N.plan?.ideas ?? [];
  const ideaRow = (x: any) => `<tr><td class="num">${esc(x.week)}</td><td>${esc(x.platform)}</td><td class="hookcell">“${esc(x.hook)}”</td><td>${md(x.idea)}</td></tr>`;
  const coverage = A.coverage.map((c: any) => `<tr><td>${esc(A.brands[c.brand] ?? c.brand)}</td><td>${esc(c.platform)}</td><td>${c.posts}</td><td>${c.scored ?? 0}</td></tr>`).join("");

  // Meta ads (data/ads.json from run.sh ads-analyze)
  const AD = existsSync(join(DATA, "ads.json")) ? JSON.parse(readFileSync(join(DATA, "ads.json"), "utf8")) : null;
  const NA = N.ads ?? {};
  const GA = existsSync(join(DATA, "ads-google.json")) ? JSON.parse(readFileSync(join(DATA, "ads-google.json"), "utf8")) : null;
  const OFFER_RE = /(\d+%|\$\d+ off|save \$?\d|% off|\boff\b|free shipping|sale\b|deal|discount|promo|code\b|black friday|limited time|bundle)/i;
  const fmtName: Record<string, string> = { video: "Video", image: "Image", mixed: "Auto-mixed", carousel: "Carousel", catalog: "Catalog" };
  const adCard = (g: any) => `<article class="pcard${g.brand === AD.client ? " mine" : ""}"><a class="thumb" href="${esc(`/go/m/${g.id}`)}" target="_blank" rel="noopener">${g.thumb ? `<img src="${esc(g.thumb)}" alt="" loading="lazy">` : ""}</a>
    <div class="p-meta"><span class="brand">${esc(g.brand_name)}</span><span>${esc(fmtName[g.fmt] ?? g.fmt)}${g.versions > 1 ? ` · ${g.versions} versions` : ""}</span></div>
    <p class="days"><strong>${g.days}</strong> <span>days running${g.live ? "" : " (paused)"}</span></p>
    <p class="ptitle">${esc(g.title || g.body.slice(0, 70) || "(no headline)")}</p>
    <p class="meta">Since ${esc(g.start ?? "")} · <a href="${esc(`/go/m/${g.id}`)}" target="_blank" rel="noopener">Ad Library ↗</a></p></article>`;
  let adsHtml = "";
  if (AD) {
    const B = AD.brands.filter((b: any) => b.creatives > 0);
    const bars = (k: string, f: (v: number) => string) => [...B].sort((a: any, b: any) => (b[k] ?? 0) - (a[k] ?? 0)).map((b: any) => ({ brand: b.name, v: b[k] ?? 0 }));
    const clientName = B.find((b: any) => b.brand === AD.client)?.name ?? client;
    const mine = AD.creatives.filter((g: any) => g.brand === AD.client).sort((a: any, b: any) => b.days - a.days).slice(0, 4);
    const theirs = AD.creatives.filter((g: any) => g.brand !== AD.client).sort((a: any, b: any) => b.days - a.days).slice(0, 4);
    const styleNames: Record<string, string> = LABEL;
    const styles = (AD.styles ?? []).filter((s: any) => s.n >= 3);
    adsHtml = `
  <div class="chartgrid two">
    <figure><figcaption>New ads launched in the last 30 days</figcaption>${brandBars(bars("new_30d", String), clientName, (v) => String(v), "New ads in the last 30 days")}</figure>
    <figure><figcaption>Typical days an ad has been running</figcaption>${brandBars(bars("median_days", String), clientName, (v) => `${Math.round(v)}d`, "Median days running")}</figure>
  </div>
  ${NA.takeaway ? `<p class="takeaway">${md(NA.takeaway)}</p>` : ""}
  <div class="chartgrid two">
    <figure><figcaption>Meta ads that mention a price, offer or bundle</figcaption>${brandBars([...B].map((b: any) => { const c = AD.creatives.filter((g: any) => g.brand === b.brand); return { brand: b.name, v: c.length ? c.filter((g: any) => OFFER_RE.test(`${g.title ?? ""} ${g.body ?? ""}`)).length / c.length : 0 }; }).sort((a, b) => b.v - a.v), clientName, (v) => `${Math.round(v * 100)}%`, "Share of ads with an offer")}</figure>
    ${GA ? `<figure><figcaption>New Google ads in the last 90 days</figcaption>${brandBars(GA.brands.filter((b: any) => !b.shared).map((b: any) => ({ brand: b.name, v: b.new_90d })).sort((a: any, b: any) => b.v - a.v), clientName, (v) => String(v), "New Google ads in 90 days")}</figure>` : ""}
  </div>
  ${NA.gap ? `<p class="takeaway">${md(NA.gap)}</p>` : ""}
  ${NA.google_note ? `<p class="small muted">${md(NA.google_note)}</p>` : ""}
  <h3>${esc(clientName)}'s longest-running ads</h3>
  <div class="pgrid">${mine.map(adCard).join("")}</div>
  <h3>Competitors' longest-running ads</h3>
  <div class="pgrid">${theirs.map(adCard).join("")}</div>
  ${(NA.notes ?? []).length ? `<ul class="pnotes">${NA.notes.map((t: string) => `<li>${md(t)}</li>`).join("")}</ul>` : ""}
  ${styles.length ? `<figure><figcaption>Which ad styles stay running longest</figcaption><div class="tablewrap" style="border:0"><table><thead><tr><th>Style</th><th>Typical days running</th><th>${esc(clientName)}'s share</th><th>Competitors' share</th></tr></thead><tbody>${styles.map((s: any) => `<tr><td>${esc(styleNames[s.style] ?? s.style)}</td><td>${Math.round(s.median_days)}d</td><td>${pct(s.client_share)}</td><td>${pct(s.field_share)}</td></tr>`).join("")}</tbody></table></div></figure>` : ""}
  <details class="allpaid"><summary>All ${AD.totals.creatives} live ads, by brand</summary>${B.map((b: any) => { const xs = AD.creatives.filter((g: any) => g.brand === b.brand).sort((a: any, c: any) => c.days - a.days); return `<h4 class="pbrand">${esc(b.name)} <span>${xs.length} ads</span></h4><div class="pgrid small">${xs.map(adCard).join("")}</div>`; }).join("")}</details>
  ${NA.limits ? `<p class="small muted">${md(NA.limits)}</p>` : ""}`;
  }
  const head = (_no: string, _label: string, title: string) => `<div class="sec-head"><h2>${title}</h2></div>`;
  const take = (k: string) => (T[k] ? `<p class="takeaway">${md(T[k])}</p>` : "");
  const html = `<title>${esc(client)} Social Media Audit</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap">
<style>
/* Built to be scanned by a CEO in ~3 minutes, then read in detail by a marketer. One sans (Inter).
   Colors carry one meaning each: client = the client's logo color (--bn fill, --bn-t text), competitors = wash blue,
   good = navy ink, falls short = tan. Never use the client's color to mean "bad". See docs/design-rules.md. */
:root{
  --paper:#FBF7F0; --paper2:#F1E8DA; --card:#FFFFFF; --ink:#153B84; --text:#1B2540; --soft:#55607A; --rule:#DDD3C3;
  --blue:#4A63A8; --bn:${esc(R_.client_color ?? "#FE5000")}; --bn-t:${esc(R_.client_text_color ?? R_.client_color ?? "#C2410C")}; --down:#D3C6B3; --down2:#B5A285; --down-t:#6B5A40;
  --bn-wash:color-mix(in srgb,var(--bn) 22%,#fff); --bn-tint:color-mix(in srgb,var(--bn) 8%,#fff);
  /* one type scale (v7): 12 · 13.5 · 15 · 17 body · 20 · then display sizes */
  --fs-xs:.75rem; --fs-sm:.84rem; --fs-md:.94rem; --fs-lg:1.25rem;
  --sans:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
  color-scheme:light;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{scroll-behavior:auto} @media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
body{margin:0;background:var(--paper);color:var(--text);font:17px/1.55 var(--sans);font-variant-numeric:tabular-nums}
body::before{content:"";position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);z-index:10;background:var(--paper)}
.in{max-width:1080px;margin:0 auto;padding-left:max(20px,env(safe-area-inset-left,0px));padding-right:max(20px,env(safe-area-inset-right,0px))}
.band{padding-block:clamp(44px,6vw,72px);scroll-margin-top:48px}
.band.alt{background:var(--paper2)}
.band>.in{display:grid;gap:28px}
.band>.in>*,.switch{min-width:0}
@media (max-width:520px){.seg{display:grid;grid-template-columns:repeat(2,1fr);width:100%}.seg button{padding:11px 8px;font-size:var(--fs-sm);border-bottom:1px solid var(--rule)}}
a{color:inherit;text-decoration-color:var(--bn);text-underline-offset:3px}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
h1,h2,h3,h4{margin:0;color:var(--ink);text-wrap:balance;letter-spacing:-.02em}
h2{font-size:clamp(1.8rem,3.8vw,2.7rem);font-weight:800;line-height:1.08}
h3{font-size:var(--fs-lg);font-weight:700;letter-spacing:-.01em}
h4{font-size:1rem;font-weight:700;margin-top:10px}
p{margin:0;max-width:66ch}
strong{font-weight:700;color:var(--ink)}
.small{font-size:var(--fs-md)} .muted{color:var(--soft)}
.label{font-size:var(--fs-xs);font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--soft)}
/* slide header: the red tab from the deck, then the claim */
.sec-head{display:grid;gap:14px;justify-items:start}
.tab{background:var(--bn);color:#fff;font-size:var(--fs-xs);font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:9px 14px}
.takeaway{font-size:clamp(1.12rem,1.9vw,1.3rem);line-height:1.45;font-weight:500;letter-spacing:-.01em;max-width:62ch;color:var(--text)}
/* highlighted phrases: a marker stroke, not link-blue, so they don't read as clickable */
.takeaway strong{color:var(--text);font-weight:700;background:linear-gradient(transparent 60%,#DCE3F2 60%);padding:0 2px}
/* cover */
.cover{padding-block:clamp(24px,4vw,48px) clamp(48px,6vw,72px);overflow-x:clip}
.cover .in{display:grid;grid-template-columns:1fr minmax(0,.82fr);gap:clamp(24px,5vw,64px);align-items:stretch;min-height:min(84svh,740px)}
.cover-l{position:relative;display:grid;grid-template-rows:auto 1fr auto;gap:28px;isolation:isolate}
.cover-l .topo{position:absolute;inset:-30px -10px -10px -60px;z-index:-1;width:calc(100% + 70px);height:calc(100% + 40px);opacity:.75;-webkit-mask-image:radial-gradient(ellipse 70% 65% at 45% 50%,#000 40%,transparent 100%);mask-image:radial-gradient(ellipse 70% 65% at 45% 50%,#000 40%,transparent 100%)}
.cover-l>.title{align-self:center;display:grid;gap:18px;position:relative}
.cover-l>.title::before{content:"";position:absolute;inset:-40px -60px -46px -50px;z-index:-1;background:radial-gradient(closest-side,var(--paper) 62%,color-mix(in srgb,var(--paper) 55%,transparent) 82%,transparent);pointer-events:none}
.cover h1{font-size:clamp(2.6rem,6vw,4.6rem);font-weight:800;line-height:1;letter-spacing:-.035em}
.cover h1 span{display:block;color:var(--bn)}
.cover .facts{display:flex;flex-wrap:wrap;gap:10px 28px;font-size:var(--fs-md);font-weight:500;color:var(--soft)}
.cover .facts span{display:grid;gap:2px;line-height:1.2}
.cover .facts b{color:var(--ink);font-weight:800;font-size:clamp(1.6rem,2.6vw,2.1rem);letter-spacing:-.03em;line-height:1}
.cover .costfacts{margin-top:-6px;font-size:var(--fs-md)} .cover .costfacts b{color:var(--ink)}
.logos{display:flex;align-items:center;gap:clamp(18px,3vw,32px);flex-wrap:wrap}
.logos .bn{height:clamp(46px,6vw,64px);width:auto;display:block}
.logos .div{width:1px;align-self:stretch;background:var(--rule)}
.logos .by{display:flex;align-items:center;gap:12px}
.logos .pm{height:clamp(46px,6vw,62px);width:auto;fill:var(--ink);display:block}
.logos .by span{display:grid;font-size:var(--fs-xs);font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--soft);line-height:1.35}
.logos .by b{font-size:1rem;letter-spacing:-.01em;text-transform:none;color:var(--ink)}
.logos .by em.ls{font-style:normal;font-size:var(--fs-sm);font-weight:600;letter-spacing:0;text-transform:none;color:var(--soft)}
.cover-r{position:relative;margin:0 12px 12px 0}
.cover-r::after{content:"";position:absolute;inset:12px -12px -12px 12px;border:1.5px solid var(--ink);z-index:0}
.cover-r img{position:relative;z-index:1;display:block;width:100%;height:100%;object-fit:cover;object-position:50% 40%;border:1.5px solid var(--ink);background:var(--ink)}
.cover.nocover .in{grid-template-columns:1fr;min-height:min(70svh,620px)}
.logos .mono{display:grid;place-items:center;width:clamp(46px,6vw,62px);aspect-ratio:1;border:2px solid var(--ink);font-weight:800;color:var(--ink);font-size:1.1rem;letter-spacing:-.02em}
@media (max-width:780px){.cover .in{grid-template-columns:1fr;min-height:0}.cover-r{aspect-ratio:4/5;max-height:70svh}.cover-l>.title{margin:20px 0}}
/* sticky section nav */
nav.sections{position:sticky;top:env(safe-area-inset-top,0px);z-index:5;background:color-mix(in srgb,var(--paper) 94%,transparent);backdrop-filter:blur(6px);border-block:1px solid var(--rule)}
nav.sections .in{display:flex;gap:2px 22px;overflow-x:auto;white-space:nowrap;padding-block:12px;font-size:var(--fs-sm);font-weight:600}
nav.sections a{text-decoration:none;color:var(--soft);padding-block:2px;border-bottom:2px solid transparent} nav.sections a:hover{color:var(--ink)}
nav.sections a[aria-current="true"]{color:var(--ink);border-bottom-color:var(--bn)}
@media (max-width:1100px){nav.sections .in{-webkit-mask-image:linear-gradient(90deg,#000 85%,transparent);mask-image:linear-gradient(90deg,#000 85%,transparent);padding-right:48px}}
/* stat tiles */
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media (max-width:860px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}} @media (max-width:520px){.stats{grid-template-columns:1fr}}
.stat{background:var(--card);border:1px solid var(--rule);padding:20px;display:grid;gap:6px;align-content:start;min-width:0}
.stat b{font-size:clamp(2.3rem,4.4vw,2.9rem);font-weight:800;line-height:1;letter-spacing:-.03em;color:var(--ink)}
.stat.bad b{color:var(--bn-t)}
.stat .label{margin-bottom:4px}
.stat h3{font-size:1.0625rem}
.stat p{font-size:var(--fs-md);color:var(--soft)}
.moves{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;counter-reset:m}
@media (max-width:860px){.moves{grid-template-columns:1fr}}
.move{display:grid;grid-template-columns:auto 1fr;gap:14px;background:var(--ink);color:#fff;padding:18px}
.move .no{font-size:2rem;font-weight:800;line-height:1;color:color-mix(in srgb,var(--bn) 55%,#fff)}
.move .t{color:#fff;display:block;margin-bottom:4px;font-size:1.0625rem;font-weight:700} .move p strong{color:#fff} .move p{font-size:var(--fs-md);color:#DCE3F2}
/* cost strip under the summary */
.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
@media (max-width:760px){.compare{grid-template-columns:1fr}}
.cmp{background:var(--card);border:1px solid var(--rule);padding:20px;display:grid;gap:6px;align-content:start}
.cmp b{font-size:clamp(2.2rem,4.4vw,2.9rem);font-weight:800;letter-spacing:-.03em;line-height:1;color:var(--soft)}
.cmp.us b{color:var(--ink)} .cmp p{font-size:var(--fs-md);color:var(--soft)}
.lede{font-size:clamp(1.08rem,1.8vw,1.25rem);line-height:1.6;max-width:64ch;color:var(--text)}
.ledger{list-style:none;margin:0;padding:0;border-top:1px solid var(--rule)}
.ledger li{display:grid;grid-template-columns:minmax(120px,190px) 1fr;gap:8px 28px;align-items:start;padding:20px 0;border-bottom:1px solid var(--rule)}
.ledger .fig{font-size:clamp(1.7rem,3.2vw,2.3rem);font-weight:800;letter-spacing:-.03em;line-height:1;color:var(--ink);white-space:nowrap}
.ledger p{max-width:62ch;font-size:1.0625rem;padding-top:.3rem}
@media (max-width:560px){.ledger li{grid-template-columns:1fr}}
.costnote{max-width:64ch;color:var(--soft)} .costnote a{font-weight:600;color:var(--ink)}
.coststrip{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;border:1px solid var(--rule);background:var(--card);padding:14px 18px;font-size:var(--fs-md)}
.coststrip b{font-size:1.4rem;font-weight:800;color:var(--ink)} .coststrip a{margin-left:auto;font-weight:600;color:var(--ink)}
/* scorecard */
.scorecard-wrap{overflow-x:auto;background:var(--card);border:2px solid var(--ink)}
table.scorecard{min-width:0}
@media (max-width:560px){.scorecard th,.scorecard td,.scorecard th:first-child,.scorecard thead th:first-child{padding:9px 4px;white-space:normal;word-break:normal}.scorecard tbody th{width:28%}.scorecard tr>:last-child{display:none}.scorecard td small{font-size:.66rem}.scorecard th:first-child{font-size:var(--fs-sm);white-space:normal}.scorecard thead th{font-size:.62rem;letter-spacing:.04em}.sc-mark{min-width:0;padding:5px 6px;font-size:var(--fs-sm)}.sc-total{font-size:var(--fs-lg)}.scorecard .par-row th span{display:none}}
.scorecard th,.scorecard td{border-right:1px solid var(--rule);text-align:center;padding:12px 10px;vertical-align:middle}
.scorecard th:first-child{text-align:left;font-size:var(--fs-md);font-weight:700;color:var(--ink);white-space:nowrap;letter-spacing:-.01em;text-transform:none}
.scorecard thead th{font-size:var(--fs-xs);font-weight:700;letter-spacing:.08em;background:var(--ink);color:#fff;border-color:#3E5A9A}
.scorecard thead th:first-child{font-size:var(--fs-xs);color:#fff;text-transform:uppercase;letter-spacing:.08em}
.scorecard .par-row th,.scorecard .par-row td{background:#EEF1F8;font-weight:700;color:var(--ink);text-transform:none;letter-spacing:0;font-size:var(--fs-md)}
.scorecard thead .par-row th:first-child{color:var(--ink);text-transform:none;letter-spacing:0;font-size:var(--fs-md);font-weight:700} .scorecard .par-row th span{font-weight:500;font-size:var(--fs-xs);color:var(--soft)}
.scorecard td small{display:block;font-size:var(--fs-xs);color:var(--soft);margin-top:5px}
.sc-mark{display:inline-block;min-width:3.4em;padding:6px 8px;font-weight:700;font-size:var(--fs-md);border:2px solid transparent;border-radius:3px}
.sc-mark{border-radius:4px}
.sc-mark.birdie{background:#DCE3F2;color:var(--ink)}
.sc-mark.eagle{background:var(--ink);color:#fff}
.sc-mark.bogey{background:#E8DCC8;color:var(--down-t);box-shadow:inset 0 0 0 1px var(--down2)}
.sc-mark.dbogey{background:var(--down2);color:#fff}
.sc-empty{color:var(--soft);font-size:var(--fs-sm)}
tr.is-client .sc-empty{color:var(--bn-t);font-weight:700}
.sc-total{font-size:1.5rem;font-weight:800;color:var(--ink)}
.sc-legend{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:var(--fs-sm);color:var(--soft);max-width:none}
.sc-legend .sc-mark{min-width:1.6em;padding:2px 4px;margin-right:6px;vertical-align:middle;border:0}
tr.is-client td,tr.is-client th{background:var(--bn-tint)} tr.is-client th:first-child{color:var(--bn-t);box-shadow:inset 4px 0 0 var(--bn)}
/* tables */
.tablewrap{overflow-x:auto;border:1px solid var(--rule);background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:var(--fs-md)}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--rule);vertical-align:top}
th{font-size:var(--fs-xs);font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--soft);white-space:nowrap}
tbody tr:last-child td{border-bottom:0}
td.num{font-weight:700;white-space:nowrap} td.hookcell{font-weight:600;color:var(--ink);min-width:200px}
/* charts */
.legend{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:var(--fs-sm);font-weight:500;color:var(--soft)} .legend i{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:7px;vertical-align:-1px}
.chartgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:16px}
.chartgrid.two{grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))}
figure{margin:0;display:grid;gap:10px;min-width:0;background:var(--card);border:1px solid var(--rule);padding:16px}
figcaption{font-size:var(--fs-xs);font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text)}
svg.chart{width:100%;height:auto;display:block}
.only-narrow{display:none} @media (max-width:600px){.only-wide{display:none}.only-narrow{display:block}}
svg text{font-family:var(--sans)}
svg .lbl{font-size:14px;font-weight:500;fill:var(--text)} svg .lbl.me,svg .val.me{font-weight:800;fill:var(--bn-t)} svg .tag{font-size:12px;font-weight:500;fill:var(--soft)}
svg .val{font-size:13px;font-weight:700;fill:var(--text)} svg .val.sm{font-size:12px} svg .field-t{fill:var(--blue)}
svg .tick{font-size:12px;font-weight:500;fill:var(--soft)}
svg .grid{stroke:var(--rule);stroke-width:1} svg .axis{stroke:var(--text);stroke-width:1.2} svg .link{stroke:var(--soft);stroke-width:2}
svg .up{fill:var(--ink)} svg .down{fill:var(--down)} svg .client{fill:var(--bn)} svg .partial{fill:url(#hatch)} svg .ref{stroke:var(--ink);stroke-width:1.5;stroke-dasharray:5 4;fill:none} svg .ref-t{font-size:12px;font-weight:700;fill:var(--ink)} svg .sub{font-size:10px;font-weight:500;fill:var(--soft)} svg .field{fill:var(--blue)} svg .ring{stroke:var(--card);stroke-width:2}
svg .pill-up{fill:#EEF1F8;stroke:var(--ink)} svg .pill-down{fill:#EFE7DA;stroke:var(--down2)} svg .pill-t{font-size:12px;font-weight:700;fill:var(--text)}
svg g:hover rect{opacity:.85}
/* platform switch: one segmented control, clearly a control */
.switch{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}
.seg{display:inline-flex;flex-wrap:wrap;border:2px solid var(--ink);background:var(--card);max-width:100%}
.seg button{font:600 var(--fs-md)/1 var(--sans);padding:12px 18px;border:0;border-right:1px solid var(--rule);background:transparent;color:var(--ink);cursor:pointer;white-space:nowrap}
.seg button:last-child{border-right:0}
.seg button:hover{background:#EEF1F8}
.seg button[aria-selected="true"]{background:var(--ink);color:#fff}
.tabpanel{display:grid;gap:16px}
.panelnote{font-size:var(--fs-md);color:var(--soft)}
/* folded detail */
details{border-top:1px solid var(--rule);border-bottom:1px solid var(--rule)}
details[open]{padding-bottom:16px} details>div,details>.tablewrap{margin-top:6px}
summary{cursor:pointer;padding:14px 0;font-weight:600;font-size:var(--fs-md);color:var(--ink);list-style:none;display:block}
summary::-webkit-details-marker{display:none}
summary::before{content:"+";display:inline-block;text-align:center;width:22px;height:22px;line-height:19px;border:1.5px solid var(--ink);font-weight:700;margin-right:10px;vertical-align:-1px}
details[open] summary::before{content:"–"}
/* vs field quality numbers */
.qual{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.qual div{background:var(--card);border:1px solid var(--rule);padding:14px 16px}
.qual b{display:block;font-size:1.5rem;font-weight:800;color:var(--ink)} .qual b small{font-size:var(--fs-md);font-weight:600;color:var(--soft)}
@media (max-width:600px){.qual{grid-template-columns:1fr}}
/* hooks */
.hooks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px}
.hook{display:grid;gap:10px;align-content:start;background:var(--card);border:1px solid var(--rule);padding:18px;min-width:0}
.hook.mine .hook-top .brand{color:var(--bn-t)}
.hook-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:var(--fs-sm);font-weight:600;color:var(--soft)}
.hook-top .brand{color:var(--ink);font-weight:800;font-size:var(--fs-md)}
.hook-x{display:flex;align-items:baseline;gap:8px} .hook-x strong{font-size:2.2rem;font-weight:800;letter-spacing:-.03em;line-height:1} .hook-x span{font-size:var(--fs-sm);color:var(--soft)}
blockquote{margin:0;font-size:1.0625rem;font-weight:600;line-height:1.35;color:var(--text);overflow-wrap:anywhere}
.hook p.small{color:var(--soft)}
.meta{font-size:var(--fs-sm);color:var(--soft)}
/* thumbnails + ad cards */
.hook .thumb,.pcard .thumb{display:block;aspect-ratio:1/1;overflow:hidden;background:var(--paper2);margin:-18px -18px 4px}
.hook .thumb img,.pcard .thumb img{width:100%;height:100%;object-fit:cover;display:block}
.pgrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
.pgrid.small{grid-template-columns:repeat(auto-fill,minmax(150px,1fr));margin-top:6px;gap:10px}
@media (max-width:600px){.hook{grid-template-columns:96px minmax(0,1fr);column-gap:14px;padding:12px}.hook>*{grid-column:2}.hook .thumb{grid-column:1;grid-row:1/span 5;margin:0;aspect-ratio:9/16;align-self:start}.hook-x strong{font-size:1.7rem}blockquote{font-size:1rem}}
@media (max-width:520px){.pgrid.small{grid-template-columns:repeat(2,minmax(0,1fr))}.pgrid.small .p-meta span:last-child,.pgrid.small .meta{display:none}}
.pbrand{margin-top:18px;display:flex;align-items:baseline;gap:8px} .pbrand span{font-size:var(--fs-sm);font-weight:600;color:var(--soft)}
@media (max-width:860px){.pgrid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.pcard{display:grid;gap:6px;align-content:start;background:var(--card);border:1px solid var(--rule);padding:18px;min-width:0}
.pcard.mine .p-meta .brand{color:var(--bn-t)}
.p-meta{display:flex;justify-content:space-between;gap:8px;font-size:var(--fs-xs);font-weight:600;color:var(--soft)} .p-meta .brand{color:var(--ink);font-weight:800}
.days{display:flex;align-items:baseline;gap:6px} .days strong{font-size:1.9rem;font-weight:800;letter-spacing:-.03em;line-height:1} .days span{font-size:var(--fs-sm);color:var(--soft)}
.pcard.mine .days strong{color:var(--bn-t)}
.ptitle{font-weight:600;font-size:var(--fs-md);line-height:1.3;color:var(--text)}
.pgrid.small .pcard{padding:12px} .pgrid.small .thumb{margin:-12px -12px 4px} .pgrid.small .days strong{font-size:1.4rem} .pgrid.small .ptitle{font-size:var(--fs-sm)}
.pnotes{margin:0;padding-left:20px;display:grid;gap:8px;max-width:70ch}
/* platforms */
.plats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:14px}
.plat{background:var(--card);border:1px solid var(--rule);padding:18px;display:grid;gap:14px;align-content:start;min-width:0;container-type:inline-size}
.cadence{display:flex;align-items:end;gap:10px}
.cadence span{display:grid;gap:4px;white-space:nowrap;font-size:clamp(1rem,9.4cqi,1.6rem);font-weight:800;letter-spacing:-.02em;line-height:1}
.cadence small{font-size:var(--fs-xs);font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--soft)}
.cadence .now{color:var(--bn-t)} .cadence .tgt{color:var(--ink)} .cadence .arrow{font-size:1.3rem;color:var(--soft);padding-bottom:2px}
.plat dl{margin:0;display:grid;gap:10px} .plat dl div{display:grid;gap:2px}
.plat dt{font-size:var(--fs-xs);font-weight:700;text-transform:uppercase;letter-spacing:.09em;color:var(--soft)} .plat dd{margin:0;font-size:var(--fs-md)}
.plat dl div.avoid{border-left:3px solid var(--down2);padding-left:10px} .plat dl div.avoid dd{color:var(--down-t);font-weight:600}
/* plan */
.timeline{display:grid;grid-template-columns:4fr 5fr 4fr;gap:6px}
.phase{padding:18px;display:grid;gap:6px;align-content:start;background:var(--card);border:1px solid var(--rule);min-width:0}

.phase p.small{color:var(--soft)}
@media (max-width:700px){.timeline{grid-template-columns:1fr}}
/* cost */
.cost{display:grid;grid-template-columns:1fr;gap:20px 36px;align-items:center;background:var(--ink);color:#fff;padding:28px}
.cost .big{display:grid;gap:4px} .cost .big b{font-size:clamp(3.4rem,8vw,5rem);font-weight:800;line-height:.9;letter-spacing:-.04em}
.cost .big span{font-size:var(--fs-xs);font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#C9D3EA}
.cost ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.cost li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 14px;border-bottom:1px solid rgba(255,255,255,.18);padding-bottom:9px}
.cost li:last-child{border:0;padding:0} .cost li span{font-weight:600} .cost li em{font-style:normal;font-weight:800;text-align:right}
.cost li small{grid-column:1/-1;font-size:var(--fs-sm);color:#C9D3EA}
.cost .foot{grid-column:1/-1;font-size:var(--fs-md);color:#DCE3F2;max-width:none}
@media (max-width:640px){.cost{grid-template-columns:1fr}}
.method ul{margin:0;padding-left:20px;display:grid;gap:8px;max-width:75ch;font-size:var(--fs-md)}
footer{border-top:1px solid var(--rule);padding-block:20px 40px;font-size:var(--fs-sm);color:var(--soft)}
</style>

<section class="cover${hasCover ? "" : " nocover"}" aria-label="Cover"><div class="in">
  <div class="cover-l">${topo()}
    <span></span>
    <div class="title"><h1>${esc(client)}<span>Social Media Audit</span></h1>
      <div class="facts"><span><b>${totalPosts.toLocaleString()}</b> videos</span><span><b>${footStr}</b> of footage</span><span><b>${nBrands}</b> brands</span><span><b>${months}</b> months</span></div>
      </div>
    <div class="logos">${logoFile ? `<img class="bn" src="${logoFile}" alt="${esc(client)}"><span class="div" aria-hidden="true"></span>` : ""}
      <div class="by">${by.initials ? `<span class="mono" aria-hidden="true">${esc(by.initials)}</span>` : ""}<span>Prepared by<b>${esc(by.name ?? "")}</b><em class="ls">${by.org ? esc(by.org) + " · " : ""}${new Date(A.generated_at).toLocaleString("en-US", { month: "long", year: "numeric" })}</em></span></div></div>
  </div>
  ${hasCover ? `<figure class="cover-r" style="padding:0;background:none;border:0"><img src="cover.jpg" alt="${esc(R_.cover_alt ?? "")}"></figure>` : ""}
</div></section>

<nav class="sections" aria-label="Sections"><div class="in"><a href="#summary">Summary</a><a href="#scorecard">Scorecard</a><a href="#scoreboard">Posting</a><a href="#wins">What wins</a><a href="#versus">${esc(SHORT_NAME[client] ?? client)} vs field</a><a href="#hooks">Top videos</a>${existsSync(join(DATA, "ads.json")) ? `<a href="#paid">Paid ads</a>` : ""}<a href="#platforms">Platforms</a><a href="#plan">90-day plan</a><a href="#cost">Cost</a></div></nav>

<section class="band" id="summary"><div class="in">
  ${head("", "", esc(N.summary?.title ?? "What I found"))}
  <p class="lede">${md(N.summary?.intro ?? N.headline)}</p>
  <ol class="ledger">${(N.summary?.items ?? []).map((x: any) => `<li><span class="fig">${esc(x.n)}</span><p>${md(x.t)}</p></li>`).join("")}</ol>
  <h3>${esc(N.summary?.moves_title ?? "Where I'd start")}</h3>
  <div class="moves">${(N.summary?.moves ?? N.moves ?? []).map((m: any, i: number) => `<div class="move"><span class="no">${i + 1}</span><div><span class="t">${esc(m.title)}</span><p>${md(m.body)}</p></div></div>`).join("")}</div>
  ${N.summary?.cost_line ? `<p class="costnote">${md(N.summary.cost_line.replace("{total}", totalStr).replace("{opus}", String(Math.round(opusUsd))))}</p>` : ""}
</div></section>

<section class="band alt" id="scorecard"><div class="in">
  ${head("02", "Scorecard", "How each brand scores")}
  ${take("scorecard")}
  ${scorecard(A)}
</div></section>

<section class="band" id="scoreboard"><div class="in">
  ${head("03", "Posting", "How often each brand posts, and what it gets")}
  ${take("scoreboard")}
  ${sbHtml}
  <details><summary>Every number: followers, engagement, length, YouTube long-form</summary>${sbTables}<p class="small muted" style="margin-top:10px">YouTube long-form is shown here but left out of the lessons: long-form views are often driven by paid promotion.</p></details>
</div></section>

<section class="band alt" id="wins"><div class="in">
  ${head("04", "What wins", "Which kinds of videos do best")}
  ${take("wins")}
  <div class="switch"><span class="label">Platform</span><div class="seg" role="tablist" aria-label="Platform">${tabs}</div></div>
  <div class="legend"><span><i style="background:var(--ink);border-radius:2px"></i>Beats a typical post</span><span><i style="background:var(--down);border-radius:2px"></i>Falls short</span><span>1× = the brand's usual views</span></div>
  ${winsHtml}
</div></section>

<section class="band" id="versus"><div class="in">
  ${head("05", `${esc(client)} vs. the field`, esc(N.versus_title ?? `Where ${client}'s mix differs`))}
  ${take("versus")}
  <div class="legend"><span><i style="background:var(--bn)"></i>${esc(client)}'s share of ${esc(gapUnit)} (${esc(SURFACE[gapSurface] ?? gapSurface)})</span><span><i style="background:var(--blue)"></i>Competitors' share</span><span>▲▼ how that choice performs</span></div>
  <figure><div class="only-wide">${gapChart(gapRows, client, 1000, gapUnit)}</div><div class="only-narrow">${gapChart(gapRows, client, 380, gapUnit)}</div></figure>
  ${Object.keys(sc).length ? `<p class="small muted">Average scores out of 10, ${esc(client)} vs competitors: ${Object.keys(sc).filter((k) => sc[k].client != null).map((k) => `${esc(KEYNAME[k].toLowerCase())} <b>${sc[k].client}</b> vs ${sc[k].field}`).join(", ")}.</p>` : ""}
  <figure><figcaption>${esc(client)} posts per month vs the average competitor, all platforms</figcaption><div class="only-wide">${monthBars(A.seasonality, client, Object.keys(A.brands).length - 1, A.window)}</div><div class="only-narrow">${monthBars(A.seasonality, client, Object.keys(A.brands).length - 1, A.window, 380)}</div><p class="small muted">Hatched bars are partial months at the edges of the window.</p></figure>
</div></section>

<section class="band alt" id="hooks"><div class="in">
  ${head("06", "Top videos", "Videos worth copying")}
  ${take("hooks")}
  <div class="hooks">${hooksShown}</div>
  ${hooksMore ? `<details><summary>${hooksAll.length - 6} more</summary><div class="hooks">${hooksMore}</div></details>` : ""}
</div></section>

${AD ? `<section class="band" id="paid"><div class="in">
  ${head("07", "Paid ads · Meta", esc(NA.title ?? "Paid ads"))}
  <p class="small muted">${AD.totals.ads} live ${esc(AD.country ?? "US")} ads on Facebook and Instagram (${AD.totals.creatives} unique creatives) from the Meta Ad Library, pulled ${esc(String(AD.generated_at).slice(0, 10))}. An ad that keeps running is almost always one that works.</p>
  ${adsHtml}
</div></section>` : ""}

<section class="band alt" id="platforms"><div class="in">
  ${head("08", "Platform playbooks", "What to do on each platform")}
  ${take("platforms")}
  <div class="plats">${platformsHtml}</div>
</div></section>

<section class="band" id="plan"><div class="in">
  ${head("09", "90-day plan", esc(N.plan?.title ?? "The next 90 days"))}
  ${take("plan")}
  <div class="timeline">${phases}</div>
  <h3>Week 1</h3>
  <div class="tablewrap"><table><thead><tr><th>Week</th><th>Platform</th><th>Hook line</th><th>The video</th></tr></thead><tbody>${ideasAll.filter((x: any) => x.week === "1").map(ideaRow).join("")}</tbody></table></div>
  <details><summary>All ${ideasAll.length} video ideas, week by week</summary><div class="tablewrap"><table><thead><tr><th>Week</th><th>Platform</th><th>Hook line</th><th>The video</th></tr></thead><tbody>${ideasAll.map(ideaRow).join("")}</tbody></table></div></details>
</div></section>

<section class="band alt" id="cost"><div class="in">
  ${head("10", "Cost", "What this cost to run")}
  <div class="compare">
    <div class="cmp us"><span class="label">This audit</span><b>${totalStr}</b><p>${totalPosts.toLocaleString()} videos, ${footStr} of footage, collected and labeled</p></div>
    <div class="cmp"><span class="label">Same labeling on Claude Opus 5.5</span><b>~$${Math.round(opusUsd)}</b><p>About $${Math.round(opusUsd / 2)} with batch pricing. ${labeled.toLocaleString()} videos and ads at list price</p></div>
  </div>
  <div class="cost">
    <ul>${costRows.map(([a, b, c]) => `<li><span>${esc(a)}</span><em>${esc(b)}</em><small>${esc(c)}</small></li>`).join("")}</ul>
    <p class="foot">This covers data collection and per-video labeling, not the time spent on analysis and recommendations. Every video was downloaded, transcribed and scored. Prices are list prices; work that fit inside Cloudflare's free daily allowance cost even less. Re-running it monthly costs about the same.</p></div>
</div></section>

<section class="band method" id="method"><div class="in">
  ${head("11", "Method", "How this was measured")}
  <div><details><summary>Method notes and caveats</summary><ul>${(N.method_notes ?? []).map((t: string) => `<li>${md(t)}</li>`).join("")}</ul></details>
  <details style="border-top:0"><summary>Coverage: videos per brand and platform</summary><div class="tablewrap"><table><thead><tr><th>Brand</th><th>Platform</th><th>Videos</th><th>Scored</th></tr></thead><tbody>${coverage}</tbody></table></div></details></div>
</div></section>
<footer><div class="in">${byLine ? `Prepared by ${esc(byLine)}. ` : ""}Public data only: metrics are what each platform showed publicly on ${esc(A.generated_at.slice(0, 10))}. Not affiliated with or endorsed by ${esc(client)} or any brand named here; logos belong to their owners.</div></footer>
<script>
document.querySelectorAll('details').forEach(function(d){d.addEventListener('toggle',function(){if(d.open)d.querySelectorAll('img[loading=lazy]').forEach(function(i){i.loading='eager';});});});
(function(){var links=[].slice.call(document.querySelectorAll('nav.sections a'));if(!('IntersectionObserver' in window)||!links.length)return;
  var byId={};links.forEach(function(a){byId[a.getAttribute('href').slice(1)]=a;});
  var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting&&byId[e.target.id]){links.forEach(function(a){a.removeAttribute('aria-current');});var a=byId[e.target.id];a.setAttribute('aria-current','true');var n=a.parentNode;n.scrollLeft=a.offsetLeft-n.clientWidth/2+a.clientWidth/2;}});},{rootMargin:'-45% 0px -50% 0px'});
  Object.keys(byId).forEach(function(id){var el=document.getElementById(id);if(el)io.observe(el);});})();
document.querySelectorAll('.seg button').forEach(function(b){b.addEventListener('click',function(){
  document.querySelectorAll('.seg button').forEach(function(x){x.setAttribute('aria-selected', x===b ? 'true' : 'false');});
  document.querySelectorAll('.tabpanel').forEach(function(p){p.hidden = p.id !== b.dataset.panel;});
});});
</script>`;

  mkdirSync(join(ROOT, "report"), { recursive: true });
  writeFileSync(join(ROOT, "report", "index.html"), html);
  log("report", `wrote report/index.html (${(html.length / 1024).toFixed(0)} KB)`);
}
