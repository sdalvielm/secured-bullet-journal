// The unlocked vault: decrypted document (memory only), CRUD, persistence, sync and auto-lock.

import { api, ApiError, OfflineError } from './api.js';
import {
  DecryptError,
  KDF_ITERATIONS,
  decryptDoc,
  deriveKeys,
  encryptDoc,
  newSalt,
  vaultIdFor,
} from './crypto.js';
import { emptyDoc, getPref, newId, normalizeDoc, normalizeTodo } from './doc.js';
import { createClock } from './hlc.js';
import * as local from './localdb.js';
import { maxHlc, purgeTombstones } from './merge.js';
import { collectFacets } from './query.js';
import { createSync } from './sync.js';

const PERSIST_DEBOUNCE_MS = 0;

export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

class Vault {
  phase = $state('locked'); // locked | unlocked
  name = $state('');
  doc = $state(emptyDoc());
  sync = $state({ phase: 'idle', dirty: false, lastSyncAt: null, message: '' });
  lastDeleted = $state(null);
  /** true while an edit has not yet been written (encrypted) to IndexedDB */
  savingLocal = $state(false);

  todos = $derived(Object.values(this.doc.todos).filter((t) => !t.deleted));
  facets = $derived(collectFacets(this.todos));
  view = $derived(getPref(this.doc, 'view'));
  savedViews = $derived(getPref(this.doc, 'savedViews'));
  settings = $derived(getPref(this.doc, 'settings'));

  #vaultId = null;
  #keys = null;
  #clock = null;
  #syncer = null;
  #editVersion = 0;
  #persistTimer = null;
  #persisting = Promise.resolve();
  #idleTimer = null;
  #idleHandler = null;

  // ------------------------------------------------------------------ unlock / create / lock

  async unlock(name, password, { remember = true } = {}) {
    const vaultId = await vaultIdFor(name);
    let rec = await local.getVault(vaultId);
    let keys;
    let doc;

    if (rec?.blob) {
      keys = await deriveKeys(password, rec.salt, rec.iter);
      try {
        doc = await decryptDoc(keys.encKey, vaultId, rec.blob);
      } catch (e) {
        if (!(e instanceof DecryptError)) throw e;
        // Wrong password – or the password was changed on another device. Ask the server.
        const fetched = await this.#fetchRemote(vaultId, password).catch((err) => {
          if (err instanceof OfflineError || err instanceof UserError) throw new UserError('Wrong password.');
          throw err;
        });
        if (rec.dirty) await local.addBackup({ vaultId, salt: rec.salt, iter: rec.iter, blob: rec.blob, reason: 'password-changed' });
        ({ rec, keys, doc } = fetched);
        await local.putVault(rec);
      }
    } else {
      let fetched;
      try {
        fetched = await this.#fetchRemote(vaultId, password);
      } catch (e) {
        if (e instanceof OfflineError)
          throw new UserError("You're offline and this vault hasn't been opened on this device yet. Connect once to download it.");
        throw e;
      }
      ({ rec, keys, doc } = fetched);
      await local.putVault(rec);
    }
    await this.#open(name, vaultId, keys, doc, remember);
  }

  async #fetchRemote(vaultId, password) {
    const params = await api.params(vaultId);
    const keys = await deriveKeys(password, params.salt, params.iter);
    let res;
    try {
      res = await api.load(vaultId, keys.authToken);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw new UserError('Wrong vault name or password.');
      if (e instanceof ApiError && e.status === 429) throw new UserError('Too many failed attempts. Try again in 15 minutes.');
      throw e;
    }
    const doc = await decryptDoc(keys.encKey, vaultId, res.blob);
    const rec = {
      vaultId,
      salt: params.salt,
      iter: params.iter,
      blob: res.blob,
      baseRevision: res.revision,
      maxSeq: Math.max(doc.seq ?? 0, res.revision),
      dirty: false,
      lastSyncAt: Date.now(),
    };
    return { rec, keys, doc };
  }

  async create(name, password, { remember = true } = {}) {
    const vaultId = await vaultIdFor(name);
    const salt = newSalt();
    const keys = await deriveKeys(password, salt, KDF_ITERATIONS);
    const doc = emptyDoc();
    doc.seq = 1;
    const blob = await encryptDoc(keys.encKey, vaultId, doc);
    try {
      await api.create(vaultId, { salt, iter: KDF_ITERATIONS, authHash: keys.authHash, blob });
    } catch (e) {
      if (e instanceof OfflineError) throw new UserError('Creating a vault needs an internet connection (once).');
      if (e instanceof ApiError && e.status === 409) throw new UserError('That vault name is taken. Choose another, or open it instead.');
      if (e instanceof ApiError && e.status === 403) throw new UserError('Creating new vaults is disabled on this server.');
      throw e;
    }
    await local.putVault({ vaultId, salt, iter: KDF_ITERATIONS, blob, baseRevision: 1, maxSeq: 1, dirty: false });
    await this.#open(name, vaultId, keys, doc, remember);
  }

  async #open(name, vaultId, keys, doc, remember) {
    const deviceId = await local.getDeviceId();
    this.#vaultId = vaultId;
    this.#keys = keys;
    this.#clock = createClock(deviceId);
    doc = normalizeDoc(doc);
    this.#clock.receive(maxHlc(doc));
    purgeTombstones(doc);
    this.doc = doc;
    this.name = name.trim();
    this.phase = 'unlocked';
    this.lastDeleted = null;
    if (remember) local.rememberVault(this.name);
    local.requestPersistence();

    const rec = await local.getVault(vaultId);
    this.sync = { phase: 'idle', dirty: !!rec?.dirty, lastSyncAt: rec?.lastSyncAt ?? null, message: '' };
    this.#syncer = createSync({
      api,
      vaultId,
      store: {
        get: () => local.getVault(vaultId),
        update: (patch) => local.updateVault(vaultId, patch),
      },
      getKeys: () => this.#keys,
      getDoc: () => $state.snapshot(this.doc),
      applyMerged: (merged) => this.#applyMerged(merged),
      getEditVersion: () => this.#editVersion,
      onStatus: (s) => {
        this.sync = { ...this.sync, message: '', ...s };
        if (s.lastSyncAt) local.updateVault(vaultId, { lastSyncAt: s.lastSyncAt });
      },
    });
    this.#syncer.start();
    this.#startIdleWatch();
  }

  #applyMerged(merged) {
    if (!this.#vaultId) return;
    merged = normalizeDoc(merged);
    this.#clock.receive(maxHlc(merged));
    this.doc = merged;
  }

  async lock() {
    if (this.phase !== 'unlocked') return;
    await this.flush();
    this.#syncer?.stop();
    this.#stopIdleWatch();
    this.#syncer = null;
    this.#keys = null;
    this.#vaultId = null;
    this.#clock = null;
    this.doc = emptyDoc();
    this.lastDeleted = null;
    this.savingLocal = false;
    this.phase = 'locked';
    this.sync = { phase: 'idle', dirty: false, lastSyncAt: null, message: '' };
  }

  // ------------------------------------------------------------------ persistence

  #changed() {
    this.#editVersion++;
    this.savingLocal = true;
    this.sync = { ...this.sync, dirty: true };
    // Persist on the next tick (not after a long debounce) so an edit survives an immediate
    // reload/close. Bursts of edits coalesce: at most one write is queued behind the running one.
    if (!this.#persistTimer) this.#persistTimer = setTimeout(() => this.#persistNow(), PERSIST_DEBOUNCE_MS);
  }

  #persistNow() {
    clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
    const vaultId = this.#vaultId;
    const keys = this.#keys;
    if (!vaultId || !keys) return this.#persisting;
    this.#persisting = this.#persisting
      .then(async () => {
        // snapshot when the write actually starts, so queued edits are included
        const snapshot = $state.snapshot(this.doc);
        const blob = await encryptDoc(keys.encKey, vaultId, snapshot);
        await local.updateVault(vaultId, { blob, dirty: true });
        if (!this.#persistTimer) this.savingLocal = false;
        this.#syncer?.schedule();
      })
      .catch((e) => {
        console.error(e);
        this.savingLocal = false;
        this.sync = { ...this.sync, phase: 'error', message: 'Could not save locally: ' + e.message };
      });
    return this.#persisting;
  }

  /** Write pending edits to IndexedDB now (e.g. before locking or closing the tab). */
  async flush() {
    if (this.#persistTimer) await this.#persistNow();
    await this.#persisting;
  }

  syncNow() {
    return this.#syncer?.run();
  }

  forcePush() {
    return this.#syncer?.forcePush();
  }

  // ------------------------------------------------------------------ todos

  #stamp(t) {
    t.hlc = this.#clock.tick();
    t.deviceId = this.#clock.deviceId;
  }

  add(fields) {
    const id = newId();
    const t = normalizeTodo({
      ...fields,
      id,
      createdAt: new Date().toISOString(),
      done: false,
      deleted: false,
    });
    this.#stamp(t);
    this.doc.todos[id] = t;
    this.#changed();
    return id;
  }

  update(id, patch) {
    const t = this.doc.todos[id];
    if (!t || t.deleted) return;
    Object.assign(t, patch);
    if ('done' in patch) t.doneAt = t.done ? new Date().toISOString() : null;
    normalizeTodo(t);
    this.#stamp(t);
    this.#changed();
  }

  toggle(id) {
    const t = this.doc.todos[id];
    if (t) this.update(id, { done: !t.done });
  }

  remove(id) {
    const t = this.doc.todos[id];
    if (!t || t.deleted) return;
    this.lastDeleted = $state.snapshot(t);
    // Tombstone: keep only what's needed to propagate the deletion.
    const tomb = normalizeTodo({ id, createdAt: t.createdAt, deleted: true });
    this.#stamp(tomb);
    this.doc.todos[id] = tomb;
    this.#changed();
  }

  undoDelete() {
    const t = this.lastDeleted;
    if (!t) return;
    this.lastDeleted = null;
    const restored = normalizeTodo({ ...t, deleted: false });
    this.#stamp(restored);
    this.doc.todos[t.id] = restored;
    this.#changed();
  }

  // ------------------------------------------------------------------ prefs

  setPref(key, value) {
    this.doc.prefs[key] = { v: $state.snapshot(value), hlc: this.#clock.tick() };
    this.#changed();
  }

  setView(patch) {
    this.setPref('view', { ...$state.snapshot(this.view), ...patch });
  }

  setFilters(patch) {
    this.setView({ filters: { ...$state.snapshot(this.view.filters), ...patch } });
  }

  saveView(name) {
    const v = $state.snapshot(this.view);
    const list = [...$state.snapshot(this.savedViews), { id: newId(), name: name.trim(), ...v }];
    this.setPref('savedViews', list);
  }

  deleteSavedView(id) {
    this.setPref('savedViews', $state.snapshot(this.savedViews).filter((v) => v.id !== id));
  }

  applySavedView(id) {
    const sv = this.savedViews.find((v) => v.id === id);
    if (!sv) return;
    const { filters, sort, group } = $state.snapshot(sv);
    this.setPref('view', { filters, sort, group });
  }

  setSettings(patch) {
    this.setPref('settings', { ...$state.snapshot(this.settings), ...patch });
    this.#startIdleWatch();
  }

  // ------------------------------------------------------------------ account

  async changePassword(currentPassword, newPassword) {
    const rec = await local.getVault(this.#vaultId);
    const check = await deriveKeys(currentPassword, rec.salt, rec.iter);
    if (check.authHash !== this.#keys.authHash) throw new UserError('Current password is incorrect.');

    await this.flush();
    await this.syncNow(); // get up to date first to minimise conflicts
    const fresh = await local.getVault(this.#vaultId);

    const salt = newSalt();
    const keys = await deriveKeys(newPassword, salt, KDF_ITERATIONS);
    const doc = $state.snapshot(this.doc);
    doc.seq = fresh.baseRevision + 1;
    const blob = await encryptDoc(keys.encKey, this.#vaultId, doc);
    let res;
    try {
      res = await api.save(this.#vaultId, this.#keys.authToken, {
        baseRevision: fresh.baseRevision,
        blob,
        newSalt: salt,
        newIter: KDF_ITERATIONS,
        newAuthHash: keys.authHash,
      });
    } catch (e) {
      if (e instanceof OfflineError) throw new UserError('Changing the password needs an internet connection.');
      if (e instanceof ApiError && e.status === 409) throw new UserError('Another device just saved changes. Please try again.');
      throw e;
    }
    await local.updateVault(this.#vaultId, {
      salt,
      iter: KDF_ITERATIONS,
      blob,
      baseRevision: res.revision,
      maxSeq: res.revision,
      dirty: false,
    });
    this.#keys = keys;
  }

  async deleteVault({ remote }) {
    if (remote) {
      try {
        await api.remove(this.#vaultId, this.#keys.authToken);
      } catch (e) {
        if (e instanceof OfflineError) throw new UserError('Deleting from the server needs an internet connection.');
        throw e;
      }
    }
    const id = this.#vaultId;
    const name = this.name;
    clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
    await this.lock();
    await local.deleteVault(id);
    await local.forgetVaultName(name);
  }

  exportData() {
    const doc = $state.snapshot(this.doc);
    return {
      app: 'secure-todo',
      exportedAt: new Date().toISOString(),
      todos: Object.values(doc.todos).filter((t) => !t.deleted),
      prefs: doc.prefs,
    };
  }

  importData(data) {
    const list = Array.isArray(data?.todos) ? data.todos : [];
    let n = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || !raw.title) continue;
      const id = typeof raw.id === 'string' && raw.id ? raw.id : newId();
      const t = normalizeTodo({ ...raw, id, deleted: false, createdAt: raw.createdAt ?? new Date().toISOString() });
      this.#stamp(t);
      this.doc.todos[id] = t;
      n++;
    }
    if (n) this.#changed();
    return n;
  }

  // ------------------------------------------------------------------ auto-lock

  #startIdleWatch() {
    this.#stopIdleWatch();
    const minutes = Number(this.settings?.autoLockMin ?? 15);
    if (!minutes || typeof document === 'undefined') return;
    const reset = () => {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = setTimeout(() => this.lock(), minutes * 60_000);
    };
    this.#idleHandler = reset;
    for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) document.addEventListener(ev, reset, { passive: true });
    reset();
  }

  #stopIdleWatch() {
    clearTimeout(this.#idleTimer);
    if (this.#idleHandler && typeof document !== 'undefined') {
      for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) document.removeEventListener(ev, this.#idleHandler);
    }
    this.#idleHandler = null;
  }
}

export const vault = new Vault();

if (typeof window !== 'undefined') {
  // Best effort: persist pending edits when the tab is hidden or closed.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') vault.flush();
  });
  window.addEventListener('pagehide', () => vault.flush());
}
