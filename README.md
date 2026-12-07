# AltEdge

NBA + NFL betting research app. Every game day it studies the slate against the last 2 seasons of data, issues **2 tickets per risk tier**, and tracks every pick publicly. Members get a pick builder, streak board, line ladder, AI assistant, and a community feed.

| Tier | Legs | What goes in |
|---|---|---|
| Super Safe | 1–2 | Legs the model rates 80%+ that still beat the price |
| Safe | 3–5 | 70%+ legs, stacked to roughly +200 to +350 |
| Risky | 6–9 | Value legs plus 1 stretched alt line with a hidden hit rate |
| Very Risky | 10+ | Long ladder plus up to 2 high-payout alt setups |

## Access

- **Free access**: emails you approve in Admin (or list in `ADMIN_EMAILS`) skip the trial and paywall.
- **Everyone else**: signs up with email (21+ and terms checkboxes required), gets a **48-hour free trial** with no card, once per account. After that: **$9.99/month** (renews on the day they paid) or **$59.99/year** through Stripe. Apple Pay, Google Pay and cards work automatically on Stripe Checkout.
- Members cancel or change plans themselves in Settings > Manage billing (Stripe customer portal).
- Admin can ban anyone, give or remove free access, and remove any post or comment.

## Privacy and the community

- **Official picks**: tracked publicly, including a no-login `/results` page you can share.
- **Custom picks** (builder, slip, AI): private to their owner.
- **Posting**: a member can post their own app-built ticket to their profile and the feed, only **before its games start**. Posts can't be edited, and the author can't delete one once a game starts. Results turn green or red automatically. Picks made outside the app can't be posted.
- **Profiles**: username, photo, bio, posted record, followers. Members can like, comment and follow.

## Data modes (`ODDS_MODE`)

| Mode | Cost | What you get |
|---|---|---|
| No `ODDS_API_KEY` | $0 | Every line is a **model line**: the model prices alt spreads, totals, team totals and player milestones from free ESPN stats, and shows the minimum price worth taking. |
| `free` + free Odds API key | $0 | Same, plus **real sportsbook prices for NBA alt team totals and alt game totals**, capped to stay inside 500 credits/month. |
| `paid` (20K plan, $30/mo) | $30/mo | Real main + alt lines and player props from your books, both sports. Model lines fill any gaps. |

Model-line legs are graded at their posted target price.

## Setup

1. **Supabase**: create a project, run `supabase/schema.sql` in the SQL Editor. In Authentication > URL Configuration set the Site URL to your domain and add `https://YOUR-DOMAIN/auth/callback`.
2. **Stripe**:
   - Under Settings > Public details, set your **business name** and **statement descriptor** (your brand or LLC, not your personal name).
   - Create a product with two recurring prices: $9.99 monthly and $59.99 yearly.
   - Turn on the customer portal (Settings > Billing > Customer portal) and allow cancel and plan switching.
   - Optional: turn on renewal reminder emails.
   - Add a webhook to `https://YOUR-DOMAIN/api/billing/webhook` with `checkout.session.completed` and `customer.subscription.created/updated/deleted`.
3. **Vercel**: import the repo and add every variable from `.env.example`. A paid app needs the Pro plan; Hobby is for non-commercial use.
4. Sign up with an `ADMIN_EMAILS` address, open Admin, press **Run now** for NBA.

Crons (UTC): NFL 15:15, NBA 17:00, grading 09:00.

## How a leg is scored

1. **Projection**: recent form 45%, this season 35%, 2-season baseline 20%. Blended with head-to-head (2+ meetings), then adjusted for home/road, opponent points allowed, back-to-backs and key injuries. Spreads use team margin minus opponent strength plus home edge.
2. **Probability**: the projected distribution (normal, or Poisson for low counts) blended with a recency-weighted hit rate on that exact line, nudged up to ±3% by live streaks.
3. **Book lines**: edge = model % minus the best price's implied %. Edges over 20% are kept off tickets (usually missing news).
4. **Model lines**: the target price builds in a 3% margin over the model's fair price.

## Develop

```bash
npm install
cp .env.example .env.local
npm run dev
npm run test:engine   # engine, data pipeline (mocked ESPN/Odds API), access + Stripe webhook tests
```

21+. Not a sportsbook; no bets are placed through the app. Gambling problem? Call or text 1-800-MY-RESET (Florida: 888-ADMIT-IT).
