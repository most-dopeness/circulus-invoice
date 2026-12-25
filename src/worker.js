// Circulus Invoice — Cloudflare Worker backend.
// Serves the API under /api/*, the Pi domain validation file, and leaves
// everything else to the static files in /public.
import { parseAmount, formatAmount, computeFee, numberToUnits } from './money.js';
import * as pi from './pi.js';
import { SCHEMA_SQL } from './schema.js';

// ---------------------------------------------------------------------------
// Helpers

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
const fail = (status, error) => json({ error }, status);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const now = () => Date.now();
const piNetworkName = (env) => (String(env.PI_NETWORK).toLowerCase() === 'mainnet' ? 'Pi Network' : 'Pi Testnet');

function newId() {
  // 10 characters from an unambiguous alphabet (no 0/O/1/l/I)
  const alphabet = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function cleanText(s, max) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Structured JSON logs, searchable in Workers Logs.
const logError = (message, fields = {}) => console.error(JSON.stringify({ message, ...fields }));

const MAX_BODY = 16_384;
async function readJson(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) throw new HttpError(413, 'Request too large');
  // Read at most MAX_BODY bytes, even when the client sends no length.
  let text = '';
  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new HttpError(413, 'Request too large'); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  }
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

const schemaReady = new Set();
async function ensureSchema(env) {
  const key = env.PI_NETWORK_ROLE || 'main';
  if (schemaReady.has(key)) return;
  // Creates the tables on first use, so there is no migration step to run by hand.
  await env.DB.batch(SCHEMA_SQL.map((sql) => env.DB.prepare(sql)));
  schemaReady.add(key);
}

// ---------------------------------------------------------------------------
// Two Pi apps, one Worker.
// Pi lets only one portal app verify an address, and a Mainnet app needs a paired
// Testnet app. So the Testnet app lives at <name>-testnet.<subdomain>.workers.dev,
// a tiny Worker in testnet/ that hands every request to this one. Requests that
// arrive on that address get the Testnet keys and a separate Testnet database;
// the main address keeps its own settings (PI_NETWORK, PI_API_KEY, ...).
export const isTestnetHost = (hostname) => /^[^.]+-testnet\./.test(hostname);
export function envFor(hostname, env) {
  if (!isTestnetHost(hostname)) return env;
  return {
    ...env,
    PI_NETWORK_ROLE: 'testnet',
    PI_NETWORK: 'testnet',
    DB: env.DB_TESTNET || env.DB,
    PI_API_KEY: env.PI_API_KEY_TESTNET,
    APP_WALLET_SEED: env.APP_WALLET_SEED_TESTNET,
    PI_VALIDATION_KEY: env.PI_VALIDATION_KEY_TESTNET,
  };
}

async function requireUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const user = await pi.verifyUser(env, token);
  if (!user) throw new HttpError(401, 'Please sign in with Pi again');
  return user;
}

function publicInvoice(inv) {
  return {
    id: inv.id,
    kind: inv.kind,
    seller: inv.seller_username,
    title: inv.title,
    note: inv.note,
    amount: inv.amount,
    status: inv.status,
    createdAt: inv.created_at,
    paidCount: inv.paid_count,
  };
}

// ---------------------------------------------------------------------------
// Invoices (seller side)

async function createInvoice(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const units = parseAmount(body.amount);
  if (units === null) throw new HttpError(400, 'Enter an amount between 0.0000001 and 1,000,000 Pi');
  const title = cleanText(body.title, 80);
  if (!title) throw new HttpError(400, 'Add a short title, like "Haircut" or "Order #12"');
  const note = cleanText(body.note, 280);
  const kind = body.kind === 'link' ? 'link' : 'invoice';

  // Light rate limit: 50 new invoices per seller per hour.
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM invoices WHERE seller_uid = ? AND created_at > ?'
  ).bind(user.uid, now() - 3_600_000).first();
  if (recent && recent.n >= 50) throw new HttpError(429, 'Too many new invoices this hour. Try again later.');

  const inv = {
    id: newId(), kind, seller_uid: user.uid, seller_username: user.username,
    title, note, amount: formatAmount(units), status: 'open', created_at: now(), paid_count: 0,
  };
  await env.DB.prepare(
    `INSERT INTO invoices (id, kind, seller_uid, seller_username, title, note, amount, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(inv.id, inv.kind, inv.seller_uid, inv.seller_username, inv.title, inv.note, inv.amount, inv.status, inv.created_at).run();
  return json({ invoice: publicInvoice(inv) }, 201);
}

async function listMyInvoices(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    'SELECT * FROM invoices WHERE seller_uid = ? ORDER BY created_at DESC LIMIT 100'
  ).bind(user.uid).all();
  const totals = await env.DB.prepare(
    `SELECT COUNT(*) AS payments,
            COALESCE(SUM(CAST(p.amount AS REAL)), 0) AS gross,
            COALESCE(SUM(CASE WHEN p.payout_status = 'sent' THEN CAST(p.payout_amount AS REAL) ELSE 0 END), 0) AS paidOut
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE i.seller_uid = ? AND p.status = 'completed'`
  ).bind(user.uid).first();
  return json({
    user,
    invoices: results.map((r) => ({ ...publicInvoice(r), paidTotal: formatAmount(r.paid_units) })),
    totals: {
      payments: totals?.payments || 0,
      gross: Number(totals?.gross || 0).toFixed(7).replace(/\.?0+$/, ''),
      paidOut: Number(totals?.paidOut || 0).toFixed(7).replace(/\.?0+$/, ''),
    },
  });
}

async function invoiceDetailForSeller(request, env, id) {
  const user = await requireUser(request, env);
  const inv = await env.DB.prepare('SELECT * FROM invoices WHERE id = ?').bind(id).first();
  if (!inv || inv.seller_uid !== user.uid) throw new HttpError(404, 'Invoice not found');
  const { results } = await env.DB.prepare(
    `SELECT payment_id, buyer_username, amount, status, txid, completed_at, fee, payout_amount, payout_status, payout_txid
       FROM payments WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 200`
  ).bind(id).all();
  return json({ invoice: { ...publicInvoice(inv), paidTotal: formatAmount(inv.paid_units) }, payments: results });
}

async function cancelInvoice(request, env, id) {
  const user = await requireUser(request, env);
  const inv = await env.DB.prepare('SELECT * FROM invoices WHERE id = ?').bind(id).first();
  if (!inv || inv.seller_uid !== user.uid) throw new HttpError(404, 'Invoice not found');
  if (inv.status !== 'open') throw new HttpError(409, 'Only open invoices can be cancelled');
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ? AND status = 'approved'"
  ).bind(id).first();
  if (pending?.n) throw new HttpError(409, 'A buyer is paying right now. Try again in a minute.');
  await env.DB.prepare("UPDATE invoices SET status = 'cancelled' WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

// Public view: anyone with the link can see it, no sign-in needed (PiNet friendly).
async function publicInvoiceView(env, id) {
  const inv = await env.DB.prepare('SELECT * FROM invoices WHERE id = ?').bind(id).first();
  if (!inv) throw new HttpError(404, 'This invoice does not exist');
  const fee = computeFee(parseAmount(inv.amount), env.FEE_PERCENT, env.MIN_FEE);
  return json({ invoice: publicInvoice(inv), network: piNetworkName(env), fee: formatAmount(fee) });
}

// ---------------------------------------------------------------------------
// Payments (buyer side). Flow from the Pi SDK:
//   1. onReadyForServerApproval(paymentId)  -> POST /api/payments/approve
//   2. buyer signs in the Pi Wallet
//   3. onReadyForServerCompletion(id, txid) -> POST /api/payments/complete
//   4. Circulus pays the seller (A2U payout)

function checkPaymentMatches(env, payment, inv, buyer) {
  if (!payment || payment.identifier === undefined) throw new HttpError(400, 'Unknown payment');
  if (payment.network !== piNetworkName(env)) throw new HttpError(400, 'Payment is on the wrong Pi network');
  if (payment.direction && payment.direction !== 'user_to_app') throw new HttpError(400, 'Unexpected payment direction');
  if (buyer && payment.user_uid !== buyer.uid) throw new HttpError(403, 'This payment belongs to another user');
  if (!inv) throw new HttpError(404, 'Invoice not found');
  const paid = numberToUnits(payment.amount);
  if (paid === null || paid !== parseAmount(inv.amount)) throw new HttpError(400, 'Amount does not match the invoice');
}

async function approve(request, env) {
  const buyer = await requireUser(request, env);
  const { paymentId } = await readJson(request);
  if (!paymentId || typeof paymentId !== 'string') throw new HttpError(400, 'Missing paymentId');

  const payment = await pi.getPayment(env, paymentId);
  const invoiceId = payment?.metadata?.invoiceId;
  const inv = invoiceId ? await env.DB.prepare('SELECT * FROM invoices WHERE id = ?').bind(invoiceId).first() : null;
  checkPaymentMatches(env, payment, inv, buyer);

  if (payment.status?.developer_approved) return json({ ok: true, alreadyApproved: true });
  if (inv.status !== 'open') {
    await pi.cancelPayment(env, paymentId).catch(() => {});
    throw new HttpError(409, inv.status === 'paid' ? 'This invoice is already paid' : 'This invoice was cancelled');
  }
  if (inv.kind === 'invoice') {
    // One buyer at a time on a single-use invoice.
    const busy = await env.DB.prepare(
      "SELECT payment_id FROM payments WHERE invoice_id = ? AND status = 'approved' AND payment_id != ? AND created_at > ?"
    ).bind(inv.id, paymentId, now() - 10 * 60_000).first();
    if (busy) {
      await pi.cancelPayment(env, paymentId).catch(() => {});
      throw new HttpError(409, 'Someone else is paying this invoice right now');
    }
  }

  await env.DB.prepare(
    `INSERT INTO payments (payment_id, invoice_id, buyer_uid, buyer_username, amount, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'approved', ?)
     ON CONFLICT(payment_id) DO NOTHING`
  ).bind(paymentId, inv.id, buyer.uid, buyer.username, inv.amount, now()).run();
  await pi.approvePayment(env, paymentId);
  return json({ ok: true });
}

// Shared by /complete, incomplete-payment recovery and the cron job.
async function finishPayment(env, paymentId, txid, ctx) {
  const payment = await pi.getPayment(env, paymentId);
  const invoiceId = payment?.metadata?.invoiceId;
  const inv = invoiceId ? await env.DB.prepare('SELECT * FROM invoices WHERE id = ?').bind(invoiceId).first() : null;
  checkPaymentMatches(env, payment, inv, null);
  const chainTxid = payment.transaction?.txid;
  if (!chainTxid || chainTxid !== txid) throw new HttpError(400, 'Transaction not found for this payment');
  if (!payment.transaction.verified && !payment.status?.transaction_verified) {
    throw new HttpError(409, 'The Pi blockchain has not confirmed this payment yet');
  }

  if (!payment.status?.developer_completed) {
    await pi.completePayment(env, paymentId, txid);
  }

  const amountUnits = parseAmount(inv.amount);
  const fee = computeFee(amountUnits, env.FEE_PERCENT, env.MIN_FEE);
  const payout = amountUnits - fee;

  // Make sure we have a row (e.g. a payment recovered after the app was closed).
  await env.DB.prepare(
    `INSERT INTO payments (payment_id, invoice_id, buyer_uid, buyer_username, amount, status, created_at)
     VALUES (?, ?, ?, '', ?, 'approved', ?) ON CONFLICT(payment_id) DO NOTHING`
  ).bind(paymentId, inv.id, payment.user_uid, inv.amount, now()).run();
  // Mark it completed exactly once; only the run that flips it updates the invoice.
  const flip = await env.DB.prepare(
    `UPDATE payments SET status = 'completed', txid = ?, completed_at = ?, fee = ?, payout_amount = ?, payout_status = ?
      WHERE payment_id = ? AND status != 'completed'`
  ).bind(txid, now(), formatAmount(fee), formatAmount(payout), payout > 0n ? 'pending' : 'sent', paymentId).run();
  if (!flip.meta || flip.meta.changes !== 1) return { invoice: inv, alreadyDone: true };
  await env.DB.prepare(
    `UPDATE invoices SET paid_count = paid_count + 1, paid_units = paid_units + ?,
            status = CASE WHEN kind = 'invoice' THEN 'paid' ELSE status END WHERE id = ?`
  ).bind(Number(amountUnits), inv.id).run();

  if (payout > 0n) {
    const job = payoutSeller(env, paymentId).catch((e) => logError('payout failed', { paymentId, error: e.message }));
    if (ctx) ctx.waitUntil(job); else await job;
  }
  return { invoice: { ...inv, status: inv.kind === 'invoice' ? 'paid' : inv.status } };
}

async function complete(request, env, ctx) {
  await requireUser(request, env);
  const { paymentId, txid } = await readJson(request);
  if (!paymentId || !txid) throw new HttpError(400, 'Missing paymentId or txid');
  const { invoice } = await finishPayment(env, paymentId, txid, ctx);
  return json({ ok: true, invoice: publicInvoice(invoice) });
}

// Called from the Pi SDK's onIncompletePaymentFound at sign-in.
async function recoverIncomplete(request, env, ctx) {
  await requireUser(request, env);
  const { paymentId } = await readJson(request);
  if (!paymentId) throw new HttpError(400, 'Missing paymentId');
  const payment = await pi.getPayment(env, paymentId);
  const txid = payment?.transaction?.txid;
  if (txid) {
    await finishPayment(env, paymentId, txid, ctx);
    return json({ ok: true, recovered: 'completed' });
  }
  // No blockchain transaction yet: cancel so the buyer can start over.
  await pi.cancelPayment(env, paymentId).catch(() => {});
  await env.DB.prepare("UPDATE payments SET status = 'cancelled' WHERE payment_id = ? AND status = 'approved'").bind(paymentId).run();
  return json({ ok: true, recovered: 'cancelled' });
}

async function cancelled(request, env) {
  await requireUser(request, env);
  const { paymentId } = await readJson(request);
  if (!paymentId) throw new HttpError(400, 'Missing paymentId');
  await env.DB.prepare("UPDATE payments SET status = 'cancelled' WHERE payment_id = ? AND status = 'approved'").bind(paymentId).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Seller payouts (app wallet -> seller), with retries

const PAYOUT_LOCK_MS = 10 * 60_000; // longer than the 180 s transaction time limit

async function payoutSeller(env, paymentId) {
  if (!env.APP_WALLET_SEED) {
    await markPayout(env, paymentId, 'failed', { error: 'APP_WALLET_SEED is not set' });
    return;
  }
  // Claim the payout so two runs can never pay the same seller twice. A claim
  // older than 10 minutes is stale: any transaction it signed has expired.
  const claim = await env.DB.prepare(
    `UPDATE payments SET payout_status = 'sending', payout_locked_at = ?, payout_attempts = payout_attempts + 1
      WHERE payment_id = ? AND status = 'completed'
        AND (payout_status IN ('pending', 'failed') OR (payout_status = 'sending' AND payout_locked_at < ?))`
  ).bind(now(), paymentId, now() - PAYOUT_LOCK_MS).run();
  if (!claim.meta || claim.meta.changes !== 1) return;

  const row = await env.DB.prepare(
    'SELECT p.*, i.seller_uid, i.title FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.payment_id = ?'
  ).bind(paymentId).first();
  try {
    let a2u;
    if (row.payout_payment_id) {
      a2u = await pi.getPayment(env, row.payout_payment_id);
    } else {
      a2u = await pi.createA2UPayment(env, {
        amount: Number(row.payout_amount),
        memo: `Circulus Invoice payout: ${row.title}`.slice(0, 100),
        metadata: { kind: 'payout', sourcePaymentId: paymentId, invoiceId: row.invoice_id },
        uid: row.seller_uid,
      });
      await env.DB.prepare('UPDATE payments SET payout_payment_id = ? WHERE payment_id = ?').bind(a2u.identifier, paymentId).run();
    }
    if (a2u.status?.cancelled || a2u.status?.user_cancelled) {
      // Start a fresh payout next time.
      await env.DB.prepare("UPDATE payments SET payout_payment_id = NULL, payout_status = 'failed', payout_error = 'cancelled' WHERE payment_id = ?").bind(paymentId).run();
      return;
    }
    const txid = await pi.submitA2U(env, a2u); // returns the existing txid if one is already linked
    await env.DB.prepare('UPDATE payments SET payout_txid = ? WHERE payment_id = ?').bind(txid, paymentId).run();
    if (!a2u.status?.developer_completed) await pi.completePayment(env, a2u.identifier, txid);
    await markPayout(env, paymentId, 'sent', { txid });
  } catch (e) {
    await markPayout(env, paymentId, 'failed', { error: String(e.message || e).slice(0, 300) });
    throw e;
  }
}

async function markPayout(env, paymentId, status, { txid = null, error = null }) {
  await env.DB.prepare(
    'UPDATE payments SET payout_status = ?, payout_txid = COALESCE(?, payout_txid), payout_error = ? WHERE payment_id = ?'
  ).bind(status, txid, error, paymentId).run();
}

async function retryPayouts(env) {
  await ensureSchema(env);
  // A payout whose blockchain transaction went through but was never marked
  // complete blocks new payouts. Finish those first.
  try {
    const { incomplete_server_payments: stuck = [] } = await pi.getIncompleteServerPayments(env);
    for (const p of stuck) {
      if (p.transaction?.txid) {
        await pi.completePayment(env, p.identifier, p.transaction.txid);
        const src = p.metadata?.sourcePaymentId;
        if (src) await markPayout(env, src, 'sent', { txid: p.transaction.txid });
      }
    }
  } catch (e) {
    logError('incomplete server payments check failed', { error: e.message });
  }
  const { results } = await env.DB.prepare(
    `SELECT payment_id FROM payments
      WHERE status = 'completed' AND payout_attempts < 20 AND completed_at < ?
        AND (payout_status IN ('pending', 'failed') OR (payout_status = 'sending' AND payout_locked_at < ?))
      ORDER BY completed_at LIMIT 10`
  ).bind(now() - 60_000, now() - PAYOUT_LOCK_MS).all();
  for (const r of results) {
    // One at a time: the app wallet's sequence number must go up in order.
    await payoutSeller(env, r.payment_id).catch((e) => logError('retry payout failed', { paymentId: r.payment_id, error: e.message }));
  }
}

// ---------------------------------------------------------------------------
// Router

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const { pathname } = url;
  const m = request.method;

  if (pathname === '/validation-key.txt') {
    return new Response(env.PI_VALIDATION_KEY || 'validation key not set', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

  await ensureSchema(env);
  if (pathname === '/api/config' && m === 'GET') {
    return json({ network: piNetworkName(env), sandbox: env.PI_SANDBOX === 'true', feePercent: env.FEE_PERCENT, minFee: env.MIN_FEE });
  }
  if (pathname === '/api/me' && m === 'POST') return json({ user: await requireUser(request, env) });
  if (pathname === '/api/invoices' && m === 'POST') return createInvoice(request, env);
  if (pathname === '/api/invoices' && m === 'GET') return listMyInvoices(request, env);

  let match = pathname.match(/^\/api\/invoices\/([A-Za-z0-9]{6,20})$/);
  if (match && m === 'GET') return invoiceDetailForSeller(request, env, match[1]);
  match = pathname.match(/^\/api\/invoices\/([A-Za-z0-9]{6,20})\/cancel$/);
  if (match && m === 'POST') return cancelInvoice(request, env, match[1]);
  match = pathname.match(/^\/api\/public\/invoices\/([A-Za-z0-9]{6,20})$/);
  if (match && m === 'GET') return publicInvoiceView(env, match[1]);

  if (pathname === '/api/payments/approve' && m === 'POST') return approve(request, env);
  if (pathname === '/api/payments/complete' && m === 'POST') return complete(request, env, ctx);
  if (pathname === '/api/payments/incomplete' && m === 'POST') return recoverIncomplete(request, env, ctx);
  if (pathname === '/api/payments/cancelled' && m === 'POST') return cancelled(request, env);

  return fail(404, 'Not found');
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, envFor(new URL(request.url).hostname, env), ctx);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      if (e instanceof pi.PiApiError) {
        logError('Pi API error', { error: e.message, status: e.status, path: new URL(request.url).pathname, body: e.body });
        return fail(502, 'Pi Network did not accept the request. Please try again.');
      }
      logError('unhandled error', { error: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined, path: new URL(request.url).pathname });
      return fail(500, 'Something went wrong. Please try again.');
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(retryPayouts(env));
    // The Testnet app's payouts too, once its keys are set.
    if (env.DB_TESTNET && env.PI_API_KEY_TESTNET) {
      const t = envFor('x-testnet.workers.dev', env);
      ctx.waitUntil(ensureSchema(t).then(() => retryPayouts(t)));
    }
  },
};
