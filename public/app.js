// Circulus Invoice front end. Plain JavaScript, no build step.
import qrcode from '/vendor/qrcode.mjs';

const $app = document.getElementById('app');
const $who = document.getElementById('who');
const $toast = document.getElementById('toast');

// In the hosted preview the router reads the #hash instead of the path.
const PREVIEW = !!window.CIRCULUS_PREVIEW;

const state = {
  config: null,
  user: null,          // { uid, username } once signed in
  accessToken: null,
  piReady: null,       // promise for Pi.init
  demo: false,         // sample shop: no sign-in, nothing is saved or paid
};

// ---------------------------------------------------------------- utilities

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (a) => Number(a).toLocaleString('en-US', { maximumFractionDigits: 7 });
const fmtPi = (a) => `${num(a)} Pi`;
const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const inPiBrowser = () => /PiBrowser/i.test(navigator.userAgent);
const invoiceUrl = (id) => `${location.origin}/i/${id}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Info toasts hide after 4 seconds. Errors stay until tapped, so they are never missed.
function toast(msg, kind = 'info') {
  $toast.textContent = msg;
  $toast.className = `toast ${kind}`;
  $toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  $toast.hidden = false;
  clearTimeout(toast.t);
  if (kind !== 'error') toast.t = setTimeout(() => { $toast.hidden = true; }, 4000);
}

async function api(path, { method = 'GET', body, auth = false } = {}) {
  if (state.demo) return demoApi(path, { method, body });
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

// ---------------------------------------------------------------- sample shop (demo mode)
// Lets anyone, including people outside the Pi Browser, try the whole flow with
// made-up data. Nothing is sent to the server and no Pi moves.

const DAY = 86_400_000;
const demo = {
  user: { uid: 'demo', username: 'sunrise_bakes' },
  invoices: [
    { id: 'Dm7SourDgh', kind: 'invoice', title: 'Sourdough loaf, large', note: 'Ready for pickup Saturday 9am', amount: '3.5', status: 'paid', createdAt: Date.now() - 0.3 * DAY, paidCount: 1 },
    { id: 'DmC0ffee24', kind: 'link', title: 'Morning coffee', note: 'Thanks for stopping by!', amount: '1.2', status: 'open', createdAt: Date.now() - 9 * DAY, paidCount: 24 },
    { id: 'DmCake0016', kind: 'invoice', title: 'Birthday cake, 16 slices', note: '50% now, the rest on pickup', amount: '18', status: 'open', createdAt: Date.now() - 1 * DAY, paidCount: 0 },
    { id: 'DmCroiss06', kind: 'invoice', title: 'Croissant box (6)', note: '', amount: '4.8', status: 'paid', createdAt: Date.now() - 2 * DAY, paidCount: 1 },
    { id: 'DmWorkshp1', kind: 'invoice', title: 'Bread workshop seat', note: 'Sunday 2pm, flour provided', amount: '12', status: 'cancelled', createdAt: Date.now() - 4 * DAY, paidCount: 0 },
  ],
  buyers: ['crumb_lover', 'pi_neighbor', 'maria.k', 'jt_runs', 'lena_v', 'oak_street'],
};
function demoPayments(inv) {
  const n = Math.min(inv.paidCount, 6);
  return Array.from({ length: n }, (_, i) => ({
    buyer_username: demo.buyers[i % demo.buyers.length], amount: inv.amount, status: 'completed',
    completed_at: Date.now() - (i + 1) * 0.37 * DAY, payout_status: 'sent',
  }));
}
async function demoApi(path, { method, body }) {
  await sleep(220); // feel like a real request
  let m;
  const find = (id) => demo.invoices.find((x) => x.id === id);
  if (path === '/api/config') return { network: 'Pi Mainnet', sandbox: false, feePercent: '1', minFee: '0.01' };
  if (path === '/api/invoices' && method === 'GET') {
    const paid = demo.invoices.reduce((s, i) => s + Number(i.amount) * i.paidCount, 0);
    return {
      user: demo.user,
      invoices: demo.invoices.map((i) => ({ ...i, seller: demo.user.username, paidTotal: String(Number(i.amount) * i.paidCount) })),
      totals: { payments: demo.invoices.reduce((s, i) => s + i.paidCount, 0), gross: paid.toFixed(2), paidOut: (paid * 0.99).toFixed(2) },
    };
  }
  if (path === '/api/invoices' && method === 'POST') {
    const inv = { id: `Dm${Math.random().toString(36).slice(2, 10)}`, kind: body.kind, title: body.title || 'Untitled', note: body.note || '', amount: String(Number(body.amount) || 1), status: 'open', createdAt: Date.now(), paidCount: 0 };
    demo.invoices.unshift(inv);
    return { invoice: { ...inv, seller: demo.user.username } };
  }
  if ((m = path.match(/^\/api\/invoices\/(\w+)\/cancel$/))) { const i = find(m[1]); if (i) i.status = 'cancelled'; return { ok: true }; }
  if ((m = path.match(/^\/api\/invoices\/(\w+)$/))) {
    const i = find(m[1]); if (!i) throw new Error('Invoice not found');
    return { invoice: { ...i, seller: demo.user.username }, payments: demoPayments(i) };
  }
  if ((m = path.match(/^\/api\/public\/invoices\/(\w+)$/))) {
    const i = find(m[1]); if (!i) throw new Error('This invoice does not exist');
    return { invoice: { ...i, seller: demo.user.username }, network: 'Pi Mainnet', fee: '0.01' };
  }
  throw new Error('Not available in the sample shop');
}

// ---------------------------------------------------------------- Pi SDK

function initPi() {
  if (!state.piReady) {
    state.piReady = (async () => {
      if (!window.Pi) throw new Error('The Pi SDK did not load');
      await state.configReady; // sandbox flag comes from the server's config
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
    // wallet_address is needed so Circulus can pay sellers (app-to-user payments).
    window.Pi.authenticate(['username', 'payments', 'wallet_address'], (p) => { pending = p; }),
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
  if (state.demo) return sleep(1400).then(() => ({ txid: 'demo4f9c2a7e1b05d38c6a2f', invoice }));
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

// App paths look like /new, /invoice/<id>, /i/<id>. The sample shop adds /demo in front.
// In the preview, #home is "/" and other paths use "-" for "/" (#demo-new is /demo/new).
const currentPath = () => {
  if (!PREVIEW) return location.pathname;
  const h = location.hash.slice(1) || 'home';
  return h === 'home' ? '/' : '/' + h.replace(/-/g, '/');
};
const href = (p) => {
  const full = state.demo ? `/demo${p === '/' ? '' : p}` : p;
  if (!PREVIEW) return full;
  return full === '/' ? '#home' : `#${full.slice(1).replace(/\//g, '-')}`;
};
function go(p) {
  const target = href(p);
  if (PREVIEW) location.hash = target; else { history.pushState({}, '', target); render(); }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || PREVIEW) return;
  if (a.origin === location.origin) { e.preventDefault(); history.pushState({}, '', a.pathname); render(); }
});
window.addEventListener(PREVIEW ? 'hashchange' : 'popstate', render);

async function render() {
  let path = currentPath();
  state.demo = path === '/demo' || path.startsWith('/demo/');
  if (state.demo) { path = path.slice(5) || '/'; state.user = demo.user; }
  else if (state.user?.uid === 'demo') state.user = null;
  renderWho();
  window.scrollTo(0, 0);
  let m;
  try {
    if ((m = path.match(/^\/i\/([A-Za-z0-9]+)$/))) return await renderPay(m[1]);
    if ((m = path.match(/^\/invoice\/([A-Za-z0-9]+)$/))) return await renderSellerInvoice(m[1]);
    if (path === '/new') return renderNew();
    return await renderHome();
  } catch (e) {
    $app.innerHTML = `<section class="card view"><h2>Something went wrong</h2><p class="hint">${esc(e.message)}</p><a class="btn" href="${href('/')}" data-link>Back to start</a></section>`;
  }
}

function renderWho() {
  $who.innerHTML = state.user ? `<span class="chip"><span class="avatar">${esc(state.user.username.slice(0, 1))}</span>@${esc(state.user.username)}</span>` : '';
}

// ---------------------------------------------------------------- small UI helpers

const statusLabel = (st) => ({ open: 'Open', paid: 'Paid', cancelled: 'Cancelled' }[st] || esc(st));
const money = (a, cls = '') => `<span class="money ${cls}">${num(a)}<span class="unit">Pi</span></span>`;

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

// Count a number up from 0, for the dashboard totals.
function countUp(el, to, ms = 900) {
  const target = Number(to) || 0;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || target === 0) return;
  const t0 = performance.now();
  const unit = el.querySelector('.unit')?.outerHTML || '';
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const v = target * (1 - Math.pow(1 - k, 3));
    el.innerHTML = `${num(k < 1 ? v.toFixed(2) : target)}${unit}`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const skeleton = {
  list: () => `<div class="view"><div class="skel skel-stats"></div><div class="skel skel-row" style="height:58px"></div>${'<div class="skel skel-row"></div>'.repeat(3)}</div>`,
  ticket: () => `<div class="view"><div class="skel skel-ticket"></div><div class="skel skel-row"></div></div>`,
};

const ICON = {
  tick: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M10 21 l7 7 l14 -15" fill="none" stroke="#03201C" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  receipt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
  loop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
};

function qrSvg(text) {
  // High error correction so the Circulus mark can sit in the middle.
  const qr = qrcode(0, 'H');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true }).replace(/fill="black"/g, 'fill="#05080E"').replace(/fill="white"/g, 'fill="#F2EEE6"');
}
const qrBlock = (url, cls = '') => `<div class="qr ${cls}" aria-label="QR code for the payment link">${qrSvg(url)}<img class="mark" src="/assets/logo.svg" alt="" /></div>`;

const demoBar = () => (state.demo ? `<div class="demo-bar"><span>Sample shop. Nothing here is real.</span><a href="${PREVIEW ? '#home' : '/'}" ${PREVIEW ? '' : 'data-link'}>Leave</a></div>` : '');

// ---------------------------------------------------------------- views

async function renderHome() {
  if (!state.user) {
    $app.innerHTML = `
      <div class="view">
        <section class="hero">
          <h1>Get paid in Pi with a link or a QR&nbsp;code.</h1>
          <p class="lead">Make an invoice in seconds. Your buyer taps the link or scans the code, pays in the Pi Browser, and the Pi lands in your wallet.</p>
        </section>
        <div class="showcase" aria-hidden="true">
          <div class="glow"></div>
          <div class="float">
            <div class="ticket mini">
              <div class="top">
                <p class="from"><span class="avatar">s</span><span><b>@sunrise_bakes</b></span></p>
                <h2>Sourdough loaf, large</h2>
                ${money('3.5', 'big')}
              </div>
              <div class="perf"></div>
              <div class="bottom"><span class="fine">Scan to pay<br/>in the Pi Browser</span>${qrBlock('https://circulus-invoice.mariussextus.workers.dev/demo/i/Dm7SourDgh')}</div>
              <span class="stamp">PAID</span>
            </div>
          </div>
        </div>
        <div>
          <button id="signin" class="btn primary big block">Sign in with Pi to start selling</button>
          <a class="btn block" href="${PREVIEW ? '#demo' : '/demo'}" ${PREVIEW ? '' : 'data-link'}>Try the sample shop first</a>
          ${inPiBrowser() ? '' : '<p class="hint center">Sign-in and payments work inside the Pi Browser.</p>'}
        </div>
        <section class="trust">
          <div>${ICON.key}Pi sign-in only</div>
          <div>${ICON.send}Paid out to your wallet</div>
          <div>${ICON.shield}No email or phone asked</div>
        </section>
        <section class="steps">
          <div class="step"><span>1</span><div><h3>Create</h3><p>Name it and set the amount in Pi.</p></div></div>
          <div class="step"><span>2</span><div><h3>Share</h3><p>Send the link in a chat, or show the QR at your counter.</p></div></div>
          <div class="step"><span>3</span><div><h3>Get paid</h3><p>The buyer pays in Pi and you see it paid right away.</p></div></div>
        </section>
        <section class="card quote">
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
    <a class="row" href="${href(`/invoice/${inv.id}`)}" data-link>
      <span class="ico">${inv.kind === 'link' ? ICON.loop : ICON.receipt}</span>
      <div>
        <div class="row-title">${esc(inv.title)}</div>
        <div class="row-sub">${inv.kind === 'link' ? `Reusable link, paid ${inv.paidCount} ${inv.paidCount === 1 ? 'time' : 'times'}` : fmtDate(inv.createdAt)}</div>
      </div>
      <div class="row-right">
        ${money(inv.amount)}
        <span class="status s-${esc(inv.status)}">${statusLabel(inv.status)}</span>
      </div>
    </a>`).join('');
  $app.innerHTML = `
    <div class="view">
      ${demoBar()}
      <div class="hello"><h1>Your sales</h1><span>@${esc(data.user?.username || state.user.username)}</span></div>
      <section class="balance">
        <small>Received</small>
        <span class="money" id="gross">${num(data.totals.gross)}<span class="unit">Pi</span></span>
        <div class="split">
          <div><small>Sent to your wallet</small><b>${num(data.totals.paidOut)}<span class="unit">Pi</span></b></div>
          <div><small>Payments</small><b>${data.totals.payments}</b></div>
        </div>
      </section>
      <a class="btn primary big block" href="${href('/new')}" data-link>${ICON.plus}New invoice</a>
      <section class="list">
        <h2>Invoices</h2>
        ${rows || '<p class="empty">No invoices yet.<br/>Make your first one above.</p>'}
      </section>
    </div>`;
  countUp(document.getElementById('gross'), data.totals.gross);
}

function renderNew() {
  if (!state.user) return go('/');
  $app.innerHTML = `
    <div class="view">
      ${demoBar()}
      <section class="card">
        <h2>New invoice</h2>
        <form id="f" class="form" autocomplete="off">
          <div class="amount-wrap">
            <label for="amount">Amount</label>
            <div class="amount-field">
              <input id="amount" name="amount" inputmode="decimal" required placeholder="0" pattern="^\\d+(\\.\\d{1,7})?$" />
              <span class="suffix">Pi</span>
            </div>
            <div class="chips" id="chips">${['1', '3.14', '5', '10', '25'].map((v) => `<button type="button" data-v="${v}">${v}</button>`).join('')}</div>
          </div>
          <label>What is it for?
            <input id="title" name="title" maxlength="80" required placeholder="Haircut, Order #12, Math tutoring…" />
          </label>
          <label>Note for the buyer <span class="fine">(optional)</span>
            <textarea id="note" name="note" maxlength="280" rows="2" placeholder="Thanks for your order!"></textarea>
          </label>
          <fieldset class="seg">
            <label><input type="radio" name="kind" value="invoice" checked /> <span>One-time invoice</span></label>
            <label><input type="radio" name="kind" value="link" /> <span>Reusable link</span></label>
          </fieldset>
          <div class="feehint" id="feehint"></div>
          <button class="btn primary big block">Create invoice</button>
        </form>
      </section>
    </div>`;
  const f = document.getElementById('f');
  const fe = f.elements;
  const hint = document.getElementById('feehint');
  const chips = document.getElementById('chips');
  const pct = state.config?.feePercent ?? 1;
  const min = state.config?.minFee ?? 0.01;
  const updateHint = () => {
    const a = Number(fe.amount.value);
    for (const c of chips.children) c.classList.toggle('on', c.dataset.v === fe.amount.value);
    if (!a) { hint.innerHTML = `<span>Circulus keeps ${pct}% (at least ${min} Pi) to cover the payout to you.</span>`; return; }
    const fee = Math.min(a, Math.max(Number(min), a * Number(pct) / 100));
    hint.innerHTML = `<span>You receive after the ${pct}% fee</span><b>${fmtPi((a - fee).toFixed(7))}</b>`;
  };
  chips.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; fe.amount.value = b.dataset.v; updateHint(); fe.title.focus(); };
  fe.amount.oninput = updateHint; updateHint();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button.primary');
    setBusy(btn, 'Creating…');
    try {
      const { invoice } = await api('/api/invoices', {
        method: 'POST', auth: true,
        body: { title: fe.title.value, amount: fe.amount.value.trim(), note: fe.note.value, kind: fe.kind.value },
      });
      go(`/invoice/${invoice.id}`);
    } catch (err) { toast(err.message, 'error'); clearBusy(btn); }
  };
}

async function renderSellerInvoice(id) {
  if (!state.user) return go('/');
  $app.innerHTML = skeleton.ticket();
  const { invoice, payments } = await api(`/api/invoices/${id}`, { auth: true });
  const url = state.demo ? `${location.origin}/demo/i/${invoice.id}` : invoiceUrl(invoice.id);
  const payRows = payments.map((p) => `
    <div class="row">
      <span class="avatar lg">${esc((p.buyer_username || 'b').slice(0, 1))}</span>
      <div>
        <div class="row-title">${p.buyer_username ? '@' + esc(p.buyer_username) : 'Buyer'}</div>
        <div class="row-sub">${p.completed_at ? fmtDate(p.completed_at) : esc(p.status)}${p.payout_status ? `, payout ${esc(p.payout_status)}` : ''}</div>
      </div>
      <div class="row-right">${money(p.amount)}</div>
    </div>`).join('');
  $app.innerHTML = `
    <div class="view">
      ${demoBar()}
      <section class="ticket">
        <div class="top">
          <div class="inv-head">
            <span class="status s-${esc(invoice.status)}">${statusLabel(invoice.status)}</span>
            <span class="kind">${invoice.kind === 'link' ? 'Reusable link' : 'One-time invoice'}</span>
          </div>
          <h2>${esc(invoice.title)}</h2>
          ${money(invoice.amount, 'big')}
          ${invoice.note ? `<p class="note">${esc(invoice.note)}</p>` : ''}
        </div>
        ${invoice.status === 'open' ? `
        <div class="perf"></div>
        <div class="bottom">
          ${qrBlock(url)}
          <p class="hint center">Buyers scan this with the Pi Browser, or open the link.</p>
          <div class="linkbox"><input readonly value="${esc(url)}" id="lnk" aria-label="Payment link" /><button class="btn sm" id="copy">Copy</button></div>
          <button class="btn primary big block" id="share">${ICON.share}Share link</button>
          <button class="btn ghost block" id="cancel">Cancel invoice</button>
        </div>` : ''}
      </section>
      <section class="list">
        <h2>Payments</h2>
        ${payRows || '<p class="empty">No payments yet.</p>'}
      </section>
      <a class="btn ghost block" href="${href('/')}" data-link>← Back to your sales</a>
    </div>`;

  const copy = document.getElementById('copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1400); }
    catch { document.getElementById('lnk').select(); toast('Press and hold to copy the link'); }
  };
  const share = document.getElementById('share');
  if (share) share.onclick = async () => {
    const text = `Pay ${fmtPi(invoice.amount)} for ${invoice.title}: ${url}`;
    try {
      if (!state.demo && window.Pi?.openShareDialog && inPiBrowser()) { await initPi(); window.Pi.openShareDialog('Circulus Invoice', text); }
      else if (navigator.share) await navigator.share({ title: 'Circulus Invoice', text, url });
      else { await navigator.clipboard.writeText(text); toast('Link copied'); }
    } catch { /* closed share sheet */ }
  };
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = async () => {
    if (!PREVIEW && !confirm('Cancel this invoice? Buyers will no longer be able to pay it.')) return;
    setBusy(cancel, 'Cancelling…');
    try { await api(`/api/invoices/${id}/cancel`, { method: 'POST', auth: true }); toast('Invoice cancelled'); render(); }
    catch (e) { toast(e.message, 'error'); clearBusy(cancel); }
  };
}

async function renderPay(id) {
  $app.innerHTML = skeleton.ticket();
  const { invoice, network } = await api(`/api/public/invoices/${id}`);
  const open = invoice.status === 'open';
  const showCopy = !state.demo && !inPiBrowser();
  $app.innerHTML = `
    <div class="view">
      ${demoBar()}
      <section class="ticket">
        <div class="top">
          <p class="from"><span class="avatar lg">${esc(invoice.seller.slice(0, 1))}</span><span>Payment request from<br/><b>@${esc(invoice.seller)}</b></span></p>
          <h2>${esc(invoice.title)}</h2>
          ${money(invoice.amount, 'big')}
          ${invoice.note ? `<p class="note">${esc(invoice.note)}</p>` : ''}
        </div>
        <div class="perf"></div>
        <div class="bottom" id="paybox">
        ${open
          ? `<button id="pay" class="btn primary big block">Pay ${fmtPi(invoice.amount)}</button>
             <p class="secure">${ICON.lock}You confirm it in your own Pi Wallet${network === 'Pi Testnet' ? ', using Test-Pi' : ''}</p>
             ${showCopy ? `<div class="notice">Paying works in the <b>Pi Browser</b>. If you're in another browser, copy this link and open it there.</div>
             <div class="linkbox"><input readonly value="${esc(location.href)}" id="lnk" aria-label="This page's link" /><button class="btn sm" id="copy">Copy</button></div>` : ''}`
          : `<div class="notice center">${invoice.status === 'paid' ? 'This invoice has been paid. Thank you!' : 'This invoice was cancelled by the seller.'}</div>`}
        </div>
      </section>
      <p class="fine center">Payments go through Circulus, which sends the Pi on to the seller.</p>
    </div>`;

  const copy = document.getElementById('copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1400); }
    catch { document.getElementById('lnk').select(); }
  };
  const pay = document.getElementById('pay');
  if (pay) pay.onclick = async () => {
    setBusy(pay, state.demo ? 'Paying…' : 'Opening Pi Wallet…');
    try {
      if (!state.demo) await signIn();
      const result = await payWithPi(invoice);
      document.getElementById('paybox').innerHTML = `
        <div class="success">
          <div class="tick">${ICON.tick}</div>
          <h3>Paid</h3>
          <p>You paid ${fmtPi(invoice.amount)} to @${esc(invoice.seller)}.</p>
          <p class="fine mono">tx ${esc(result.txid.slice(0, 10))}…${esc(result.txid.slice(-6))}</p>
        </div>`;
    } catch (e) {
      clearBusy(pay);
      toast(e.cancelled ? 'Payment cancelled' : e.message, e.cancelled ? 'info' : 'error');
    }
  };
}

// ---------------------------------------------------------------- start

(function start() {
  // Draw the first screen straight away; the server's config loads alongside it.
  state.configReady = (PREVIEW ? demoApi('/api/config', {}) : api('/api/config'))
    .then((c) => { state.config = c; })
    .catch(() => { state.config = { sandbox: false, feePercent: '1', minFee: '0.01' }; });
  // Only start the Pi SDK early inside the Pi Browser. On PiNet (a normal
  // browser) visitors can view invoices without signing in.
  if (inPiBrowser() && !PREVIEW) initPi().catch(() => {});
  // Screens animate in on later navigations only, never on the first paint.
  render().finally(() => requestAnimationFrame(() => document.documentElement.classList.add('navigated')));
  $toast.onclick = () => { if ($toast.classList.contains('error')) $toast.hidden = true; };
})();
