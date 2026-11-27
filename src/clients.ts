// Thin clients for the outside services. Every paid call records its spend.
import { recordSpend, checkBudget, config } from "./lib.ts";

// ---------- ScrapeCreators (prepaid credits; 1 credit per request) ----------
export async function scrapeCreators(path: string, query: Record<string, string>) {
  checkBudget(0, 1);
  const key = process.env.SCRAPECREATORS_API_KEY;
  if (!key) throw new Error("SCRAPECREATORS_API_KEY is missing. Add it in Infisical (see docs/accounts-and-keys.md).");
  const url = `https://api.scrapecreators.com${path}?${new URLSearchParams(query)}`;
  const res = await fetch(url, { headers: { "x-api-key": key } });
  const body: any = await res.json().catch(() => ({}));
  recordSpend("scrapecreators", Number(body?.credits_charged ?? 1), "credit", 0, `${path} ${JSON.stringify(query)} -> ${res.status}`);
  if (!res.ok) throw new Error(`ScrapeCreators ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body as any;
}

// ---------- Cloudflare Workers AI ----------
// Paid Workers AI usage is $0.011 per 1,000 neurons; the first 10,000 neurons each day are free.
const USD_PER_NEURON = 0.011 / 1000;
function cf() {
  const acct = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_AI_TOKEN;
  if (!acct || !token) throw new Error("CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_AI_TOKEN is missing. Add them in Infisical (see docs/accounts-and-keys.md).");
  return { acct, token };
}
async function runModel(model: string, input: unknown) {
  const { acct, token } = cf();
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const msg = JSON.stringify(body.errors ?? body).slice(0, 400);
    if (/daily free allocation|neurons/i.test(msg)) throw new Error(`Cloudflare's free daily AI allowance is used up. Wait until 00:00 UTC and re-run, or turn on Workers Paid. (${msg})`);
    throw new Error(`Workers AI ${model} ${res.status}: ${msg}`);
  }
  return body.result ?? body;
}

// Clef: a decision model that answers typed questions (choice / yes-no / score) about a post.
const CLEF_USD_PER_M = 0.038;
export async function clef(input: { state: unknown; questions: Record<string, unknown>; images?: string[] }) {
  checkBudget(0.01);
  const model = config.scoring.model ?? "clef-flash";
  const result = await runModel(`@cf/cloudflare/${model}`, { model, ...input });
  const tokens = Number(result?.usage?.input_tokens ?? result?.usage?.prompt_tokens ?? 0);
  recordSpend("cloudflare-clef", tokens, "input_token", (tokens / 1e6) * CLEF_USD_PER_M, model);
  return result;
}

// Whisper on Workers AI: speech to text with word timings. Input is a small mp3 (base64).
export async function whisper(audioBase64: string) {
  checkBudget(0.01);
  const r = await runModel("@cf/openai/whisper-large-v3-turbo", { audio: audioBase64, language: "en" });
  const neurons = Number(r?.usage?.neurons ?? 0);
  const seconds = Number(r?.transcription_info?.duration ?? 0);
  recordSpend("cloudflare-whisper", seconds, "audio_second", neurons * USD_PER_NEURON, `${neurons.toFixed(1)} neurons`);
  return r as { text: string; segments: { start: number; end: number; text: string; avg_logprob?: number; no_speech_prob?: number; words?: { word: string; start: number; end: number }[] }[] };
}
