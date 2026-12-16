// End-to-end test against `wrangler dev` (port 8787) and test/mock-pi.mjs (port 8788).
import assert from 'node:assert/strict';
const APP = 'http://127.0.0.1:8787';
const MOCK = 'http://127.0.0.1:8788';

async function call(base, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log('✓', s);

// config + validation key
let r = await call(APP, '/api/config');
assert.equal(r.data.network, 'Pi Testnet'); step('config says Pi Testnet');
const vk = await (await fetch(APP + '/validation-key.txt')).text();
assert.equal(vk, 'test-validation-key'); step('validation-key.txt served from secret');

// auth
r = await call(APP, '/api/invoices', { token: 'bad' });
assert.equal(r.status, 401); step('bad token rejected');

// seller creates invoices
r = await call(APP, '/api/invoices', { method: 'POST', token: 'tok-seller', body: { title: 'Haircut', amount: '0', note: '' } });
assert.equal(r.status, 400); step('zero amount rejected');
r = await call(APP, '/api/invoices', { method: 'POST', token: 'tok-seller', body: { title: 'Haircut', amount: '10.5', note: 'Thanks!' } });
assert.equal(r.status, 201); const inv = r.data.invoice; step(`one-time invoice ${inv.id} created`);
r = await call(APP, '/api/invoices', { method: 'POST', token: 'tok-seller', body: { title: 'Coffee', amount: '2', kind: 'link' } });
const link = r.data.invoice; assert.equal(link.kind, 'link'); step(`reusable link ${link.id} created`);

// public view, no auth
r = await call(APP, `/api/public/invoices/${inv.id}`);
assert.equal(r.data.invoice.seller, 'mario_sells'); assert.equal(r.data.invoice.amount, '10.5'); step('public invoice view works without sign-in');

// SPA route serves index.html
const html = await (await fetch(`${APP}/i/${inv.id}`)).text();
assert.ok(html.includes('pi-sdk.js')); step('/i/<id> serves the app page');

// buyer pays the wrong amount -> rejected at approval
let { data: p0 } = await call(MOCK, '/_test/buyer-pays', { method: 'POST', body: { invoiceId: inv.id, amount: 1 } });
r = await call(APP, '/api/payments/approve', { method: 'POST', token: 'tok-buyer', body: { paymentId: p0.paymentId } });
assert.equal(r.status, 400); step('wrong amount refused at approval');

// buyer tries to approve someone else's payment
let { data: pX } = await call(MOCK, '/_test/buyer-pays', { method: 'POST', body: { invoiceId: inv.id, amount: 10.5, uid: 'uid-other' } });
r = await call(APP, '/api/payments/approve', { method: 'POST', token: 'tok-buyer', body: { paymentId: pX.paymentId } });
assert.equal(r.status, 403); step("another user's payment refused");

// happy path
let { data: p1 } = await call(MOCK, '/_test/buyer-pays', { method: 'POST', body: { invoiceId: inv.id, amount: 10.5 } });
r = await call(APP, '/api/payments/approve', { method: 'POST', token: 'tok-buyer', body: { paymentId: p1.paymentId } });
assert.equal(r.status, 200, JSON.stringify(r.data)); step('payment approved');
const { data: c1 } = await call(MOCK, '/_test/chain-confirms', { method: 'POST', body: { paymentId: p1.paymentId } });
r = await call(APP, '/api/payments/complete', { method: 'POST', token: 'tok-buyer', body: { paymentId: p1.paymentId, txid: c1.txid } });
assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.invoice.status, 'paid'); step('payment completed, invoice paid');

// completing twice does not double count
r = await call(APP, '/api/payments/complete', { method: 'POST', token: 'tok-buyer', body: { paymentId: p1.paymentId, txid: c1.txid } });
assert.equal(r.status, 200); step('repeat completion is harmless');

// paid invoice cannot be paid again
let { data: p2 } = await call(MOCK, '/_test/buyer-pays', { method: 'POST', body: { invoiceId: inv.id, amount: 10.5 } });
r = await call(APP, '/api/payments/approve', { method: 'POST', token: 'tok-buyer', body: { paymentId: p2.paymentId } });
assert.equal(r.status, 409); step('paid invoice refuses a second payment');

// reusable link takes two payments; second one recovered via the incomplete-payment path
for (let i = 0; i < 2; i++) {
  const { data: pl } = await call(MOCK, '/_test/buyer-pays', { method: 'POST', body: { invoiceId: link.id, amount: 2 } });
  r = await call(APP, '/api/payments/approve', { method: 'POST', token: 'tok-buyer', body: { paymentId: pl.paymentId } });
  assert.equal(r.status, 200);
  const { data: cl } = await call(MOCK, '/_test/chain-confirms', { method: 'POST', body: { paymentId: pl.paymentId } });
  if (i === 0) r = await call(APP, '/api/payments/complete', { method: 'POST', token: 'tok-buyer', body: { paymentId: pl.paymentId, txid: cl.txid } });
  else r = await call(APP, '/api/payments/incomplete', { method: 'POST', token: 'tok-buyer', body: { paymentId: pl.paymentId } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
step('reusable link paid twice (once through incomplete-payment recovery)');

// give background payouts a moment
await sleep(1500);
r = await call(APP, `/api/invoices/${inv.id}`, { token: 'tok-seller' });
const pay = r.data.payments[0];
assert.equal(pay.payout_status, 'sent', JSON.stringify(pay)); assert.equal(pay.fee, '0.105'); assert.equal(pay.payout_amount, '10.395');
step('seller payout sent: 10.395 Pi after 1% fee');
r = await call(APP, `/api/invoices/${link.id}`, { token: 'tok-seller' });
assert.equal(r.data.invoice.paidCount, 2); assert.equal(r.data.invoice.paidTotal, '4');
assert.ok(r.data.payments.every((p) => p.payout_status === 'sent' && p.fee === '0.02' && p.payout_amount === '1.98'), JSON.stringify(r.data.payments));
step('link payouts sent: 1.98 Pi each');

const state = (await call(MOCK, '/_test/state')).data;
assert.equal(state.submitted.length, 3); step('exactly 3 signed payout transactions on the (mock) chain, each checked for signature, amount, destination, memo');

r = await call(APP, '/api/invoices', { token: 'tok-seller' });
assert.equal(r.data.totals.payments, 3); assert.equal(r.data.totals.gross, '14.5'); assert.equal(r.data.totals.paidOut, '14.355');
step('dashboard totals: 3 payments, 14.5 Pi received, 14.355 Pi paid out');

// other sellers cannot see it
r = await call(APP, `/api/invoices/${inv.id}`, { token: 'tok-buyer' });
assert.equal(r.status, 404); step("buyers can't open a seller's invoice details");

// cancel
r = await call(APP, `/api/invoices/${link.id}/cancel`, { method: 'POST', token: 'tok-seller' });
assert.equal(r.status, 200);
r = await call(APP, `/api/public/invoices/${link.id}`);
assert.equal(r.data.invoice.status, 'cancelled'); step('seller can cancel a link');
console.log('\nAll tests passed.');
