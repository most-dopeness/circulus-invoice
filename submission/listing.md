# Circulus Invoice: submission details

## App name (English)
Circulus Invoice

## Short description (one line)
Get paid in Pi with a link or a QR code. Invoices and payment links for small sellers.

## Full description
Circulus Invoice lets anyone who sells in Pi ask for an exact amount and know the moment it's paid.

A seller signs in with Pi, types what the payment is for and the amount, and gets a link and a QR code. They send the link in any chat or show the QR at the counter. The buyer opens it in the Pi Browser, taps Pay, and confirms in their Pi Wallet with the amount and memo already filled in. The seller sees the invoice marked paid right away, and Circulus sends the Pi on to the seller's wallet automatically.

Sellers can make one-time invoices for a single job, or reusable payment links for things they sell every day, like a coffee or a class. A simple dashboard shows what came in and what reached their wallet.

Built for barbers, tutors, bakers, repair shops, market stalls and freelancers who want to accept Pi without reading out wallet addresses or checking balances by hand.

- Pi sign-in only, Pi payments only
- No email, phone number or personal details collected
- Invoice links can be viewed in any browser, so they're easy to share
- 1% fee (at least 0.01 Pi) covers the payout to the seller

## Target users
Small businesses and individuals in the Pi community who sell goods or services and want a fast, reliable way to get paid in Pi in person or in chats.

## Problem it solves
Paying a person in Pi today means copying a wallet address, typing an amount by hand, and both sides checking their wallets. Circulus Invoice turns that into one link or one scan, with the exact amount set by the seller and instant confirmation.

## How Pi is used
- Pi Authentication for every sign-in (Pi.authenticate, verified on the server with the Pi Platform API)
- Pi payments for every purchase (Pi.createPayment, user-to-app), with server-side approval and completion
- App-to-user Pi payments to send each sale on to the seller's wallet
- PiNet friendly: invoice pages open in any browser and ask for sign-in only when the visitor taps Pay

## Links to fill in once live
- App URL: (Cloudflare workers.dev address)
- Privacy policy: (App URL)/privacy.html
- Terms: (App URL)/terms.html
- Demo video: (YouTube link, 3 minutes or less)

## Images
- Logo: `logo-512.png`
- Preview images: `preview-1-home.png` to `preview-5-dashboard.png` (designed from the real app screens; swap in real phone screenshots once the app is live)
