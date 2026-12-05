# Tijori

A private, installable web app (PWA): a personal vault that is encrypted on your device before anything is saved.
Optional sync keeps your devices in step through your own Supabase project, which only ever stores the encrypted vault.
There is no tracking.

## How your data is protected

| Layer | What happens |
| --- | --- |
| Passphrase | PBKDF2-SHA256, 600,000 rounds, random 16-byte salt → key-encryption key. Never stored. |
| Data key | Random AES-256 key, stored only *wrapped* (AES-GCM) by the passphrase key and, separately, by the recovery key. |
| Recovery key | 160 random bits shown once at setup (`XXXX-XXXX-…`). HKDF-SHA256 → second wrapping key. |
| Your data | The whole vault is one JSON document, sealed with AES-256-GCM, a fresh 96-bit nonce on every save, and authenticated, so tampering is detected. |
| Storage | IndexedDB holds two records: the header (salts, nonces, wrapped keys) and the ciphertext. Everything you enter is inside the ciphertext. |
| In memory | While unlocked, the data key is a non-extractable WebCrypto key. Locking drops it and clears the page. |
| Network | Content-Security-Policy allows only the app's own files, your Supabase project and one optional, off-by-default price lookup. Fonts are bundled, so there are no Google Fonts or CDN requests. |
| Sync | The server stores exactly what the browser stores: header + ciphertext. Your passphrase, data key and decrypted data never leave the device. |
| Code | Plain JavaScript with zero dependencies, so there are no third-party packages that could be compromised. |

If someone copies the browser's storage, the backup file or the device's disk, all they get is ciphertext. Its only weak
point is the passphrase, so use four or more random words.

**What encryption can't do:** protect you while the vault is unlocked on a compromised or unlocked phone. Keep the
device locked and updated, and leave auto-lock on.

**If you forget the passphrase:** use the recovery key ("Forgot passphrase?" on the lock screen). If you lose both,
the data cannot be recovered by anyone. That's the point.

## Encrypted sync (Supabase)

Choose **Continue with Google** on the first screen (or Settings → Sync → Sign in for a vault you already made on this
device). The first time, you enter your invite code. Then:
- **no synced vault yet:** choose a passphrase and a new vault is created and uploaded;
- **already synced from another device:** enter your passphrase and it downloads and opens.

After that, everyday unlocking is just the passphrase and works offline. Google is needed again only on a new device or
after signing out. "Use on this device only" skips sync entirely.

**What Supabase sees:** your Google email, when you last saved, and the size of an encrypted blob. Never anything you entered.
The row is the same `header` + `data` ciphertext that sits in IndexedDB.

**Two separate locks.** Google decides *who may download* a vault: only someone signed in to that Google account
(including its 2-step verification) can fetch it. The passphrase decides *who can open* it, and it never leaves the
device. So knowing someone's passphrase is not enough to reach their vault, even if two people happen to choose the same
one. Sign-in uses the OAuth PKCE flow, and the one-time code is removed from the address bar and never cached.

**How devices stay in step:**
- The app syncs when you open it, 1.5 s after each change, every 5 minutes while open, and when you come back online.
  Offline changes queue up.
- Each save must move the server's version number up by exactly one. If another device got there first, this device
  downloads the newer copy, decrypts it, **merges** it (per item the newer edit wins; deletions are
  remembered so they don't come back), re-encrypts and uploads.
- A passphrase or recovery-key change on one device reaches the others. They show a notice and use the new passphrase from
  the next unlock.
- If a device holds a *different* vault (created separately), nothing is merged or overwritten. Settings asks which one to keep.

**Server-side protection** (`supabase/migrations/20261205090000_vaults.sql`):
- Row-level security: each account can read, write and delete only its own row. Signed-out requests get nothing.
- A trigger pins `user_id` to the signed-in user and rejects any version jump that isn't +1.
- Shape and size checks (vault under 2 MB), so the table only holds Tijori vaults.

These were tested with a second account: it saw `[]` and couldn't update, delete or insert into someone else's row.
Supabase's security advisor reports no issues.

**Your project:** the Supabase project whose address is in `js/config.js` (free plan). The database password is only needed for schema changes, and you can reset it in the dashboard.

**Invite-only.** Accounts can only be created through Google (a "before user created" hook refuses everything else),
and a Google account can store a vault only after redeeming an invite code once (`private.members`, enforced by
row-level security; see `supabase/migrations/20261206090000_google_members.sql`). Codes are stored only as SHA-256 hashes
in a `private` schema the public API can't reach. Case, spaces and dashes don't matter.

Manage codes in the Supabase dashboard → SQL Editor:

```sql
-- new code (optionally limited): uses => 1 for one person, valid_for => '7 days' to expire it
select private.add_invite('Rahul', 'PICK-ANY-CODE', uses => 1, valid_for => '7 days');
-- see codes and how often each was used
select label, uses_left, used_count, expires_at, active from private.invite_codes;
-- stop a code working (existing accounts are unaffected)
update private.invite_codes set active = false where label = 'family';
-- who has joined, and with which code
select * from private.member_list;
```

People who join get their own private vault. Even as the project owner you see only their email and ciphertext.

**Limits:**
- Forgot your passphrase *and* lost every device? Sign in with Google on a new device and choose "Forgot passphrase? Use
  recovery key". Without the passphrase or the recovery key nobody can open the vault, including you.
- Free projects pause after a week without any activity. `.github/workflows/keep-alive.yml` pings once a day once this is
  on GitHub. A paused project loses nothing; restore it from the dashboard.
- Removing sync entirely: Settings → Delete synced copy (the row), then delete the user under Authentication → Users.

## Backups and moving to a new phone

Settings → **Download encrypted backup** saves a `.tijori` file. It is exactly as locked as the vault and opens only with
the passphrase (or recovery key) that was current when you saved it. On the new device: open Tijori → **Restore from an
encrypted backup**. Keep a recent backup somewhere safe (cloud drive is fine, because it's encrypted). Browsers can clear
site data, so the backup is what you rely on.

## Install it on your phone

Live at **https://atishay-aj.github.io/tijori/**. Every push to `main` runs the tests and redeploys
(`.github/workflows/deploy-pages.yml`); only the app files are published.

- **Android (Chrome):** open the link → menu (⋮) → *Install app* (or *Add to Home screen*).
- **iPhone (Safari):** Share → *Add to Home Screen*. Notifications and the icon badge need iOS 16.4+ and work only from the home-screen app.

Each device and browser keeps its own encrypted copy. Turn on sync (or use backup/restore) to share one vault between them.

## Run locally

```bash
npm start        # serves on http://localhost:8080
npm test         # 25 tests: crypto, sync password, merge, calculations/reminders
```

## Files

- `index.html`: app shell and security headers (CSP)
- `js/crypto.js`: key derivation, wrapping, sealing (the only file that touches encryption)
- `js/store.js`: IndexedDB (stores only header + ciphertext, plus sync version bookkeeping)
- `js/sync.js`: tiny Supabase client (sign-in + one table) using plain `fetch`, with no supabase-js
- `js/merge.js`: combines two devices' edits
- `js/config.js`: Supabase URL + publishable key (public by design; empty `url` turns sync off)
- `supabase/`: schema migration and auth config (`config.toml`)
- `js/calc.js`: calculations, summaries, reminders, `.ics` export, formatting
- `js/types.js`: form fields and icons
- `js/app.js`: lock screen, views, editor, backup, notifications
- `sw.js`: offline support (caches app code only, never data); bump `VERSION` when you release changes
- `css/`, `fonts/` (Anek Latin and Mukta by Ek Type, self-hosted, OFL), `icons/`

## License

Copyright (c) 2026 Atishay Jain. All rights reserved. The source is public to view, but it may not be used, copied or redistributed without written permission. The bundled Anek Latin and Mukta fonts remain under the SIL Open Font License (`fonts/OFL.txt`). See [LICENSE](LICENSE).
