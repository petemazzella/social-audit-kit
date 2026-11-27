# Writing the report (narrative.json)

The report's numbers come from code (`data/analysis.json`, plus `data/ads.json`, `ads-google.json`, `ads-landing.json` and `ads-gap.json` when ads were collected). The words come from `audits/<slug>/data/narrative.json`, which Claude writes. `npm run audit -- <slug> report` merges the two into `report/index.html`.

If `examples/` holds a finished audit, read its `narrative.json` before writing. It's the bar for tone, length and specificity. Otherwise the rules below are the bar.

## Rules

1. **Every number must be in the data files.** Copy figures exactly, or round them the way the report does (11,532 → 11.5k; a lift of 1.384 → 1.4×). Never estimate, never compute a new figure in your head, never carry a number over from another audit. If a point needs a number the analysis doesn't have, drop the point or add the calculation to `src/analyze.ts` first.
2. **Lead with the finding.** Each takeaway is one or two sentences that say what's true and why it matters. Put the most important phrase in `**bold**` (it renders as a marker highlight).
3. **Be specific.** Name brands, formats and real videos. "Shot Scope's on-course creator series hit 15–31× its usual views" beats "creator content performs well".
4. **Lift means "× the brand's own typical post".** Say it that way the first time ("1.4× a typical post").
5. **Small samples are direction, not proof.** If a platform has under about 100 scored videos, or a choice has fewer than 12, say so or leave it out.
6. **Recommendations trace back to findings.** Each "move" and each plan phase should follow from a number shown earlier.
7. **Quote hooks word for word** from `hook_line` / `transcript` in the analysis.
8. **Plain words, short sentences, no em dashes,** no hype ("game-changer", "leverage", "unlock").

## Structure

```jsonc
{
  "summary": {
    "title": "What the audit found",
    "intro": "Two sentences: who was covered, the window, how posts are compared.",
    "items": [ { "n": "11.5k", "t": "One or two sentences explaining the figure." } ],   // 5–8 items, biggest first
    "moves_title": "Recommended first steps",
    "moves": [ { "title": "Short imperative", "body": "One or two sentences." } ],    // exactly 3
    "cost_line": "Optional. {total} and {opus} are replaced with the run's cost and the top-model comparison."
  },
  "takeaways": {            // one line under each section heading
    "scorecard": "…", "scoreboard": "…", "wins": "…", "versus": "…", "hooks": "…", "platforms": "…", "plan": "…"
  },
  "versus_title": "Optional headline for the client-vs-field section",
  "wins_notes": { "all": ["…"], "instagram": ["…"], "tiktok": ["…"], "youtube_short": ["…"] },  // first note per platform is shown
  "top_hooks": [            // 9–12 videos; the first 6 are shown, the rest folded. Mix category winners and the client's best.
    { "url": "exact url from analysis.json", "hook": "word-for-word opening line", "why": "One sentence on why it works." }
  ],
  "platforms": [            // one card per platform
    { "name": "Instagram Reels", "now": "0.9/wk", "target": "3/wk",
      "rows": [ { "k": "Make", "v": "…" }, { "k": "Hook", "v": "…" }, { "k": "Avoid", "v": "…" } ] }
  ],
  "plan": {
    "title": "90-day plan headline",
    "phases": [ { "weeks": "Wk 1–4 · Jan 5 – Feb 1", "name": "Phase name", "body": "…" } ],   // 3 phases
    "ideas": [ { "week": "1", "platform": "IG + Shorts", "hook": "Opening line", "idea": "The video in one or two sentences." } ]
  },
  "ads": {                  // only if ads were collected
    "title": "Headline for the paid section", "takeaway": "…", "gap": "Organic vs paid finding (from ads-gap.json)",
    "google_note": "Caveat about Google data", "notes": ["…"], "limits": "What the ad libraries don't show"
  },
  "method_notes": [ "**Window:** …", "**Scoring:** …", "**Lift:** …", "**Limits:** …" ]
}
```

## Workflow

1. Read `data/analysis.json`. The useful parts: `scoreboard` (per brand × platform), `lift` (what wins, per platform), `mix` (client vs field), `top_category` / `client_top` / `client_bottom` (videos with hooks and labels), `seasonality`, `totals`. If there are ads, read the `data/ads*.json` files too.
2. Draft the summary items from the biggest, most surprising and most actionable numbers. Then the three moves.
3. Write the section takeaways, then the top hooks, platforms and plan.
4. Build: `npm run audit -- <slug> report`. Preview: `npm run site:build`, `npm run site:preview` (in the background), `npm run site:check -- <slug>`. Look at the screenshots in `site/shots/`.
5. Check every number in the narrative against the data files before showing it to the user.
6. Show the user the summary in the chat (the figures and three moves, briefly) and the preview link `http://127.0.0.1:8765/<slug>/`. Revise from their notes.

Back up `narrative.json` as `data/narrative.vN.json.bak` before a big rewrite.
