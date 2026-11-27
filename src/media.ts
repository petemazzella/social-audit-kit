// Steps 2–3: download each video, pull visual signals, then transcribe.
// Cuts and keyframes: ffmpeg (free, local). On-screen text + faces: the computer's own OCR (Windows.Media.Ocr
// on Windows, Apple Vision on a Mac; free). Speech: Whisper on Cloudflare Workers AI by default, or local
// mlx-whisper on an Apple Silicon Mac (config.transcribe.provider = "mlx").
// Videos and audio are deleted after processing; keyframes are kept for scoring and report thumbnails.
import { existsSync, mkdirSync, rmSync, createWriteStream, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { db, log, now, config, sh, retry, pool, MEDIA, KIT, IS_WIN, IS_MAC, BudgetError } from "./lib.ts";
import { whisper } from "./clients.ts";

const fileId = (id: string) => id.replace(/[^\w-]/g, "_");
const PROVIDER: "cloudflare" | "mlx" = config.transcribe?.provider ?? "cloudflare";
const AUDIO = PROVIDER === "mlx" ? "audio.wav" : "audio.mp3";
const audioArgs = PROVIDER === "mlx" ? ["-ac", "1", "-ar", "16000"] : ["-ac", "1", "-ar", "16000", "-b:a", "32k"];

// ---------- on-screen text + faces ----------
let visionBroken = false;
async function vision(frames: string[]): Promise<{ text: string; faces: number }[]> {
  if (!frames.length || visionBroken) return [];
  try {
    if (IS_WIN) {
      const { stdout } = await sh("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(KIT, "src", "vision.ps1"), ...frames], { timeoutMs: 120_000 });
      const j = JSON.parse(stdout.trim() || "[]");
      return Array.isArray(j) ? j : [j];
    }
    if (IS_MAC) {
      const bin = join(KIT, ".cache", "vision");
      if (!existsSync(bin)) {
        mkdirSync(join(KIT, ".cache"), { recursive: true });
        await sh("swiftc", ["-O", join(KIT, "src", "vision.swift"), "-o", bin], { timeoutMs: 300_000 });
      }
      return JSON.parse((await sh(bin, frames)).stdout);
    }
    return [];
  } catch (e) {
    // Not fatal: the scoring model still sees the frames themselves. Logged once, then skipped.
    visionBroken = true;
    log("media", `on-screen text detection unavailable, continuing without it: ${String(e).slice(0, 200)}`, "warn");
    return [];
  }
}

async function download(p: any, dir: string): Promise<{ file: string; thumb: string | null }> {
  if (p.platform === "instagram") {
    if (!p.video_url) throw new Error("no video_url");
    const out = join(dir, "video.mp4");
    const res = await fetch(p.video_url);
    if (!res.ok || !res.body) throw new Error(`IG CDN ${res.status} (signed URL may have expired; re-run collect for this brand)`);
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(out));
    return { file: out, thumb: null };
  }
  const args = ["--no-update", "--socket-timeout", "30", "-f", "b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/b",
    "--merge-output-format", "mp4", "-o", join(dir, "video.%(ext)s"), "--no-simulate", "--print",
    "%(upload_date)s|%(view_count)s|%(like_count)s|%(comment_count)s|%(repost_count)s|%(duration)s|%(thumbnail)s"];
  if (p.kind === "long") args.push("--download-sections", "*0-150");
  args.push(p.url);
  const { stdout } = await sh("yt-dlp", args, { timeoutMs: 600_000 });
  // Exact metadata from the full extractor (fills YouTube likes/comments and exact dates).
  const [d, v, l, c, r, du, th] = stdout.trim().split(/\r?\n/).pop()!.split("|").map((x) => (x === "NA" ? null : x));
  db().prepare(`UPDATE posts SET posted_at=COALESCE(?, posted_at), views=COALESCE(?, views), likes=COALESCE(?, likes),
    comments=COALESCE(?, comments), shares=COALESCE(?, shares), duration_s=COALESCE(?, duration_s) WHERE id=?`)
    .run(d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T00:00:00Z` : null, v ? Number(v) : null, l ? Number(l) : null,
      c ? Number(c) : null, r ? Number(r) : null, du ? Number(du) : null, p.id);
  const f = readdirSync(dir).find((x) => x.startsWith("video."));
  if (!f) throw new Error("yt-dlp produced no file");
  return { file: join(dir, f), thumb: th ?? null };
}

async function hasVideo(file: string) {
  const { stdout } = await sh("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file]);
  return stdout.includes("video");
}

const extractAudio = (input: string, dir: string) =>
  sh("ffmpeg", ["-hide_banner", "-y", "-t", "120", "-i", input, "-vn", ...audioArgs, join(dir, AUDIO)]).catch(() => null); // silent videos have no audio stream

// TikTok photo slideshows download as audio only: use the cover image as the hook frame.
async function slideshow(file: string, thumb: string | null, dir: string) {
  const frames: string[] = [];
  if (thumb) {
    const res = await fetch(thumb);
    if (res.ok && res.body) {
      const raw = join(dir, "cover.img");
      await pipeline(Readable.fromWeb(res.body as any), createWriteStream(raw));
      const f = join(dir, "k0.jpg");
      await sh("ffmpeg", ["-hide_banner", "-y", "-i", raw, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", f]).catch(() => null);
      rmSync(raw, { force: true });
      if (existsSync(f)) frames.push(f);
    }
  }
  await extractAudio(file, dir);
  const vis = await vision(frames);
  return { cuts: null, cuts_per_s: null, first_cut_s: null, hook_ocr: (vis[0]?.text ?? "").slice(0, 600), face: vis[0]?.faces > 0 ? 1 : 0, frames };
}

async function visual(video: string, dir: string, duration: number | null) {
  const dur = duration && duration > 0 ? duration : 30;
  // Scene cuts within the first 120 s.
  const { stderr } = await sh("ffmpeg", ["-hide_banner", "-t", "120", "-i", video, "-an",
    "-vf", "scale=320:-2,select='gt(scene,0.3)',showinfo", "-f", "null", "-"], { timeoutMs: 300_000 });
  const cuts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  const span = Math.min(dur, 120);
  // Three keyframes inside the hook (first 3 s).
  const times = [0.3, 1.5, Math.min(3, dur * 0.9)];
  const frames: string[] = [];
  for (const [i, t] of times.entries()) {
    const f = join(dir, `k${i}.jpg`);
    await sh("ffmpeg", ["-hide_banner", "-y", "-ss", String(t), "-i", video, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", f]);
    if (existsSync(f)) frames.push(f);
  }
  await extractAudio(video, dir);
  const vis = await vision(frames);
  return {
    cuts: cuts.length, cuts_per_s: cuts.length / span, first_cut_s: cuts[0] ?? null,
    hook_ocr: [...new Set(vis.map((v: any) => v.text).filter(Boolean))].join(" / ").slice(0, 600),
    face: vis[0]?.faces > 0 ? 1 : 0, frames,
  };
}

export async function media(args: string[]) {
  const only = args[0];
  const todo = db().prepare(`SELECT p.* FROM posts p LEFT JOIN media m ON m.post_id=p.id
    WHERE (m.status IS NULL OR m.status='error') ${only ? "AND p.brand=?" : ""} ORDER BY p.brand, p.platform`)
    .all(...(only ? [only] : [])) as any[];
  log("media", `${todo.length} videos to download + analyze`);
  const save = db().prepare(`INSERT INTO media (post_id, status, error, cuts, cuts_per_s, first_cut_s, hook_ocr, face_first_frame, keyframes_json, done_at)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET status=excluded.status, error=excluded.error, cuts=excluded.cuts,
    cuts_per_s=excluded.cuts_per_s, first_cut_s=excluded.first_cut_s, hook_ocr=excluded.hook_ocr,
    face_first_frame=excluded.face_first_frame, keyframes_json=excluded.keyframes_json, done_at=excluded.done_at`);
  let done = 0;
  await pool(todo, 4, async (p) => {
    const dir = join(MEDIA, fileId(p.id));
    mkdirSync(dir, { recursive: true });
    try {
      const { file, thumb } = await retry(() => download(p, dir));
      let v;
      if (await hasVideo(file)) v = await visual(file, dir, p.duration_s);
      else {
        v = await slideshow(file, thumb, dir);
        db().prepare("UPDATE posts SET kind='photo' WHERE id=?").run(p.id);
      }
      rmSync(file, { force: true });
      save.run(p.id, "visual_done", null, v.cuts, v.cuts_per_s, v.first_cut_s, v.hook_ocr, v.face, JSON.stringify(v.frames), now());
    } catch (e) {
      save.run(p.id, "error", String(e).slice(0, 400), null, null, null, null, null, null, now());
      log("media", `${p.id} ERROR ${String(e).slice(0, 200)}`, "warn");
    }
    if (++done % 25 === 0) log("media", `${done}/${todo.length} downloaded + analyzed`);
  });
  await transcribe();
  const t = db().prepare(`SELECT p.brand, p.platform, m.status, COUNT(*) n FROM posts p JOIN media m ON m.post_id=p.id GROUP BY 1,2,3 ORDER BY 1,2,3`).all();
  console.table(t);
}

// Same speech rule for both providers: only segments Whisper is fairly sure are speech (music beds hallucinate).
function summarize(segs: any[]) {
  const spoken = segs.filter((s) => (s.no_speech_prob ?? 0) < 0.5 && (s.avg_logprob ?? -9) > -1.0);
  const text = spoken.map((s) => String(s.text ?? "").trim()).join(" ").trim();
  const hook: string[] = [];
  for (const s of spoken) for (const w of s.words ?? []) if (w.start < 3.0) hook.push(String(w.word).trim());
  return { text, hook: hook.join(" "), speech: text.split(/\s+/).filter(Boolean).length >= 5 ? 1 : 0 };
}

async function transcribe() {
  const jobs = db().prepare(`SELECT post_id FROM media WHERE status='visual_done'`).all() as any[];
  const all = jobs.map((j) => ({ id: j.post_id, audio: join(MEDIA, fileId(j.post_id), AUDIO) }));
  const upd = db().prepare(`UPDATE media SET transcript=?, hook_transcript=?, speech=?, status=?, error=?, done_at=? WHERE post_id=?`);
  for (const j of all.filter((j) => !existsSync(j.audio))) upd.run("", "", 0, "done", null, now(), j.id);
  const run = all.filter((j) => existsSync(j.audio));
  if (!run.length) return;
  log("media", `transcribing ${run.length} clips (${PROVIDER === "mlx" ? "local mlx-whisper" : "Whisper on Cloudflare"})`);
  const finish = (id: string, r: { text: string; hook: string; speech: number }) => {
    upd.run(r.text, r.hook, r.speech, "done", null, now(), id);
    rmSync(join(MEDIA, fileId(id), AUDIO), { force: true });
  };

  if (PROVIDER === "cloudflare") {
    let n = 0, stop: Error | null = null;
    await pool(run, 4, async (j) => {
      if (stop) return;
      try {
        const r = await retry(() => whisper(readFileSync(j.audio).toString("base64")));
        finish(j.id, summarize(r.segments ?? []));
      } catch (e: any) {
        if (e instanceof BudgetError || /allowance is used up/.test(e?.message)) { stop = e; return; }
        upd.run(null, null, null, "error", `whisper: ${String(e).slice(0, 300)}`, now(), j.id);
      }
      if (++n % 50 === 0) log("media", `${n}/${run.length} transcribed`);
    });
    if (stop) throw stop; // the rest keep status 'visual_done' and resume on the next run
    return;
  }

  // Local mlx-whisper (Apple Silicon only): the model loads once for the whole batch.
  const py = spawn("python3", [join(KIT, "src", "transcribe_batch.py"), config.transcribe?.mlx_model ?? "mlx-community/whisper-small.en-mlx"], { stdio: ["pipe", "pipe", "inherit"] });
  let buf = "", n = 0;
  py.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.startsWith("{")) continue;
      const r = JSON.parse(line);
      if (r.error) upd.run(null, null, null, "error", `whisper: ${r.error}`, now(), r.id);
      else finish(r.id, r);
      if (++n % 50 === 0) log("media", `${n}/${run.length} transcribed`);
    }
  });
  for (const j of run) py.stdin.write(JSON.stringify({ id: j.id, wav: j.audio }) + "\n");
  py.stdin.end();
  await new Promise((res) => py.on("close", res));
}
