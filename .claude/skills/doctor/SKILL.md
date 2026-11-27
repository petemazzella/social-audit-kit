---
name: doctor
description: Check the Social Audit Kit's health - tools installed, keys present and working in Infisical, publishing login, on-screen text detection - and fix what's broken. Use when something fails, after an update, or when the user asks "is everything working?"
---

# /doctor

1. Run `npm run doctor`. It checks tools, settings, the publishing login, then (through `infisical run`) whether each key is present and whether ScrapeCreators, Cloudflare scoring and Cloudflare transcription answer. It never prints key values.
2. For each **FIX** line, do the fix it names yourself. Install commands are in CLAUDE.md "Windows notes", and key problems are covered in docs/accounts-and-keys.md. When the fix needs the user (a new key in Infisical's website, clicking Allow in a browser), give them the 2–4 steps for that one thing.
3. Re-run until it says **All set**, then tell them in one line. Mention the ScrapeCreators credit balance if it's under 500.

"Windows text + face detection didn't run" is not a blocker: audits work without it, because the AI still sees the frames. Try to fix `src/vision.ps1` from the error message, but don't hold up an audit for it.
