import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/crypto.js';

const ITER = 2000; // real vaults use 600k; low here so the suite is fast

test('create, seal, unlock with passphrase, open', async () => {
  const { header, key, recovery } = await C.createVault('correct horse battery staple', ITER);
  assert.match(recovery, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  assert.equal(key.extractable, false);
  const box = await C.seal(key, { holdings: [{ institution: 'HDFC Bank', balance: 123456 }] });
  const stored = JSON.stringify({ header, box });
  assert.ok(!stored.includes('HDFC') && !stored.includes('123456'), 'nothing readable is stored');
  const k2 = await C.unlockWithPassphrase(header, 'correct horse battery staple');
  assert.deepEqual(await C.open(k2, box), { holdings: [{ institution: 'HDFC Bank', balance: 123456 }] });
});

test('wrong passphrase and wrong recovery key are rejected', async () => {
  const { header } = await C.createVault('one two three four', ITER);
  await assert.rejects(C.unlockWithPassphrase(header, 'one two three five'), /Wrong passphrase/);
  await assert.rejects(C.unlockWithRecovery(header, 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'), /does not open/);
  await assert.rejects(C.unlockWithRecovery(header, 'short'), /format/);
});

test('recovery key opens the vault, accepts lowercase and missing dashes', async () => {
  const { header, key, recovery } = await C.createVault('a long passphrase here', ITER);
  const box = await C.seal(key, { x: 1 });
  const k = await C.unlockWithRecovery(header, recovery.toLowerCase().replace(/-/g, ' '));
  assert.deepEqual(await C.open(k, box), { x: 1 });
});

test('changing the passphrase keeps the data key; old passphrase stops working', async () => {
  const { header, key } = await C.createVault('old passphrase 123', ITER);
  const box = await C.seal(key, { y: 2 });
  const dek = await C.unlockWithPassphrase(header, 'old passphrase 123', true);
  const h2 = await C.rewrapPassphrase(header, dek, 'new passphrase 456', ITER);
  await assert.rejects(C.unlockWithPassphrase(h2, 'old passphrase 123'));
  assert.deepEqual(await C.open(await C.unlockWithPassphrase(h2, 'new passphrase 456'), box), { y: 2 });
});

test('new recovery key replaces the old one', async () => {
  const { header, key, recovery } = await C.createVault('passphrase number one', ITER);
  const box = await C.seal(key, { z: 3 });
  const dek = await C.unlockWithPassphrase(header, 'passphrase number one', true);
  const { header: h2, recovery: r2 } = await C.rewrapRecovery(header, dek);
  await assert.rejects(C.unlockWithRecovery(h2, recovery));
  assert.deepEqual(await C.open(await C.unlockWithRecovery(h2, r2), box), { z: 3 });
});

test('tampered ciphertext is detected', async () => {
  const { key } = await C.createVault('tamper test phrase', ITER);
  const box = await C.seal(key, { amount: 100 });
  const bytes = C.unb64(box.ct); bytes[3] ^= 1;
  await assert.rejects(C.open(key, { ...box, ct: C.b64(bytes) }), /could not be decrypted/);
});

test('every save uses a fresh IV', async () => {
  const { key } = await C.createVault('iv test phrase here', ITER);
  const a = await C.seal(key, { same: true }), b = await C.seal(key, { same: true });
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
});

test('default iteration count is 600k', () => assert.equal(C.PBKDF2_ITER, 600000));

test('passphrase strength', () => {
  assert.equal(C.passphraseStrength('short').ok, false);
  assert.equal(C.passphraseStrength('password123456').ok, false);
  assert.ok(C.passphraseStrength('mango river tiger lamp').score >= 2);
});

test('sync password: stable per email+passphrase, case-insensitive email, unrelated to the vault key', async () => {
  const a = await C.syncPassword('mango river tiger lamp', 'Me@Example.com ', 2000);
  const b = await C.syncPassword('mango river tiger lamp', 'me@example.com', 2000);
  const c = await C.syncPassword('mango river tiger lamp', 'other@example.com', 2000);
  const d = await C.syncPassword('mango river tiger lamb', 'me@example.com', 2000);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
});
