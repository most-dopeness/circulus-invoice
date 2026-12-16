# Circulus Invoice

Get paid in Pi with a link or a QR code. A Circulus Labs app for the Pi Next Hackathon.

- `SPEC.md`: what it does, how it's built, and the plan to January 5, 2027
- `SETUP.md`: deploy and configure it from an iPhone (Cloudflare Workers + Pi Developer Portal)
- `submission/`: logo, preview images, listing text and the demo video script
- `public/`: the web app (plus `privacy.html` and `terms.html`)
- `src/`: the Cloudflare Worker back end
- `test/`: local end-to-end test with a mock of the Pi API and blockchain

Run the tests locally: `npm install`, then `node test/mock-pi.mjs` in one terminal (with `MOCK_APP_SEED` set to the same seed as `APP_WALLET_SEED` in `.dev.vars`), `npx wrangler dev` in another, and `node test/e2e.mjs`.
