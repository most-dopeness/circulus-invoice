// Pi Platform API and app-to-user (A2U) payouts.
// Mirrors the official pi-backend package (pi-apps/pi-nodejs), rewritten with
// fetch so it runs on Cloudflare Workers.
import { Keypair, TransactionBuilder, Operation, Asset, Memo, Account } from '@stellar/stellar-base';

const API_BASE = 'https://api.minepi.com/v2';
const HORIZON = {
  'Pi Network': 'https://api.mainnet.minepi.com',
  'Pi Testnet': 'https://api.testnet.minepi.com',
};

export class PiApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function call(env, path, { method = 'GET', body, auth } = {}) {
  const res = await fetch(`${env.PI_API_BASE || API_BASE}${path}`, {
    method,
    headers: {
      Authorization: auth,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new PiApiError(`Pi API ${method} ${path} failed (${res.status})`, res.status, data);
  return data;
}

const keyAuth = (env) => `Key ${env.PI_API_KEY}`;

// ---- Users ---------------------------------------------------------------

// Verify a user's access token with Pi and return { uid, username }.
// Results are cached for a few minutes per Worker instance.
const meCache = new Map();
export async function verifyUser(env, accessToken) {
  if (!accessToken || typeof accessToken !== 'string' || accessToken.length > 4096) return null;
  const hit = meCache.get(accessToken);
  if (hit && hit.expires > Date.now()) return hit.user;
  try {
    const me = await call(env, '/me', { auth: `Bearer ${accessToken}` });
    if (!me || !me.uid) return null;
    const user = { uid: me.uid, username: me.username || '' };
    if (meCache.size > 500) meCache.clear();
    meCache.set(accessToken, { user, expires: Date.now() + 5 * 60_000 });
    return user;
  } catch (e) {
    if (e instanceof PiApiError && e.status === 401) return null;
    throw e;
  }
}

// ---- Payments (buyer to app) ----------------------------------------------

export const getPayment = (env, id) => call(env, `/payments/${encodeURIComponent(id)}`, { auth: keyAuth(env) });
export const approvePayment = (env, id) => call(env, `/payments/${encodeURIComponent(id)}/approve`, { method: 'POST', auth: keyAuth(env) });
export const completePayment = (env, id, txid) => call(env, `/payments/${encodeURIComponent(id)}/complete`, { method: 'POST', auth: keyAuth(env), body: { txid } });
export const cancelPayment = (env, id) => call(env, `/payments/${encodeURIComponent(id)}/cancel`, { method: 'POST', auth: keyAuth(env) });

// ---- Payouts (app to seller) ------------------------------------------------

export const createA2UPayment = (env, { amount, memo, metadata, uid }) =>
  call(env, '/payments', { method: 'POST', auth: keyAuth(env), body: { payment: { amount, memo, metadata, uid } } });

export const getIncompleteServerPayments = (env) =>
  call(env, '/payments/incomplete_server_payments', { auth: keyAuth(env) });

async function horizon(env, network, path, init) {
  const base = env.PI_HORIZON_OVERRIDE || HORIZON[network];
  if (!base) throw new Error(`Unknown Pi network: ${network}`);
  const res = await fetch(base + path, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const codes = data?.extras?.result_codes ? JSON.stringify(data.extras.result_codes) : res.status;
    throw new Error(`Horizon ${path} failed: ${codes}`);
  }
  return data;
}

// Build, sign and submit the blockchain transaction for an A2U payment.
// `payment` is the PaymentDTO returned by createA2UPayment or getPayment.
// Returns the txid (transaction hash).
export async function submitA2U(env, payment) {
  if (payment.transaction?.txid) return payment.transaction.txid;
  const keypair = Keypair.fromSecret(env.APP_WALLET_SEED);
  if (payment.from_address !== keypair.publicKey()) {
    throw new Error('APP_WALLET_SEED is not the seed of this app\'s wallet');
  }
  const network = payment.network; // "Pi Network" or "Pi Testnet"
  const acct = await horizon(env, network, `/accounts/${keypair.publicKey()}`);
  const feeStats = await horizon(env, network, '/fee_stats');
  const baseFee = String(feeStats?.last_ledger_base_fee || '100000');
  const now = Math.floor(Date.now() / 1000);

  const tx = new TransactionBuilder(new Account(keypair.publicKey(), acct.sequence), {
    fee: baseFee,
    networkPassphrase: network,
    timebounds: { minTime: 0, maxTime: now + 180 },
  })
    .addOperation(Operation.payment({
      destination: payment.to_address,
      asset: Asset.native(),
      amount: Number(payment.amount).toFixed(7),
    }))
    .addMemo(Memo.text(payment.identifier))
    .build();
  tx.sign(keypair);

  const result = await horizon(env, network, '/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'tx=' + encodeURIComponent(tx.toXDR()),
  });
  return result.hash || result.id;
}
