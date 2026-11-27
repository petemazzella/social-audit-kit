// Builds the audit website from each audit's report/ folder: audits/<slug>/report/ -> site/public/<slug>/.
// Unlisted on purpose: nothing links between audits, the root redirects to kit.json site.home_url (or shows
// "nothing here"), and every response carries X-Robots-Tag: noindex. Run: npm run site:build
import { readdirSync, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, statSync, cpSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = dirname(fileURLToPath(import.meta.url));
const KIT = dirname(SITE);
const AUDITS = join(KIT, "audits");
const PUB = join(SITE, "public");
const kit = existsSync(join(KIT, "kit.json")) ? JSON.parse(readFileSync(join(KIT, "kit.json"), "utf8")) : {};
const ORIGIN = (kit.site?.origin ?? "").replace(/\/$/, ""); // filled in after the first deploy
const by = [kit.prepared_by?.name, kit.prepared_by?.org].filter(Boolean).join(" · ");
const only = process.argv[2]; // optional: build one audit only

rmSync(PUB, { recursive: true, force: true });
mkdirSync(PUB, { recursive: true });

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const built = [];
for (const slug of readdirSync(AUDITS)) {
  const rep = join(AUDITS, slug, "report");
  if (slug.startsWith("_") || (only && slug !== only) || !existsSync(join(rep, "index.html"))) continue;
  const out = join(PUB, slug);
  mkdirSync(out, { recursive: true });
  let html = readFileSync(join(rep, "index.html"), "utf8");
  const title = (html.match(/<title>([^<]*)<\/title>/) ?? [, slug])[1];
  const cut = html.indexOf("</style>") + "</style>".length;
  const desc = by ? `Social media audit prepared by ${by}.` : "Social media audit.";
  // Share image: report/og.jpg (1200x630) if present, else the cover art. Needs an absolute URL, so only with site.origin.
  const ogFile = existsSync(join(rep, "og.jpg")) ? "og.jpg" : existsSync(join(rep, "cover.jpg")) ? "cover.jpg" : null;
  const og = ogFile && ORIGIN
    ? `<meta property="og:image" content="${ORIGIN}/${slug}/${ogFile}"><meta property="og:image:alt" content="${esc(title)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${ORIGIN}/${slug}/${ogFile}">` : "";
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="description" content="${esc(desc)}">
<meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">${ORIGIN ? `<meta property="og:url" content="${ORIGIN}/${slug}/">` : ""}${og}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">`;
  html = head + html.slice(0, cut) + "</head><body>" + html.slice(cut) + "</body></html>";
  writeFileSync(join(out, "index.html"), html);
  for (const f of readdirSync(rep)) {
    if (f === "index.html") continue;
    const src = join(rep, f);
    statSync(src).isDirectory() ? cpSync(src, join(out, f), { recursive: true }) : copyFileSync(src, join(out, f));
  }
  built.push(slug);
}

writeFileSync(join(PUB, "_headers"), `/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Content-Type-Options: nosniff\n`);
// /go/m/<id> sends ad links through the site, so ad blockers don't hide them (they block facebook.com/ads links).
writeFileSync(join(PUB, "_redirects"), `${kit.site?.home_url ? `/ ${kit.site.home_url} 302\n` : ""}/go/m/:id https://www.facebook.com/ads/library/?id=:id 302\n`);
// Link-preview bots may read pages (so shared links unfurl); everyone else, incl. search engines, stays out.
writeFileSync(join(PUB, "robots.txt"), ["Twitterbot", "facebookexternalhit", "LinkedInBot", "Slackbot-LinkExpanding", "Slackbot", "WhatsApp", "TelegramBot", "Discordbot"].map((b) => `User-agent: ${b}\nAllow: /\n`).join("\n") + `\nUser-agent: *\nDisallow: /\n`);
const notFound = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Not found</title>
<style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#FBF7F0;color:#153B84;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px}</style></head>
<body><main><h1 style="margin:0 0 8px">Nothing here</h1><p>This link isn't valid. Check the address you were sent.</p></main></body></html>`;
writeFileSync(join(PUB, "404.html"), notFound);
if (!kit.site?.home_url) writeFileSync(join(PUB, "index.html"), notFound);
const initials = esc(kit.prepared_by?.initials ?? "A").slice(0, 3);
writeFileSync(join(PUB, "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#153B84"/><text x="32" y="42" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${initials.length > 2 ? 20 : 26}" fill="#FBF7F0">${initials}</text></svg>`);
console.log(built.length ? `built: ${built.join(", ")}` : "no reports found (each audit needs audits/<slug>/report/index.html)");
