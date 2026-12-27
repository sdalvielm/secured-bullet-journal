// IndexedDB persistence. Only ciphertext and non-secret metadata are stored here:
//   vaults:  { vaultId, salt, iter, blob (encrypted envelope), baseRevision, dirty, maxSeq, lastSyncAt }
//   meta:    deviceId, recent vault names (only if the user opted in)
//   backups: encrypted blobs kept aside when they could not be reconciled (e.g. after a password change)

import { openDB } from 'idb';

const DB_NAME = 'secure-todo';
let dbp;

function db() {
  dbp ??= openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore('vaults', { keyPath: 'vaultId' });
      d.createObjectStore('meta');
      d.createObjectStore('backups', { autoIncrement: true });
    },
  });
  return dbp;
}

export async function getVault(vaultId) {
  return (await db()).get('vaults', vaultId);
}

export async function putVault(record) {
  await (await db()).put('vaults', record);
}

/** Read-modify-write of a vault record in a single transaction. */
export async function updateVault(vaultId, patch) {
  const d = await db();
  const tx = d.transaction('vaults', 'readwrite');
  const cur = (await tx.store.get(vaultId)) ?? { vaultId };
  const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
  await tx.store.put(next);
  await tx.done;
  return next;
}

export async function deleteVault(vaultId) {
  await (await db()).delete('vaults', vaultId);
}

export async function addBackup(entry) {
  await (await db()).add('backups', { ...entry, savedAt: Date.now() });
}

export async function getMeta(key) {
  return (await db()).get('meta', key);
}

export async function setMeta(key, value) {
  await (await db()).put('meta', value, key);
}

export async function getDeviceId() {
  let id = await getMeta('deviceId');
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await setMeta('deviceId', id);
  }
  return id;
}

export async function getRecentVaults() {
  return (await getMeta('recentVaults')) ?? [];
}

export async function rememberVault(name) {
  const list = (await getRecentVaults()).filter((n) => n.toLowerCase() !== name.toLowerCase());
  list.unshift(name);
  await setMeta('recentVaults', list.slice(0, 5));
}

export async function forgetVaultName(name) {
  await setMeta(
    'recentVaults',
    (await getRecentVaults()).filter((n) => n.toLowerCase() !== name.toLowerCase()),
  );
}

export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
