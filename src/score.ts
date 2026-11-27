// Step 4: label every post with Clef (a decision model) on Cloudflare Workers AI.
// The questions come from config.json (scoring.questions). Clef sees the content, never the performance numbers.
import { readFileSync, existsSync } from "node:fs";
import { db, log, now, config, pool, retry, BudgetError, QUESTIONS } from "./lib.ts";
import { clef } from "./clients.ts";

// Clef wants only {type, instructions, criteria?}; config may carry display labels alongside.
const ASK = Object.fromEntries(Object.entries(QUESTIONS).map(([k, q]: [string, any]) => [k, {
  type: q.type, instructions: q.instructions,
  ...(q.criteria ? { criteria: Array.isArray(q.criteria) ? q.criteria : Object.fromEntries(Object.entries(q.criteria).map(([v, c]: [string, any]) => [v, typeof c === "string" ? c : c.desc])) } : {}),
}]));

function state(p: any) {
  return {
    platform: p.platform, format: p.kind === "photo" ? "photo slideshow" : p.kind, duration_seconds: p.duration_s,
    caption: (p.caption ?? "").slice(0, 1200),
    on_screen_text_first_3s: p.hook_ocr || "(none detected)",
    spoken_first_3s: p.hook_transcript || "(no speech)",
    transcript: p.speech ? (p.transcript ?? "").slice(0, 3000) : "(no meaningful speech; music or silence)",
    cuts_per_second: p.cuts_per_s == null ? null : Number(p.cuts_per_s.toFixed(2)),
    person_on_camera_first_frame: !!p.face_first_frame,
  };
}

let imageMode: "dataurl" | "base64" | "none" = "dataurl";
function images(p: any) {
  if (imageMode === "none") return undefined;
  const frames: string[] = JSON.parse(p.keyframes_json ?? "[]").filter((f: string) => existsSync(f)).slice(0, 3);
  if (!frames.length) return undefined;
  return frames.map((f) => {
    const b = readFileSync(f).toString("base64");
    return imageMode === "dataurl" ? `data:image/jpeg;base64,${b}` : b;
  });
}

async function scoreOne(p: any): Promise<any> {
  try {
    return await clef({ state: state(p), questions: ASK, images: images(p) });
  } catch (e) {
    // Find the accepted image encoding once, then fall back to text-only.
    if (/image/i.test(String(e)) && imageMode === "dataurl") { imageMode = "base64"; log("score", "retrying images as plain base64"); return scoreOne(p); }
    if (/image/i.test(String(e)) && imageMode === "base64") { imageMode = "none"; log("score", "images rejected; scoring text-only", "warn"); return scoreOne(p); }
    throw e;
  }
}

export async function score(argv: string[]) {
  // --redo: forget earlier answers (after changing the questions) and score everything again.
  if (argv.includes("--redo")) { db().exec("DELETE FROM scores"); log("score", "cleared earlier scores (--redo)"); }
  const args = argv.filter((a) => !a.startsWith("--"));
  const only = args[0];
  const limit = args[1] ? Number(args[1]) : 1e9;
  const todo = (db().prepare(`SELECT p.*, m.transcript, m.hook_transcript, m.speech, m.cuts_per_s, m.hook_ocr, m.face_first_frame, m.keyframes_json
    FROM posts p JOIN media m ON m.post_id=p.id LEFT JOIN scores s ON s.post_id=p.id
    WHERE m.status='done' AND (s.post_id IS NULL OR s.error IS NOT NULL) ${only && only !== "all" ? "AND p.brand=?" : ""}`)
    .all(...(only && only !== "all" ? [only] : [])) as any[]).slice(0, limit);
  log("score", `${todo.length} posts to score with ${config.scoring.model}`);
  const save = db().prepare(`INSERT INTO scores (post_id, model, answers_json, input_tokens, error, done_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(post_id) DO UPDATE SET model=excluded.model, answers_json=excluded.answers_json, input_tokens=excluded.input_tokens, error=excluded.error, done_at=excluded.done_at`);
  let n = 0, stop: Error | null = null;
  if (todo.length) { // first one alone, so image-format discovery happens once
    const first = todo.shift();
    const r = await retry(() => scoreOne(first));
    save.run(first.id, config.scoring.model, JSON.stringify(r.answers), r.usage?.input_tokens ?? null, null, now());
    n++;
  }
  await pool(todo, config.scoring.concurrency ?? 6, async (p) => {
    if (stop) return;
    try {
      const r = await retry(() => scoreOne(p));
      save.run(p.id, config.scoring.model, JSON.stringify(r.answers), r.usage?.input_tokens ?? null, null, now());
    } catch (e: any) {
      if (e instanceof BudgetError || /allowance is used up/.test(e?.message)) { stop = e; return; }
      save.run(p.id, config.scoring.model, null, null, String(e).slice(0, 300), now());
      log("score", `${p.id} ERROR ${String(e).slice(0, 200)}`, "warn");
    }
    if (++n % 100 === 0) log("score", `${n} scored`);
  });
  const s = db().prepare(`SELECT COUNT(*) n, SUM(error IS NOT NULL) errors, SUM(input_tokens) tokens FROM scores`).get();
  log("score", `scores: ${JSON.stringify(s)}; image mode: ${imageMode}`);
  if (stop) throw stop;
}
