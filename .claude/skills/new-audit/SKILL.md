---
name: new-audit
description: Start and run a new social media audit - interview the user, find and confirm each brand's Instagram/TikTok/YouTube accounts and ad pages, write audits/<slug>/config.json, tune the scoring questions to the category, estimate cost and get a yes, then run the pipeline. Use when the user wants to audit a brand, start an audit, or compare a brand with competitors.
---

# /new-audit

## 1. Interview (one message, then fill gaps)

Ask for anything they didn't already say:
- **Client:** the brand being audited. It may be their own organization ("I work for the USGA").
- **Competitors:** 3–6 brands to compare against. If they're unsure, suggest 5 well-matched ones (similar audience and size, active on short-form video) with a one-line reason each, and let them choose.
- **Window:** default is the last 12 months, ending today.
- **Paid ads:** yes by default (Meta + Google). Ask which country's ad library to use (default US).

## 2. Find and confirm accounts

For each brand, find the official Instagram, TikTok and YouTube handles. Search the web, and check the brand's website footer. Prefer the account for the right category: for a company with several product lines, the category-specific account if one exists, or else the main one with a caption `filter`. Also find:
- the website domain (for Google ads),
- the Facebook page ID(s) for the Meta Ad Library. Search the brand at facebook.com/ads/library; the ID follows `view_all_page_id=`. If you can't find it, ask the user to paste the Ad Library link for that brand.

Show one compact table (brand × Instagram / TikTok / YouTube / site) and ask "Look right?" before going on.

## 3. Write the config

- Pick a slug: short, lowercase, dashes (e.g. `usga-2026-11`).
- Copy `audits/_template/config.json` to `audits/<slug>/config.json` and fill in `client_name`, `window`, `brands` (client first, with `"client": true`), `short_name`s, `domain`s and `meta_pages`. Leave `alternates` empty unless they gave backups.
- **Tune the questions** (`scoring.questions`). Read docs/config.md. Rewrite `topic` for this category (6–10 non-overlapping answers, each with a clear `desc`, a report `label` and a `short`). Adjust `on_screen` and `format` answers where the category needs it: for golf, "Tour pro", "Rules official" or "On-course footage". Keep `hook_type`, `cta` and the three scores. Change the question wording that names the audience ("someone" → "a golfer"). Do the same for `ads.questions`.
- **Report look:** sample the client's logo color for `report.client_color` (fill) and a darker `client_text_color` for text. For a red or orange brand, that's fine: "bad" is tan, never red. Use `scorecard_style: "golf"` for golf brands, otherwise `"plain"`.
- **Logo (optional but nice):** download the client's logo from their website to `audits/<slug>/report/logo.png` (or `.svg`). A cover image is optional: if the user provides one, save it as `report/cover.jpg` and set `report.cover_alt`.
- Set `budget`: `usd_cap` 15 and `scrapecreators_credit_cap` 500 are sensible for a 6-brand audit.

Show them the topic list you wrote ("The AI will sort every video into these topics: …") and adjust if they want.

## 4. Check accounts, estimate, get a yes

Run `npm run audit -- <slug> handles`. It verifies each account and records followers, using 1 credit per Instagram and TikTok account. Report anything not found or tiny, and fix handles if needed.

Then estimate (see CLAUDE.md "Cost"): number of accounts, rough videos (posts per week × weeks, from what you know or from follower activity), ScrapeCreators credits for collect + ads, and Cloudflare cost. Present it as one line: "About 1,100 videos. Roughly 220 ScrapeCreators credits (~$0.40) and ~$0.80 of Cloudflare AI. It takes 2–4 hours. Go ahead?" If they're on Cloudflare's free plan and the audit is over about 150 videos, say it will run across several days unless they turn on Workers Paid.

## 5. Run

After the yes:
1. `npm run audit -- <slug> all` **in the background** (handles → collect → media → score → analyze).
2. When it finishes, if ads are on: `npm run audit -- <slug> ads-all` in the background.
3. While it runs, check `npm run audit -- <slug> status` occasionally and give one-line updates ("Downloaded 640 of 1,100 videos").
4. If it stops on a budget cap, tell them how much was spent and ask before raising the cap. If it stops on Cloudflare's daily allowance, explain that it resumes after 00:00 UTC and offer to re-run it then. Re-running any step continues where it left off.
5. Sanity check before writing: `status` shows most videos analyzed and scored. A brand with 0 posts on a platform it's known to use usually means a wrong handle.

Then go straight into `/write-report`.
