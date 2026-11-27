// Health check: is everything installed, are the keys in place, do the services answer?
// Run: npm run doctor. Prints a checklist with a plain-English fix for anything missing.
// Key values are never printed: the key checks run inside `infisical run`, and only report found / works.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WIN = process.platform === "win32";
if (WIN && process.env.LOCALAPPDATA) process.env.PATH = [join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"), process.env.PATH].join(delimiter);
const run = (cmd: string, args: string[] = [], opts: any = {}) => spawnSync(cmd, args, { encoding: "utf8", shell: WIN, timeout: 120_000, windowsHide: true, ...opts });
const ok = (label: string, detail = "") => console.log(`  OK    ${label}${detail ? `  (${detail})` : ""}`);
let problems = 0;
const bad = (label: string, fix: string) => { problems++; console.log(`  FIX   ${label}\n        → ${fix}`); };

// ---------- part 2: runs inside `infisical run`, so the keys are in the environment ----------
if (process.argv.includes("--keys")) {
  const need = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "SCRAPECREATORS_API_KEY"];
  for (const k of need) process.env[k] ? ok(`${k} is in Infisical`) : bad(`${k} is not in Infisical`, `Add it in the Infisical website (docs/accounts-and-keys.md, step for ${k.startsWith("SCRAPE") ? "ScrapeCreators" : "Cloudflare"}).`);
  const { CLOUDFLARE_ACCOUNT_ID: acct, CLOUDFLARE_AI_TOKEN: token, SCRAPECREATORS_API_KEY: sc } = process.env;
  if (sc) {
    const r = await fetch("https://api.scrapecreators.com/v1/credit-balance", { headers: { "x-api-key": sc } }).catch(() => null);
    const b: any = r ? await r.json().catch(() => ({})) : {};
    r?.ok ? ok("ScrapeCreators key works", `${b.creditCount ?? "?"} credits left`) : bad("ScrapeCreators key was rejected", "Copy the key again from app.scrapecreators.com and replace it in Infisical.");
  }
  if (acct && token) {
    const ai = (model: string, body: unknown) => fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${model}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const c = await ai("@cf/cloudflare/clef-flash", { model: "clef-flash", state: "Caption: Three putting drills for shorter misses.",
      questions: { useful: { type: "noul", instructions: "Is this video about improving at golf?" } } }).catch((e) => e);
    const cb: any = c?.json ? await c.json().catch(() => ({})) : {};
    if (c?.ok) ok("Cloudflare AI scoring (Clef) works");
    else if (c?.status === 401 || c?.status === 403) bad("Cloudflare rejected the AI token", "Make a new token from the \"Workers AI\" template (docs/accounts-and-keys.md) and replace CLOUDFLARE_AI_TOKEN in Infisical. Also check CLOUDFLARE_ACCOUNT_ID.");
    else bad(`Cloudflare AI scoring answered ${c?.status ?? "nothing"}`, `Details: ${JSON.stringify(cb.errors ?? cb).slice(0, 200)}`);
    // one second of silence, encoded the way the pipeline sends audio
    const dir = mkdtempSync(join(tmpdir(), "doctor-"));
    const mp3 = join(dir, "a.mp3");
    run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "1", "-b:a", "32k", mp3], { shell: false });
    if (existsSync(mp3)) {
      const w = await ai("@cf/openai/whisper-large-v3-turbo", { audio: readFileSync(mp3).toString("base64"), language: "en" }).catch((e) => e);
      w?.ok ? ok("Cloudflare transcription (Whisper) works") : bad(`Cloudflare transcription answered ${w?.status ?? "nothing"}`, "Same fix as the AI token above.");
    }
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(problems ? 1 : 0);
}

// ---------- part 1: tools ----------
console.log("\nChecking this computer…");
const [maj] = process.versions.node.split(".").map(Number);
maj >= 24 ? ok("Node.js", process.versions.node) : bad(`Node.js ${process.versions.node} is too old`, WIN ? "winget install -e --id OpenJS.NodeJS.LTS" : "brew install node");
const tool = (name: string, args: string[], fix: string) => {
  const r = run(name, args);
  r.status === 0 ? ok(name, (r.stdout || r.stderr).split(/\r?\n/)[0].slice(0, 60)) : bad(`${name} is not installed`, fix);
  return r.status === 0;
};
const hasFfmpeg = tool("ffmpeg", ["-version"], WIN ? "winget install -e --id Gyan.FFmpeg   (then restart the Claude app)" : "brew install ffmpeg");
tool("ffprobe", ["-version"], "Comes with ffmpeg; install ffmpeg.");
tool("yt-dlp", ["--version"], WIN ? "winget install -e --id yt-dlp.yt-dlp   (then restart the Claude app)" : "brew install yt-dlp");
const hasInf = tool("infisical", ["--version"], "npm install -g @infisical/cli");
existsSync(join(KIT, "node_modules", "playwright-core")) && existsSync(join(KIT, "node_modules", "wrangler")) ? ok("project packages") : bad("project packages are missing", "npm install");

// on-screen text reader (Windows OCR / Apple Vision)
if (hasFfmpeg && (WIN || process.platform === "darwin")) {
  const dir = mkdtempSync(join(tmpdir(), "doctor-"));
  const img = join(dir, "t.jpg");
  run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=480x270", "-frames:v", "1", img], { shell: false });
  if (WIN) {
    const r = run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(KIT, "src", "vision.ps1"), img], { shell: false });
    let j: any = null; try { j = JSON.parse(r.stdout.trim()); } catch {}
    const e = Array.isArray(j) ? j[0]?.error : j?.error;
    j && !e ? ok("Windows text + face detection") : bad("Windows text + face detection didn't run", `Not required (the AI still sees the frames), but worth fixing. Error: ${(e ?? r.stderr ?? "").slice(0, 200)}`);
  } else {
    const r = run("swiftc", ["--version"], { shell: false });
    r.status === 0 ? ok("Apple Vision text + face detection (swiftc)") : bad("swiftc is missing", "xcode-select --install   (optional: without it, on-screen text is skipped)");
  }
  rmSync(dir, { recursive: true, force: true });
}

// settings
const kit = existsSync(join(KIT, "kit.json")) ? JSON.parse(readFileSync(join(KIT, "kit.json"), "utf8")) : null;
kit?.prepared_by?.name ? ok("kit.json", `prepared by ${kit.prepared_by.name}${kit.prepared_by.org ? `, ${kit.prepared_by.org}` : ""}`) : bad("kit.json has no name for the report byline", "Run /setup, or fill in prepared_by in kit.json.");
existsSync(join(KIT, ".infisical.json")) ? ok("Infisical project linked") : bad("Infisical project not linked", "Run /setup (it writes .infisical.json with your project ID).");

// website login
const who = run("npx", ["wrangler", "whoami"], { cwd: KIT });
/You are logged in/i.test(who.stdout + who.stderr) ? ok("Cloudflare login for publishing") : bad("Not logged in to Cloudflare for publishing", "npx wrangler login   (a browser window opens; click Allow)");

// ---------- part 2 ----------
if (hasInf && existsSync(join(KIT, ".infisical.json"))) {
  console.log("\nChecking keys (values are never shown)…");
  const r = spawnSync("infisical", ["run", "--silent", "--", "node", "--no-warnings", join(KIT, "src", "doctor.ts"), "--keys"], { stdio: "inherit", shell: WIN, cwd: KIT });
  if (r.status !== 0) problems++;
  if (r.status !== 0 && r.status !== 1) console.log("        → Infisical may need you to log in again: infisical login");
}
console.log(problems ? `\n${problems} thing(s) to fix.` : "\nAll set.");
process.exit(problems ? 1 : 0);
