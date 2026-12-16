// A tiny stand-in for the Pi Platform API and Pi Horizon, for local testing.
// Run: node test/mock-pi.mjs  (listens on :8788)
import http from 'node:http';
import { Keypair, TransactionBuilder, StrKey } from '@stellar/stellar-base';

export const APP_SEED = Keypair.random().secret();
const appKp = Keypair.fromSecret(process.env.MOCK_APP_SEED || APP_SEED);
const sellerKp = Keypair.random();
const users = {
  'tok-seller': { uid: 'uid-seller', username: 'mario_sells' },
  'tok-buyer': { uid: 'uid-buyer', username: 'happy_buyer' },
};
const payments = new Map();
const submitted = [];
let seq = 1000n;
let n = 0;

const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => d += c); req.on('end', () => r(d)); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const auth = req.headers.authorization || '';
  const body = await readBody(req);

  // --- test helpers
  if (p === '/_test/buyer-pays') { // simulate buyer creating a U2A payment in the wallet
    const { invoiceId, amount, uid = 'uid-buyer' } = JSON.parse(body);
    const id = `u2a_${++n}`;
    payments.set(id, { identifier: id, user_uid: uid, amount, memo: 'test', metadata: { invoiceId }, from_address: 'GBUYER', to_address: appKp.publicKey(), direction: 'user_to_app', network: 'Pi Testnet', status: { developer_approved: false, transaction_verified: false, developer_completed: false, cancelled: false, user_cancelled: false }, transaction: null });
    return send(res, 200, { paymentId: id });
  }
  if (p === '/_test/chain-confirms') { // simulate the blockchain tx for a U2A payment
    const { paymentId } = JSON.parse(body);
    const pay = payments.get(paymentId);
    pay.transaction = { txid: `tx_${paymentId}`, verified: true, _link: '' };
    pay.status.transaction_verified = true;
    return send(res, 200, { txid: pay.transaction.txid });
  }
  if (p === '/_test/state') return send(res, 200, { payments: [...payments.values()], submitted });

  // --- Pi Platform API
  if (p === '/v2/me') {
    const u = users[auth.replace('Bearer ', '')];
    return u ? send(res, 200, u) : send(res, 401, { error: 'invalid token' });
  }
  if (!auth.startsWith('Key test-api-key') && p.startsWith('/v2/payments')) return send(res, 401, { error: 'bad key' });
  let m;
  if (p === '/v2/payments' && req.method === 'POST') {
    const { payment } = JSON.parse(body);
    const id = `a2u_${++n}`;
    const dto = { identifier: id, user_uid: payment.uid, amount: payment.amount, memo: payment.memo, metadata: payment.metadata, from_address: appKp.publicKey(), to_address: sellerKp.publicKey(), direction: 'app_to_user', network: 'Pi Testnet', status: { developer_approved: true, transaction_verified: false, developer_completed: false, cancelled: false, user_cancelled: false }, transaction: null };
    payments.set(id, dto);
    return send(res, 200, dto);
  }
  if (p === '/v2/payments/incomplete_server_payments') return send(res, 200, { incomplete_server_payments: [...payments.values()].filter((x) => x.direction === 'app_to_user' && !x.status.developer_completed) });
  if ((m = p.match(/^\/v2\/payments\/([^/]+)$/))) {
    const pay = payments.get(m[1]); return pay ? send(res, 200, pay) : send(res, 404, { error: 'not found' });
  }
  if ((m = p.match(/^\/v2\/payments\/([^/]+)\/(approve|complete|cancel)$/))) {
    const pay = payments.get(m[1]); if (!pay) return send(res, 404, {});
    if (m[2] === 'approve') pay.status.developer_approved = true;
    if (m[2] === 'cancel') pay.status.cancelled = true;
    if (m[2] === 'complete') {
      const { txid } = JSON.parse(body || '{}');
      if (!pay.transaction || pay.transaction.txid !== txid) return send(res, 400, { error: 'txid mismatch' });
      pay.status.developer_completed = true;
    }
    return send(res, 200, pay);
  }

  // --- Horizon
  if ((m = p.match(/^\/horizon\/accounts\/(G[A-Z0-9]+)$/))) return send(res, 200, { id: m[1], sequence: String(seq) });
  if (p === '/horizon/fee_stats') return send(res, 200, { last_ledger_base_fee: '100000' });
  if (p === '/horizon/transactions' && req.method === 'POST') {
    const xdr = decodeURIComponent(body.replace(/^tx=/, ''));
    const tx = TransactionBuilder.fromXDR(xdr, 'Pi Testnet');
    const op = tx.operations[0];
    const hash = tx.hash().toString('hex');
    const sigOk = tx.signatures.length === 1 && appKp.verify(tx.hash(), tx.signatures[0].signature());
    const pay = payments.get(tx.memo.value.toString());
    const problems = [];
    if (!sigOk) problems.push('bad signature');
    if (!pay) problems.push('memo does not match a payment');
    else {
      if (op.destination !== pay.to_address) problems.push('wrong destination');
      if (Number(op.amount) !== Number(pay.amount)) problems.push(`wrong amount ${op.amount} vs ${pay.amount}`);
      if (tx.sequence !== String(seq + 1n)) problems.push('wrong sequence');
    }
    if (problems.length) return send(res, 400, { extras: { result_codes: { problems } } });
    seq += 1n;
    pay.transaction = { txid: hash, verified: true, _link: '' };
    submitted.push({ hash, amount: op.amount, destination: op.destination, memo: tx.memo.value.toString(), fee: tx.fee });
    return send(res, 200, { hash, id: hash });
  }
  send(res, 404, { error: 'mock: no route ' + p });
}).listen(8788, () => console.log('mock pi on :8788, app seed', appKp.secret()));
