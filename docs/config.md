# An audit's config.json

Each audit has `audits/<slug>/config.json`. Start from `audits/_template/config.json`. Every field is described below.

| Field | What it does |
|---|---|
| `client_name` | The client's name as it should appear on the report |
| `window.from`, `window.to` | Date range of posts to include (YYYY-MM-DD). Usually the last 12 months |
| `max_posts_per_account_platform` | Cap per account per platform (250 is plenty for 12 months) |
| `budget.usd_cap` | Stop if total spend (ScrapeCreators credits at list price + Cloudflare AI) would pass this |
| `budget.scrapecreators_credit_cap` | Stop if ScrapeCreators credits used would pass this |
| `alternates_rule` | A competitor with fewer than `min_followers` on `min_platforms_failing` platforms is swapped for the next entry in `alternates` |
| `brands[]` | The client (with `"client": true`) and 3–6 competitors |
| `alternates[]` | Backup competitors, same shape as `brands` |
| `transcribe.provider` | `"cloudflare"` (any computer) or `"mlx"` (Apple Silicon Mac, local, free) |
| `scoring.questions` | What the AI is asked about every video (see below) |
| `ads.country` | Country for the Meta Ad Library (`"US"`, `"GB"`, …) |
| `ads.questions` | What the AI is asked about every ad |
| `ads.creator_values` | Which ad `style` / `person` answers count as creator-led |
| `report.client_color` | Fill color for the client in charts. Sample it from their logo |
| `report.client_text_color` | Darker version of the same color for text (must be readable on cream) |
| `report.scorecard_style` | `"golf"` (par, under par) or `"plain"` (category typical) |
| `report.gap_surface` | Platform for the client-vs-field chart. Default: the one where the client posts most |
| `report.gap_rows` | Optional `[[question, answer], …]` rows for that chart. Default: the 7 answers where the client differs most from competitors |
| `report.cover_alt` | Description of `report/cover.jpg`, if there is one |

## A brand

```json
{
  "slug": "usga", "name": "USGA", "short_name": "USGA", "client": true,
  "domain": "usga.org",
  "handles": { "instagram": "usga", "tiktok": "usga", "youtube": "USGA" },
  "meta_pages": [ { "id": "123456789" } ],
  "filter": "optional regex: only posts whose caption matches count"
}
```

- `slug`: short, lowercase, no spaces. It's used in file names.
- `short_name`: used on phone-width charts. Keep it under about 12 characters.
- `handles`: leave a platform as `""` if the brand isn't on it. For YouTube, the @handle without the @, or a `UC…` channel ID.
- `domain`: the website, for Google Ads Transparency (`ads-google`). Add `"domain_shared": true` if the site covers more than this category; that brand is then left out of the Google ads chart.
- `meta_pages`: Facebook page IDs for the Meta Ad Library (`ads-collect`). To find one, search the brand in the Meta Ad Library (facebook.com/ads/library): the page ID is in the address bar after `view_all_page_id=`. A page `filter` regex keeps only matching ads, which is useful when a parent company advertises many product lines from one page.
- `filter`: for brands that post several categories from one account (e.g. a parent brand), only posts whose caption or title matches count.

## Scoring questions

Each question is one of three types, sent to the Clef model on Cloudflare with the video's caption, transcript, on-screen text and three frames from the first three seconds:

- `"choice"`: pick one answer from `criteria`. Each answer is `{ "desc": "what the AI reads", "label": "what the report shows", "short": "phone label", "neutral": true }`. `neutral` answers (like "nobody on camera" or "no call to action") are left out of the "what wins" charts.
- `"noul"`: yes or no.
- `"score"`: a 5-step scale (`["very weak", "weak", "average", "strong", "very strong"]`). The report shows it out of 10.

**Tune `topic` (and often `on_screen` and `format`) to each category.** The template's topics are generic. For a governing body like the USGA, topics might be rules explainers, championships, player stories, course setup, handicaps, history, amateur golf and equipment standards. Use 6–10 answers that don't overlap, each with a one-line `desc` the AI can apply without guessing. Keep `hook_type`, `cta` and the three scores as they are, so audits stay comparable.

Changing questions after `score` has run means re-scoring: `npm run audit -- <slug> score --redo`, then `analyze` and `report`. It costs about 9 Cloudflare neurons per video. Ad questions work the same way: `ads-score --redo`, then `ads-analyze`.
