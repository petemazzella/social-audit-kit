# Accounts and keys

The kit uses four outside services. Three of them have a key, a long password-like code that lets the kit use your account. This page covers what each service is for, what it costs, how to get its key and where to store it.

**The one rule: keys go in Infisical, never in the chat.** Don't paste a key into Claude, an email, a doc or a file. Paste it only into Infisical's website. The kit reads keys from Infisical while it runs, so Claude never sees them.

| Service | What it does | Cost |
|---|---|---|
| **Infisical** | A locked safe for your keys | Free |
| **Cloudflare** | AI that transcribes and labels every video, and hosting for the finished report | $5/month (Workers Paid) plus about $1 of AI per audit |
| **ScrapeCreators** | Pulls Instagram posts and Facebook/Instagram/Google ads | Prepaid credits. About $0.50 of credits per audit |
| **GitHub** | Where this kit lives | Free |

A typical audit (6 brands, 12 months, about 1,200 videos) costs **about $1.50** in usage, on top of Cloudflare's $5 a month.

---

## 1. Infisical (do this first: it's where the other keys go)

1. Go to **app.infisical.com** and sign up (free). Choose the US region unless you're in Europe.
2. Create a project: **Add New Project**, type **Secret Management**, name it `Social audits`.
3. Open the project. You'll see environments such as **Development**. The kit uses **Development**.
4. Copy the **Project ID**: in the project, open **Project Settings**. The ID is near the top, with a copy button. Paste it into the chat with Claude. It isn't a secret, it only says which safe to open.
5. When Claude asks, log in to Infisical on your computer. Claude starts the login and a browser window opens. Sign in and click **Allow**.

**To add a key:** in the project, in the **Development** environment, click **Add Secret**. Type the name exactly as shown below (capital letters and underscores), paste the value, and save.

---

## 2. Cloudflare (2 keys)

1. Sign up at **dash.cloudflare.com** (free).
2. In the left menu, open **Workers & Pages** once. This sets up your free web address for reports (something like `yourname.workers.dev`). If it asks you to pick a subdomain, choose any short name.

**Key: `CLOUDFLARE_ACCOUNT_ID`**
- Look at the browser's address bar while you're in the dashboard: `dash.cloudflare.com/`**`abc123…`**`/…`. The long string of letters and numbers after the first slash is your Account ID.
- You can also find it on the **Workers & Pages** overview page, in the right-hand column under **Account ID**.
- Add it to Infisical as `CLOUDFLARE_ACCOUNT_ID`.

**Key: `CLOUDFLARE_AI_TOKEN`**
1. Click the person icon at the top right, then **Profile**, then **API Tokens**. Or go straight to **dash.cloudflare.com/profile/api-tokens**.
2. Click **Create Token**, find the **Workers AI** template and click **Use template**.
3. Leave the settings as they are and click **Continue to summary**, then **Create Token**.
4. Copy the token. Cloudflare only shows it once. Add it to Infisical as `CLOUDFLARE_AI_TOKEN`.
5. Name it exactly `CLOUDFLARE_AI_TOKEN`, not `CLOUDFLARE_API_TOKEN`. That other name can confuse the publishing tool.

**Publishing reports** doesn't need a key. The first time you publish, Claude opens a Cloudflare login in your browser. Click **Allow**.

**Turn on Workers Paid ($5/month).** Cloudflare's AI is free up to a daily allowance, but that only covers about 150 videos a day once each video is transcribed and labeled. A real audit has 1,000+ videos, so on the free plan it would take a week, with Claude restarting it each day after the 00:00 UTC (7 pm Eastern) reset. With **Workers Paid** (left menu: **Workers & Pages → Plans**), it runs in one sitting and the AI costs about $1 per audit. You can try a small audit on the free plan first.

---

## 3. ScrapeCreators (1 key)

ScrapeCreators reads public Instagram posts and the public ad libraries from Meta and Google. TikTok and YouTube are collected for free without it.

1. Sign up at **app.scrapecreators.com**. New accounts come with some free credits.
2. Buy the smallest credit pack when you need more. One audit uses about 150 to 300 credits, and credits don't expire.
3. Copy your **API key** from the dashboard and add it to Infisical as `SCRAPECREATORS_API_KEY`.

Every audit has a credit cap (`budget.scrapecreators_credit_cap` in the audit's settings), so a mistake can't drain your balance. Claude tells you the estimated cost before collecting.

---

## 4. GitHub

You only need it to get the kit. Accept the invite from the person who shared it, open the repository page, then **Code → Download ZIP**. Unzip it somewhere you'll find it, such as `Documents\audit-kit`.

---

## Checklist

| Name in Infisical | From |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard address bar |
| `CLOUDFLARE_AI_TOKEN` | Cloudflare → Profile → API Tokens → **Workers AI** template |
| `SCRAPECREATORS_API_KEY` | ScrapeCreators dashboard |

When all three are in, tell Claude **"check my setup"**. It runs a test that reports each key as found and working, without ever showing the values.

**If a key leaks** (pasted somewhere by mistake): make a new one on that service's website, delete the old one there, and replace the value in Infisical.
