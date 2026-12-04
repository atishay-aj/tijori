// Tijori vault crypto. Runs in the browser and in Node 20+ (both expose WebCrypto as globalThis.crypto).
//
// Envelope design:
//   passphrase --PBKDF2-SHA256 (600k)--> KEK  --AES-GCM wrap--> data key (DEK, random AES-256)
//   recovery key (160 random bits) --HKDF-SHA256--> RKEK --AES-GCM wrap--> same DEK
//   portfolio JSON --AES-256-GCM (DEK, fresh 96-bit IV per save, AAD bound to the format)--> ciphertext
// Only the header (salts, IVs, wrapped DEK) and the ciphertext are ever stored. Neither reveals anything
// without the passphrase or the recovery key. Wrong secrets fail the GCM tag check, so tampering is detected too.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const FORMAT = 'tijori-vault';
export const PBKDF2_ITER = 600000;
const AAD_DATA = enc.encode('tijori:v1:data');
const AAD_KEY = enc.encode('tijori:v1:key');
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1: easy to copy by hand

export const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function b64(bytes) {
  bytes = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function passKek(passphrase, salt, iterations) {
  const base = await subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

export function normalizeRecovery(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function recoveryKek(code, salt) {
  const clean = normalizeRecovery(code);
  if (clean.length !== 32 || [...clean].some((c) => !B32.includes(c))) throw new VaultError('That recovery key is not in the right format.');
  const base = await subtle.importKey('raw', enc.encode(clean), 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('tijori recovery') }, base,
    { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

export class VaultError extends Error {}

function newRecoveryCode() {
  const bytes = rand(32);
  let s = '';
  for (const b of bytes) s += B32[b & 31]; // 32 symbols x 5 bits = 160 bits
  return s.match(/.{4}/g).join('-');
}

async function wrap(dek, kek) {
  const iv = rand(12);
  const ct = await subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv, additionalData: AAD_KEY });
  return { iv: b64(iv), ct: b64(ct) };
}

async function unwrap(w, kek, extractable) {
  return subtle.unwrapKey('raw', unb64(w.ct), kek, { name: 'AES-GCM', iv: unb64(w.iv), additionalData: AAD_KEY },
    { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt']);
}

/** New vault: returns the header to store, the session key and the recovery code to show once. */
export async function createVault(passphrase, iterations = PBKDF2_ITER) {
  const dek = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const salt = rand(16);
  const rsalt = rand(16);
  const recovery = newRecoveryCode();
  const header = {
    format: FORMAT, v: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iter: iterations, salt: b64(salt) },
    wrap: await wrap(dek, await passKek(passphrase, salt, iterations)),
    rwrap: { salt: b64(rsalt), ...(await wrap(dek, await recoveryKek(recovery, rsalt))) },
  };
  // the session only ever holds a non-extractable copy
  const key = await unwrap(header.wrap, await passKek(passphrase, salt, iterations), false);
  return { header, key, recovery };
}

export async function unlockWithPassphrase(header, passphrase, extractable = false) {
  checkHeader(header);
  const kek = await passKek(passphrase, unb64(header.kdf.salt), header.kdf.iter);
  try { return await unwrap(header.wrap, kek, extractable); }
  catch { throw new VaultError('Wrong passphrase.'); }
}

export async function unlockWithRecovery(header, code, extractable = false) {
  checkHeader(header);
  const kek = await recoveryKek(code, unb64(header.rwrap.salt));
  try { return await unwrap(header.rwrap, kek, extractable); }
  catch { throw new VaultError('That recovery key does not open this vault.'); }
}

/** Re-wrap the same data key under a new passphrase. `dek` must be extractable (unlock with extractable=true). */
export async function rewrapPassphrase(header, dek, newPassphrase, iterations = PBKDF2_ITER) {
  const salt = rand(16);
  return { ...header, kdf: { name: 'PBKDF2', hash: 'SHA-256', iter: iterations, salt: b64(salt) },
    wrap: await wrap(dek, await passKek(newPassphrase, salt, iterations)) };
}

/** Issue a new recovery key (the old one stops working). `dek` must be extractable. */
export async function rewrapRecovery(header, dek) {
  const rsalt = rand(16);
  const recovery = newRecoveryCode();
  return { header: { ...header, rwrap: { salt: b64(rsalt), ...(await wrap(dek, await recoveryKek(recovery, rsalt))) } }, recovery };
}

export async function seal(key, obj) {
  const iv = rand(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD_DATA }, key, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}

export async function open(key, box) {
  try {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: AAD_DATA }, key, unb64(box.ct));
    return JSON.parse(dec.decode(pt));
  } catch { throw new VaultError('The stored data could not be decrypted (it may be damaged or altered).'); }
}

function checkHeader(h) {
  if (!h || h.format !== FORMAT || h.v !== 1 || !h.kdf || !h.wrap || !h.rwrap) throw new VaultError('This is not a Tijori vault.');
}

/**
 * Sync sign-in password, derived from the vault passphrase so there is only one secret to remember.
 * Domain-separated from the vault key (different salt and a final SHA-256), so it unlocks the sync account
 * and nothing else: someone holding it can download the ciphertext but still cannot decrypt it, and guessing the
 * passphrase from it costs the same 600k PBKDF2 rounds per try as attacking the vault header directly.
 */
export async function syncPassword(passphrase, email, iterations = PBKDF2_ITER) {
  const salt = enc.encode('tijori-sync-auth:v1:' + String(email).trim().toLowerCase());
  const base = await subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
  const digest = new Uint8Array(await subtle.digest('SHA-256', bits));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Rough strength check for a passphrase. Returns { ok, score 0-4, hint }. */
export function passphraseStrength(p) {
  p = p || '';
  if (p.length < 10) return { ok: false, score: Math.min(1, p.length >> 3), hint: 'Use at least 10 characters. Four or more random words work well.' };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const words = p.trim().split(/[\s\-_.]+/).filter((w) => w.length >= 3).length;
  let score = 1 + (p.length >= 14) + (p.length >= 20 || words >= 4) + (classes >= 3);
  if (/^(.)\1+$/.test(p) || /^(password|qwerty|123456|tijori)/i.test(p)) score = 0;
  const hint = ['Too predictable.', 'Okay. Longer is stronger.', 'Good.', 'Strong.', 'Very strong.'][score];
  return { ok: score >= 1, score, hint };
}
