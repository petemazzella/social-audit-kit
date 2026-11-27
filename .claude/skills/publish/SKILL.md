---
name: publish
description: Publish audit reports to the user's Cloudflare site (an unlisted workers.dev link) after a preview and an explicit yes, then verify the live page. Use when the user says publish, put it online, share the report, or send me the link.
---

# /publish

1. **Pick the audit** if there's more than one with a `report/index.html`. All built reports are published together, so this is about which link to hand over.
2. **Build:** `npm run site:build`.
3. **Preview and check:** start `npm run site:preview` in the background if it isn't running, then run `npm run site:check -- <slug>`. Don't publish with overflow or console errors; fix them first.
4. **Ask for the yes.** One line: "Ready to put the <client> audit online at an unlisted link (anyone with the link can view it, search engines can't). Publish?" Wait for a clear yes.
5. **Deploy:** `npm run deploy`. Run it on its own, not inside `infisical run`: it uses the browser login from `/setup`. If it says they're not logged in, run `npx wrangler login` in the background and ask them to click **Allow**. If it asks for a workers.dev subdomain, ask them to open **Workers & Pages** in the Cloudflare dashboard once, then deploy again.
6. **Record the address.** The deploy output prints `https://<name>.<subdomain>.workers.dev`. Save it in `kit.json → site.origin` (no trailing slash), so share previews get absolute image links. If it was empty before, run `npm run site:build` and `npm run deploy` once more.
7. **Verify:** fetch `<origin>/<slug>/` and confirm it returns 200 and contains the report title. Then give them the link in one line, ready to paste into an email.

To take a report down: move `audits/<slug>/report/` out of the way (or rename the audit folder to start with `_`), then build and deploy again. Ask before doing this.
