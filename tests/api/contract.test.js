// API contract tests. By default they run against dev/mock-api.js.
// To verify your real PHP deployment:
//   API_URL=https://example.com/todo/api/index.php npm run test:api
// (uses random vault IDs; the rate-limit test is skipped against real servers)

import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiHandler } from '../../dev/mock-api.js';
import { ApiError, createApi } from '../../src/lib/api.js';
import { sha256Hex, toHex } from '../../src/lib/crypto.js';

const REMOTE = process.env.API_URL;
let server, dataDir, api, baseUrl;

beforeAll(async () => {
  if (REMOTE) {
    baseUrl = REMOTE;
  } else {
    dataDir = await mkdtemp(path.join(tmpdir(), 'todo-api-'));
    const handler = createApiHandler({ dataDir, authFailLimit: 1000 });
    server = createServer((req, res) => handler(req, res));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/index.php`;
  }
  api = createApi(baseUrl);
});

afterAll(async () => {
  server?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

const rid = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const token = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const SALT = btoa('0123456789abcdef');

async function newVault() {
  const id = rid();
  const t = token();
  const res = await api.create(id, { salt: SALT, iter: 600000, authHash: await sha256Hex(t), blob: '{"v":1,"ct":"AAA"}' });
  return { id, t, res };
}

const expectStatus = async (p, status) => {
  const e = await p.then(() => null, (err) => err);
  expect(e).toBeInstanceOf(ApiError);
  expect(e.status).toBe(status);
  return e;
};

describe('API contract', () => {
  it('rejects malformed vault ids', async () => {
    await expectStatus(api.params('not-hex'), 400);
    await expectStatus(api.params('A'.repeat(64)), 400);
  });

  it('params returns a stable decoy for unknown vaults (no existence oracle)', async () => {
    const id = rid();
    const a = await api.params(id);
    const b = await api.params(id);
    expect(a).toEqual(b);
    expect(atob(a.salt)).toHaveLength(16);
    expect(a.iter).toBeGreaterThanOrEqual(100000);
  });

  it('create → params → head → load', async () => {
    const { id, t, res } = await newVault();
    expect(res.revision).toBe(1);
    expect(await api.params(id)).toEqual({ salt: SALT, iter: 600000 });
    expect(await api.head(id, t)).toEqual({ revision: 1 });
    expect(await api.load(id, t)).toEqual({ revision: 1, blob: '{"v":1,"ct":"AAA"}' });
  });

  it('create fails on duplicates and bad input', async () => {
    const { id } = await newVault();
    await expectStatus(api.create(id, { salt: SALT, iter: 600000, authHash: 'a'.repeat(64), blob: 'x' }), 409);
    await expectStatus(api.create(rid(), { salt: 'short', iter: 600000, authHash: 'a'.repeat(64), blob: 'x' }), 400);
    await expectStatus(api.create(rid(), { salt: SALT, iter: 10, authHash: 'a'.repeat(64), blob: 'x' }), 400);
    await expectStatus(api.create(rid(), { salt: SALT, iter: 600000, authHash: 'nothex', blob: 'x' }), 400);
    await expectStatus(api.create(rid(), { salt: SALT, iter: 600000, authHash: 'a'.repeat(64), blob: '' }), 400);
  });

  it('requires the right token; unknown vault looks the same as a wrong token', async () => {
    const { id } = await newVault();
    await expectStatus(api.load(id, token()), 401);
    await expectStatus(api.load(id, undefined), 401);
    await expectStatus(api.load(rid(), token()), 401);
  });

  it('save uses optimistic concurrency', async () => {
    const { id, t } = await newVault();
    expect(await api.save(id, t, { baseRevision: 1, blob: 'b2' })).toEqual({ revision: 2 });
    const e = await expectStatus(api.save(id, t, { baseRevision: 1, blob: 'stale' }), 409);
    expect(e.body.revision).toBe(2);
    expect(await api.load(id, t)).toEqual({ revision: 2, blob: 'b2' });
  });

  it('password change swaps salt and auth hash atomically with the blob', async () => {
    const { id, t } = await newVault();
    const t2 = token();
    const salt2 = btoa('fedcba9876543210');
    await api.save(id, t, { baseRevision: 1, blob: 'new', newSalt: salt2, newIter: 700000, newAuthHash: await sha256Hex(t2) });
    expect(await api.params(id)).toEqual({ salt: salt2, iter: 700000 });
    await expectStatus(api.head(id, t), 401);
    expect(await api.load(id, t2)).toEqual({ revision: 2, blob: 'new' });
  });

  it('delete requires auth and removes the vault', async () => {
    const { id, t } = await newVault();
    await expectStatus(api.remove(id, token()), 401);
    await api.remove(id, t);
    await expectStatus(api.load(id, t), 401);
    expect((await api.params(id)).salt).not.toBe(SALT);
  });

  it.skipIf(!!REMOTE)('rate-limits repeated auth failures', async () => {
    // separate server instance so the counter does not interfere with other tests
    const dir = await mkdtemp(path.join(tmpdir(), 'todo-rl-'));
    const h = createApiHandler({ dataDir: dir, authFailLimit: 3 });
    const srv = createServer((req, res) => h(req, res));
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const rl = createApi(`http://127.0.0.1:${srv.address().port}/api/index.php`);
    try {
      const id = rid();
      const t = token();
      await rl.create(id, { salt: SALT, iter: 600000, authHash: await sha256Hex(t), blob: 'x' });
      expect(await rl.head(id, t)).toEqual({ revision: 1 });
      for (let i = 0; i < 3; i++) await expectStatus(rl.head(id, token()), 401);
      await expectStatus(rl.head(id, token()), 429);
      await expectStatus(rl.head(id, t), 429); // even the right token is blocked during lock-out
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
