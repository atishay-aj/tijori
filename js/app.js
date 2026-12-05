import * as C from './crypto.js';
import * as store from './store.js';
import { TYPES, TYPE_ORDER, icon } from './types.js';
import * as sync from './sync.js';
import { mergeData } from './merge.js';
import { cashflows, flowTotals, valueOf, summarize, reminders, bucket, toICS, fmtINR, fmtShort, fmtDate, fmtIn, monShort, todayISO, addDays, addMonths, addYears, days } from './calc.js';

/* ---------------- state ---------------- */

const S = {
  header: null,      // vault header (public: salts + wrapped key)
  key: null,         // AES-GCM CryptoKey, non-extractable, memory only
  data: null,        // decrypted portfolio, memory only
  view: 'home',
  groupBy: 'type',
  owner: 'all',
  query: '',
  typeFilter: null,
  masked: lsGet('tijori.masked') === '1',
  lastActive: Date.now(),
  hiddenAt: 0,
  showLater: false,
  cal: { mode: 'month', anchor: null, sel: null },
  sync: { status: 'idle', msg: '', lastSync: null, foreign: null },
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => C.b64(C.rand(9)).replace(/[+/=]/g, '');
const today = () => todayISO();
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[₹,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const money = (n) => S.masked ? '₹ ••••••' : fmtINR(n);
const short = (n) => S.masked ? '₹ •••' : fmtShort(n);
const pctOf = (a, b) => (b ? (a / b) * 100 : 0);
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }

const BANKS = ['SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank', 'Bank of Baroda', 'Punjab National Bank', 'Canara Bank', 'Union Bank of India',
  'IndusInd Bank', 'IDFC First Bank', 'Yes Bank', 'Federal Bank', 'AU Small Finance Bank', 'Bank of India', 'Indian Bank', 'India Post', 'EPFO', 'Zerodha', 'Groww', 'Kuvera'];

function blankData() {
  return {
    v: 1, createdAt: new Date().toISOString(), holdings: [], reminders: [], deleted: {}, done: {}, notified: {}, history: [], lastBackup: null,
    settings: { autoLock: 5, goldPrice: 0, goldAsOf: null, navOnline: false, notify: false, privateNotify: true, privateICS: true },
  };
}

/* ---------------- boot ---------------- */

applyTheme(lsGet('tijori.theme') || 'auto');
paintChrome();
boot();

async function boot() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!globalThis.crypto?.subtle) return gateError('This browser cannot encrypt data here. Open Tijori over https (or on localhost) in a current browser.');
  try {
    const signin = sync.configured() ? await sync.completeSignIn() : null;
    const v = await store.loadVault();
    S.header = v?.header || null;
    if (S.header) {
      renderGate('unlock');
      if (signin === 'signed-in') { S._afterSignIn = true; toast(`Signed in as ${sync.account()?.email}. Unlock to start syncing.`); }
      else if (signin) toast(signin);
      return;
    }
    if (signin && signin !== 'signed-in') { renderGate('welcome'); return gateErr(signin); }
    if (sync.configured() && sync.signedIn()) return onboardSignedIn();
    renderGate('welcome');
  } catch (e) {
    gateError('Could not open on-device storage. Private browsing can block it. ' + (e?.message || ''));
  }
}

function paintChrome() {
  const tabs = { home: ['home', 'Overview'], holdings: ['list', 'Holdings'], calendar: ['cal', 'Calendar'], reminders: ['bell', 'Reminders'], settings: ['gear', 'Settings'] };
  for (const b of $$('#tabs .tab')) b.innerHTML = icon(tabs[b.dataset.view][0]) + `<span>${tabs[b.dataset.view][1]}</span>`;
  $('[data-act="lock"]').innerHTML = icon('lock');
  $('#fab').innerHTML = icon('plus') + '<span>Add</span>';
  paintMask();
}
function paintMask() {
  const b = $('#maskBtn');
  b.innerHTML = icon(S.masked ? 'eyeoff' : 'eye');
  b.classList.toggle('on', S.masked);
  b.setAttribute('aria-pressed', String(S.masked));
  b.title = S.masked ? 'Show amounts' : 'Hide amounts';
}

/* ---------------- lock screen ---------------- */

function gateError(msg) {
  $('#main').innerHTML = `<div class="gate"><div class="card"><img class="logo" src="icons/icon.svg" alt=""><h1>Tijori</h1><p class="errbox">${esc(msg)}</p></div></div>`;
}

const GOOGLE_ICON = `<svg class="ic" viewBox="0 0 48 48" aria-hidden="true" style="stroke:none"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17.1z"/><path fill="#FBBC05" d="M10.5 28.5a14.5 14.5 0 0 1 0-9l-7.9-6.2a24 24 0 0 0 0 21.4l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2 1.4-4.7 2.3-8.7 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>`;

const FACTS = `<ul class="facts">
  <li>${icon('shield')}<span>Everything is encrypted on this device with AES-256 before it is saved. Without your passphrase the stored data is unreadable.</span></li>
  <li>${icon('lock')}<span>No tracking. Your data stays on this device; if you turn on sync, only the encrypted vault is uploaded to your own server.</span></li>
  <li>${icon('eyeoff')}<span>Locks itself when you step away.</span></li>
</ul>`;

function renderGate(step, extra = {}) {
  document.body.classList.add('locked');
  $('#fab').hidden = true;
  closeSheet();
  const main = $('#main');
  const head = `<img class="logo" src="icons/icon.svg" alt=""><h1>Tijori</h1>`;
  if (step === 'welcome') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead">A private, encrypted vault that lives on your device.</p>
      ${FACTS}
      ${sync.configured() ? `<button class="btn primary wide" data-act="google">${GOOGLE_ICON}Continue with Google</button>
      <p class="note center">Google only decides who may download your encrypted vault, so your devices stay in sync. Your passphrase never leaves this device.</p>
      <p class="errbox" id="gateErr" hidden></p>
      <button class="btn wide" data-act="gate-create">Use on this device only (no sync)</button>` : `<button class="btn primary wide" data-act="gate-create">Create my vault</button>`}
      <button class="btn ghost wide" data-act="gate-restore">${icon('upload')}Restore from an encrypted backup</button>
      <input type="file" id="restoreFile" accept=".tijori,application/json" hidden>
    </div></div>`;
  } else if (step === 'create') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead">${sync.signedIn() ? `Signed in as <b>${esc(sync.account().email)}</b>. ` : ''}Choose a passphrase. It is the only way to open your vault, and it is never stored or sent anywhere.</p>
      <form id="createForm" class="sec" autocomplete="off">
        <div class="field"><label for="p1">Passphrase</label>
          <input type="password" id="p1" autocomplete="new-password" required minlength="10" autofocus>
          <div class="meter" id="meter"><i></i><i></i><i></i><i></i></div><span class="hint" id="meterHint">Use at least 10 characters. Four or more random words work well.</span></div>
        <div class="field"><label for="p2">Type it again</label><input type="password" id="p2" autocomplete="new-password" required></div>
        <p class="errbox" id="gateErr" hidden></p>
        <button class="btn primary wide" type="submit" id="createBtn">Create encrypted vault</button>
        <button class="btn ghost wide" type="button" data-act="${sync.signedIn() ? 'google-out' : 'gate-back'}">${sync.signedIn() ? 'Use a different Google account' : 'Back'}</button>
      </form></div></div>`;
    const p1 = $('#p1');
    p1.addEventListener('input', () => {
      const s = C.passphraseStrength(p1.value);
      $('#meter').className = `meter s${p1.value.length < 10 ? Math.min(1, p1.value.length ? 1 : 0) : s.score}`;
      $('#meterHint').textContent = s.hint;
    });
    $('#createForm').addEventListener('submit', onCreate);
  } else if (step === 'recovery') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead"><b>Save your recovery key.</b> If you forget your passphrase, this key is the only way back in. Nobody, including the app, can reset it.</p>
      <div class="recovery" id="rcode">${esc(extra.recovery)}</div>
      <div class="row"><button class="btn small" data-act="copy-recovery">Copy</button><span class="note">Write it on paper or keep it in your password manager. Not in a screenshot.</span></div>
      <label class="check"><input type="checkbox" id="savedIt"> I have saved my recovery key somewhere safe.</label>
      <button class="btn primary wide" data-act="gate-enter" id="enterBtn" disabled>Open my vault</button>
    </div></div>`;
    $('#savedIt').addEventListener('change', (e) => { $('#enterBtn').disabled = !e.target.checked; });
    S._recovery = extra.recovery;
  } else if (step === 'checking') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead"><span class="spinner" style="display:inline-block;vertical-align:-3px"></span> Checking your account…</p></div></div>`;
  } else if (step === 'offline') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="errbox">${esc(extra.msg)}</p>
      <button class="btn primary wide" data-act="google-retry">${icon('refresh')}Try again</button>
      <button class="btn ghost wide" data-act="google-out">Sign out of Google</button></div></div>`;
  } else if (step === 'invite') {
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead">Signed in as <b>${esc(sync.account()?.email)}</b>. Tijori is invite-only: enter your invite code. You only need it once.</p>
      <form id="invForm" class="sec" autocomplete="off">
        <div class="field"><label for="invcode">Invite code</label><input type="text" id="invcode" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" required autofocus></div>
        <p class="errbox" id="gateErr" hidden></p>
        <button class="btn primary wide" type="submit" id="invBtn">Continue</button>
        <button class="btn ghost wide" type="button" data-act="google-out">Use a different Google account</button>
      </form></div></div>`;
    $('#invForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      busy($('#invBtn'), true, 'Checking…');
      try { await sync.redeemInvite($('#invcode').value); onboardSignedIn(); }
      catch (err) { busy($('#invBtn'), false); gateErr(err.message); }
    });
  } else if (step === 'openremote') {
    const rec = extra.rec;
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead">Signed in as <b>${esc(sync.account()?.email)}</b>. Your synced vault is ready. ${rec ? 'Enter your recovery key.' : 'Enter its passphrase to open it on this device.'}</p>
      <form id="orForm" class="sec" autocomplete="off">
        <div class="field"><label for="orsecret">${rec ? 'Recovery key' : 'Passphrase'}</label>
          <input type="${rec ? 'text' : 'password'}" id="orsecret" ${rec ? 'autocapitalize="characters" spellcheck="false"' : 'autocomplete="current-password"'} required autofocus></div>
        <p class="errbox" id="gateErr" hidden></p>
        <button class="btn primary wide" type="submit" id="orBtn">${icon('download')}Open my vault</button>
      </form>
      <button class="linkbtn" data-act="${rec ? 'remote-pass' : 'remote-rec'}">${rec ? 'Use my passphrase instead' : 'Forgot passphrase? Use recovery key'}</button>
      <button class="btn ghost wide" data-act="google-out">Use a different Google account</button></div></div>`;
    $('#orForm').addEventListener('submit', (e) => openRemoteVault(e, extra.remote, rec));
  } else if (step === 'unlock' || step === 'recover') {
    const rec = step === 'recover';
    main.innerHTML = `<div class="gate"><div class="card">${head}
      <p class="lead">${rec ? 'Enter the recovery key you saved when you created the vault.' : 'Locked. Enter your passphrase to open your vault.'}</p>
      <form id="unlockForm" class="sec" autocomplete="off">
        <div class="field"><label for="secret">${rec ? 'Recovery key' : 'Passphrase'}</label>
          <input type="${rec ? 'text' : 'password'}" id="secret" ${rec ? 'autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"' : 'autocomplete="current-password"'} required autofocus></div>
        <p class="errbox" id="gateErr" hidden></p>
        <button class="btn primary wide" type="submit" id="unlockBtn">${icon('lock')}Unlock</button>
      </form>
      <button class="linkbtn" data-act="${rec ? 'gate-unlock' : 'gate-recover'}">${rec ? 'Use my passphrase instead' : 'Forgot passphrase? Use recovery key'}</button>
    </div></div>`;
    $('#unlockForm').addEventListener('submit', (e) => onUnlock(e, rec));
    setTimeout(() => $('#secret')?.focus(), 50);
  }
}

function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spinner"></span>${label || 'Working…'}`; btn.disabled = true; }
  else { btn.innerHTML = btn.dataset.label || btn.innerHTML; btn.disabled = false; }
}
function gateErr(msg) { const e = $('#gateErr'); if (e) { e.textContent = msg; e.hidden = !msg; } }

async function onCreate(e) {
  e.preventDefault();
  const p1 = $('#p1').value, p2 = $('#p2').value;
  const s = C.passphraseStrength(p1);
  if (!s.ok) return gateErr(s.hint);
  if (p1 !== p2) return gateErr('The two passphrases do not match.');
  busy($('#createBtn'), true, 'Deriving key…');
  try {
    const { header, key, recovery } = await C.createVault(p1);
    const data = blankData();
    await store.saveVault(header, await C.seal(key, data));
    S.header = header; S._pendingKey = key; S._pendingData = data;
    await store.setMeta({ version: 0, dirty: sync.signedIn(), headerDirty: false, lastSync: null });
    store.persist();
    renderGate('recovery', { recovery });
  } catch (err) {
    busy($('#createBtn'), false);
    gateErr('Could not create the vault: ' + err.message);
  }
}

async function onUnlock(e, rec) {
  e.preventDefault();
  const secret = $('#secret').value;
  if (!secret) return;
  busy($('#unlockBtn'), true, 'Decrypting…');
  gateErr('');
  try {
    const v = await store.loadVault();
    if (!v) return renderGate('welcome');
    S.header = v.header;
    if (rec) {
      const dek = await C.unlockWithRecovery(v.header, secret, true);
      const data = await C.open(dek, v.data);
      busy($('#unlockBtn'), false);
      return askNewPassphrase(dek, data);
    }
    const key = await C.unlockWithPassphrase(v.header, secret);
    const data = await C.open(key, v.data);
    enterApp(key, data);
  } catch (err) {
    busy($('#unlockBtn'), false);
    gateErr(err instanceof C.VaultError ? err.message : 'Could not unlock: ' + err.message);
    $('#secret').select();
  }
}

/** After a recovery-key unlock: the passphrase was forgotten, so set a new one before going in. */
function askNewPassphrase(dek, data) {
  document.body.classList.add('locked');
  $('#fab').hidden = true;
  $('#main').innerHTML = `<div class="gate"><div class="card"><img class="logo" src="icons/icon.svg" alt=""><h1>New passphrase</h1>
    <p class="lead">Recovery key accepted. Choose a new passphrase for this vault.</p>
    <form id="npForm" class="sec" autocomplete="off">
      <div class="field"><label for="np1">New passphrase</label><input type="password" id="np1" autocomplete="new-password" required></div>
      <div class="field"><label for="np2">Type it again</label><input type="password" id="np2" autocomplete="new-password" required></div>
      <p class="errbox" id="gateErr" hidden></p>
      <button class="btn primary wide" type="submit" id="npBtn">Save and open</button>
    </form></div></div>`;
  $('#npForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#np1').value, b = $('#np2').value;
    const s = C.passphraseStrength(a);
    if (!s.ok) return gateErr(s.hint);
    if (a !== b) return gateErr('The two passphrases do not match.');
    busy($('#npBtn'), true, 'Re-encrypting…');
    const header = await C.rewrapPassphrase(S.header, dek, a);
    await store.saveVault(header);
    await markDirty(true);
    S.header = header;
    const key = await C.unlockWithPassphrase(header, a);
    enterApp(key, data);
    toast('Passphrase changed. Your recovery key still works.');
  });
}

// Only one tab may hold the vault open: each would save its own copy over the other's changes.
const tabs = 'BroadcastChannel' in self ? new BroadcastChannel('tijori-tabs') : null;
if (tabs) tabs.onmessage = (e) => { if (e.data === 'unlocked' && S.key) lock('Locked here because Tijori was opened in another tab.'); };

function enterApp(key, data) {
  tabs?.postMessage('unlocked');
  S._engrave = true;
  S.key = key;
  S.data = migrate(data);
  S._pendingKey = S._pendingData = S._recovery = null;
  S.lastActive = Date.now();
  document.body.classList.remove('locked');
  S.view = (location.hash.slice(1) in VIEWS) ? location.hash.slice(1) : 'home';
  if (S.data.holdings.length) save(); // records today's point on the trend line
  render();
  checkNotify();
  if (S.data.settings.navOnline) refreshNavs(true);
  syncNow({ loud: Boolean(S._afterSignIn) });
  S._afterSignIn = false;
}

/** Only web links (https) may be stored and opened: a pasted javascript: or data: link must never run. */
const safeLink = (u) => { try { const x = new URL(String(u).trim()); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
const linkLabel = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + (x.host.includes('mail.google') ? ' message' : ''); } catch { return u; } };
const last4Of = (h) => String(h.accountNo || '').replace(/\s/g, '').slice(-4) || h.last4 || '';

function migrate(d) {
  const b = blankData();
  const out = { ...b, ...d, settings: { ...b.settings, ...(d.settings || {}) } };
  for (const h of out.holdings || []) {
    if (!h.accountNo && ['fd', 'rd', 'nsc'].includes(h.type)) {
      const m = String(h.name || '').match(/\d{8,}/);
      if (m) h.accountNo = m[0];
    }
  }
  return out;
}

function lock(reason) {
  if (!S.key && !S._pendingKey) return;
  S.key = null; S.data = null; S._pendingKey = null; S._pendingData = null;
  $('#main').innerHTML = '';
  renderGate('unlock');
  if (reason) toast(reason);
}

/* auto-lock: inactivity timer, and locking when the app sits in the background */
for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) addEventListener(ev, () => { S.lastActive = Date.now(); }, { passive: true, capture: true });
setInterval(() => {
  if (!S.key) return;
  const mins = S.data.settings.autoLock;
  if (mins > 0 && Date.now() - S.lastActive > mins * 60000) lock('Locked after inactivity.');
}, 10000);
document.addEventListener('visibilitychange', () => {
  if (!S.key) return;
  if (document.hidden) {
    S.hiddenAt = Date.now();
    if (S.data.settings.autoLock === 0) lock();
  } else if (S.hiddenAt) {
    const mins = S.data.settings.autoLock;
    if (Date.now() - S.hiddenAt > Math.max(mins, 1) * 60000) lock('Locked while you were away.');
  }
});
setInterval(() => { if (S.key) checkNotify(); }, 30 * 60000);
setInterval(() => { if (S.key) syncNow(); }, 5 * 60000); // pick up changes made on your other devices
addEventListener('online', () => { if (S.key) syncNow(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.key) scheduleSync(300); });

/* ---------------- saving ---------------- */

let saving = Promise.resolve();
function save() {
  const key = S.key, data = S.data;
  if (!key || !data) return saving;
  data.updatedAt = new Date().toISOString();
  snapshot();
  saving = saving.then(async () => { await store.saveData(await C.seal(key, data)); await markDirty(); })
    .catch((e) => toast('Could not save: ' + e.message));
  scheduleSync();
  return saving;
}

/** One net-worth point per day, for the trend line. */
function snapshot() {
  const d = S.data;
  if (!d) return;
  const t = today();
  const total = Math.round(summarize(d.holdings, t, d.settings).total);
  const h = d.history;
  if (h.length && h[h.length - 1].d === t) h[h.length - 1].v = total;
  else if (d.holdings.length) h.push({ d: t, v: total });
  if (h.length > 1500) h.splice(0, h.length - 1500);
}

/* ---------------- render ---------------- */

const VIEWS = { home: renderHome, holdings: renderHoldings, calendar: renderCalendar, reminders: renderReminders, settings: renderSettings };

function render() {
  if (!S.key) return;
  for (const b of $$('#tabs .tab')) b.classList.toggle('is-active', b.dataset.view === S.view);
  const y = S._keepScroll ? scrollY : 0;
  $('#main').innerHTML = `<div class="view">${VIEWS[S.view]()}</div>`;
  $('#fab').hidden = !(S.view === 'home' || S.view === 'holdings') || !S.data.holdings.length;
  scrollTo(0, y);
  S._keepScroll = false;
  if (location.hash.slice(1) !== S.view) history.replaceState(null, '', '#' + S.view);
  updateBadge();
}
const rerender = () => { S._keepScroll = true; render(); };

function visibleHoldings() {
  const hs = S.data.holdings;
  return S.owner === 'all' ? hs : hs.filter((h) => ((h.owner || '').trim() || 'Self') === S.owner);
}
function owners() {
  return [...new Set(S.data.holdings.map((h) => (h.owner || '').trim() || 'Self'))].sort();
}
function ownerChips() {
  const os = owners();
  if (os.length < 2) return '';
  if (S.owner !== 'all' && !os.includes(S.owner)) S.owner = 'all';
  return `<div class="chips" role="group" aria-label="Whose holdings">${['all', ...os].map((o) =>
    `<button class="chip" data-act="owner" data-v="${esc(o)}" aria-pressed="${S.owner === o}">${o === 'all' ? 'Everyone' : esc(o)}</button>`).join('')}</div>`;
}
const tcolor = (t) => `var(--t-${t})`;
const titleOf = (h) => h.name || (h.type === 'bank' ? (TYPES.bank.fields[2].opts.find((o) => o[0] === h.acctType)?.[1] || 'Account') : TYPES[h.type].label);

/* Overview */
/* Security-print pattern for the total card: overlapping hypotrochoids (spirograph curves), as on banknotes and FD certificates */
let guillocheCache = '';
function guilloche(draw) {
  if (!guillocheCache) guillocheCache = buildGuilloche();
  return `<svg class="guilloche${draw ? ' draw' : ''}" viewBox="0 0 400 240" preserveAspectRatio="xMaxYMin slice" aria-hidden="true">${guillocheCache}</svg>`;
}
function buildGuilloche() {
  // interlaced wavy rings (the same pattern as the app icon), centred off the top-right corner, plus wave bands at the foot
  const ring = (cx, cy, R, a, n, ph) => {
    let p = '';
    for (let i = 0; i <= 720; i++) {
      const t = (i / 720) * Math.PI * 2, r = R + a * Math.sin(n * t + ph);
      p += (i ? 'L' : 'M') + (cx + r * Math.cos(t)).toFixed(1) + ',' + (cy + r * Math.sin(t)).toFixed(1);
    }
    return `<path d="${p}Z"/>`;
  };
  const wave = (y0, amp, freq, phase) => {
    let p = '';
    for (let x = -10; x <= 410; x += 4) p += (x > -10 ? 'L' : 'M') + x + ',' + (y0 + amp * Math.sin(x / freq + phase)).toFixed(1);
    return `<path d="${p}"/>`;
  };
  let out = '';
  for (let k = 0; k < 9; k++) for (const fam of [0, Math.PI]) out += ring(352, 30, 70 + k * 15, 7, 28, k * 0.42 + fam);
  for (let i = 0; i < 4; i++) out += wave(216 + i * 5, 6, 16, i * 0.7);
  return out;
}

function renderHome() {
  const d = S.data, t = today();
  if (!d.holdings.length) {
    return `<div class="card empty">${icon('shield')}<h3>Your vault is ready</h3>
      <p>Add your bank accounts, deposits and investments. Everything stays encrypted on this device.</p>
      <div class="row" style="justify-content:center"><button class="btn accent" data-act="add">${icon('plus')}Add first holding</button>
      <button class="btn" data-act="sample">Try with sample data</button></div></div>`;
  }
  const hs = visibleHoldings();
  const sum = summarize(hs, t, d.settings);
  const gainPct = pctOf(sum.gain, sum.invested);
  const rem = bucket(reminders({ ...d, holdings: hs }, t), t);
  const needs = [...rem.overdue, ...rem.due].filter((r) => !r.info).slice(0, 4);
  const soon = cashflows({ ...d, holdings: hs }, t, addDays(t, 14));
  const draw = S._engrave; S._engrave = false;
  const in90 = sum.rows.filter((r) => r.maturityDate && r.maturityDate >= t && days(t, r.maturityDate) <= 90);
  const monthly = hs.reduce((s, h) => s + (h.type === 'rd' && !valueOf(h, t).matured ? num(h.installment) : 0) + (h.type === 'mf' ? num(h.sipAmount) : 0) + (h.type === 'ppf' && !valueOf(h, t).matured ? num(h.siAmount) : 0), 0);
  const cash = sum.byType.find((g) => g.key === 'bank')?.value || 0;

  return `
  <section class="hero" aria-label="Total value">
    ${guilloche(draw)}
    <span class="lbl">${S.owner === 'all' ? 'Total, today' : esc(S.owner) + '’s total, today'}</span>
    <div class="big money">${money(sum.total)}</div>
    <div class="sub"><span><b class="${sum.gain >= 0 ? 'up' : 'down'}">${S.masked ? '•••' : (sum.gain >= 0 ? '+' : '−') + fmtShort(Math.abs(sum.gain)).replace('−', '') + ' (' + (gainPct >= 0 ? '+' : '−') + Math.abs(gainPct).toFixed(1) + '%)'}</b> on <b>${short(sum.invested)}</b> put in</span>
      <span>${sum.rows.length} holdings</span></div>
    ${S.owner === 'all' ? trendSVG(d.history) : ''}
  </section>
  ${ownerChips()}
  <div class="tiles">
    <div class="tile"><div class="k">In banks</div><div class="v money">${short(cash)}</div><div class="s">${sum.byType.find((g) => g.key === 'bank')?.count || 0} accounts</div></div>
    <div class="tile"><div class="k">Maturing soon</div><div class="v money">${short(in90.reduce((s, r) => s + (r.maturityValue ?? r.value), 0))}</div><div class="s">${in90.length ? in90.length + ' in 90 days' : 'none in 90 days'}</div></div>
    <div class="tile"><div class="k">Monthly debits</div><div class="v money">${short(monthly)}</div><div class="s">SIPs, RDs, PPF</div></div>
  </div>
  ${needs.length ? `<section class="sec"><h2 class="ch">Needs you <button class="linkbtn aside" data-act="go" data-v="reminders">All reminders</button></h2>
    <div class="card flush">${needs.map((r) => remRow(r, t)).join('')}</div></section>` : ''}
  <section class="sec"><h2 class="ch">Next two weeks <button class="linkbtn aside" data-act="go" data-v="calendar">Calendar</button></h2>
    <div class="card flush">${soon.length ? soon.slice(0, 6).map(flowRow).join('') : '<p class="empty-day" style="padding:14px 16px">No money due in or out.</p>'}</div></section>
  <section class="sec"><h2 class="ch">Where it sits <span class="aside">by type</span></h2>
    <div class="card"><div class="alloc-bar" role="img" aria-label="Allocation by type">${sum.byType.map((g) => `<i style="width:${pctOf(g.value, sum.total)}%;background:${tcolor(g.key)}" title="${TYPES[g.key].label}"></i>`).join('')}</div>
    <ul class="legend clickable" style="margin-top:8px">${sum.byType.map((g) => `<li data-act="type" data-v="${g.key}"><span class="dot" style="background:${tcolor(g.key)}"></span>
      <span class="nm">${TYPES[g.key].plural}<small>${g.count}</small></span><span class="amt money">${short(g.value)}</span><span class="pct">${pctOf(g.value, sum.total).toFixed(1)}%</span></li>`).join('')}</ul></div>
  </section>
  <section class="sec"><h2 class="ch">By bank</h2>
    <div class="card">${instBars(sum)}</div></section>`;
}

function instBars(sum) {
  const max = sum.byInstitution[0]?.value || 1;
  return sum.byInstitution.slice(0, 12).map((g) => {
    const parts = TYPE_ORDER.map((t) => [t, sum.rows.filter((r) => (r.h.institution || '').trim() === (g.key === '—' ? '' : g.key) && r.h.type === t).reduce((s, r) => s + r.value, 0)]).filter((p) => p[1] > 0);
    return `<div class="barrow"><span class="nm">${esc(g.key === '—' ? 'Not set' : g.key)} <span class="muted" style="font-weight:400;font-size:14px;margin-left:4px">${parts.map((p) => TYPES[p[0]].short).join(', ')}</span></span>
      <span class="amt money">${short(g.value)}</span>
      <div class="track" style="width:${Math.max(4, (g.value / max) * 100)}%">${parts.map((p) => `<i style="width:${pctOf(p[1], g.value)}%;background:${tcolor(p[0])}"></i>`).join('')}</div></div>`;
  }).join('');
}

function trendSVG(hist) {
  if (!hist || hist.length < 2) return `<div class="trend-cap" style="margin-top:10px"><span>Your trend line starts from tomorrow.</span></div>`;
  const pts = hist.slice(-365);
  const vs = pts.map((p) => p.v);
  const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const W = 300, H = 60;
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * W, H - 4 - ((p.v - lo) / span) * (H - 10)]);
  const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${line}L${W},${H}L0,${H}Z"/><path class="line" d="${line}"/></svg>
    <div class="trend-cap"><span>${fmtDate(pts[0].d)}</span><span>${S.masked ? '' : 'low ' + fmtShort(lo) + ', high ' + fmtShort(hi)}</span><span>Today</span></div>`;
}

/* Holdings */
const ordinal = (n) => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

function metaOf(h, v, t, withInst) {
  const bits = [];
  if (withInst && h.institution) bits.push(esc(h.institution));
  switch (h.type) {
    case 'bank': bits.push(TYPES.bank.fields[2].opts.find((o) => o[0] === h.acctType)?.[1] || 'Savings'); if (last4Of(h)) bits.push('••' + esc(last4Of(h)));
      if (v.accrued) bits.push(`${h.rate}%, ≈${S.masked ? '•••' : fmtINR(v.accrued)} interest since ${fmtDate(v.accruedFrom)}`); break;
    case 'fd': bits.push(`${h.rate}%`, v.matured ? `matured ${fmtDate(h.maturityDate)}` : `matures ${fmtDate(h.maturityDate)} (${fmtIn(days(t, h.maturityDate))})`); if (v.payoutEach) bits.push(`≈${S.masked ? '•••' : fmtINR(v.payoutEach)}/${v.payoutEvery} paid out`); break;
    case 'rd': bits.push(`${S.masked ? '₹•••' : fmtINR(h.installment)}/mo`, `${v.paid}/${v.total} paid`, `${h.rate}%`); break;
    case 'mf': bits.push(`${(+h.units).toLocaleString('en-IN', { maximumFractionDigits: 3 })} units @ ₹${(+h.nav).toFixed(2)}`); if (+h.sipAmount) bits.push(`SIP ${S.masked ? '•••' : fmtINR(+h.sipAmount)} on the ${ordinal(+h.sipDay || 1)}`); if (v.sipSince) bits.push(`incl. ≈${S.masked ? '•••' : fmtINR(v.sipSince)} SIP since ${fmtDate(h.asOf)}`); break;
    case 'ppf': if (+h.siAmount) bits.push(`${S.masked ? '₹•••' : fmtINR(+h.siAmount)}/mo on the ${ordinal(+h.siDay || 1)}`); if (v.siSince) bits.push(`incl. ${S.masked ? '₹•••' : fmtINR(v.siSince)} added since ${fmtDate(h.asOf)}`); bits.push(`matures ${fmtDate(v.maturityDate)}`); break;
    case 'nsc': bits.push(`${h.rate}%`, v.matured ? 'matured' : `matures ${fmtDate(v.maturityDate)}`); break;
    case 'sgb': bits.push(`${h.grams} g`, v.matured ? 'matured' : `matures ${fmtDate(v.maturityDate)}`); break;
    case 'epf': if (+h.monthly) bits.push(`${S.masked ? '₹•••' : fmtINR(+h.monthly)}/mo`); if (v.contribSince) bits.push(`incl. ${S.masked ? '₹•••' : fmtINR(v.contribSince)} credited since ${fmtDate(h.asOf)}`); break;
  }
  if (h.asOf && ['bank', 'mf', 'epf', 'ppf', 'other'].includes(h.type) && !v.siSince && !v.sipSince && !v.contribSince) bits.push(`as of ${fmtDate(h.asOf)}`);
  if (S.owner === 'all' && owners().length > 1) bits.push(esc((h.owner || '').trim() || 'Self'));
  return bits.join(', ');
}

function itemRow(r, t, showType) {
  const { h } = r;
  const gain = r.value - r.invested;
  const showGain = ['mf', 'sgb', 'fd', 'rd', 'nsc', 'other', 'ppf'].includes(h.type) && r.invested > 0 && Math.abs(gain) >= 1;
  let pill = '';
  if (r.matured) pill = `<span class="pill bad">Matured</span>`;
  else if (r.maturityDate && days(t, r.maturityDate) <= 30) pill = `<span class="pill warn">${fmtIn(days(t, r.maturityDate))}</span>`;
  if (h.type === 'sgb' && !r.priced) pill = `<span class="pill warn">Set gold price</span>`;
  return `<li><button class="item" data-act="edit" data-id="${h.id}">
    <span class="t">${showType ? `<span class="tag" style="color:${tcolor(h.type)}">${TYPES[h.type].short}</span>` : ''}${esc(showType ? titleOf(h) : (h.name || h.institution || titleOf(h)))} ${pill}${h.links?.length ? `<span class="clip" title="${h.links.length} document link${h.links.length > 1 ? 's' : ''}">${icon('clip')}</span>` : ''}</span>
    <span class="v money">${money(r.value)}</span>
    <span class="m">${metaOf(h, r, t, !showType && h.name && h.institution)}</span>
    <span class="g ${showGain ? (gain >= 0 ? 'up' : 'down') : ''}">${showGain ? (S.masked ? '•••' : `${gain >= 0 ? '+' : '−'}${fmtShort(Math.abs(gain)).replace('−', '')} (${pctOf(gain, r.invested).toFixed(1)}%)`) : ''}</span>
  </button></li>`;
}

function renderHoldings() {
  const d = S.data, t = today();
  if (!d.holdings.length) return renderHome();
  const q = S.query.trim().toLowerCase();
  let hs = visibleHoldings();
  if (S.typeFilter) hs = hs.filter((h) => h.type === S.typeFilter);
  if (q) {
    const qd = q.replace(/[\s-]/g, '');
    hs = hs.filter((h) => [h.name, h.institution, h.owner, h.notes, h.folio, TYPES[h.type].label].join(' ').toLowerCase().includes(q)
      || (qd.length >= 3 && [h.accountNo, h.folio, h.last4].some((n) => String(n || '').replace(/[\s/-]/g, '').toLowerCase().includes(qd))));
  }
  const sum = summarize(hs, t, d.settings);
  const groups = S.groupBy === 'type'
    ? TYPE_ORDER.map((ty) => ({ key: ty, rows: sum.rows.filter((r) => r.h.type === ty) })).filter((g) => g.rows.length)
    : sum.byInstitution.map((g) => ({ key: g.key, rows: sum.rows.filter((r) => ((r.h.institution || '').trim() || '—') === g.key) }));
  const sorter = (a, b) => b.value - a.value;
  return `
  <div class="row between">
    <div class="seg" role="group" aria-label="Group by"><button data-act="groupby" data-v="type" aria-pressed="${S.groupBy === 'type'}">By type</button><button data-act="groupby" data-v="inst" aria-pressed="${S.groupBy === 'inst'}">By bank</button></div>
    <span class="note num">${sum.rows.length} holdings, <b class="money" style="color:var(--ink)">${money(sum.total)}</b></span>
  </div>
  <input type="search" id="q" placeholder="Search name, bank or number…" value="${esc(S.query)}" aria-label="Search holdings">
  ${ownerChips()}
  ${S.typeFilter ? `<div class="chips"><button class="chip" aria-pressed="true" data-act="type" data-v="">${TYPES[S.typeFilter].plural} ✕</button></div>` : ''}
  ${groups.length ? groups.map((g) => {
    const tot = g.rows.reduce((s, r) => s + r.value, 0);
    const isType = S.groupBy === 'type';
    const color = isType ? tcolor(g.key) : 'var(--ink-3)';
    return `<section class="card group"><header><span class="gi" style="background:${color}">${icon(isType ? TYPES[g.key].icon : 'bank')}</span>
      <h3>${esc(isType ? TYPES[g.key].plural : (g.key === '—' ? 'Institution not set' : g.key))}<small>${g.rows.length}</small></h3><span class="tot money">${short(tot)}</span></header>
      <ul class="items">${g.rows.sort(sorter).map((r) => itemRow(r, t, !isType)).join('')}</ul></section>`;
  }).join('') : `<div class="card empty"><p>Nothing matches.</p></div>`}`;
}

/* Reminders */
function remRow(r, t, withDone = true) {
  const cls = r.done ? 'is-done' : r.date < t ? 'overdue' : r.inDays <= r.lead ? 'due' : '';
  return `<div class="rem ${cls}">
    <div class="date"><b>${+r.date.slice(8)}</b><span>${monShort(r.date)}${r.date.slice(0, 4) !== t.slice(0, 4) ? ' ’' + r.date.slice(2, 4) : ''}</span></div>
    <div class="body"><div class="ttl">${r.customId ? `<button class="linkbtn" style="color:inherit;text-decoration:none;font-weight:600;text-align:left" data-act="edit-rem" data-id="${r.customId}">${esc(r.title)}</button>` : esc(r.title)}</div>
      <div class="sub">${[fmtIn(r.inDays), r.sub && esc(r.sub), r.amount ? `<span class="money">${money(r.amount)}</span>` : ''].filter(Boolean).join(', ')}</div></div>
    <div class="acts">${withDone && !r.info ? `<button class="donebtn" data-act="${r.done ? 'undone' : 'done'}" data-key="${esc(r.key)}" aria-label="${r.done ? 'Mark not done' : 'Mark done'}: ${esc(r.title)}" title="${r.done ? 'Undo' : 'Done'}">${icon(r.done ? 'refresh' : 'check')}</button>` : ''}</div>
  </div>`;
}

function renderReminders() {
  const d = S.data, t = today();
  const all = reminders(d, t);
  const b = bucket(all, t);
  const doneRecent = all.filter((r) => r.done && r.date >= addDays(t, -45) && r.date <= addDays(t, 60)).slice(-8);
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const notifyCard = d.settings.notify && perm === 'granted' ? '' : `<div class="card row between">
      <div><b>Get a nudge when something is due</b><p class="note">Tijori shows a notification when you open it and a reminder is due, and puts a count on the app icon. For alerts even when the app is closed, add the reminders to your calendar.</p></div>
      ${perm === 'unsupported' ? '' : perm === 'denied' ? '<span class="note">Notifications are blocked in your browser settings.</span>' : '<button class="btn" data-act="notify-on">' + icon('bell') + 'Turn on</button>'}</div>`;
  const sec = (title, list, aside = '') => list.length ? `<section class="sec"><h2 class="ch">${title}${aside}</h2><div class="card flush">${list.map((r) => remRow(r, t)).join('')}</div></section>` : '';
  const later = S.showLater ? b.later : b.later.slice(0, 8);
  return `
  <div class="row">
    <button class="btn accent" data-act="new-rem">${icon('plus')}New reminder</button>
    <button class="btn" data-act="ics">${icon('cal')}Add to calendar</button>
  </div>
  ${notifyCard}
  ${!b.overdue.length && !b.due.length ? `<div class="card row">${icon('check')}<span>Nothing needs you right now.</span></div>` : ''}
  ${sec('Overdue', b.overdue)}
  ${sec('Due now', b.due)}
  ${sec('Next 60 days', b.soon)}
  ${b.later.length ? `<section class="sec"><h2 class="ch">Later<span class="aside">${b.later.length}</span></h2><div class="card flush">${later.map((r) => remRow(r, t)).join('')}</div>
    ${b.later.length > 8 ? `<button class="btn ghost" data-act="toggle-later">${S.showLater ? 'Show fewer' : `Show all ${b.later.length}`}</button>` : ''}</section>` : ''}
  ${sec('Done recently', doneRecent)}
  <p class="note">Maturities, RD instalments, SIP debits, PPF yearly deposits, gold-bond interest and stale balances are added automatically from your holdings.</p>`;
}

/* Calendar: money in and out by week, month or year */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dow = (d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
const weekStart = (d) => addDays(d, -dow(d));
const cellAmt = (n) => (S.masked ? '•••' : fmtShort(n).replace('₹', ''));

function calRange() {
  const c = S.cal;
  c.anchor ||= today();
  if (c.mode === 'week') { const from = weekStart(c.anchor); return { from, to: addDays(from, 6) }; }
  if (c.mode === 'year') { const y = c.anchor.slice(0, 4); return { from: `${y}-01-01`, to: `${y}-12-31` }; }
  const from = c.anchor.slice(0, 8) + '01';
  return { from, to: addDays(addMonths(from, 1), -1) };
}

function calTitle(from, to) {
  const c = S.cal;
  if (c.mode === 'year') return from.slice(0, 4);
  if (c.mode === 'month') return `${MONTHS[+from.slice(5, 7) - 1]} ${from.slice(0, 4)}`;
  return `${+from.slice(8)} ${monShort(from)} – ${+to.slice(8)} ${monShort(to)}`;
}

function flowRow(e) {
  const sign = e.dir === 'in' ? '+' : '−';
  const act = e.customId ? `data-act="edit-rem" data-id="${e.customId}"` : `data-act="edit" data-id="${e.holdingId}"`;
  return `<button class="flow" ${act}>
    <div class="date"><b>${+e.date.slice(8)}</b><span>${monShort(e.date)}</span></div>
    <div style="min-width:0"><div class="ttl">${esc(e.title)}</div><div class="sub">${esc(e.sub || '')}${e.owner && owners().length > 1 && S.owner === 'all' ? (e.sub ? ', ' : '') + esc(e.owner) : ''}</div></div>
    <span class="amt ${e.dir} money">${S.masked ? sign + ' ₹•••' : sign + (e.est ? '≈' : '') + fmtINR(e.amount)}</span></button>`;
}

function renderCalendar() {
  const t = today();
  const c = S.cal;
  const { from, to } = calRange();
  const ev = cashflows({ ...S.data, holdings: visibleHoldings() }, from, to);
  const tot = flowTotals(ev);
  const on = (d) => ev.filter((e) => e.date === d);
  let body = '';

  if (c.mode === 'month') {
    const n = +to.slice(8);
    const cells = Array.from({ length: dow(from) }, () => '<span class="day pad"></span>');
    for (let i = 0; i < n; i++) {
      const d = addDays(from, i), list = on(d), f = flowTotals(list);
      cells.push(`<button class="day${d === t ? ' today' : ''}${d === c.sel ? ' sel' : ''}${d < t ? ' past' : ''}" data-act="cal-day" data-v="${d}" aria-label="${+d.slice(8)} ${monShort(d)}${list.length ? ': ' + list.length + ' item' + (list.length > 1 ? 's' : '') : ''}">
        <span class="dn">${i + 1}</span>${f.in ? `<span class="in">+${cellAmt(f.in)}</span>` : ''}${f.out ? `<span class="out">−${cellAmt(f.out)}</span>` : ''}</button>`);
    }
    const shown = c.sel && c.sel >= from && c.sel <= to ? on(c.sel) : ev;
    body = `<div class="calgrid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span class="dow">${x}</span>`).join('')}${cells.join('')}</div>
      <section class="sec"><h2 class="ch">${c.sel && c.sel >= from && c.sel <= to ? fmtDate(c.sel) + (c.sel === t ? ', today' : '') : 'This month'}
        ${c.sel ? '<button class="linkbtn aside" data-act="cal-day" data-v="">Show whole month</button>' : ''}</h2>
        <div class="card flush">${shown.length ? shown.map(flowRow).join('') : '<p class="empty-day" style="padding:14px">Nothing coming in or going out.</p>'}</div></section>`;
  } else if (c.mode === 'week') {
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(from, i), list = on(d);
      rows.push(`<div class="weekday${d === t ? ' today' : ''}">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} ${+d.slice(8)} ${monShort(d)}${d === t ? ', today' : ''}</div>`);
      rows.push(list.length ? list.map(flowRow).join('') : '<div class="empty-day">—</div>');
    }
    body = `<div class="card flush">${rows.join('')}</div>`;
  } else {
    const y = from.slice(0, 4);
    const months = MONTHS.map((name, i) => {
      const mFrom = `${y}-${String(i + 1).padStart(2, '0')}-01`, mTo = addDays(addMonths(mFrom, 1), -1);
      const list = ev.filter((e) => e.date >= mFrom && e.date <= mTo), f = flowTotals(list);
      // name the biggest events, maturities first, e.g. "FD matures, Rent received +3"
      const names = [...new Set([...list].sort((a, b) => (b.kind === 'maturity') - (a.kind === 'maturity') || b.amount - a.amount).map((e) => e.title.replace(/ \(.*/, '')))];
      const notes = names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '') : '—';
      return `<button class="yrow${mFrom.slice(0, 7) === t.slice(0, 7) ? ' now' : ''}" data-act="cal-month" data-v="${mFrom}">
        <span class="mo">${name.slice(0, 3)}</span><span class="ev">${esc(notes)}</span>
        <span class="nums">${f.in ? `<span class="in money" style="color:var(--in)">+${S.masked ? '•••' : fmtShort(f.in)}</span>` : ''}${f.in && f.out ? '<br>' : ''}${f.out ? `<span class="money" style="color:var(--out)">−${S.masked ? '•••' : fmtShort(f.out)}</span>` : ''}</span></button>`;
    });
    body = `<div class="card flush">${months.join('')}</div>`;
  }

  return `
  <div class="row between">
    <div class="seg" role="group" aria-label="Calendar range">${['week', 'month', 'year'].map((m) => `<button data-act="cal-mode" data-v="${m}" aria-pressed="${c.mode === m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>
    <button class="btn small" data-act="new-rem">${icon('plus')}Money reminder</button>
  </div>
  <div class="calbar"><button class="iconbtn" data-act="cal-step" data-v="-1" aria-label="Previous">${icon('back')}</button>
    <h2>${calTitle(from, to)}</h2>
    <button class="iconbtn" data-act="cal-step" data-v="1" aria-label="Next">${icon('chev')}</button></div>
  ${(c.mode === 'year' ? from.slice(0, 4) !== t.slice(0, 4) : !(t >= from && t <= to)) ? '<div class="row" style="justify-content:center;margin-top:-8px"><button class="linkbtn" data-act="cal-today">Back to today</button></div>' : ''}
  ${ownerChips()}
  <div class="tiles flowtiles">
    <div class="tile"><div class="k">Money in</div><div class="v in money">${S.masked ? '₹ •••' : fmtShort(tot.in)}</div></div>
    <div class="tile"><div class="k">Money out</div><div class="v out money">${S.masked ? '₹ •••' : fmtShort(tot.out)}</div></div>
    <div class="tile"><div class="k">Net</div><div class="v money">${S.masked ? '₹ •••' : (tot.net < 0 ? '−' : '+') + fmtShort(Math.abs(tot.net))}</div></div>
  </div>
  ${body}
  <p class="note">From your holdings: FD payouts and maturities, RD instalments, SIPs, gold-bond interest, savings interest and planned PPF deposits. ≈ marks estimates. To show bills or income, add a money reminder with an amount and “I pay” or “I receive”.</p>`;
}

/* Settings */
function renderSettings() {
  const st = S.data.settings;
  const theme = lsGet('tijori.theme') || 'auto';
  const sw = (k, on) => `<input type="checkbox" class="switch" data-set="${k}" ${on ? 'checked' : ''}>`;
  return `
  <section class="sec"><h2 class="ch">Security</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Lock automatically</b><span>Also locks when the app is in the background this long.</span></div>
      <select data-set="autoLock">${[[0, 'When I leave the app'], [1, 'After 1 minute'], [5, 'After 5 minutes'], [15, 'After 15 minutes']].map(([v, l]) => `<option value="${v}" ${st.autoLock === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="opt"><div class="d"><b>Change passphrase</b><span>Your data key stays the same; only its lock changes.</span></div><button class="btn small" data-act="chpass">Change</button></div>
    <div class="opt"><div class="d"><b>New recovery key</b><span>Replaces the old one, which stops working.</span></div><button class="btn small" data-act="newrec">Create</button></div>
    <div class="opt"><div class="d"><b>Lock now</b></div><button class="btn small" data-act="lock">${icon('lock')}Lock</button></div>
  </div></section>

  ${syncSection()}

  <section class="sec"><h2 class="ch">Backup &amp; other devices</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Download encrypted backup</b><span>${S.data.lastBackup ? 'Last saved ' + fmtDate(S.data.lastBackup) : 'Not backed up yet'}. The file is as locked as the vault: it opens only with your passphrase or recovery key.</span></div>
      <button class="btn small" data-act="export">${icon('download')}Save</button></div>
    <div class="opt"><div class="d"><b>Restore from backup</b><span>Replaces what is on this device. Use it to move to a new phone.</span></div>
      <button class="btn small" data-act="import">${icon('upload')}Open</button><input type="file" id="importFile" accept=".tijori,application/json" hidden></div>
  </div></section>

  <section class="sec"><h2 class="ch">Prices</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Gold price per gram (24K, 999)</b><span>Values your gold bonds. ${st.goldAsOf ? 'Set ' + fmtDate(st.goldAsOf) + '.' : 'Use the IBJA rate.'}</span></div>
      <input type="number" inputmode="decimal" min="0" step="any" data-set="goldPrice" value="${st.goldPrice || ''}" placeholder="₹ / gram" aria-label="Gold price per gram"></div>
    <div class="opt"><div class="d"><b>Fetch mutual fund NAVs online</b><span>Asks api.mfapi.in for the latest NAV of funds that have an AMFI scheme code. Only scheme codes are sent, never units or amounts. Off by default.</span></div>${sw('navOnline', st.navOnline)}</div>
    ${st.navOnline ? `<div class="opt"><div class="d"><b>Update NAVs now</b></div><button class="btn small" data-act="navs">${icon('refresh')}Update</button></div>` : ''}
  </div></section>

  <section class="sec"><h2 class="ch">Reminders</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Notifications</b><span>When you open Tijori and something is due.</span></div>${sw('notify', st.notify && 'Notification' in window && Notification.permission === 'granted')}</div>
    <div class="opt"><div class="d"><b>Keep notifications vague</b><span>“2 reminders due” instead of bank names and amounts on your lock screen.</span></div>${sw('privateNotify', st.privateNotify)}</div>
    <div class="opt"><div class="d"><b>Keep calendar events vague</b><span>Calendar apps sync to Google or iCloud. Vague titles keep your banks and amounts out of them.</span></div>${sw('privateICS', st.privateICS)}</div>
  </div></section>

  <section class="sec"><h2 class="ch">Appearance</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Theme</b></div><div class="seg">${['auto', 'light', 'dark'].map((v) => `<button data-act="theme" data-v="${v}" aria-pressed="${theme === v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
  </div></section>

  <section class="sec"><h2 class="ch">How your data is protected</h2><div class="card">${FACTS.replace('</ul>', `
    <li>${icon('shield')}<span>Key: PBKDF2-SHA256 with ${C.PBKDF2_ITER.toLocaleString('en-IN')} rounds turns your passphrase into a key that unlocks a random 256-bit data key. Each save uses a fresh nonce with AES-GCM, which also detects tampering.</span></li>
    <li>${icon('eye')}<span>Only an unreadable blob is stored. Even the names of your banks are encrypted.</span></li></ul>`)}
    <p class="note" style="margin-top:10px">Keep your device locked and up to date: encryption protects data at rest, not a phone that someone is using while Tijori is open.</p></div></section>

  <section class="sec"><h2 class="ch">Danger zone</h2><div class="card flush set">
    <div class="opt"><div class="d"><b>Erase this device</b><span>Deletes the vault from this browser. Backups are not affected.</span></div><button class="btn small danger" data-act="erase">Erase</button></div>
  </div></section>
  <p class="note center">Tijori works offline. Your data stays on this device unless you turn on sync, and then only encrypted.</p>`;
}

/* ---------------- sheets ---------------- */

const sheet = $('#sheet');
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('cancel', () => { S._sheetClose?.(); });
function openSheet(title, body, foot = '') {
  sheet.innerHTML = `<div class="sheet-head"><h2 id="sheetTitle">${title}</h2><button class="iconbtn" data-act="close" aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body">${body}</div>${foot ? `<div class="sheet-foot">${foot}</div>` : ''}`;
  if (!sheet.open) sheet.showModal();
  return sheet;
}
function closeSheet() { if (sheet.open) sheet.close(); sheet.innerHTML = ''; }

function pickType() {
  openSheet('Add a holding', `<div class="typegrid">${TYPE_ORDER.map((t) => `<button class="typebtn" data-act="pick" data-v="${t}">
    <span class="gi" style="background:${tcolor(t)}">${icon(TYPES[t].icon)}</span><span>${TYPES[t].label}</span></button>`).join('')}</div>`);
}

function fieldHTML(f, h) {
  let v = h[f.k];
  if (v == null || v === '') v = f.def === 'today' ? today() : (f.def ?? '');
  const id = 'f_' + f.k;
  const req = f.req ? ' <span class="req">*</span>' : '';
  const hint = f.hint ? `<span class="hint">${esc(f.hint)}</span>` : '';
  const half = ['money', 'pct', 'num', 'date'].includes(f.kind) || f.k === 'acctType' || f.k === 'credit' || f.k === 'last4' || f.k === 'folio' || f.k === 'schemeCode' ? ' half' : '';
  let input;
  switch (f.kind) {
    case 'money': input = `<div class="affix"><span>₹</span><input type="text" inputmode="decimal" id="${id}" name="${f.k}" value="${esc(v)}" ${f.req ? 'required' : ''} autocomplete="off" placeholder="${esc(f.ph || '')}"></div>`; break;
    case 'pct': input = `<div class="affix"><input type="number" inputmode="decimal" step="0.01" min="0" max="30" id="${id}" name="${f.k}" value="${esc(v)}" ${f.req ? 'required' : ''} placeholder="${esc(f.ph || '')}"><span>%</span></div>`; break;
    case 'num': input = `<input type="number" inputmode="decimal" step="${f.step || '1'}" ${f.min != null ? `min="${f.min}"` : 'min="0"'} ${f.max != null ? `max="${f.max}"` : ''} id="${id}" name="${f.k}" value="${esc(v)}" ${f.req ? 'required' : ''} placeholder="${esc(f.ph || '')}">`; break;
    case 'date': input = `<input type="date" id="${id}" name="${f.k}" value="${esc(v)}" ${f.req ? 'required' : ''}>`; break;
    case 'select': input = `<select id="${id}" name="${f.k}">${f.opts.map(([ov, ol]) => `<option value="${ov}" ${String(v) === ov ? 'selected' : ''}>${ol}</option>`).join('')}</select>`; break;
    case 'check': return `<div class="field"><label class="check"><input type="checkbox" id="${id}" name="${f.k}" ${v === true || v === 'true' ? 'checked' : ''}> ${esc(f.label)}</label>${hint}</div>`;
    case 'textarea': input = `<textarea id="${id}" name="${f.k}" placeholder="${esc(f.ph || '')}">${esc(v)}</textarea>`; break;
    case 'links': {
      const list = (Array.isArray(v) ? v : []).map(safeLink).filter(Boolean);
      input = `${list.length ? `<div class="doclinks">${list.map((u) => `<a class="doc" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${icon('clip')}<span>${esc(linkLabel(u))}</span></a>`).join('')}</div>` : ''}
        <textarea id="${id}" name="${f.k}" rows="2" spellcheck="false" placeholder="${esc(f.ph || '')}">${esc(list.join('\n'))}</textarea>`;
      break;
    }
    default: input = `<input type="text" id="${id}" name="${f.k}" value="${esc(v)}" ${f.mono ? 'class="mono" spellcheck="false" autocapitalize="characters"' : ''} ${f.req ? 'required' : ''} ${f.list ? `list="dl_${f.list}"` : ''} ${f.max ? `maxlength="${f.max}"` : ''} ${f.pattern ? `pattern="${f.pattern}" inputmode="numeric"` : ''} autocomplete="off" placeholder="${esc(f.ph || '')}">`;
  }
  const quick = f.tenure ? `<div class="quick" data-tenure="${f.tenure}">${[['6m', 6], ['1y', 12], ['2y', 24], ['3y', 36], ['5y', 60]].map(([l, m]) => `<button type="button" data-act="tenure" data-m="${m}">${l}</button>`).join('')}</div>` : '';
  const sug = f.scheme ? `<ul class="suggest" id="schemeSug" hidden></ul>` : '';
  return `<div class="field${half}"><label for="${id}">${esc(f.label)}${req}</label>${input}${quick}${sug}${hint}</div>`;
}

function openEditor(type, existing) {
  const T = TYPES[type];
  const h = existing || { type };
  const insts = [...new Set([...S.data.holdings.map((x) => x.institution).filter(Boolean), ...BANKS])];
  const lists = `<datalist id="dl_banks">${insts.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
    <datalist id="dl_owners">${[...new Set(['Self', ...owners()])].map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
  const noun = type === 'other' ? 'holding' : /^[A-Z]{2,}/.test(T.label) ? T.label : T.label[0].toLowerCase() + T.label.slice(1);
  openSheet(`${existing ? 'Edit' : 'Add'} ${esc(noun)}`,
    `<form id="hform" class="form" novalidate>${T.fields.map((f) => fieldHTML(f, h)).join('')}<div class="calc" id="calc" hidden></div><p class="errbox" id="ferr" hidden style="grid-column:span 2"></p></form>${lists}`,
    `${existing ? `<button class="btn danger" data-act="del" data-id="${h.id}">Delete</button>` : `<button class="btn ghost" data-act="add">${icon('back')}Type</button>`}<span class="grow"></span>
     <button class="btn primary" type="submit" form="hform">${existing ? 'Save' : 'Add'}</button>`);
  const form = $('#hform');
  const upd = () => previewCalc(type, form);
  form.addEventListener('input', upd);
  upd();
  form.addEventListener('submit', (e) => { e.preventDefault(); submitHolding(type, existing, form); });
  if (T.fields.some((f) => f.scheme)) wireSchemeSearch(form);
  if (!existing) setTimeout(() => form.querySelector('input:not([type=checkbox]), select')?.focus(), 80);
}

function readForm(type, form) {
  const h = {};
  for (const f of TYPES[type].fields) {
    const el = form.elements[f.k];
    if (!el) continue;
    if (f.kind === 'check') h[f.k] = el.checked;
    else if (f.kind === 'money' || f.kind === 'pct' || f.kind === 'num') h[f.k] = el.value.trim() === '' ? '' : num(el.value);
    else if (f.kind === 'links') h[f.k] = el.value.split(/\s+/).filter(Boolean);
    else h[f.k] = el.value.trim();
  }
  return h;
}

function previewCalc(type, form) {
  const box = $('#calc');
  const h = { type, ...readForm(type, form) };
  const t = today();
  const v = valueOf(h, t, S.data.settings);
  const cells = [];
  if (type === 'fd' && v.payoutEach) cells.push(['Value (deposit)', fmtINR(v.value)], ['Paid to you', `≈ ${fmtINR(v.payoutEach)} / ${v.payoutEvery}`], ['Paid out so far', '≈ ' + fmtINR(v.paidSoFar)], ['Over the full term', '≈ ' + fmtINR(v.payoutTotal)]);
  else if (type === 'fd' && v.maturityValue) cells.push(['Value today', fmtINR(v.value)], ['Interest so far', fmtINR(v.value - v.invested)], ['At maturity', fmtINR(v.maturityValue)], ['Total interest', fmtINR(v.maturityValue - v.invested)]);
  if (type === 'bank' && v.yearly) cells.push(['Interest since ' + fmtDate(v.accruedFrom), '≈ ' + fmtINR(v.accrued)], ['Value incl. interest', fmtINR(v.value)], ['Interest per year', '≈ ' + fmtINR(v.yearly)]);
  if (type === 'rd' && v.maturityValue) cells.push(['Matures', fmtDate(v.maturityDate)], ['At maturity', fmtINR(v.maturityValue)], ['You pay in', fmtINR(num(h.installment) * num(h.months))]);
  if (type === 'nsc' && v.maturityValue) cells.push(['Matures', fmtDate(v.maturityDate)], ['At maturity', fmtINR(v.maturityValue)], ['Value today', fmtINR(v.value)]);
  if (type === 'ppf' && v.maturityDate) {
    if (v.siSince) cells.push(['Value today', fmtINR(v.value)], ['Added by instruction', fmtINR(v.siSince)]);
    if (num(h.siAmount) > 0) cells.push(['Per year by instruction', fmtINR(num(h.siAmount) * 12)]);
    cells.push(['Matures', fmtDate(v.maturityDate)]);
  }
  if (type === 'sgb' && v.maturityDate) cells.push(['Value', fmtINR(v.value) + (v.priced ? '' : '*')], ['Interest / 6 mo', fmtINR(v.coupon)], ['Matures', fmtDate(v.maturityDate)], ['Exit allowed from', fmtDate(v.exitFrom)]);
  if (type === 'mf' && v.value) {
    cells.push(['Current value', (v.sipSince ? '≈ ' : '') + fmtINR(v.value)], ['Gain', fmtINR(v.value - v.invested)]);
    if (v.sipSince) cells.push(['SIP since last update', fmtINR(v.sipSince)]);
  }
  box.hidden = !cells.length;
  box.innerHTML = cells.map(([k, val]) => `<div><span>${k}</span><b>${val}</b></div>`).join('') + (type === 'sgb' && !v.priced ? '<p class="note" style="grid-column:1/-1">*At issue price. Set today’s gold price in Settings.</p>' : '');
}

function submitHolding(type, existing, form) {
  const h = readForm(type, form);
  const missing = TYPES[type].fields.filter((f) => f.req && (h[f.k] === '' || h[f.k] == null));
  for (const f of TYPES[type].fields) form.elements[f.k]?.removeAttribute?.('aria-invalid');
  for (const f of missing) form.elements[f.k]?.setAttribute('aria-invalid', 'true');
  const err = $('#ferr');
  if (missing.length) { err.textContent = 'Please fill in: ' + missing.map((f) => f.label).join(', '); err.hidden = false; form.elements[missing[0].k]?.focus(); return; }
  if (type === 'fd' && h.maturityDate <= h.startDate) { err.textContent = 'Maturity date must be after the start date.'; err.hidden = false; return; }
  if (h.links) {
    const bad = h.links.filter((u) => !safeLink(u));
    if (bad.length) { err.textContent = `Links must be full web addresses starting with https:// (check “${bad[0].slice(0, 40)}”).`; err.hidden = false; return; }
    h.links = h.links.map(safeLink);
  }
  if (h.accountNo) h.accountNo = h.accountNo.replace(/\s+/g, ' ').trim();
  const now = new Date().toISOString();
  if (existing) Object.assign(existing, h, { updatedAt: now });
  else S.data.holdings.push({ id: uid(), type, ...h, createdAt: now, updatedAt: now });
  save();
  closeSheet();
  toast(existing ? 'Saved' : `${TYPES[type].label} added`);
  rerender();
}

function wireSchemeSearch(form) {
  const input = form.elements.name;
  const list = $('#schemeSug');
  let timer, seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    if (!S.data.settings.navOnline || input.value.trim().length < 4) { list.hidden = true; return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const res = await fetch('https://api.mfapi.in/mf/search?q=' + encodeURIComponent(input.value.trim()), { referrerPolicy: 'no-referrer', credentials: 'omit' });
        const items = (await res.json()).slice(0, 8);
        if (my !== seq) return;
        list.innerHTML = items.map((it) => `<li><button type="button" data-act="scheme" data-code="${esc(it.schemeCode)}" data-name="${esc(it.schemeName)}">${esc(it.schemeName)}</button></li>`).join('');
        list.hidden = !items.length;
      } catch { list.hidden = true; }
    }, 350);
  });
}

async function fetchNav(code) {
  const res = await fetch(`https://api.mfapi.in/mf/${encodeURIComponent(code)}/latest`, { referrerPolicy: 'no-referrer', credentials: 'omit' });
  const j = await res.json();
  const row = j?.data?.[0];
  if (!row) throw new Error('no NAV');
  const [dd, mm, yy] = row.date.split('-');
  return { nav: +row.nav, date: `${yy}-${mm}-${dd}` };
}

async function refreshNavs(quiet) {
  const funds = S.data.holdings.filter((h) => h.type === 'mf' && /^\d+$/.test(String(h.schemeCode || '').trim()));
  if (!funds.length) { if (!quiet) toast('No funds have an AMFI scheme code yet.'); return; }
  let ok = 0;
  await Promise.all(funds.map(async (h) => {
    try { const r = await fetchNav(String(h.schemeCode).trim()); h.nav = r.nav; h.navDate = r.date; ok++; } catch { /* keep old NAV */ }
  }));
  if (ok) { await save(); rerender(); }
  if (!quiet || ok) toast(`Updated ${ok} of ${funds.length} NAVs`);
}

function openReminderEditor(r) {
  const x = r || { date: addDays(today(), 7), repeat: 'none', lead: 1 };
  openSheet(r ? 'Edit reminder' : 'New reminder', `<form id="rform" class="form" novalidate>
    <div class="field"><label for="r_title">What <span class="req">*</span></label><input type="text" id="r_title" name="title" value="${esc(x.title || '')}" required placeholder="Pay LIC premium, renew health cover…"></div>
    <div class="field half"><label for="r_date">Date <span class="req">*</span></label><input type="date" id="r_date" name="date" value="${esc(x.date)}" required></div>
    <div class="field half"><label for="r_rep">Repeats</label><select id="r_rep" name="repeat">${[['none', 'Once'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['halfyearly', 'Every 6 months'], ['yearly', 'Every year']].map(([v, l]) => `<option value="${v}" ${x.repeat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field half"><label for="r_amt">Amount</label><div class="affix"><span>₹</span><input type="text" inputmode="decimal" id="r_amt" name="amount" value="${esc(x.amount || '')}"></div></div>
    <div class="field half"><label for="r_flow">Money</label><select id="r_flow" name="flow">${[['', 'None'], ['out', 'I pay (money out)'], ['in', 'I receive (money in)']].map(([v, l]) => `<option value="${v}" ${(x.flow ?? (x.amount ? 'out' : '')) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field half"><label for="r_lead">Remind me</label><select id="r_lead" name="lead">${[[0, 'On the day'], [1, '1 day before'], [3, '3 days before'], [7, 'A week before'], [30, 'A month before']].map(([v, l]) => `<option value="${v}" ${+x.lead === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label for="r_note">Note</label><input type="text" id="r_note" name="note" value="${esc(x.note || '')}"></div>
    <p class="errbox" id="ferr" hidden style="grid-column:span 2"></p></form>`,
  `${r ? `<button class="btn danger" data-act="del-rem" data-id="${r.id}">Delete</button>` : ''}<span class="grow"></span><button class="btn primary" type="submit" form="rform">Save</button>`);
  $('#rform').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    if (!f.title.value.trim() || !f.date.value) { $('#ferr').textContent = 'Add a title and a date.'; $('#ferr').hidden = false; return; }
    const v = { title: f.title.value.trim(), date: f.date.value, repeat: f.repeat.value, amount: num(f.amount.value) || '', flow: f.flow.value, lead: +f.lead.value, note: f.note.value.trim() };
    v.updatedAt = new Date().toISOString();
    if (r) Object.assign(r, v); else S.data.reminders.push({ id: uid(), ...v });
    save(); closeSheet(); rerender(); toast('Reminder saved');
  });
}

function needPassSheet(title, intro, then) {
  openSheet(title, `<form id="pform" class="sec" autocomplete="off"><p>${intro}</p>
    <div class="field"><label for="cur">Current passphrase</label><input type="password" id="cur" autocomplete="current-password" required></div>
    <div id="pextra" class="sec"></div><p class="errbox" id="ferr" hidden></p></form>`,
  `<span class="grow"></span><button class="btn primary" type="submit" form="pform" id="pgo">Continue</button>`);
  return then;
}

function changePassphrase() {
  needPassSheet('Change passphrase', 'Your data stays encrypted with the same key; only the passphrase that unlocks it changes. Your recovery key keeps working.');
  $('#pextra').innerHTML = `<div class="field"><label for="n1">New passphrase</label><input type="password" id="n1" autocomplete="new-password" required></div>
    <div class="field"><label for="n2">Type it again</label><input type="password" id="n2" autocomplete="new-password" required></div>`;
  $('#pform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#ferr'), a = $('#n1').value;
    const s = C.passphraseStrength(a);
    if (!s.ok) { err.textContent = s.hint; err.hidden = false; return; }
    if (a !== $('#n2').value) { err.textContent = 'The new passphrases do not match.'; err.hidden = false; return; }
    busy($('#pgo'), true);
    try {
      const dek = await C.unlockWithPassphrase(S.header, $('#cur').value, true);
      const header = await C.rewrapPassphrase(S.header, dek, a);
      await saving;
      await store.saveVault(header);
      await markDirty(true);
      S.header = header;
      scheduleSync(200);
      closeSheet(); toast('Passphrase changed');
    } catch (ex) { busy($('#pgo'), false); err.textContent = ex.message; err.hidden = false; }
  });
}

function newRecoveryKey() {
  needPassSheet('New recovery key', 'A new key replaces your current recovery key. The old one will stop working, including on older backups made after today.');
  $('#pform').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy($('#pgo'), true);
    try {
      const dek = await C.unlockWithPassphrase(S.header, $('#cur').value, true);
      const { header, recovery } = await C.rewrapRecovery(S.header, dek);
      await saving;
      await store.saveVault(header);
      await markDirty(true);
      S.header = header;
      scheduleSync(200);
      openSheet('Save this recovery key', `<div class="recovery">${esc(recovery)}</div>
        <p class="note">Write it down or put it in your password manager. It will not be shown again. Backups you saved earlier still open with the old key.</p>`,
      `<button class="btn" data-act="copy-text" data-text="${esc(recovery)}">Copy</button><span class="grow"></span><button class="btn primary" data-act="close">I saved it</button>`);
    } catch (ex) { busy($('#pgo'), false); $('#ferr').textContent = ex.message; $('#ferr').hidden = false; }
  });
}

/* ---------------- backup ---------------- */

async function exportBackup() {
  await saving;
  const v = await store.loadVault();
  const file = { format: 'tijori-backup', v: 1, exportedAt: new Date().toISOString(), header: v.header, data: v.data };
  download(`tijori-backup-${today()}.tijori`, JSON.stringify(file), 'application/json');
  S.data.lastBackup = today();
  save();
  rerender();
  toast('Encrypted backup saved');
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function readBackup(file) {
  let j;
  try { j = JSON.parse(await file.text()); } catch { throw new Error('That file is not a Tijori backup.'); }
  if (j?.format !== 'tijori-backup' || !j.header || !j.data) throw new Error('That file is not a Tijori backup.');
  return j;
}

function importFlow(file, fromGate) {
  readBackup(file).then((bk) => {
    openSheet('Restore backup', `<form id="bform" class="sec" autocomplete="off">
      <p>Backup from <b>${fmtDate(bk.exportedAt.slice(0, 10))}</b>. Enter the passphrase (or recovery key) that was in use when it was saved.</p>
      <div class="field"><label for="bpass">Passphrase or recovery key</label><input type="password" id="bpass" required autocomplete="off"></div>
      ${fromGate ? '' : '<p class="note">This replaces everything currently on this device, and the vault will use the backup’s passphrase from now on.</p>'}
      <p class="errbox" id="ferr" hidden></p></form>`,
    `<span class="grow"></span><button class="btn primary" type="submit" form="bform" id="bgo">Restore</button>`);
    $('#bform').addEventListener('submit', async (e) => {
      e.preventDefault();
      const secret = $('#bpass').value;
      busy($('#bgo'), true, 'Decrypting…');
      try {
        let key, viaRecovery = false;
        try { key = await C.unlockWithPassphrase(bk.header, secret); }
        catch (ex) {
          if (C.normalizeRecovery(secret).length !== 32) throw ex;
          key = await C.unlockWithRecovery(bk.header, secret, true);
          viaRecovery = true;
        }
        const data = await C.open(key, bk.data);
        await saving;
        await store.saveVault(bk.header, bk.data);
        await markDirty(true);
        S.header = bk.header;
        closeSheet();
        if (viaRecovery) { S.key = S.data = null; return askNewPassphrase(key, data); }
        enterApp(key, data);
        toast(`Restored ${data.holdings.length} holdings`);
      } catch (ex) {
        busy($('#bgo'), false);
        $('#ferr').textContent = ex instanceof C.VaultError ? ex.message : 'Could not restore: ' + ex.message;
        $('#ferr').hidden = false;
      }
    });
  }).catch((e) => toast(e.message));
}

/* ---------------- reminders: notifications, badge, calendar ---------------- */

function dueList() {
  const t = today();
  const b = bucket(reminders(S.data, t), t);
  return [...b.overdue, ...b.due].filter((r) => !r.info);
}

function updateBadge() {
  const n = S.data ? dueList().length : 0;
  const badge = $('#tabs [data-view="reminders"] .badge');
  if (n) { if (badge) badge.textContent = n; else $('#tabs [data-view="reminders"]').insertAdjacentHTML('beforeend', `<span class="badge">${n}</span>`); }
  else badge?.remove();
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* unsupported */ }
}

async function checkNotify() {
  const st = S.data?.settings;
  if (!st?.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  const fresh = dueList().filter((r) => !S.data.notified[r.key]);
  if (!fresh.length) return;
  const title = st.privateNotify ? 'Tijori' : fresh.length === 1 ? fresh[0].title : `${fresh.length} money reminders due`;
  const body = st.privateNotify ? `${fresh.length} reminder${fresh.length > 1 ? 's' : ''} due. Open Tijori to see.`
    : fresh.slice(0, 4).map((r) => `${r.title}${r.sub ? ', ' + r.sub : ''}${r.amount ? ', ' + fmtINR(r.amount) : ''}`).join('\n');
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: 'tijori-due', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
    else new Notification(title, { body, tag: 'tijori-due' });
  } catch { return; }
  for (const r of fresh) S.data.notified[r.key] = today();
  save();
}

async function enableNotify() {
  if (!('Notification' in window)) return toast('This browser does not support notifications.');
  const p = await Notification.requestPermission();
  S.data.settings.notify = p === 'granted';
  await save();
  rerender();
  if (p === 'granted') { toast('Notifications on'); checkNotify(); }
  else toast('Notifications were not allowed');
}

function exportICS() {
  const t = today();
  const list = reminders(S.data, t, { from: t, to: addDays(t, 400) }).filter((r) => !r.done && !['stale', 'backup', 'sip'].includes(r.kind) && !(r.kind === 'coupon'));
  if (!list.length) return toast('No upcoming reminders to add.');
  download(`tijori-reminders-${t}.ics`, toICS(list, { privateTitles: S.data.settings.privateICS, fmt: (n) => fmtINR(n).slice(1) }), 'text/calendar');
  toast(`${list.length} events exported. Open the file to add them to your calendar.`);
}

/* ---------------- encrypted sync ---------------- */
// Supabase stores exactly what IndexedDB stores: the header and the ciphertext. This device decrypts, merges and
// re-encrypts; the server only ever compares version numbers.

let syncTimer, syncBusy = false, syncAgain = false, pendingDirty = false, pendingHeader = false;

async function markDirty(header = false) {
  const m = await store.getMeta();
  m.dirty = true;
  if (header) m.headerDirty = true;
  await store.setMeta(m);
  if (syncBusy) { pendingDirty = true; pendingHeader ||= header; }
}

function scheduleSync(ms = 1500) {
  if (!sync.configured() || !sync.signedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), ms);
}

function setSyncStatus(status, msg = '') {
  S.sync.status = status; S.sync.msg = msg;
  const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && !sheet.open;
  if (S.key && S.view === 'settings' && !sheet.open && !typing) rerender();
}

async function syncNow({ loud = false } = {}) {
  if (!sync.configured() || !sync.signedIn() || !S.key) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true; pendingDirty = false; pendingHeader = false;
  const key = S.key;
  setSyncStatus('syncing');
  try {
    await saving;
    if (S.sync.member !== true) {
      S.sync.member = await sync.isMember();
      if (!S.sync.member) {
        setSyncStatus('invite', 'Enter your invite code to start syncing.');
        if (loud) inviteSheet();
        return;
      }
    }
    let meta;
    for (let attempt = 0; ; attempt++) {
      if (attempt > 4) throw new sync.SyncError('Too many devices saving at once. Will retry shortly.');
      meta = await store.getMeta();
      const remote = await sync.pull();
      if (S.key !== key) return; // locked while we were waiting

      if (remote && remote.version !== meta.version) {
        let theirs;
        try { theirs = await C.open(key, remote.data); }
        catch {
          // a different vault (created separately on another device): never mix or overwrite silently
          S.sync.foreign = remote;
          setSyncStatus('foreign', 'This sync account holds a different vault.');
          if (loud) toast('This sync account holds a different vault. Choose which to keep in Settings.');
          return;
        }
        const before = JSON.stringify(S.data.holdings) + JSON.stringify(S.data.reminders);
        S.data = migrate(meta.dirty ? mergeData(S.data, theirs) : theirs);
        const passChanged = !meta.headerDirty && remote.header.kdf.salt !== S.header.kdf.salt;
        if (!meta.headerDirty) S.header = remote.header; // passphrase / recovery key changed on another device
        await store.saveVault(S.header, await C.seal(key, S.data));
        meta.version = remote.version;
        await store.setMeta(meta);
        if (passChanged) { toast('Your passphrase was changed on another device. Use the new one next time you unlock.'); loud = false; }
        if (before !== JSON.stringify(S.data.holdings) + JSON.stringify(S.data.reminders)) rerender();
      }
      if (remote && !meta.dirty) break; // in step with the server

      const v = await store.loadVault();
      try {
        meta.version = await sync.push(v.header, v.data, remote ? meta.version : 0);
        meta.dirty = false; meta.headerDirty = false;
        break;
      } catch (e) {
        if (e.conflict) continue; // someone else saved: pull, merge, try again
        throw e;
      }
    }
    if (pendingDirty) { meta.dirty = true; meta.headerDirty ||= pendingHeader; syncAgain = true; }
    meta.lastSync = new Date().toISOString();
    await store.setMeta(meta);
    S.sync.foreign = null; S.sync.lastSync = meta.lastSync;
    setSyncStatus('ok');
    if (loud) toast('Synced');
  } catch (e) {
    setSyncStatus(e.signedOut ? 'signedout' : 'error', e.message);
    if (loud || e.signedOut) toast(e.message);
  } finally {
    syncBusy = false;
    if (syncAgain) { syncAgain = false; scheduleSync(800); }
  }
}

function ago(isoStr) {
  if (!isoStr) return 'never';
  const s = (Date.now() - Date.parse(isoStr)) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return fmtDate(isoStr.slice(0, 10));
}

function syncSection() {
  if (!sync.configured()) return '';
  const acct = sync.account();
  const st = S.sync;
  const statusLine = { syncing: 'Syncing…', ok: `Synced ${ago(st.lastSync)}`, error: `Not synced: ${esc(st.msg)}`, signedout: esc(st.msg), foreign: esc(st.msg), invite: esc(st.msg), idle: st.lastSync ? `Synced ${ago(st.lastSync)}` : 'Waiting to sync' }[st.status] || '';
  if (!acct) {
    return `<section class="sec"><h2 class="ch">Sync</h2><div class="card flush set">
      <div class="opt"><div class="d"><b>Sync across your devices</b><span>Keeps phone and laptop in step and survives a lost phone. Sign in with Google; only the encrypted vault is uploaded (to ${esc(sync.host())}), unreadable without your passphrase. Tijori locks while you sign in.</span></div>
        <button class="btn small" data-act="google">${GOOGLE_ICON}Sign in</button></div>
    </div></section>`;
  }
  return `<section class="sec"><h2 class="ch">Sync <span class="aside">end-to-end encrypted</span></h2><div class="card flush set">
    <div class="opt"><div class="d"><b>${esc(acct.email)}</b><span class="${['error', 'foreign', 'invite'].includes(st.status) ? 'sync-bad' : ''}">${statusLine}</span></div>
      <button class="btn small" data-act="sync-now" ${st.status === 'syncing' ? 'disabled' : ''}>${icon('refresh')}Sync now</button></div>
    ${st.status === 'invite' ? `<div class="opt"><div class="d"><b>Invite code needed</b><span>Tijori is invite-only. Enter your code once to start syncing.</span></div><button class="btn small primary" data-act="sync-invite">Enter code</button></div>` : ''}
    ${st.foreign ? `<div class="opt" style="flex-direction:column;align-items:stretch"><div class="d"><b>Two different vaults</b><span>The vault in your sync account was created on another device and does not match this one. Pick which one to keep. The other is replaced; download a backup first if unsure.</span></div>
      <div class="row"><button class="btn small" data-act="sync-use-remote">${icon('download')}Use the synced vault here</button><button class="btn small danger" data-act="sync-use-local">${icon('upload')}Replace synced with this device</button></div></div>` : ''}
    <div class="opt"><div class="d"><b>Sign out of sync</b><span>Keeps your data on this device; stops syncing it.</span></div><button class="btn small" data-act="sync-off">Sign out</button></div>
    <div class="opt"><div class="d"><b>Delete synced copy</b><span>Removes the encrypted vault from the server and signs out. Data on your devices stays.</span></div><button class="btn small danger" data-act="sync-delete">Delete</button></div>
  </div></section>`;
}

/** No vault on this device yet, but signed in with Google: invite → open synced vault, or create a new one. */
async function onboardSignedIn() {
  renderGate('checking');
  try {
    if (!(await sync.isMember())) return renderGate('invite');
    const remote = await sync.pull();
    if (remote) return renderGate('openremote', { remote });
    renderGate('create');
  } catch (e) {
    if (e.signedOut) return renderGate('welcome');
    renderGate('offline', { msg: e.message });
  }
}

async function openRemoteVault(e, remote, rec) {
  e.preventDefault();
  busy($('#orBtn'), true, 'Decrypting…');
  gateErr('');
  try {
    const secret = $('#orsecret').value;
    const key = rec ? await C.unlockWithRecovery(remote.header, secret, true) : await C.unlockWithPassphrase(remote.header, secret);
    const data = await C.open(key, remote.data);
    await store.saveVault(remote.header, remote.data);
    await store.setMeta({ version: remote.version, dirty: false, headerDirty: false, lastSync: new Date().toISOString() });
    S.header = remote.header;
    S.sync.member = true; S.sync.status = 'ok'; S.sync.lastSync = new Date().toISOString();
    store.persist();
    if (rec) return askNewPassphrase(key, data);
    enterApp(key, data);
    toast('Your synced vault is open on this device');
  } catch (err) {
    busy($('#orBtn'), false);
    gateErr(err.message);
  }
}

function inviteSheet() {
  openSheet('Invite code', `<form id="ivform" class="sec" autocomplete="off">
    <p>Signed in as <b>${esc(sync.account()?.email)}</b>. Tijori is invite-only; enter the code you were given. You only need it once.</p>
    <div class="field"><label for="ivcode">Invite code</label><input type="text" id="ivcode" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" required></div>
    <p class="errbox" id="ferr" hidden></p></form>`,
  `<span class="grow"></span><button class="btn primary" type="submit" form="ivform" id="ivgo">Start syncing</button>`);
  $('#ivform').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy($('#ivgo'), true, 'Checking…');
    try {
      await sync.redeemInvite($('#ivcode').value);
      S.sync.member = true;
      closeSheet();
      syncNow({ loud: true });
    } catch (err) { busy($('#ivgo'), false); $('#ferr').textContent = err.message; $('#ferr').hidden = false; }
  });
}

function useRemoteVault() {
  const remote = S.sync.foreign;
  if (!remote) return;
  openSheet('Use the synced vault', `<form id="uform" class="sec" autocomplete="off">
    <p>This replaces the vault on this device with the one from sync. Enter the passphrase of the <b>synced</b> vault.</p>
    <div class="field"><label for="upass">Synced vault passphrase</label><input type="password" id="upass" required></div>
    <p class="errbox" id="ferr" hidden></p></form>`,
  `<span class="grow"></span><button class="btn primary" type="submit" form="uform" id="ugo">Replace this device</button>`);
  $('#uform').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy($('#ugo'), true, 'Decrypting…');
    try {
      const key = await C.unlockWithPassphrase(remote.header, $('#upass').value);
      const data = await C.open(key, remote.data);
      await saving;
      await store.saveVault(remote.header, remote.data);
      await store.setMeta({ version: remote.version, dirty: false, headerDirty: false, lastSync: new Date().toISOString() });
      S.header = remote.header; S.sync.foreign = null; S.sync.status = 'ok'; S.sync.lastSync = new Date().toISOString();
      closeSheet();
      enterApp(key, data);
      toast('This device now uses the synced vault');
    } catch (ex) { busy($('#ugo'), false); $('#ferr').textContent = ex.message; $('#ferr').hidden = false; }
  });
}

async function replaceRemoteWithLocal() {
  const remote = S.sync.foreign;
  if (!remote) return;
  try {
    await saving;
    const v = await store.loadVault();
    const version = await sync.push(v.header, v.data, remote.version);
    await store.setMeta({ version, dirty: false, headerDirty: false, lastSync: new Date().toISOString() });
    S.sync.foreign = null; S.sync.lastSync = new Date().toISOString();
    setSyncStatus('ok');
    toast('The synced vault now matches this device');
  } catch (e) { toast(e.message); syncNow(); }
}

async function syncDeleteRemote() {
  try {
    await sync.removeRemote();
    await sync.signOut();
    await store.setMeta({ version: 0, dirty: true, headerDirty: false, lastSync: null });
    S.sync = { status: 'idle', msg: '', lastSync: null, foreign: null, member: null };
    rerender();
    toast('Synced copy deleted. Your data is still on this device.');
  } catch (e) { toast(e.message); }
}

/* ---------------- sample data ---------------- */

function sampleHoldings() {
  const t = today(), d = (n) => addDays(t, n);
  const rdStart = addMonths(t, -7);
  return [
    { type: 'bank', institution: 'HDFC Bank', name: 'Salary account', acctType: 'salary', last4: '4821', balance: 184250, asOf: d(-3), owner: 'Self' },
    { type: 'bank', institution: 'SBI', name: 'Savings', acctType: 'savings', last4: '0917', balance: 62310, asOf: d(-52), owner: 'Self' },
    { type: 'bank', institution: 'ICICI Bank', name: 'Joint account', acctType: 'savings', last4: '3306', balance: 95400, asOf: d(-10), owner: 'Spouse' },
    { type: 'fd', institution: 'SBI', name: '3-year FD', principal: 300000, rate: 7.1, startDate: addYears(d(20), -3), maturityDate: d(20), payout: 'cumulative', owner: 'Self' },
    { type: 'fd', institution: 'HDFC Bank', name: 'Tax saver FD', principal: 150000, rate: 7, startDate: d(-400), maturityDate: addYears(d(-400), 5), payout: 'cumulative', owner: 'Self' },
    { type: 'fd', institution: 'IDFC First Bank', name: 'Senior citizen FD', principal: 200000, rate: 7.75, startDate: d(-120), maturityDate: d(324), payout: 'quarterly', owner: 'Mother', autoRenew: true },
    { type: 'rd', institution: 'ICICI Bank', name: 'Holiday RD', installment: 10000, rate: 6.9, startDate: rdStart, months: 24, autoDebit: true, owner: 'Spouse' },
    { type: 'mf', name: 'Flexi Cap Fund – Direct Growth', institution: 'Kuvera', folio: '91827364', units: 1520.334, nav: 88.42, invested: 110000, sipAmount: 10000, sipDay: 5, asOf: d(-2), owner: 'Self' },
    { type: 'mf', name: 'Nifty 50 Index Fund – Direct Growth', institution: 'Groww', units: 2210.5, nav: 171.3, invested: 300000, sipAmount: 5000, sipDay: 12, asOf: d(-2), owner: 'Self' },
    { type: 'epf', institution: 'EPFO', name: 'Current employer', balance: 845000, monthly: 21600, asOf: d(-200), owner: 'Self' },
    { type: 'ppf', institution: 'SBI', openDate: '2016-07-14', balance: 612000, invested: 390000, yearly: 150000, asOf: d(-30), owner: 'Self' },
    { type: 'nsc', institution: 'India Post', name: 'NSC VIII', amount: 50000, purchaseDate: addYears(d(45), -5), rate: 6.8, owner: 'Mother' },
    { type: 'sgb', name: 'SGB 2020-21 Series X', institution: 'HDFC Bank', grams: 20, issuePrice: 5104, issueDate: '2021-01-19', owner: 'Self' },
  ].map((h) => ({ id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...h }));
}

/* ---------------- misc ---------------- */

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

function applyTheme(v) {
  if (v === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', v);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it somewhere safe, then clear your clipboard.'); }
  catch { toast('Copy failed. Select the key and copy it by hand.'); }
}

/* ---------------- events ---------------- */

const ACTIONS = {
  'gate-create': () => renderGate('create'),
  'gate-back': () => renderGate('welcome'),
  'gate-recover': () => renderGate('recover'),
  'gate-unlock': () => renderGate('unlock'),
  google: async () => {
    try { await saving; await sync.startGoogleSignIn(); }
    catch (e) { gateErr(e.message); toast(e.message); }
  },
  'google-out': async () => { await sync.signOut(); renderGate('welcome'); },
  'google-retry': () => onboardSignedIn(),
  'remote-rec': async () => { renderGate('checking'); try { renderGate('openremote', { remote: await sync.pull(), rec: true }); } catch (e) { renderGate('offline', { msg: e.message }); } },
  'remote-pass': () => onboardSignedIn(),
  'sync-invite': () => inviteSheet(),
  'sync-now': () => syncNow({ loud: true }),
  'sync-off': async () => { await sync.signOut(); await store.setMeta({ version: 0, dirty: true, headerDirty: false, lastSync: null }); S.sync = { status: 'idle', msg: '', lastSync: null, foreign: null, member: null }; rerender(); toast('Signed out of sync. Your data stays on this device.'); },
  'sync-delete': (el) => {
    if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete'; return; }
    syncDeleteRemote();
  },
  'sync-use-remote': () => useRemoteVault(),
  'sync-use-local': (el) => {
    if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to overwrite'; return; }
    replaceRemoteWithLocal();
  },
  'gate-restore': () => { const f = $('#restoreFile'); f.onchange = () => f.files[0] && importFlow(f.files[0], true); f.click(); },
  'copy-recovery': () => copy(S._recovery),
  'copy-text': (el) => copy(el.dataset.text),
  'gate-enter': () => enterApp(S._pendingKey, S._pendingData),
  lock: () => lock(),
  mask: () => { S.masked = !S.masked; lsSet('tijori.masked', S.masked ? '1' : '0'); paintMask(); rerender(); },
  go: (el) => { S.view = el.dataset.v; render(); },
  owner: (el) => { S.owner = el.dataset.v; rerender(); },
  type: (el) => { S.typeFilter = el.dataset.v || null; S.view = 'holdings'; S.groupBy = 'type'; render(); },
  groupby: (el) => { S.groupBy = el.dataset.v; rerender(); },
  add: () => pickType(),
  pick: (el) => openEditor(el.dataset.v),
  edit: (el) => { const h = S.data.holdings.find((x) => x.id === el.dataset.id); if (h) openEditor(h.type, h); },
  del: (el) => {
    const btn = el;
    if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Tap again to delete'; return; }
    S.data.holdings = S.data.holdings.filter((x) => x.id !== el.dataset.id);
    S.data.deleted[el.dataset.id] = new Date().toISOString();
    save(); closeSheet(); rerender(); toast('Deleted');
  },
  tenure: (el) => {
    const form = $('#hform');
    const start = form.elements.startDate.value || today();
    if (!form.elements.startDate.value) form.elements.startDate.value = start;
    form.elements.maturityDate.value = addMonths(start, +el.dataset.m);
    previewCalc('fd', form);
  },
  scheme: async (el) => {
    const form = $('#hform');
    form.elements.name.value = el.dataset.name;
    form.elements.schemeCode.value = el.dataset.code;
    $('#schemeSug').hidden = true;
    try { const r = await fetchNav(el.dataset.code); form.elements.nav.value = r.nav; previewCalc('mf', form); toast(`NAV ₹${r.nav} on ${fmtDate(r.date)}`); } catch { /* user types it */ }
  },
  sample: () => { S.data.holdings.push(...sampleHoldings()); save(); render(); toast('Sample portfolio loaded. Erase it from Settings when you are done.'); },
  done: (el) => { S.data.done[el.dataset.key] = today(); save(); rerender(); },
  undone: (el) => { delete S.data.done[el.dataset.key]; save(); rerender(); },
  'new-rem': () => openReminderEditor(),
  'edit-rem': (el) => openReminderEditor(S.data.reminders.find((r) => r.id === el.dataset.id)),
  'del-rem': (el) => { S.data.reminders = S.data.reminders.filter((r) => r.id !== el.dataset.id); S.data.deleted[el.dataset.id] = new Date().toISOString(); save(); closeSheet(); rerender(); toast('Reminder deleted'); },
  'toggle-later': () => { S.showLater = !S.showLater; rerender(); },
  'cal-mode': (el) => { S.cal.mode = el.dataset.v; S.cal.sel = null; rerender(); },
  'cal-step': (el) => {
    const n = +el.dataset.v, c = S.cal;
    c.anchor = c.mode === 'week' ? addDays(c.anchor, 7 * n) : c.mode === 'year' ? addYears(c.anchor, n) : addMonths(c.anchor.slice(0, 8) + '01', n);
    c.sel = null; rerender();
  },
  'cal-today': () => { S.cal.anchor = today(); S.cal.sel = null; rerender(); },
  'cal-day': (el) => { S.cal.sel = el.dataset.v && el.dataset.v !== S.cal.sel ? el.dataset.v : null; rerender(); },
  'cal-month': (el) => { S.cal.mode = 'month'; S.cal.anchor = el.dataset.v; S.cal.sel = null; rerender(); },
  ics: () => exportICS(),
  'notify-on': () => enableNotify(),
  chpass: () => changePassphrase(),
  newrec: () => newRecoveryKey(),
  export: () => exportBackup(),
  import: () => { const f = $('#importFile'); f.onchange = () => f.files[0] && importFlow(f.files[0], false); f.click(); },
  navs: () => refreshNavs(false),
  theme: (el) => { lsSet('tijori.theme', el.dataset.v); applyTheme(el.dataset.v); rerender(); },
  erase: () => {
    openSheet('Erase this device', `<form id="eform" class="sec"><p>This deletes your encrypted vault from this browser. It cannot be undone. Make sure you have a backup if you want this data later.</p>
      <div class="field"><label for="etype">Type ERASE to confirm</label><input type="text" id="etype" autocomplete="off" autocapitalize="characters"></div></form>`,
    `<span class="grow"></span><button class="btn danger" type="submit" form="eform">Erase everything</button>`);
    $('#eform').addEventListener('submit', async (e) => {
      e.preventDefault();
      if ($('#etype').value.trim() !== 'ERASE') return toast('Type ERASE to confirm');
      await saving;
      await store.eraseVault();
      await sync.signOut();
      S.sync = { status: 'idle', msg: '', lastSync: null, foreign: null, member: null };
      S.key = S.data = S.header = null;
      closeSheet();
      try { navigator.clearAppBadge?.(); } catch { /* */ }
      renderGate('welcome');
      toast('Erased');
    });
  },
  close: () => closeSheet(),
};

document.addEventListener('click', (e) => {
  const tab = e.target.closest('#tabs .tab');
  if (tab) { S.view = tab.dataset.view; if (S.view !== 'holdings') S.typeFilter = null; render(); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el); }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    S.query = e.target.value;
    const pos = e.target.selectionStart;
    rerender();
    const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos);
  }
});

document.addEventListener('change', async (e) => {
  const k = e.target.dataset?.set;
  if (!k || !S.data) return;
  const st = S.data.settings;
  if (k === 'notify') {
    if (e.target.checked) return enableNotify();
    st.notify = false;
  } else if (k === 'autoLock') st.autoLock = +e.target.value;
  else if (k === 'goldPrice') { st.goldPrice = num(e.target.value); st.goldAsOf = today(); }
  else if (e.target.type === 'checkbox') st[k] = e.target.checked;
  await save();
  rerender();
  if (k === 'navOnline' && st.navOnline) refreshNavs(false);
});

addEventListener('hashchange', () => {
  const v = location.hash.slice(1);
  if (S.key && v in VIEWS && v !== S.view) { S.view = v; render(); }
});
