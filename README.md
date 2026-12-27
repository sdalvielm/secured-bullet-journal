# Secure Todo

An offline-first, **end-to-end encrypted** todo list and calendar that runs as an installable web app (PWA).
Open it from any browser, type your vault name and password, and your tasks are decrypted locally.
The server, which can be ordinary PHP shared hosting (for example the account that runs your WordPress site),
only ever stores ciphertext.

- Tasks have a **priority** (none/low/medium/high), **context** (`@home`), **tags** (`#bills`), and a **due date and time**.
- The list can be **sorted** (smart, due, priority, created, title, context, with a secondary key) and **filtered**
  (status, due range, priority, context, tags any/all, text search). It can be **grouped**, and you can save filter
  combinations as **views** that sync across devices.
- **Quick add:** `Call plumber @home #house !high due:fri at:9:30`
- **Month calendar:** on desktop it shows task titles in each day; on phones it shows dots, and you swipe between months.
- The layout is **responsive**: bottom tabs and full-screen sheets on phones, two panes and a side drawer on desktop.
- **Offline-first:** the app opens, unlocks and edits without a network, and syncs and merges when you're back online.
- **Small:** about 44 KB (Brotli) on first load. After that it loads from the service-worker cache.

---

## How the encryption works

| Step | Detail |
|---|---|
| Vault ID | `SHA-256("todo-vault:" + lowercase(name))`. The server never sees the name. |
| Key derivation | PBKDF2-SHA256, 600,000 iterations, random 16-byte salt per vault. |
| Keys | HKDF splits the result into an **AES-256-GCM key** (non-extractable, memory only) and an **auth token**. |
| Server auth | The server stores only `sha256(authToken)`, so it can authorise writes but cannot decrypt. |
| Encryption | JSON is gzipped, then encrypted with AES-GCM using a fresh 12-byte IV per save and AAD bound to the vault ID. |
| At rest on device | IndexedDB holds the same ciphertext. Nothing decrypted is stored. |
| Sync | Optimistic concurrency (`baseRevision`). On conflict the app downloads, decrypts and merges each task by a hybrid logical clock, then re-uploads. Deletes are tombstones. |
| Rollback detection | Each upload embeds its revision inside the ciphertext. If the server serves an older copy, the app warns you. |
| Auto-lock | Locks after 15 minutes idle (configurable). Keys and decrypted data are wiped from memory. |

### Limitations (read these)

- **No password recovery.** If you forget the password, nobody can decrypt the data.
- **The host serves the app's JavaScript.** A malicious or compromised host could ship modified code that captures
  your password. This applies to every web-delivered E2EE app. The service worker reduces the risk: once installed,
  the code changes only when *you* tap "Update". It does not remove the risk.
- The server can see *when* and *how much* you sync, the approximate size of your data, and your IP address.
- Sync is last-write-wins *per task*. If two devices edit the **same** task offline, the later edit wins.
- Deleted-task tombstones are purged after 180 days. A device that has been offline longer than that could bring a
  deleted task back.
- On iPhone/iPad, use **Share → Add to Home Screen**. Safari may delete offline data for sites that aren't installed
  after 7 days without a visit.

---

## Development

Requirements: Node 20+. PHP is not needed locally, because a Node mock of the API is built into the dev server.

```bash
npm install
npm run dev          # http://localhost:5173 (also on your LAN, so you can test on a phone)
npm test             # unit tests + API contract tests (Vitest)
npx playwright install chromium   # once
npm run test:e2e     # builds, serves with production CSP, tests desktop + iPhone + Pixel viewports, offline & merge
npm run build        # → dist/ (minified, hashed, .br/.gz precompressed, service worker, size budget check)
```

Local vault data from the mock server is written to `dev-data/`. Open those files to confirm they hold only ciphertext.

> WebCrypto and service workers need a **secure context**: `https://`, or `http://localhost`. When testing on a phone
> over the LAN (`http://192.168.x.x:5173`), the browser will refuse to unlock. Use HTTPS (for example a tunnel) for
> phone testing.

### Project layout

```
src/lib/crypto.js      key derivation, AES-GCM + gzip envelope
src/lib/hlc.js         hybrid logical clock
src/lib/merge.js       per-task merge, tombstones
src/lib/sync.js        offline-first sync engine
src/lib/localdb.js     IndexedDB (ciphertext only)
src/lib/query.js       filter / sort / group engine
src/lib/quickadd.js    quick-add parser
src/lib/vault.svelte.js  unlocked vault state, CRUD, auto-lock
src/components/        Svelte 5 UI
public/api/index.php   production API (PHP 8.1+, flat files, no database)
public/.htaccess       HTTPS, CSP, precompressed assets, caching
dev/mock-api.js        Node version of the API for dev & tests
```

---

## Deploying to WordPress / cPanel hosting

The app lives in its own folder, for example `https://your-site.com/todo/`. It does not touch WordPress.
Requirements: Apache or LiteSpeed with `.htaccess` support, **PHP 8.1+**, and HTTPS.

1. **Build:** `npm run build`
2. **Upload** the *contents* of `dist/` to `public_html/todo/` using cPanel File Manager (upload a zip and extract
   it) or FTP/SFTP. Include the hidden `.htaccess` files (`todo/.htaccess` and `todo/data/.htaccess`).
3. **Configure:** copy `todo/api/config.sample.php` to `todo/api/config.php` and edit it.
   - `server_secret`: a long random string. Generate one with `php -r "echo bin2hex(random_bytes(32));"`, or any
     password generator (64+ characters).
   - `data_dir`: **preferably a folder outside `public_html`**, for example `/home/<cpanel-user>/secure-todo-data`.
     If you leave the default (`todo/data`), it is protected by `data/.htaccess`.
4. Visit `https://your-site.com/todo/`, choose **Create new**, and create your vault.
5. Optional: set `'allow_create' => false` in `config.php` so strangers can't create vaults on your server.

### Check the deployment

```bash
# API contract tests against the real PHP (creates and deletes a few random throw-away vaults)
API_URL=https://your-site.com/todo/api/index.php npm run test:api
```

- `https://your-site.com/todo/data/` and `https://your-site.com/todo/api/config.php` must return **403**.
- In DevTools → Network: responses should have `content-encoding: br` and a `content-security-policy` header, and
  request bodies to `api/index.php` should contain only base64 ciphertext.
- DevTools → Application → Service Workers should show the worker as *activated*. Turn on airplane mode: the app
  should still open and unlock.

### Updating

Run `npm run build` and upload `dist/` again. Keep `api/config.php` and your data folder. Open clients show an
"Update available" banner and switch to the new version when the user taps **Update**.

### Hosting notes

- Only `GET` and `POST` are used, and the token travels in an `X-Vault-Token` header. This avoids the common
  shared-hosting problems with blocked `PUT`/`DELETE` requests and stripped `Authorization` headers.
- If your host's WAF (mod_security) blocks the API's JSON posts, ask them to whitelist `/todo/api/index.php`.
- Back up the data folder like any other site files. The files are encrypted, so backups are safe to store anywhere.
