// Offline-first sync engine.
//
// Local edits are always written to IndexedDB first (dirty = true). This engine then
// reconciles with the server whenever it can:
//   • dirty  → upload with baseRevision; on 409 fetch + decrypt remote, merge, retry
//   • clean  → cheap HEAD; if the server is ahead, download, decrypt, merge
// Triggers: start, an explicit schedule() after edits, `online`, tab becoming visible, interval.

import { ApiError, OfflineError } from './api.js';
import { DecryptError, decryptDoc, encryptDoc } from './crypto.js';
import { normalizeDoc } from './doc.js';
import { mergeDocs, sameContent } from './merge.js';

export const SYNC_INTERVAL_MS = 60_000;
const EDIT_DEBOUNCE_MS = 1_500;
const MAX_CONFLICT_RETRIES = 4;

export class RollbackError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RollbackError';
  }
}

/**
 * @param {object} o
 * @param {ReturnType<import('./api.js').createApi>} o.api
 * @param {{get: () => Promise<object>, update: (patch: object) => Promise<object>}} o.store  local vault record
 * @param {string} o.vaultId
 * @param {() => {encKey: CryptoKey, authToken: string}} o.getKeys
 * @param {() => object} o.getDoc            plain snapshot of the in-memory document
 * @param {(doc: object) => void} o.applyMerged
 * @param {() => number} o.getEditVersion    increments on every local edit
 * @param {(s: object) => void} [o.onStatus]
 */
export function createSync(o) {
  const status = (phase, extra = {}) => o.onStatus?.({ phase, ...extra });
  let running = null; // Promise of the active sync loop
  let again = false;
  let debounce = null;
  let interval = null;
  let stopped = true;

  async function decryptRemote(blob, rec) {
    const remote = await decryptDoc(o.getKeys().encKey, o.vaultId, blob);
    if ((remote.seq ?? 0) < (rec.maxSeq ?? 0)) {
      throw new RollbackError(
        `Server returned an older copy of your data (version ${remote.seq} < ${rec.maxSeq}). ` +
          'It may have been restored from a backup or tampered with.',
      );
    }
    return remote;
  }

  async function pull(rec) {
    const { authToken } = o.getKeys();
    const head = await o.api.head(o.vaultId, authToken);
    if (head.revision === rec.baseRevision) return rec;
    if (head.revision < rec.baseRevision) {
      throw new RollbackError(
        `Server is at version ${head.revision} but this device already saw version ${rec.baseRevision}.`,
      );
    }
    const res = await o.api.load(o.vaultId, authToken);
    const remote = await decryptRemote(res.blob, rec);
    const editV = o.getEditVersion();
    const merged = mergeDocs(o.getDoc(), remote);
    o.applyMerged(merged);
    const localExtra = !sameContent(merged, normalizeDoc(structuredClone(remote)));
    const patch = {
      baseRevision: res.revision,
      maxSeq: Math.max(rec.maxSeq ?? 0, remote.seq ?? 0),
      dirty: localExtra || o.getEditVersion() !== editV,
    };
    if (!localExtra) patch.blob = res.blob; // identical content: reuse the server ciphertext
    else patch.blob = await encryptDoc(o.getKeys().encKey, o.vaultId, merged);
    rec = await o.store.update(patch);
    if (rec.dirty) again = true;
    return rec;
  }

  async function push(rec) {
    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
      const { encKey, authToken } = o.getKeys();
      const editV = o.getEditVersion();
      const doc = structuredClone(o.getDoc());
      doc.seq = rec.baseRevision + 1;
      const blob = await encryptDoc(encKey, o.vaultId, doc);
      try {
        const res = await o.api.save(o.vaultId, authToken, { baseRevision: rec.baseRevision, blob });
        const clean = o.getEditVersion() === editV;
        return await o.store.update({
          baseRevision: res.revision,
          maxSeq: Math.max(rec.maxSeq ?? 0, res.revision),
          dirty: !clean,
          ...(clean ? { blob } : {}),
        });
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        const res = await o.api.load(o.vaultId, authToken);
        const remote = await decryptRemote(res.blob, rec);
        const merged = mergeDocs(o.getDoc(), remote);
        o.applyMerged(merged);
        rec = await o.store.update({
          baseRevision: res.revision,
          maxSeq: Math.max(rec.maxSeq ?? 0, remote.seq ?? 0),
          dirty: true,
        });
      }
    }
    throw new Error('Too many concurrent edits from other devices; will retry shortly.');
  }

  async function once() {
    let rec = await o.store.get();
    status('syncing', { dirty: !!rec.dirty });
    rec = rec.dirty ? await push(rec) : await pull(rec);
    status('synced', { dirty: !!rec.dirty, lastSyncAt: Date.now() });
  }

  /** Runs a sync; if one is already in flight, schedules another pass and resolves when all are done. */
  function run() {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = loop();
    return running;
  }

  async function loop() {
    try {
      do {
        again = false;
        await once();
      } while (again && !stopped);
    } catch (e) {
      const rec = await o.store.get().catch(() => ({}));
      const dirty = !!rec.dirty;
      if (e instanceof OfflineError) status('offline', { dirty });
      else if (e instanceof ApiError && e.status === 401)
        status('auth', { dirty, message: 'The server rejected this password. Was it changed on another device?' });
      else if (e instanceof ApiError && e.status === 429)
        status('error', { dirty, message: 'Too many attempts – the server is rate-limiting this IP.' });
      else if (e instanceof RollbackError) status('rollback', { dirty, message: e.message });
      else if (e instanceof DecryptError)
        status('error', { dirty, message: 'The server copy could not be decrypted with this password.' });
      else status('error', { dirty, message: e.message || String(e) });
    } finally {
      running = null;
    }
  }

  const onOnline = () => run();
  const onVisible = () => document.visibilityState === 'visible' && run();

  return {
    run,
    /** Call after a local edit has been persisted. */
    schedule() {
      clearTimeout(debounce);
      debounce = setTimeout(run, EDIT_DEBOUNCE_MS);
    },
    start() {
      stopped = false;
      globalThis.addEventListener?.('online', onOnline);
      globalThis.document?.addEventListener('visibilitychange', onVisible);
      interval = setInterval(() => {
        if (globalThis.document?.visibilityState !== 'hidden') run();
      }, SYNC_INTERVAL_MS);
      return run();
    },
    stop() {
      stopped = true;
      clearTimeout(debounce);
      clearInterval(interval);
      globalThis.removeEventListener?.('online', onOnline);
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
    },
    /** Accept the server's current state as the new baseline and upload local content over it. */
    async forcePush() {
      const { authToken } = o.getKeys();
      const head = await o.api.head(o.vaultId, authToken);
      await o.store.update({ baseRevision: head.revision, maxSeq: head.revision, dirty: true });
      return run();
    },
  };
}
