// Two simulated devices syncing through the mock server: offline edits, conflicts, rollback detection.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiHandler } from '../../dev/mock-api.js';
import { createApi } from '../../src/lib/api.js';
import { decryptDoc, deriveKeys, encryptDoc, newSalt, vaultIdFor } from '../../src/lib/crypto.js';
import { emptyDoc } from '../../src/lib/doc.js';
import { createClock } from '../../src/lib/hlc.js';
import { createSync } from '../../src/lib/sync.js';

let server, dataDir, baseUrl;
beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'todo-sync-'));
  const handler = createApiHandler({ dataDir });
  server = createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/index.php`;
});
afterAll(async () => {
  server.close();
  await rm(dataDir, { recursive: true, force: true });
});

const ITER = 100_000;

/** A device = local record (like IndexedDB) + in-memory doc + sync engine. */
function makeDevice(name, { vaultId, keys, rec, doc }) {
  let online = true;
  const fetchImpl = (...a) => (online ? fetch(...a) : Promise.reject(new TypeError('offline')));
  const dev = {
    rec: { ...rec },
    doc: structuredClone(doc),
    edits: 0,
    statuses: [],
    clock: createClock(name),
    setOnline: (v) => (online = v),
  };
  dev.sync = createSync({
    api: createApi(baseUrl, fetchImpl),
    vaultId,
    store: { get: async () => ({ ...dev.rec }), update: async (p) => (dev.rec = { ...dev.rec, ...p }) },
    getKeys: () => keys,
    getDoc: () => structuredClone(dev.doc),
    applyMerged: (m) => (dev.doc = m),
    getEditVersion: () => dev.edits,
    onStatus: (s) => dev.statuses.push(s),
  });
  dev.edit = async (id, fields) => {
    dev.doc.todos[id] = { id, title: '', tags: [], ...dev.doc.todos[id], ...fields, hlc: dev.clock.tick() };
    dev.edits++;
    dev.rec.blob = await encryptDoc(keys.encKey, vaultId, dev.doc);
    dev.rec.dirty = true;
  };
  dev.last = () => dev.statuses.at(-1);
  return dev;
}

async function setup(name) {
  const api = createApi(baseUrl);
  const vaultId = await vaultIdFor(name);
  const salt = newSalt();
  const keys = await deriveKeys('pw', salt, ITER);
  const doc = { ...emptyDoc(), seq: 1 };
  const blob = await encryptDoc(keys.encKey, vaultId, doc);
  await api.create(vaultId, { salt, iter: ITER, authHash: keys.authHash, blob });
  const rec = { vaultId, salt, iter: ITER, blob, baseRevision: 1, maxSeq: 1, dirty: false };
  const a = makeDevice('aaaa', { vaultId, keys, rec, doc });
  const b = makeDevice('bbbb', { vaultId, keys, rec, doc });
  a.sync.start();
  b.sync.start();
  return { api, vaultId, keys, a, b };
}

describe('sync engine', () => {
  it('uploads local edits and the other device pulls them', async () => {
    const { a, b, vaultId, keys, api } = await setup('sync-basic');
    await a.edit('t1', { title: 'from A' });
    await a.sync.run();
    expect(a.last()).toMatchObject({ phase: 'synced', dirty: false });
    expect(a.rec.baseRevision).toBe(2);

    await b.sync.run();
    expect(b.doc.todos.t1.title).toBe('from A');
    expect(b.rec).toMatchObject({ baseRevision: 2, dirty: false });

    // server only has ciphertext
    const server = await api.load(vaultId, keys.authToken);
    expect(server.blob).not.toContain('from A');
    expect((await decryptDoc(keys.encKey, vaultId, server.blob)).seq).toBe(2);
    a.sync.stop();
    b.sync.stop();
  });

  it('merges edits made on two devices while both were offline', async () => {
    const { a, b } = await setup('sync-offline');
    a.setOnline(false);
    b.setOnline(false);
    await a.edit('a1', { title: 'A only' });
    await a.edit('shared', { title: 'A version' });
    await b.edit('b1', { title: 'B only' });
    await new Promise((r) => setTimeout(r, 5));
    await b.edit('shared', { title: 'B version (later)' });

    await a.sync.run();
    expect(a.last().phase).toBe('offline');
    expect(a.last().dirty).toBe(true);

    a.setOnline(true);
    b.setOnline(true);
    await a.sync.run();
    await b.sync.run(); // 409 → merge → retry
    await a.sync.run(); // pull merged result

    for (const d of [a, b]) {
      expect(Object.keys(d.doc.todos).sort()).toEqual(['a1', 'b1', 'shared']);
      expect(d.doc.todos.shared.title).toBe('B version (later)');
      expect(d.rec.dirty).toBe(false);
    }
    expect(a.rec.baseRevision).toBe(b.rec.baseRevision);
    a.sync.stop();
    b.sync.stop();
  });

  it('detects the server serving an older copy (rollback)', async () => {
    const { a, b, vaultId } = await setup('sync-rollback');
    const file = path.join(dataDir, vaultId + '.json');
    const v1 = await readFile(file, 'utf8');
    await a.edit('x', { title: 'x' });
    await a.sync.run();
    await b.sync.run();
    // malicious/broken host restores old file but bumps the revision number
    const old = JSON.parse(v1);
    old.revision = 5;
    await writeFile(file, JSON.stringify(old));
    await b.sync.run();
    expect(b.last().phase).toBe('rollback');
    expect(b.doc.todos.x.title).toBe('x'); // local data untouched
    a.sync.stop();
    b.sync.stop();
  });
});
