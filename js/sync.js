// Minimal Supabase client for encrypted sync: sign-in (GoTrue) and one table (PostgREST), with plain fetch.
// No supabase-js, so no third-party code runs next to your decrypted data. Everything sent is ciphertext,
// apart from the sign-in email and the derived sync password (see crypto.syncPassword).
import { SYNC } from './config.js';

const LS = 'tijori.sync.session';

export class SyncError extends Error {
  constructor(msg, status = 0, code = '') { super(msg); this.status = status; this.code = code; }
  get conflict() { return this.status === 409 || this.code === '40001' || this.code === '23505'; }
  get offline() { return this.status === 0; }
  get signedOut() { return this.status === 401 && this.code === 'signed_out'; }
}

export const configured = () => Boolean(SYNC.url && SYNC.key);
export const host = () => (configured() ? new URL(SYNC.url).host : '');

let mem = null;
function session() {
  if (mem) return mem;
  try { mem = JSON.parse(localStorage.getItem(LS) || 'null'); } catch { mem = null; }
  return mem;
}
function setSession(s) {
  mem = s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), email: s.user?.email ?? s.email, uid: s.user?.id ?? s.uid } : null;
  try { mem ? localStorage.setItem(LS, JSON.stringify(mem)) : localStorage.removeItem(LS); } catch { /* private mode: session lasts this tab */ }
}
export const signedIn = () => Boolean(session()?.refresh_token);
export const account = () => (signedIn() ? { email: session().email, uid: session().uid } : null);

async function call(path, { method = 'GET', body, auth = true, prefer } = {}) {
  if (!configured()) throw new SyncError('Sync is not set up in js/config.js.');
  const headers = { apikey: SYNC.key, 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = 'Bearer ' + (await accessToken());
  if (prefer) headers.Prefer = prefer;
  let res;
  try {
    res = await fetch(SYNC.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  } catch { throw new SyncError('You are offline, or the sync server cannot be reached.'); }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = json?.msg || json?.message || json?.error_description || json?.error || `Sync server error ${res.status}`;
    throw new SyncError(msg, res.status, json?.code || json?.error_code || '');
  }
  return json;
}

async function accessToken() {
  const s = session();
  if (!s) throw new SyncError('Signed out of sync.', 401, 'signed_out');
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  try {
    const fresh = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token }, auth: false });
    setSession(fresh);
    return fresh.access_token;
  } catch (e) {
    if (e.status >= 400 && e.status < 500) { setSession(null); throw new SyncError('Your sync sign-in expired. Sign in again.', 401, 'signed_out'); }
    throw e;
  }
}

/** Returns true if signed in, false if the account does not exist or the password is wrong. */
export async function signIn(email, password) {
  try {
    setSession(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password }, auth: false }));
    return true;
  } catch (e) {
    if (e.status === 400 && /invalid/i.test(e.message)) return false;
    throw e;
  }
}

/** New sync account. The server refuses it unless `invite` is a valid invite code (see the invite_codes migration). */
export async function signUp(email, password, invite) {
  const r = await call('/auth/v1/signup', { method: 'POST', body: { email, password, data: { invite: String(invite || '').trim() } }, auth: false });
  if (!r?.access_token) throw new SyncError('The sync server wants to confirm this email first. Turn off email confirmations in Supabase Auth settings.');
  setSession(r);
}

export async function signOut() {
  try { if (signedIn()) await call('/auth/v1/logout?scope=local', { method: 'POST' }); } catch { /* still forget it locally */ }
  setSession(null);
}

/** Used when the vault passphrase changes, so the sync sign-in follows it. */
export const changePassword = (password) => call('/auth/v1/user', { method: 'PUT', body: { password } });

/** The stored vault row, or null if this account has none yet. */
export async function pull() {
  const rows = await call('/rest/v1/vaults?select=header,data,version,updated_at');
  return rows?.[0] || null;
}

/**
 * Upload header + ciphertext. `base` is the version this device last saw. Fails with a conflict (409) if another
 * device saved in between; the caller then pulls, merges and tries again.
 */
export async function push(header, data, base) {
  if (!base) {
    await call('/rest/v1/vaults', { method: 'POST', body: { header, data, version: 1 }, prefer: 'return=minimal' });
    return 1;
  }
  const rows = await call(`/rest/v1/vaults?version=eq.${base}&select=version`, { method: 'PATCH', body: { header, data, version: base + 1 }, prefer: 'return=representation' });
  if (!rows?.length) throw new SyncError('Another device saved first.', 409);
  return rows[0].version;
}

export async function removeRemote() {
  const uid = account()?.uid;
  if (!uid) return;
  await call(`/rest/v1/vaults?user_id=eq.${encodeURIComponent(uid)}`, { method: 'DELETE' });
}
