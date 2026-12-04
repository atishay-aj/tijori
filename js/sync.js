// Minimal Supabase client for encrypted sync: Google sign-in (GoTrue, PKCE) and one table (PostgREST), with plain fetch.
// No supabase-js, so no third-party code runs next to your decrypted data. Everything uploaded is ciphertext.
// Google decides *who* may download a vault; only the passphrase, which never leaves the device, can open it.
import { SYNC } from './config.js';

const LS = 'tijori.sync.session';
const PKCE = 'tijori.sync.pkce';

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

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Leaves the page for Google. On return, call completeSignIn() before anything else. */
export async function startGoogleSignIn(returnTo = location.origin + location.pathname) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  try { localStorage.setItem(PKCE, verifier); } catch { throw new SyncError('This browser blocks the storage Google sign-in needs (private mode?).'); }
  const q = new URLSearchParams({ provider: 'google', redirect_to: returnTo, code_challenge: challenge, code_challenge_method: 's256' });
  location.assign(`${SYNC.url}/auth/v1/authorize?${q}`);
}

/**
 * Finishes a Google sign-in if the page was opened by the redirect (?code=… or ?error=…), then cleans the URL.
 * Returns 'signed-in', an error message string, or null if this was an ordinary page load.
 */
export async function completeSignIn() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error_description') || url.searchParams.get('error');
  if (!code && !error) return null;
  history.replaceState(null, '', url.pathname + url.hash); // never leave the one-time code in history
  if (error) return error.includes('Sign up with Google') ? error : `Google sign-in did not complete: ${error}`;
  let verifier = null;
  try { verifier = localStorage.getItem(PKCE); localStorage.removeItem(PKCE); } catch { /* */ }
  if (!verifier) return 'Google sign-in expired. Please try again.';
  try {
    setSession(await call('/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: verifier }, auth: false }));
    return 'signed-in';
  } catch (e) { return e.message; }
}

/** Has this account redeemed an invite code? Only members may store a vault. */
export const isMember = async () => Boolean(await call('/rest/v1/rpc/is_member', { method: 'POST', body: {} }));

export async function redeemInvite(code) {
  try { return Boolean(await call('/rest/v1/rpc/redeem_invite', { method: 'POST', body: { code: String(code || '').trim() } })); }
  catch (e) { throw new SyncError(/not valid|used up/i.test(e.message) ? 'That invite code is not valid or has been used up.' : e.message, e.status, e.code); }
}

export async function signOut() {
  try { if (signedIn()) await call('/auth/v1/logout?scope=local', { method: 'POST' }); } catch { /* still forget it locally */ }
  setSession(null);
}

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
