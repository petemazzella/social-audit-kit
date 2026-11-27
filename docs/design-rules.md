# Report design rules

`src/report.ts` already follows these. Read them before changing the report's look or writing its words. If `examples/` holds a finished audit, its `report/index.html` shows the finished look.

## Who reads it

A brand owner or CEO scanning for about 3 minutes, then a marketer reading the detail. Every section has to work at both depths.

## Structure

- **Finding first.** Each section is a heading, then a one-sentence takeaway right under it, then the evidence (one chart or table), then the detail folded away in a `<details>`. Never end a section on the point it should have opened with.
- **Say each thing once.** No intro sentence and closing sentence that repeat each other. A number can appear in the summary and in its own section, but not a third time.
- **The summary is a ledger.** Big figure on the left, one or two sentences on the right, then three numbered first steps.
- **Method goes at the bottom.** The intro is two sentences on what was covered and how posts are compared. How the system works belongs in "How this was measured".
- **Fold the long tail.** Full tables, the remaining top videos, every live ad and the full idea list go in `<details>`.

## Color: one meaning per color

- **Client = the client's own logo color** (`report.client_color` for fills, `report.client_text_color` for text: a darker shade that passes contrast on cream). Sample it from the logo file instead of guessing.
- **Competitors = one wash blue** (`#4A63A8`).
- **Good / beats typical = navy** (`#153B84`, also the page ink).
- **Falls short = tan** (`#D3C6B3`, darker `#B5A285`, text `#6B5A40`).
- **Never use the client's color to mean "bad".** If the client's color is red or orange, "bad" must not be red.
- Don't rely on color alone: ▲/▼ on performance pills, a hatch pattern for partial data, and words ("Not posting") where a value is missing.
- Highlighted phrases in takeaways use a marker underline, not link blue, so they don't look clickable.

## Type

- One sans-serif (Inter), with heavy weights for headings and figures.
- One small scale, set as tokens: 12 · 13.5 · 15 · 17 (body) · 20, then display sizes. Don't add one-off sizes.
- Chart text is 12px minimum.
- Credibility numbers (videos analyzed, hours of footage, brands, months) are big on the cover.

## Charts

- **One chart, one question.** If two measures have to be read together, put them in one chart where a brand reads across a single row.
- **Give a reference.** A chart of the client alone needs something to compare against, such as the competitor average or the category typical.
- **Show partial data honestly.** Months at the edges of the window are hatched and labeled.
- **Label values directly.** Every bar or dot gets its number.
- **Sort by what matters,** usually performance, best to worst.
- **Lift is relative to each brand's own typical post** (1× = its usual views), so big and small accounts compare fairly.
- Every wide chart has a narrow version for phones (about 380px) with shorter labels (`short` in the question criteria).

## Mobile (check every report at 390px wide)

- No sideways scrolling anywhere. `npm run site:check -- <slug>` measures it and saves screenshots.
- Wide tables reflow or drop a column on phones.
- Video and ad cards go thumbnail-left on phones.

## Content and honesty

- Public data only, with the pull date stated. The footer says the report isn't affiliated with or endorsed by the brands named.
- Quote hooks word for word from the transcript.
- Every recommendation traces back to a number in the report.
- The cost section shows what the run cost and what the same labeling would cost on a top model. No "hours saved" claims.
- **No em dashes** in report copy. Use commas, colons or full stops.
