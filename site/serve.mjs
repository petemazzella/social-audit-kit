// Tiny local preview server for site/public (no Python needed). Run: npm run site:preview
// Then open http://127.0.0.1:8765/<audit-folder>/
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PUB = join(dirname(fileURLToPath(import.meta.url)), "public");
const PORT = Number(process.env.PORT ?? 8765);
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".json": "application/json", ".txt": "text/plain" };

createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const ad = url.match(/^\/go\/m\/(\d+)/);
  if (ad) { res.writeHead(302, { location: `https://www.facebook.com/ads/library/?id=${ad[1]}` }); return res.end(); }
  let file = normalize(join(PUB, url));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.endsWith("/")) { res.writeHead(301, { location: url + "/" }); return res.end(); }
    file = join(file, "index.html");
  }
  if (!existsSync(file)) { res.writeHead(404, { "content-type": TYPES[".html"] }); return res.end(existsSync(join(PUB, "404.html")) ? readFileSync(join(PUB, "404.html")) : "Not found"); }
  res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(PORT, "127.0.0.1", () => console.log(`Preview: http://127.0.0.1:${PORT}/  (Ctrl+C to stop)`));
