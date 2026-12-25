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

## 3. Register the two apps in Pi **(Pi Browser)**

The hackathon counts Mainnet apps, and Pi makes every Mainnet app name a paired Testnet app. Pi also lets only one portal app verify an address, so each app gets its own address:

- Mainnet app: `https://circulus-invoice.mariussextus.workers.dev`
- Testnet app: `https://circulus-invoice-testnet.mariussextus.workers.dev` (a tiny second Worker, see step 3b)

1. In the Pi app, check that your email is verified in your profile. The portal needs it.
2. In the Pi Browser open `develop.pi` and tap **New App**. Make the Testnet app first:
   - **App Name:** `Circulus Invoice Testnet`
   - **Description:** `Get paid in Pi with a link or a QR code. Invoices and payment links for small sellers.`
   - **App Network:** Pi Testnet
3. Tap **New App** again for the Mainnet app:
   - **App Name:** `Circulus Invoice`
   - **Description:** the same text
   - **App Network:** Pi Mainnet
   - **Testnet App:** `Circulus Invoice Testnet`
4. On each app's page: **Hosting** Self hosted, **Production URL** the address above, **Development URL** empty.
5. Open **Verify domain** on each app, copy the key in the gray box and send both to Claude, saying which is which. Tap **Verify domain** only after Claude says they are live.

## 3b. The Testnet address in Cloudflare

In Cloudflare: Workers & Pages → **Create** → **Import a repository** → `circulus-invoice`. Name the NEW project `circulus-invoice-testnet` and, under **Advanced settings**, type `testnet` in the **Path** (root directory) box. Deploy, then turn on its workers.dev address. Do not open, rename or change the existing `circulus-invoice` project.

## 4. API key and app wallet

1. At the bottom of the app's page, under **API Keys**, create a key and copy it. Keep it private and never paste it into a chat.
2. In Cloudflare: Workers & Pages → `circulus-invoice` → **Settings** → **Variables and Secrets** → **Add**, type **Secret**. The Mainnet app's key goes in as `PI_API_KEY`; the Testnet app's key as `PI_API_KEY_TESTNET`. Both go on the `circulus-invoice` project, not the testnet one.
3. App wallet: Mainnet payments into the app need an incoming wallet that the Pi Core Team approves, so apply in the app's checklist as early as you can. Once the app's payout wallet exists, add its private seed (starts with S) as a secret named `APP_WALLET_SEED` (Testnet app wallet: `APP_WALLET_SEED_TESTNET`). Never share a seed, including in a chat or a screenshot. Pi only takes the Mainnet wallet application after the Testnet app has paid out to 5 different wallets.
4. Tell Claude when the key is in. Claude switches the app to Mainnet (`PI_NETWORK` = `mainnet`) once you say yes.

## 5. Before the first real payment

On Mainnet every payment is real Pi, and the app keeps a 1% fee before paying the seller. Decide on that fee with Claude before taking a real payment. Then make one small real payment from a second Pi account: the Mainnet checklist needs one completed payment.

## Costs

- Cloudflare Workers free plan: 100,000 requests a day, 100,000 database writes a day. Enough for the hackathon. If it's ever outgrown, the paid plan is $5 a month.
- A custom domain is optional (about $10 a year); workers.dev is fine for Pi.
- Pi: each seller payout costs a 0.01 Pi network fee, paid from the app wallet, so keep a few Pi in it.

## If something goes wrong

Cloudflare → `circulus-invoice` → **Logs** shows errors. Payouts that fail are retried every 10 minutes automatically.
