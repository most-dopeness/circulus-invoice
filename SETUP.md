# Setting up Circulus Invoice from an iPhone

Everything here works in Safari or the Pi Browser on a phone. Steps marked **(Pi Browser)** must be done in the Pi Browser.

## 1. Get the code into GitHub

Claude can create a private repository called `circulus-invoice` in your GitHub account and upload the code, once you say yes.

## 2. Make a Cloudflare account and deploy (free)

1. In Safari, sign up at dash.cloudflare.com (free plan, no card needed).
2. Go to **Workers & Pages** → **Create application** → **Import a repository** (GitHub).
3. Allow Cloudflare to see the `circulus-invoice` repo, pick it, and keep the project name `circulus-invoice`. Leave the build settings as they are. Tap **Deploy**.
4. When it finishes you get an address like `https://circulus-invoice.<your-name>.workers.dev`. That is your app's URL. (It doesn't start with "pi", so it meets Pi's rule.)
5. The database is created automatically on this first deploy.

## 3. Register a Testnet app in Pi **(Pi Browser)**

1. In the Pi Browser open the Developer Portal (`develop.pi`, or the Developer Web Console at developers.minepi.com, where the Hackathon tab is) → **New App**.
2. Name: `Circulus Invoice`. Network: **Pi Testnet**. Description: copy from `submission/listing.md`.
3. Make a **Testnet wallet** at `wallet.pi` if you don't have one. Payments fail until it exists.
4. In the app's checklist:
   - **App URL:** your workers.dev address.
   - **Domain verification:** copy the validation key shown. You'll paste it into Cloudflare in step 4.
   - **API key:** tap to create one and copy it. Keep it private.
   - **App wallet:** set up the app's wallet in the checklist. When the portal shows the wallet's **private seed** (starts with S), save it somewhere safe; it may only be shown once. It is needed for seller payouts. Never share it with anyone, including in a chat.

## 4. Add the secrets in Cloudflare

Workers & Pages → `circulus-invoice` → **Settings** → **Variables and Secrets** → **Add**, type **Secret**:

| Name | Value |
|---|---|
| `PI_API_KEY` | the API key from step 3 |
| `APP_WALLET_SEED` | the app wallet private seed (starts with S) |
| `PI_VALIDATION_KEY` | the domain validation key from step 3 |

Save, then go back to the Pi Developer Portal and tap **Verify domain**.

## 5. Test it with Test-Pi **(Pi Browser)**

1. Open your app URL in the Pi Browser, sign in, make an invoice for 1 Pi.
2. From a second Pi account (a friend or family member), open the link and pay it.
3. Check the invoice shows **paid** and the payout shows **sent**. Tell Claude what you see, and send a screenshot of anything that looks wrong.

## 6. Switch to Mainnet

1. In the Developer Portal make a second app on **Pi Mainnet**, with the same URL.
2. Repeat step 3 for this app and replace the three secrets in Cloudflare with the Mainnet values.
3. Change the variable `PI_NETWORK` from `testnet` to `mainnet` (Settings → Variables and Secrets, or ask Claude to change `wrangler.jsonc`).
4. Make one real payment through the app. The Mainnet checklist needs a completed user-to-app payment.
5. Keep a few Pi in the app wallet. It pays the small network fee on each seller payout.

## Costs

- Cloudflare Workers free plan: 100,000 requests a day, 100,000 database writes a day. Enough for the hackathon. If it's ever outgrown, the paid plan is $5 a month.
- A custom domain is optional (about $10 a year); workers.dev is fine for Pi.
- Pi: the 1% Circulus fee more than covers the 0.01 Pi network fee on each payout.

## If something goes wrong

Cloudflare → `circulus-invoice` → **Logs** shows errors. Payouts that fail are retried every 10 minutes automatically.
