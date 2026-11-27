---
name: write-report
description: Write (or revise) an audit's findings - narrative.json from the computed analysis - build the report page, preview it at desktop and phone width, and walk the user through it. Use after an audit's data is in, or when the user asks to change the report's wording, findings or plan.
---

# /write-report

1. **Pick the audit.** If there's more than one folder in `audits/` (other than `_template`), ask which one, listing the most recently changed first.
2. **Make sure the analysis is current:** `npm run audit -- <slug> analyze`. If ads were collected, `ads-analyze` has run, and so have `ads-landing`, `ads-google` and `ads-gap`.
3. **Read before writing:** `docs/writing-the-report.md` (structure and rules), `docs/design-rules.md`, any finished example in `examples/*/narrative.json` (the bar, if present), then the audit's `data/analysis.json` and any `data/ads*.json`.
4. **Write `audits/<slug>/data/narrative.json`.** If one exists, back it up first as `data/narrative.vN.json.bak`. Every number must come from the data files. Before saving, go through each figure in the narrative and find it in the data.
5. **Build and check:**
   - `npm run audit -- <slug> report`
   - `npm run site:build`
   - start `npm run site:preview` in the background (once per session)
   - `npm run site:check -- <slug>`. Fix any overflow or console errors it reports, then look at the screenshots in `site/shots/` (desktop and phone) yourself.
6. **Show the user:** open `http://127.0.0.1:8765/<slug>/` in their browser (`start "" "http://127.0.0.1:8765/<slug>/"` on Windows, `open …` on a Mac). In the chat, give the headline findings (the summary figures in one line each) and the three first steps. Ask what they'd change.
7. **Revise** from their notes: edit narrative.json, rebuild, re-check. For design changes ("make the client color darker", "drop the Google chart"), edit config.json `report.*` or `src/report.ts`, following docs/design-rules.md.

When they're happy, offer `/publish`.
