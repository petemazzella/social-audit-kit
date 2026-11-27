// Entry point: npm run audit -- <audit-folder> <step> [args]
// Every step is idempotent and resumable: re-running picks up where it stopped.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [slug, step = "help", ...args] = process.argv.slice(2);
const STEPS = ["handles", "collect", "media", "score", "analyze", "report", "status",
  "ads-collect", "ads-media", "ads-score", "ads-analyze", "ads-landing", "ads-google", "ads-gap", "all", "ads-all"];

if (!slug || !existsSync(join(KIT, "audits", slug, "config.json"))) {
  console.log(`Usage: npm run audit -- <audit-folder> <step>\nAudit folders are in audits/. Steps: ${STEPS.join(" | ")}`);
  process.exit(slug ? 1 : 0);
}
process.env.AUDIT = slug;

// Keep the computer awake while a long step runs (the helper exits when this process does).
if (["all", "ads-all", "media", "score", "collect"].includes(step)) {
  try {
    if (process.platform === "darwin") spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore", detached: true }).unref();
    if (process.platform === "win32") {
      const ps = `$s=Add-Type -Name P -Namespace W -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);';` +
        `[void]$s::SetThreadExecutionState(0x80000001); Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue`;
      spawn("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore", detached: true, windowsHide: true }).unref();
    }
  } catch { /* staying awake is a nice-to-have */ }
}

const steps: Record<string, () => Promise<unknown>> = {
  handles: async () => (await import("./handles.ts")).handles(args),
  collect: async () => (await import("./collect.ts")).collect(args),
  media: async () => (await import("./media.ts")).media(args),
  score: async () => (await import("./score.ts")).score(args),
  analyze: async () => (await import("./analyze.ts")).analyze(args),
  status: async () => (await import("./status.ts")).status(),
  report: async () => (await import("./report.ts")).report(args),
  "ads-collect": async () => (await import("./ads.ts")).adsCollect(args),
  "ads-media": async () => (await import("./ads.ts")).adsMedia(args),
  "ads-score": async () => (await import("./ads.ts")).adsScore(args),
  "ads-analyze": async () => (await import("./ads.ts")).adsAnalyze(args),
  "ads-landing": async () => (await import("./adsextra.ts")).adsLanding(args),
  "ads-google": async () => (await import("./adsextra.ts")).adsGoogle(args),
  "ads-gap": async () => (await import("./adsextra.ts")).adsGap(args),
  all: async () => {
    for (const s of ["handles", "collect", "media", "score", "analyze"]) {
      console.log(`\n=== ${s} ===`);
      await steps[s]();
    }
  },
  "ads-all": async () => {
    for (const s of ["ads-collect", "ads-media", "ads-score", "ads-analyze", "ads-landing", "ads-google", "ads-gap"]) {
      console.log(`\n=== ${s} ===`);
      await steps[s]();
    }
  },
};

if (!steps[step]) {
  console.log(`Steps: ${STEPS.join(" | ")}`);
  process.exit(step === "help" ? 0 : 1);
}
try {
  await steps[step]();
} catch (e: any) {
  console.error(`\n${step} stopped: ${e?.message ?? e}`);
  process.exit(1);
}
