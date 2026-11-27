# Social Audit Kit

Point it at a brand and its competitors. It collects every public video they posted on Instagram, TikTok and YouTube in the last year, plus the ads they're running on Facebook, Instagram and Google. AI watches each video and labels it: the hook, the topic, the format, who's on screen and the call to action. Then it works out what actually gets views in that category and builds a report you can send as a link.

**You run everything by chatting with Claude.** You don't need to know code or use a terminal. Claude runs the commands and tells you what's happening in plain English.

Each report has stat tiles, charts of what drives views, a breakdown of the ads every brand is running and a 90-day content plan.

---

## Getting started (one time, about 30 minutes)

1. **Install the Claude app** from **claude.ai/download** and sign in. You need a Pro or Max plan.
2. **Install Git for Windows** from **git-scm.com/download/win**. Click Next through the installer and keep the defaults. Claude needs it to work on your computer.
3. **Get this kit:** on the GitHub page, click **Code → Download ZIP**, then unzip it to `Documents\audit-kit`.
4. **Open it in Claude:** in the Claude app, open the **Code** tab, choose **Open folder** and pick `Documents\audit-kit`.
5. **Type `/setup`** and press Enter. Claude installs what's needed, then walks you through creating three accounts (Infisical, Cloudflare, ScrapeCreators) and where to store each key. When it asks to run something, click **Allow**.

The account details are in [docs/accounts-and-keys.md](docs/accounts-and-keys.md) if you want to read ahead.

## Running an audit

Type **`/new-audit`** and tell Claude who it's for, for example:

> New audit for the USGA against the PGA of America, the R&A, LPGA and Golf Digest. Last 12 months.

Claude finds each brand's accounts and confirms them with you, tunes the questions the AI asks about each video to your category, shows you the estimated cost, and then runs it. A big audit takes a few hours, so you can leave it running. Ask **"how's the audit going?"** any time.

When the data is in, Claude writes the findings and shows you the report. Ask for changes in plain words, like "make the summary shorter" or "add a point about TikTok". When you're happy, type **`/publish`** to put it online at a private link you can send.

## Commands

| Type this | What happens |
|---|---|
| `/setup` | First-time install and accounts. Safe to run again |
| `/new-audit` | Start an audit for a new brand |
| `/write-report` | Write or rewrite the findings and rebuild the report |
| `/publish` | Put a report online (Claude asks before it goes live) |
| `/doctor` | Check that everything still works, and fix what doesn't |

## Good to know

- **Public data only.** It only reads what anyone can see on the platforms and in the public ad libraries.
- **Cost:** Cloudflare's $5/month plan, plus about $1.50 per audit (details in [docs/accounts-and-keys.md](docs/accounts-and-keys.md)). Every audit has a spending cap, and Claude tells you the estimate before it spends anything.
- **Reports are unlisted.** Anyone with the link can open one, but search engines don't index them and nothing links between audits.
- **Keys stay in Infisical.** Never paste a key into the chat.
- **Leave the computer on and plugged in** during a big run. The kit keeps it awake while it works.
