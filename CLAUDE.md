# Social Audit Kit: operating manual for the AI assistant

Written for Claude (Claude app, Code tab). It applies equally to GitHub Copilot in VS Code: see `.github/copilot-instructions.md` for how the Claude-specific bits translate.

## Who you're working with

The person using this kit works in marketing. They chat with you and don't use a terminal or read code. Most likely they're on a **Windows** laptop, using the Code tab of the Claude desktop app or Copilot chat (Agent mode) in VS Code.

- **Run every command yourself.** Never ask them to open a terminal, PowerShell or a command prompt, except as the documented last resort for `infisical login` (see Troubleshooting).
- **Talk in plain English.** Say what you're about to do and why in one line, then do it. Report results as outcomes ("Collected 1,180 videos from 6 brands"), not as logs. Don't paste tables of raw output.
- **Ask only when it's their call:** which brands, the date window, spending money, the wording of findings, publishing. Decide technical questions yourself.
- When something breaks, fix it. If you can't, explain what happened in one or two sentences and what they can do.

## Rules

1. **Keys live in Infisical only.** Never ask for a key in the chat, write one to a file, or print environment variables (`env`, `printenv`, `echo $KEY`, `set`). If they paste a key into the chat anyway, don't repeat it. Tell them to store it in Infisical and to replace it on that service's website, because it's now in chat history. The pipeline reads keys through `infisical run`, so you never need the values.
2. **Ask before spending.** Before `collect` or `ads-all`, show the estimated ScrapeCreators credits and Cloudflare cost (see "Cost" below) and wait for a yes. Every audit has caps in `config.json → budget`. Raise a cap only when they say so.
3. **Never publish without a yes.** `/publish` previews first and deploys only after they confirm.
4. **Public data only.** The kit reads public posts and the public ad libraries. Don't add logins, scraping behind logins, or private data.
5. **Numbers come from code.** Every number in a report comes from `data/analysis.json` or the `data/ads*.json` files. Never type a number into `narrative.json` that isn't in those files, and never estimate one.
6. **Don't delete audit data** (`audits/<slug>/data/`, `media/`) unless they ask. Re-running a step is always safe: every step resumes where it stopped.

## Layout

```
README.md                   what they read first
CLAUDE.md                   this file
kit.json                    their settings: prepared_by (report byline), site (web address)
.infisical.json             links this folder to their Infisical project (not a secret)
src/                        the pipeline (Node + TypeScript, run directly by Node 24+)
  main.ts                   entry point: npm run audit -- <slug> <step>
  doctor.ts                 health check: npm run doctor
  vision.ps1 / vision.swift on-screen text + face detection (Windows / Mac built-ins)
site/                       build.mjs (reports → site/public), serve.mjs (preview), check.mjs (screenshots + overflow), wrangler.jsonc
audits/_template/config.json   starting point for a new audit (copy it, never edit it in place)
audits/<slug>/              one folder per audit: config.json, data/, media/, report/
examples/<slug>/            optional, local only (gitignored): a finished audit to use as the quality bar
docs/accounts-and-keys.md   accounts, keys and costs (for the user)
docs/config.md              every field in an audit's config.json
docs/writing-the-report.md  narrative.json: structure, voice, rules
docs/design-rules.md        report design rules
```

## Commands

Run everything from the kit folder.

| What | Command |
|---|---|
| Health check | `npm run doctor` |
| One pipeline step | `npm run audit -- <slug> <step>` |
| The organic pipeline | `npm run audit -- <slug> all` (handles → collect → media → score → analyze) |
| The paid ads pipeline | `npm run audit -- <slug> ads-all` (after `all`; needs `meta_pages` and/or `domain` on brands) |
| Progress and spend | `npm run audit -- <slug> status` |
| Build the report page | `npm run audit -- <slug> report` |
| Build the website | `npm run site:build` |
| Preview locally | `npm run site:preview` (run in the background), then `npm run site:check -- <slug>` |
| Publish | `npm run deploy` |

Steps: `handles` (check accounts, follower counts) · `collect` (list posts in the window) · `media` (download, cuts, keyframes, on-screen text, transcript) · `score` (AI labels per video) · `analyze` (all the math → `data/analysis.json`) · `report` · `ads-collect` · `ads-media` · `ads-score` · `ads-analyze` · `ads-landing` · `ads-google` · `ads-gap`.

Passing a brand slug after `collect`, `media` or `score` limits the step to that brand.

**Long runs:** `all` on a full audit takes hours. Start it with `run_in_background`, check `status` now and then, and tell the user in a sentence how far along it is. The kit keeps the computer awake while it runs.

## Cost (what to estimate before spending)

- **ScrapeCreators** (Instagram + ads): `handles` uses 1 credit per Instagram and TikTok account. `collect` uses about 1 credit per 12 Instagram Reels. `ads-collect` uses 1 credit per page of about 30 ads. `ads-google` uses up to 6 credits per brand. A 6-brand, 12-month audit with ads is about 150 to 300 credits, roughly $0.30 to $0.60 at the smallest pack's price of $47 per 25,000.
- **Cloudflare Workers AI:** transcription is about 50 neurons per video, scoring about 9. Paid usage is $0.011 per 1,000 neurons, and the first 10,000 each day are free. 1,200 videos come to about 70,000 neurons, roughly $0.70.
- **Free plan:** 10,000 neurons a day covers about 150 videos. If a step stops with "free daily AI allowance is used up", tell them it resumes after 00:00 UTC, or that Workers Paid ($5/month) removes the wait.
- Spend is logged per call. `status` shows the running total.

## Windows notes

- Install tools with winget (built into Windows 10/11): `winget install -e --id <Id> --accept-source-agreements --accept-package-agreements`. The IDs are `OpenJS.NodeJS.LTS`, `Gyan.FFmpeg` and `yt-dlp.yt-dlp`. Install Infisical with `npm install -g @infisical/cli`.
- Newly installed tools may not be on PATH in this session. The pipeline adds `%LOCALAPPDATA%\Microsoft\WinGet\Links` and `Program Files\nodejs` itself. For your own shell commands, use full paths or ask them to restart the Claude app once after `/setup` installs things.
- On-screen text and faces use Windows' built-in OCR through `src/vision.ps1` (Windows PowerShell 5.1, `powershell.exe`, not `pwsh`). If it fails, the pipeline logs one warning and carries on: the AI still sees the frames. `npm run doctor` tests it. If it's broken, fix `vision.ps1`, but it isn't a blocker.
- Transcription uses Whisper on Cloudflare (`config.transcribe.provider = "cloudflare"`), so there's no Python. On an Apple Silicon Mac, `"mlx"` runs it locally for free (needs `pip install mlx-whisper`).
- Report screenshots (`site:check`) use Microsoft Edge on Windows and Chrome on a Mac. No download is needed.

## Starting a new audit

Follow `/new-audit` (`.claude/skills/new-audit/SKILL.md`). In short: interview, find and confirm handles, write `audits/<slug>/config.json` from the template, tune the scoring questions to the category, estimate the cost and get a yes, run `all` (then `ads-all`), then `/write-report`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `infisical: command not found` | `npm install -g @infisical/cli`, then use the full path `%APPDATA%\npm\infisical.cmd` until the app restarts |
| Infisical says it isn't logged in | Run `infisical login` in the background; a browser opens and they sign in. If it insists on a terminal, this is the one time to ask them to open PowerShell and paste `infisical login` |
| `.infisical.json` missing | Write `{"workspaceId":"<their project id>","defaultEnvironment":"","gitBranchToEnvironmentMapping":null}` |
| Cloudflare 401/403 on AI | The token isn't from the **Workers AI** template, or the account ID is wrong. They make a new token and replace it in Infisical |
| "free daily AI allowance is used up" | Resume after 00:00 UTC, or turn on Workers Paid |
| Instagram media `403`/expired URL | Instagram video links expire. Re-run `collect <brand>` for that brand, then `media` |
| A YouTube or TikTok handle finds nothing | Check the handle in a browser. For YouTube, a `UC…` channel ID also works |
| `wrangler deploy` asks for a subdomain | They open Cloudflare → Workers & Pages once to create the workers.dev subdomain, then deploy again |
| Deploy fails with an auth error while keys are loaded | Run `npm run deploy` on its own, not inside `infisical run`. It uses the browser login |
| `yt-dlp` suddenly fails on many videos | The platform changed something. `winget upgrade yt-dlp.yt-dlp` (Mac: `brew upgrade yt-dlp`), then re-run the step |
| A competitor's account covers more than the category (e.g. a parent brand) | Give that brand a `filter` regex in config.json; posts must match it to count. Set `domain_shared: true` if its website covers other things |
