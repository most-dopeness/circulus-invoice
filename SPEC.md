# Circulus Invoice: spec and build plan

A Circulus Labs app (Marius Sextus Holdings) for the Pi Next Hackathon.
Final deadline: **Tuesday, January 5, 2027, 11:59 PM Pacific** (Jan 6, 07:59 UTC).
Midpoint submission is optional; Pi has not published its date and will email registered teams.

## The problem

Small sellers who accept Pi (barbers, tutors, bakers, market stalls, freelancers) have no simple way to ask a buyer for an exact amount and know when it's paid. Today they read out a wallet address, the buyer types an amount by hand, and both check their wallets. Mistakes and "did it arrive?" messages are common.

## What Circulus Invoice does

1. The seller signs in with Pi and makes an invoice: a title, an amount in Pi, an optional note.
   - **One-time invoice:** paid once, then marked paid.
   - **Reusable link:** for something sold every day (a coffee, a class). It can be paid any number of times.
2. The app gives a link and a QR code. The seller shares the link in any chat or shows the QR at the counter.
3. The buyer opens it in the Pi Browser, taps **Pay**, and confirms in the Pi Wallet. The exact amount and memo are filled in.
4. The seller sees it paid right away. Circulus sends the Pi, minus a 1% fee (at least 0.01 Pi), on to the seller's Pi wallet automatically.

Anyone can open an invoice link in a normal browser and see what it's for (PiNet friendly). Sign-in only happens when someone taps Pay or wants to sell.

## Why the money goes through the app wallet

The Pi SDK only supports payments from a user to the app (U2A) and from the app to a user (A2U). There is no user-to-user payment in the SDK. So the buyer pays the Circulus app wallet, and the server immediately pays the seller with an A2U payment. This is the same pattern Pi marketplace apps use. It needs the app wallet's private seed on the server, which is kept as an encrypted Cloudflare secret and is never sent to the browser.

## Pi rules this follows

| Rule | How |
|---|---|
| Pi Authentication only | Sign-in is `Pi.authenticate`; the server checks every token with Pi's `/v2/me`. No email or other login. |
| Pi-only transactions | Amounts are in Pi only. No fiat, no other tokens. |
| Limited data | Stores only Pi uid, Pi username, invoices and payment records. No email, phone or real name. |
| No "pi" domain or branding | Name is Circulus; colors are ink and teal, not Pi's purple and gold; no Pi logo. |
| Limited external redirects | None. The app never sends users to another site. |
| Payment safety | Server checks amount, invoice, network, payer and blockchain txid before approving or completing. Unfinished payments are recovered through `onIncompletePaymentFound`. |
| No gambling | Payments utility only. The terms forbid gambling use. |

## How it's built

- **Hosting:** Cloudflare Workers (free plan). One Worker serves the web pages and the API. Data is in Cloudflare D1 (SQLite), created automatically on first deploy. Secrets are set in the Cloudflare dashboard. All of this can be managed from an iPhone browser.
- **Front end:** `public/` plain HTML, CSS and JavaScript, no build step. Loads the Pi SDK from `https://sdk.minepi.com/pi-sdk.js`.
- **Back end:** `src/worker.js` (routes, invoice and payment logic), `src/pi.js` (Pi Platform API and A2U payouts), `src/money.js` (exact 7-decimal Pi math), `src/schema.js` (tables).
- **Payout safety:** each payout is claimed in the database before it is sent, so two runs can't pay the same seller twice. Failed payouts are retried every 10 minutes by a scheduled job.

### API

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/config` | anyone | network, fee |
| POST | `/api/me` | signed in | verified Pi user |
| POST | `/api/invoices` | seller | create invoice or link |
| GET | `/api/invoices` | seller | list plus totals |
| GET | `/api/invoices/:id` | seller | detail plus payments |
| POST | `/api/invoices/:id/cancel` | seller | cancel |
| GET | `/api/public/invoices/:id` | anyone | public invoice view |
| POST | `/api/payments/approve` | buyer | Pi SDK approval step |
| POST | `/api/payments/complete` | buyer | Pi SDK completion step |
| POST | `/api/payments/incomplete` | signed in | recover an unfinished payment |
| POST | `/api/payments/cancelled` | signed in | buyer cancelled |
| GET | `/validation-key.txt` | Pi | domain verification, from the `PI_VALIDATION_KEY` secret |

### Tested

`test/e2e.mjs` runs the whole flow against a local Worker and a mock of Pi's API and blockchain (`test/mock-pi.mjs`): 21 checks including wrong amounts, someone else's payment, double completion, paying a paid invoice, recovery of an unfinished payment, and three signed payout transactions checked for signature, amount, destination and memo. All pass. It has not yet run against Pi's real Testnet; that is the first step after deploying.

## Build plan to January 5

| When | Step | Who |
|---|---|---|
| Dec 15 | App code, logo, previews, privacy policy, terms, video script | Claude (done) |
| Dec 15–16 | Register for Pi Next in the Developer Console Hackathon tab; check Mainnet Checklist step 9 is green | Mario |
| Dec 16 | Put the code in a private GitHub repo | Claude, once Mario says yes |
| Dec 16–17 | Make a free Cloudflare account, connect the repo, deploy | Mario, with SETUP.md |
| Dec 17–18 | Register a **Testnet** app in the Pi Developer Portal, verify the domain, set secrets, test with Test-Pi | Mario, Claude fixes anything that breaks |
| Dec 19–22 | Register the **Mainnet** app, set `PI_NETWORK` to `mainnet`, make the first real payment (needed for the checklist) | Mario |
| When Pi emails it | Optional midpoint submission | Mario submits, Claude prepares |
| Dec 23–Jan 2 | Replace preview mockups with real phone screenshots; record the demo video; get real sellers using it | Mario, Claude helps |
| Jan 3–4 | Final submission, with a day of buffer | Mario |

## Ideas after the hackathon

Seller profiles with a shareable page of reusable links, a printable QR card for a stall, tips on top of an invoice, payment notifications, CSV export for the books, and a CairnCoda-style reminder for unpaid invoices.
