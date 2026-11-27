---
name: setup
description: First-time setup of the Social Audit Kit on this computer - install tools, create the Infisical / Cloudflare / ScrapeCreators accounts, store keys in Infisical, log in for publishing, fill kit.json. Safe to re-run; it skips what's already done. Use when the user says setup, install, getting started, or when doctor reports missing pieces.
---

# /setup

Goal: from a fresh download to `npm run doctor` saying "All set", with the user never typing in a terminal and never pasting a key into the chat.

Work through the stages in order. **Check each stage before doing it** and skip what's already done. Tell the user in one line what each stage is for. Keep the pace up: install things while they create accounts.

## 0. Check what's here

Run `node --version`, `npm --version`, `ffmpeg -version`, `yt-dlp --version` and `infisical --version` (ignore failures). Note the OS. On Windows, check that `winget --version` works.

## 1. Install tools (no account needed)

Windows (winget is built in):
```
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements
winget install -e --id yt-dlp.yt-dlp --accept-source-agreements --accept-package-agreements
```
Mac: `brew install node ffmpeg yt-dlp`.

Then `npm install -g @infisical/cli` and, in the kit folder, `npm install`.

If a tool still isn't found right after installing on Windows, the app's PATH is stale. Use the full path (`"%ProgramFiles%\nodejs\npm.cmd"`, `"%APPDATA%\npm\infisical.cmd"`, `%LOCALAPPDATA%\Microsoft\WinGet\Links\...`), or ask the user to quit and reopen the Claude app, then type `/setup` again. Node 24+ is required: `node:sqlite` and running `.ts` files directly depend on it.

## 2. Their name for the report byline

Ask: "What name and organization should reports say they're prepared by?" For example "Alex Smith, USGA". Write `kit.json` (same shape as `kit.example.json`):
```json
{ "prepared_by": { "name": "Alex Smith", "org": "USGA", "initials": "AS" }, "site": { "origin": "", "home_url": "" } }
```
`home_url` is optional: where the bare site address should redirect, such as their organization's website. Leave it empty to show "Nothing here".

## 3. Accounts and keys

Walk them through `docs/accounts-and-keys.md` one service at a time, in this order: **Infisical → Cloudflare → ScrapeCreators**. For each one, give the 3–5 steps from the doc in the chat (short, numbered) and wait for "done" before moving on.

- **Infisical:** after they create the project, ask them to paste the **Project ID** (not a secret). Write `.infisical.json`:
  `{"workspaceId":"<id>","defaultEnvironment":"","gitBranchToEnvironmentMapping":null}`.
  Then log in: run `infisical login` **in the background**. A browser window should open; they sign in. Check with `infisical login status` or `infisical secrets --silent > NUL 2>&1` (Windows) / `>/dev/null` (Mac). The exit code is enough, and never print secret values. If login refuses to run without a terminal, ask them to press the Windows key, type **PowerShell**, open it, paste `infisical login`, follow the browser, then come back. This is the only terminal step in the kit.
- **Cloudflare:** two keys, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN` (from the **Workers AI** token template). They add both in Infisical's website under the **Development** environment. Recommend **Workers Paid** ($5/month) before their first real audit (explain: the free plan covers about 150 videos a day). It isn't needed for a small test.
- **ScrapeCreators:** `SCRAPECREATORS_API_KEY` into Infisical.

Remind them once: **keys go into Infisical's website, never into this chat.** If they paste one anyway, don't repeat it. Ask them to store it in Infisical and to regenerate it on that service's site.

## 4. Publishing login

Run `npx wrangler login` in the background. A browser opens and they click **Allow**. Confirm with `npx wrangler whoami`. If they haven't opened **Workers & Pages** in the Cloudflare dashboard yet, ask them to, so the free workers.dev address exists.

Optional: rename the site. In `site/wrangler.jsonc`, `"name"` becomes part of the address (`https://<name>.<subdomain>.workers.dev`). Suggest something like `<org>-audits`, lowercase with dashes.

## 5. Check everything

Run `npm run doctor`. Fix each "FIX" line (the line says how) and re-run until it says **All set**. Then tell them in two or three lines what's ready, and that `/new-audit` starts their first audit. Point them to the sample report: open `examples/bushnell-golf/report/index.html` for them (`start "" "examples\bushnell-golf\report\index.html"` on Windows, `open …` on a Mac).
