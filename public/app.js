// Circulus Invoice front end. Plain JavaScript, no build step.
import qrcode from '/vendor/qrcode.mjs';

const $app = document.getElementById('app');
const $who = document.getElementById('who');
const $toast = document.getElementById('toast');

const state = {
  config: null,
  user: null,          // { uid, username } once signed in
  accessToken: null,
  piReady: null,       // promise for Pi.init
};

// ---------------------------------------------------------------- utilities

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtPi = (a) => `${Number(a).toLocaleString('en-US', { maximumFractionDigits: 7 })} Pi`;
const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const inPiBrowser = () => /PiBrowser/i.test(navigator.userAgent);
const invoiceUrl = (id) => `${location.origin}/i/${id}`;

function toast(msg, kind = 'info') {
  $toast.textContent = msg;
  $toast.className = `toast ${kind}`;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.hidden = true; }, 4000);
}

async function api(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------- Pi SDK

function initPi() {
  if (!state.piReady) {
    state.piReady = (async () => {
      if (!window.Pi) throw new Error('The Pi SDK did not load');
      await window.Pi.init({ version: '2.0', sandbox: !!state.config?.sandbox });
    })();
  }
  return state.piReady;
}

// Called by the Pi SDK at sign-in if a payment was left unfinished.
async function onIncompletePaymentFound(payment) {
  try {
    await api('/api/payments/incomplete', { method: 'POST', auth: true, body: { paymentId: payment.identifier } });
  } catch (e) {
    console.warn('Could not recover payment', e);
  }
}

async function signIn() {
  if (state.user) return state.user;
  if (!window.Pi) throw new Error('Open this page in the Pi Browser to sign in');
  await initPi();
  // Sign in first, then recover any unfinished payment with the new token.
  // Outside the Pi Browser the SDK never answers, so give up after 20 seconds.
  let pending = null;
  const auth = await Promise.race([
    window.Pi.authenticate(['username', 'payments'], (p) => { pending = p; }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Sign-in did not finish. Open this page in the Pi Browser and try again.')), 20000)),
  ]);
  state.accessToken = auth.accessToken;
  const { user } = await api('/api/me', { method: 'POST', auth: true }); // verified by our server with Pi
  state.user = user;
  if (pending) await onIncompletePaymentFound(pending);
  renderWho();
  return user;
}

function payWithPi(invoice) {
  return new Promise((resolve, reject) => {
    window.Pi.createPayment(
      {
        amount: Number(invoice.amount),
        memo: `${invoice.title} (to @${invoice.seller})`.slice(0, 100),
        metadata: { invoiceId: invoice.id },
      },
      {
        onReadyForServerApproval: (paymentId) => {
          api('/api/payments/approve', { method: 'POST', auth: true, body: { paymentId } })
            .catch((e) => reject(e));
        },
        onReadyForServerCompletion: (paymentId, txid) => {
          api('/api/payments/complete', { method: 'POST', auth: true, body: { paymentId, txid } })
            .then((r) => resolve({ paymentId, txid, invoice: r.invoice }))
            .catch(reject);
        },
        onCancel: (paymentId) => {
          api('/api/payments/cancelled', { method: 'POST', auth: true, body: { paymentId } }).catch(() => {});
          reject(Object.assign(new Error('Payment cancelled'), { cancelled: true }));
        },
        onError: (error) => reject(error instanceof Error ? error : new Error(String(error?.message || error))),
      }
    );
  });
}

// ---------------------------------------------------------------- routing

function go(path) {
  history.pushState({}, '', path);
  render();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a && a.origin === location.origin) { e.preventDefault(); go(a.pathname); }
});
window.addEventListener('popstate', render);

async function render() {
  const path = location.pathname;
  let m;
  try {
    if ((m = path.match(/^\/i\/([A-Za-z0-9]+)$/))) return await renderPay(m[1]);
    if ((m = path.match(/^\/invoice\/([A-Za-z0-9]+)$/))) return await renderSellerInvoice(m[1]);
    if (path === '/new') return renderNew();
    return await renderHome();
  } catch (e) {
    $app.innerHTML = `<section class="card"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a class="btn" href="/" data-link>Back to start</a></section>`;
  }
}

function renderWho() {
  $who.innerHTML = state.user ? `<span class="chip">@${esc(state.user.username)}</span>` : '';
}

// ---------------------------------------------------------------- small UI helpers

// "12.5" -> big display number with a smaller "Pi" unit
const money = (a) => `<span class="money">${Number(a).toLocaleString('en-US', { maximumFractionDigits: 7 })}<span class="unit">Pi</span></span>`;

// Busy state that keeps the button at full strength and its width steady.
function setBusy(btn, label) {
  if (!btn.dataset.rest) btn.dataset.rest = btn.innerHTML;
  btn.style.minWidth = `${btn.offsetWidth}px`;
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(label)}`;
}
function clearBusy(btn) {
  btn.removeAttribute('aria-busy');
  if (btn.dataset.rest) btn.innerHTML = btn.dataset.rest;
  delete btn.dataset.rest;
  btn.style.minWidth = '';
}

const skeleton = {
  list: () => `<div class="view"><div class="skel skel-stats"></div><div class="skel skel-row" style="height:58px"></div>${'<div class="skel skel-row"></div>'.repeat(3)}</div>`,
  ticket: () => `<div class="view"><div class="skel skel-ticket"></div><div class="skel skel-row"></div></div>`,
};

const TICK = '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M10 21 l7 7 l14 -15" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// ---------------------------------------------------------------- views

async function renderHome() {
  if (!state.user) {
    $app.innerHTML = `
      <div class="view">
        <section class="hero">
          <span class="eyebrow">For small sellers</span>
          <h1>Get paid in Pi with a <span class="hl">link</span> or a <span class="hl">QR&nbsp;code</span>.</h1>
          <p class="lead">Make an invoice in seconds. Your buyer taps the link or scans the code, pays in the Pi Browser, and the Pi lands in your wallet.</p>
          <button id="signin" class="btn primary big block">Sign in with Pi to start selling</button>
          ${inPiBrowser() ? '' : '<p class="hint center">Sign-in and payments work inside the Pi Browser. You can look around here first.</p>'}
        </section>
        <div class="ticket-demo" aria-hidden="true">
          <div class="t"><small>Fresh sourdough loaf</small><div>${money('3.5')}</div></div>
          <div class="t"><small>Haircut · @mario_sells</small><div>${money('10')}</div><span class="paid">PAID</span><span class="dots"><i></i><i></i><i></i></span></div>
        </div>
        <section class="steps">
          <div class="step"><span>1</span><div><h3>Create</h3><p>Enter what it is for and the amount in Pi.</p></div></div>
          <div class="step"><span>2</span><div><h3>Share</h3><p>Send the link in a chat, or show the QR code at your stall.</p></div></div>
          <div class="step"><span>3</span><div><h3>Get paid</h3><p>The buyer pays in Pi. You see it paid, and the Pi is sent on to your wallet.</p></div></div>
        </section>
        <section class="card soft">
          <h3>Made for small sellers</h3>
          <p>Barbers, tutors, bakers, market stalls and freelancers. One-time invoices for a single job, or a reusable link for something you sell every day.</p>
        </section>
      </div>`;
    document.getElementById('signin').onclick = async (e) => {
      const btn = e.currentTarget;
      setBusy(btn, 'Signing in…');
      try { await signIn(); render(); } catch (err) { toast(err.message, 'error'); clearBusy(btn); }
    };
    return;
  }

  $app.innerHTML = skeleton.list();
  const data = await api('/api/invoices', { auth: true });
  const rows = data.invoices.map((inv) => `
    <a class="row" href="/invoice/${inv.id}" data-link>
      <div>
        <div class="row-title">${esc(inv.title)}</div>
        <div class="row-sub">${inv.kind === 'link' ? `Reusable link · paid ${inv.paidCount}×` : fmtDate(inv.createdAt)}</div>
      </div>
      <div class="row-right">
        ${money(inv.amount)}
        <span class="status s-${inv.status}">${inv.status}</span>
      </div>
    </a>`).join('');
  $app.innerHTML = `
    <div class="view">
      <div class="hello"><h1>Your sales</h1></div>
      <section class="stats">
        <div class="main"><small>Received</small>${money(data.totals.gross)}</div>
        <div><small>Sent to your wallet</small>${money(data.totals.paidOut)}</div>
        <div><small>Payments</small><span class="count">${data.totals.payments}</span></div>
      </section>
      <a class="btn primary big block" href="/new" data-link>+ New invoice</a>
      <section class="list">
        <h2>Invoices</h2>
        ${rows || '<p class="empty">No invoices yet.<br/>Make your first one above.</p>'}
      </section>
    </div>`;
}

function renderNew() {
  if (!state.user) return go('/');
  $app.innerHTML = `
    <section class="card view">
      <h2>New invoice</h2>
      <form id="f" class="form" autocomplete="off">
        <label>What is it for?
          <input name="title" maxlength="80" required placeholder="Haircut, Order #12, Math tutoring…" />
        </label>
        <label>Amount
          <span class="amount-field">
            <input name="amount" inputmode="decimal" required placeholder="0" pattern="^\\d+(\\.\\d{1,7})?$" />
            <span class="suffix">Pi</span>
          </span>
        </label>
        <label>Note for the buyer <span class="fine">(optional)</span>
          <textarea name="note" maxlength="280" rows="2" placeholder="Thanks for your order!"></textarea>
        </label>
        <fieldset class="seg">
          <label><input type="radio" name="kind" value="invoice" checked /> <span>One-time invoice</span></label>
          <label><input type="radio" name="kind" value="link" /> <span>Reusable link</span></label>
        </fieldset>
        <div class="feehint" id="feehint"></div>
        <button class="btn primary big block">Create invoice</button>
      </form>
    </section>`;
  const f = document.getElementById('f');
  const hint = document.getElementById('feehint');
  const pct = state.config?.feePercent ?? 1;
  const min = state.config?.minFee ?? 0.01;
  const updateHint = () => {
    const a = Number(f.amount.value);
    if (!a) { hint.innerHTML = `<span>Circulus keeps ${pct}% (at least ${min} Pi) to cover the payout to you.</span>`; return; }
    const fee = Math.min(a, Math.max(Number(min), a * Number(pct) / 100));
    hint.innerHTML = `<span>You receive after the ${pct}% fee</span><b>${fmtPi((a - fee).toFixed(7))}</b>`;
  };
  f.amount.oninput = updateHint; updateHint();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button');
    setBusy(btn, 'Creating…');
    try {
      const { invoice } = await api('/api/invoices', {
        method: 'POST', auth: true,
        body: { title: f.title.value, amount: f.amount.value.trim(), note: f.note.value, kind: f.kind.value },
      });
      go(`/invoice/${invoice.id}`);
    } catch (err) { toast(err.message, 'error'); clearBusy(btn); }
  };
}

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

async function renderSellerInvoice(id) {
  if (!state.user) return go('/');
  $app.innerHTML = skeleton.ticket();
  const { invoice, payments } = await api(`/api/invoices/${id}`, { auth: true });
  const url = invoiceUrl(invoice.id);
  const payRows = payments.map((p) => `
    <div class="row">
      <div>
        <div class="row-title">${p.buyer_username ? '@' + esc(p.buyer_username) : 'Buyer'}</div>
        <div class="row-sub">${p.completed_at ? fmtDate(p.completed_at) : esc(p.status)}${p.payout_status ? ' · payout ' + esc(p.payout_status) : ''}</div>
      </div>
      <div class="row-right">${money(p.amount)}</div>
    </div>`).join('');
  $app.innerHTML = `
    <div class="view">
      <section class="ticket">
        <div class="top">
          <div class="inv-head">
            <span class="status s-${invoice.status}">${invoice.status}</span>
            <span class="kind">${invoice.kind === 'link' ? 'Reusable link' : 'One-time invoice'}</span>
          </div>
          <h2>${esc(invoice.title)}</h2>
          <span class="money big">${Number(invoice.amount).toLocaleString('en-US', { maximumFractionDigits: 7 })}<span class="unit">Pi</span></span>
          ${invoice.note ? `<p class="note">${esc(invoice.note)}</p>` : ''}
        </div>
        ${invoice.status === 'open' ? `
        <div class="perf"></div>
        <div class="bottom">
          <div class="qr" aria-label="QR code for the payment link">${qrSvg(url)}</div>
          <p class="hint center">Buyers scan this with the Pi Browser, or open the link.</p>
          <div class="linkbox"><input readonly value="${esc(url)}" id="lnk" /><button class="btn" id="copy">Copy</button></div>
          <button class="btn primary big block" id="share">Share link</button>
          <button class="btn ghost block" id="cancel">Cancel invoice</button>
        </div>` : ''}
      </section>
      <section class="list">
        <h2>Payments</h2>
        ${payRows || '<p class="empty">No payments yet.</p>'}
      </section>
      <a class="btn ghost block" href="/" data-link>← Back to your sales</a>
    </div>`;

  const copy = document.getElementById('copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); }
    catch { document.getElementById('lnk').select(); toast('Press and hold to copy the link'); }
  };
  const share = document.getElementById('share');
  if (share) share.onclick = async () => {
    const text = `Pay ${fmtPi(invoice.amount)} for ${invoice.title}: ${url}`;
    try {
      if (window.Pi?.openShareDialog) { await initPi(); window.Pi.openShareDialog('Circulus Invoice', text); }
      else if (navigator.share) await navigator.share({ title: 'Circulus Invoice', text, url });
      else { await navigator.clipboard.writeText(text); toast('Link copied'); }
    } catch { /* closed share sheet */ }
  };
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = async () => {
    if (!confirm('Cancel this invoice? Buyers will no longer be able to pay it.')) return;
    setBusy(cancel, 'Cancelling…');
    try { await api(`/api/invoices/${id}/cancel`, { method: 'POST', auth: true }); toast('Invoice cancelled'); render(); }
    catch (e) { toast(e.message, 'error'); clearBusy(cancel); }
  };
}

async function renderPay(id) {
  $app.innerHTML = skeleton.ticket();
  const { invoice, network } = await api(`/api/public/invoices/${id}`);
  const open = invoice.status === 'open';
  const payLabel = `Pay ${fmtPi(invoice.amount)}`;
  $app.innerHTML = `
    <div class="view">
      <section class="ticket">
        <div class="top">
          <p class="from">Payment request from <b>@${esc(invoice.seller)}</b></p>
          <h2>${esc(invoice.title)}</h2>
          <span class="money big">${Number(invoice.amount).toLocaleString('en-US', { maximumFractionDigits: 7 })}<span class="unit">Pi</span></span>
          ${invoice.note ? `<p class="note">${esc(invoice.note)}</p>` : ''}
        </div>
        <div class="perf"></div>
        <div class="bottom" id="paybox">
        ${open
          ? `<button id="pay" class="btn primary big block">${payLabel}</button>
             <p class="hint center">You'll confirm the payment in your Pi Wallet.${network === 'Pi Testnet' ? ' This is a test invoice using Test-Pi.' : ''}</p>
             ${inPiBrowser() ? '' : `<div class="notice">Paying works in the <b>Pi Browser</b>. If you're in another browser, copy this link and open it there.</div>
             <div class="linkbox"><input readonly value="${esc(location.href)}" id="lnk" /><button class="btn" id="copy">Copy</button></div>`}`
          : `<div class="notice center">${invoice.status === 'paid' ? 'This invoice has been paid. Thank you!' : 'This invoice was cancelled by the seller.'}</div>`}
        </div>
      </section>
      <p class="fine center">Payments go through Circulus, which sends the Pi on to the seller.</p>
    </div>`;

  const copy = document.getElementById('copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); }
    catch { document.getElementById('lnk').select(); }
  };
  const pay = document.getElementById('pay');
  if (pay) pay.onclick = async () => {
    setBusy(pay, 'Opening Pi Wallet…');
    try {
      await signIn();
      const result = await payWithPi(invoice);
      document.getElementById('paybox').innerHTML = `
        <div class="success">
          <div class="tick">${TICK}</div>
          <h3>Paid</h3>
          <p>You paid ${fmtPi(invoice.amount)} to @${esc(invoice.seller)}.</p>
          <p class="fine">Transaction ${esc(result.txid.slice(0, 10))}…${esc(result.txid.slice(-6))}</p>
        </div>`;
    } catch (e) {
      clearBusy(pay);
      toast(e.cancelled ? 'Payment cancelled' : e.message, e.cancelled ? 'info' : 'error');
    }
  };
}

// ---------------------------------------------------------------- start

(async function start() {
  try { state.config = await api('/api/config'); } catch { state.config = { sandbox: false, feePercent: '1', minFee: '0.01' }; }
  // Only start the Pi SDK early inside the Pi Browser. On PiNet (a normal
  // browser) visitors can view invoices without signing in.
  if (inPiBrowser()) initPi().catch(() => {});
  render();
})();
