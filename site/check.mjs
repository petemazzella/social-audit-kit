// Screenshot a report at desktop (1440) and phone (390) widths and measure sideways overflow.
// Uses the browser already on the computer: Microsoft Edge on Windows, Google Chrome on a Mac.
// Run: npm run site:check -- <audit-folder>   (start npm run site:preview first)
// Output: site/shots/<slug>-desktop.png, <slug>-phone.png, plus any console errors and overflow found.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const slug = process.argv[2];
if (!slug) { console.log("Usage: npm run site:check -- <audit-folder>"); process.exit(1); }
const OUT = join(dirname(fileURLToPath(import.meta.url)), "shots");
mkdirSync(OUT, { recursive: true });
const base = `http://127.0.0.1:${process.env.PORT ?? 8765}/${slug}/`;
const channel = process.platform === "win32" ? "msedge" : "chrome";
const browser = await chromium.launch({ channel });
let problems = 0;
for (const [name, w, h] of [["desktop", 1440, 900], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const errs = [];
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(base, { waitUntil: "networkidle" });
  // open every fold so overflow inside folded detail is measured too
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
  await page.waitForTimeout(800);
  const wide = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth, bad = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (el.ownerSVGElement || el.closest(".topo")) continue; // SVG parts are clipped by their own box
      if (r.right > vw + 1 && getComputedStyle(el).position !== "fixed" && !el.closest(".tablewrap,.scorecard-wrap,nav.sections")) bad.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} right=${Math.round(r.right)}`);
    }
    return { scrollWidth: document.documentElement.scrollWidth, vw, bad: bad.slice(0, 8) };
  });
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = false)));
  await page.screenshot({ path: join(OUT, `${slug}-${name}.png`), fullPage: true });
  const over = wide.scrollWidth > wide.vw + 1;
  if (over || wide.bad.length || errs.length) problems++;
  console.log(`${name} (${w}px): ${over ? `OVERFLOW scrollWidth ${wide.scrollWidth} > ${wide.vw}` : "no page overflow"}${wide.bad.length ? `; wide elements: ${wide.bad.join(", ")}` : ""}${errs.length ? `; console errors: ${errs.slice(0, 3).join(" | ")}` : ""}`);
}
await browser.close();
console.log(`screenshots in site/shots/. ${problems ? "Fix the problems above before publishing." : "Looks clean."}`);
