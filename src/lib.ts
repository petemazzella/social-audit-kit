// Shared helpers. Every audit lives in audits/<slug>/ (config.json, data/, media/, report/).
// The slug comes from process.env.AUDIT, which main.ts sets from the command line.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const IS_WIN = process.platform === "win32";
export const IS_MAC = process.platform === "darwin";

const slug = process.env.AUDIT;
if (!slug) throw new Error("No audit chosen. Run: npm run audit -- <audit-folder> <step>");
export const SLUG = slug;
export const ROOT = join(KIT, "audits", slug);
if (!existsSync(join(ROOT, "config.json"))) throw new Error(`audits/${slug}/config.json not found`);
export const DATA = join(ROOT, "data");
export const MEDIA = join(ROOT, "media");
mkdirSync(DATA, { recursive: true });
mkdirSync(MEDIA, { recursive: true });

export type Platform = "instagram" | "tiktok" | "youtube";
export interface Brand {
  slug: string; name: string; short_name?: string; client?: boolean; domain?: string; domain_shared?: boolean;
  handles: Record<Platform, string>; filter?: string; meta_pages?: { id: string; filter?: string }[];
}
export const config = JSON.parse(readFileSync(join(ROOT, "config.json"), "utf8"));
export const kit = existsSync(join(KIT, "kit.json")) ? JSON.parse(readFileSync(join(KIT, "kit.json"), "utf8")) : {};

// Windows: tools installed with winget land in WinGet\Links, which an app opened before the install may not have on PATH.
if (IS_WIN) {
  const extra = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"),
    process.env.ProgramFiles && join(process.env.ProgramFiles, "nodejs"),
  ].filter(Boolean) as string[];
  process.env.PATH = [...extra, process.env.PATH ?? ""].join(delimiter);
}

let _db: DatabaseSync | null = null;
export function db(): DatabaseSync {
  if (_db) return _db;
  _db = new DatabaseSync(join(DATA, "audit.db"));
  _db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=15000;
    CREATE TABLE IF NOT EXISTS accounts (
      brand TEXT, platform TEXT, handle TEXT, followers INTEGER, verified_at TEXT, note TEXT,
      PRIMARY KEY (brand, platform));
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,            -- platform:native_id
      brand TEXT, platform TEXT, kind TEXT, -- kind: reel|tiktok|short|long|photo
      url TEXT, posted_at TEXT, duration_s REAL, caption TEXT,
      views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER,
      video_url TEXT, raw_json TEXT, collected_at TEXT);
    CREATE TABLE IF NOT EXISTS media (
      post_id TEXT PRIMARY KEY, status TEXT, error TEXT,
      transcript TEXT, hook_transcript TEXT, speech INTEGER,
      cuts INTEGER, cuts_per_s REAL, first_cut_s REAL,
      hook_ocr TEXT, face_first_frame INTEGER, keyframes_json TEXT, done_at TEXT);
    CREATE TABLE IF NOT EXISTS scores (
      post_id TEXT PRIMARY KEY, model TEXT, answers_json TEXT, input_tokens INTEGER, error TEXT, done_at TEXT);
    CREATE TABLE IF NOT EXISTS spend (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, provider TEXT, units REAL, unit TEXT, usd REAL, detail TEXT);
    CREATE TABLE IF NOT EXISTS log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, step TEXT, level TEXT, msg TEXT);
  `);
  return _db;
}

export const now = () => new Date().toISOString();

export function log(step: string, msg: string, level = "info") {
  console.log(`[${step}] ${msg}`);
  db().prepare("INSERT INTO log (at, step, level, msg) VALUES (?,?,?,?)").run(now(), step, level, msg);
}

export function recordSpend(provider: string, units: number, unit: string, usd: number, detail = "") {
  db().prepare("INSERT INTO spend (at, provider, units, unit, usd, detail) VALUES (?,?,?,?,?,?)")
    .run(now(), provider, units, unit, usd, detail);
}

// ScrapeCreators credits are prepaid; this is the list price of the smallest pack, used to show cost in dollars.
export const SC_USD_PER_CREDIT = 47 / 25000;

export function spendTotals() {
  const r = db().prepare(
    `SELECT COALESCE(SUM(usd),0) usd,
            COALESCE(SUM(CASE WHEN provider='scrapecreators' THEN units END),0) credits FROM spend`).get() as any;
  return { usd: Number(r.usd), credits: Number(r.credits) };
}

export class BudgetError extends Error {}
export function checkBudget(extraUsd = 0, extraCredits = 0) {
  const t = spendTotals();
  const usd = t.usd + t.credits * SC_USD_PER_CREDIT;
  if (usd + extraUsd > config.budget.usd_cap)
    throw new BudgetError(`Budget cap reached: about $${usd.toFixed(2)} spent, cap $${config.budget.usd_cap}. Raise budget.usd_cap in config.json to continue.`);
  if (t.credits + extraCredits > config.budget.scrapecreators_credit_cap)
    throw new BudgetError(`ScrapeCreators credit cap reached: ${t.credits} used, cap ${config.budget.scrapecreators_credit_cap}. Raise budget.scrapecreators_credit_cap in config.json to continue.`);
}

export function brands(): Brand[] {
  // Active brands = config.brands, with any swaps recorded by the handles step.
  const swaps = db().prepare("SELECT msg FROM log WHERE step='swap'").all() as any[];
  let list: Brand[] = [...config.brands];
  for (const s of swaps) {
    const { out, inn } = JSON.parse(s.msg);
    const alt = (config.alternates ?? []).find((a: Brand) => a.slug === inn);
    list = list.map((b) => (b.slug === out ? alt : b));
  }
  return list;
}

const pexec = promisify(execFile);
export async function sh(cmd: string, args: string[], opts: { timeoutMs?: number; cwd?: string } = {}) {
  const { stdout, stderr } = await pexec(cmd, args, {
    maxBuffer: 512 * 1024 * 1024, timeout: opts.timeoutMs ?? 300_000, cwd: opts.cwd, windowsHide: true,
  });
  return { stdout, stderr };
}

export async function retry<T>(fn: () => Promise<T>, tries = 2, waitMs = 3000): Promise<T> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      err = e;
      if (e instanceof BudgetError) throw e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw err;
}

export async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

export function ytUrl(handle: string, tab = "") {
  const base = /^UC[\w-]{20,}$/.test(handle) ? `https://www.youtube.com/channel/${handle}` : `https://www.youtube.com/@${handle}`;
  return tab ? `${base}/${tab}` : base;
}

export function inWindow(iso: string | null) {
  if (!iso) return false;
  const d = iso.slice(0, 10);
  return d >= config.window.from && d <= config.window.to;
}

// Scoring questions live in config.json (scoring.questions), so each audit asks about its own category.
export const QUESTIONS: Record<string, any> = config.scoring.questions;
export const keysOfType = (t: string) => Object.entries(QUESTIONS).filter(([, q]) => q.type === t).map(([k]) => k);
