// Node implementation of the same contract as public/api/index.php.
// Used by the Vite dev/preview servers and by the API contract tests (no PHP needed locally).

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  allowCreate: true,
  maxBlobBytes: 5 * 1024 * 1024,
  defaultIter: 600_000,
  authFailLimit: 10,
  authFailWindowMs: 900_000,
  createLimit: 1000,
  createWindowMs: 3_600_000,
  serverSecret: 'dev-only-secret-dev-only-secret-0000',
};

export function createApiHandler(options) {
  const cfg = { ...DEFAULTS, ...options };
  const rate = new Map(); // key -> {start, count}
  const locks = new Map(); // vaultId -> Promise chain

  const counter = (bucket, ip, windowMs, increment) => {
    const key = bucket + '|' + ip;
    const now = Date.now();
    let s = rate.get(key);
    if (!s || now - s.start > windowMs) s = { start: now, count: 0 };
    if (increment) s.count++;
    rate.set(key, s);
    return s.count;
  };

  const withLock = (id, fn) => {
    const prev = locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(id, next.catch(() => {}));
    return next;
  };

  const file = (id) => path.join(cfg.dataDir, id + '.json');
  const load = async (id) => {
    try {
      return JSON.parse(await fs.readFile(file(id), 'utf8'));
    } catch {
      return null;
    }
  };
  const write = async (id, data) => {
    await fs.mkdir(cfg.dataDir, { recursive: true });
    const tmp = file(id) + '.' + randomBytes(6).toString('hex') + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(data));
    // Windows can refuse to replace a file another request is reading (EPERM/EBUSY): retry briefly.
    for (let i = 0; ; i++) {
      try {
        await fs.rename(tmp, file(id));
        return;
      } catch (e) {
        if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        await new Promise((r) => setTimeout(r, 15));
      }
    }
  };

  const validSalt = (s) => typeof s === 'string' && s.length <= 64 && Buffer.from(s, 'base64').length >= 16;
  const validIter = (i) => Number.isInteger(i) && i >= 100_000 && i <= 10_000_000;
  const validHash = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h);
  const validBlob = (b) => typeof b === 'string' && b.length > 0 && b.length <= cfg.maxBlobBytes;

  class HttpError extends Error {
    constructor(status, body) {
      super(body.error);
      this.status = status;
      this.body = body;
    }
  }
  const fail = (status, error, extra = {}) => {
    throw new HttpError(status, { error, ...extra });
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > cfg.maxBlobBytes + 4096) {
          reject(new HttpError(413, { error: 'too_large' }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!body || typeof body !== 'object') throw new Error();
          resolve(body);
        } catch {
          reject(new HttpError(400, { error: 'bad_json' }));
        }
      });
      req.on('error', reject);
    });

  const requireAuth = (req, ip, v) => {
    if (counter('auth', ip, cfg.authFailWindowMs, false) >= cfg.authFailLimit) fail(429, 'too_many_attempts');
    const token = String(req.headers['x-vault-token'] ?? '');
    const ok =
      v &&
      token &&
      token.length <= 128 &&
      timingSafeEqual(Buffer.from(v.authHash), Buffer.from(createHash('sha256').update(token).digest('hex')));
    if (!ok) {
      counter('auth', ip, cfg.authFailWindowMs, true);
      fail(401, 'unauthorized');
    }
  };

  async function route(req, url, ip) {
    const action = url.searchParams.get('a') ?? '';
    const id = url.searchParams.get('v') ?? '';
    if (!/^[0-9a-f]{64}$/.test(id)) fail(400, 'bad_vault_id');

    switch (`${req.method} ${action}`) {
      case 'GET params': {
        const v = await load(id);
        if (v) return [200, { salt: v.salt, iter: v.iter }];
        const fake = createHmac('sha256', cfg.serverSecret).update('salt|' + id).digest().subarray(0, 16);
        return [200, { salt: fake.toString('base64'), iter: cfg.defaultIter }];
      }
      case 'POST create': {
        if (!cfg.allowCreate) fail(403, 'create_disabled');
        if (counter('create', ip, cfg.createWindowMs, true) > cfg.createLimit) fail(429, 'too_many_attempts');
        const b = await readBody(req);
        if (!validSalt(b.salt) || !validIter(b.iter) || !validHash(b.authHash) || !validBlob(b.blob))
          fail(400, 'bad_request');
        return withLock(id, async () => {
          if (await load(id)) fail(409, 'exists');
          await write(id, { salt: b.salt, iter: b.iter, authHash: b.authHash, revision: 1, blob: b.blob, updatedAt: Date.now() });
          return [201, { revision: 1 }];
        });
      }
      case 'GET head': {
        const v = await load(id);
        requireAuth(req, ip, v);
        return [200, { revision: v.revision }];
      }
      case 'GET load': {
        const v = await load(id);
        requireAuth(req, ip, v);
        return [200, { revision: v.revision, blob: v.blob }];
      }
      case 'POST save': {
        const b = await readBody(req);
        if (!Number.isInteger(b.baseRevision) || !validBlob(b.blob)) fail(400, 'bad_request');
        const changing = b.newAuthHash !== undefined;
        if (changing && (!validHash(b.newAuthHash) || !validSalt(b.newSalt) || !validIter(b.newIter)))
          fail(400, 'bad_request');
        return withLock(id, async () => {
          const v = await load(id);
          requireAuth(req, ip, v);
          if (v.revision !== b.baseRevision) fail(409, 'conflict', { revision: v.revision });
          v.revision += 1;
          v.blob = b.blob;
          v.updatedAt = Date.now();
          if (changing) Object.assign(v, { salt: b.newSalt, iter: b.newIter, authHash: b.newAuthHash });
          await write(id, v);
          return [200, { revision: v.revision }];
        });
      }
      case 'POST delete':
        return withLock(id, async () => {
          const v = await load(id);
          requireAuth(req, ip, v);
          await fs.rm(file(id), { force: true });
          return [200, { deleted: true }];
        });
      default:
        fail(404, 'unknown_action');
    }
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const ip = req.socket.remoteAddress ?? 'unknown';
    let status, body;
    try {
      [status, body] = await route(req, url, ip);
    } catch (e) {
      if (e instanceof HttpError) [status, body] = [e.status, e.body];
      else {
        console.error(e);
        [status, body] = [500, { error: 'internal' }];
      }
    }
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
}

/** Vite plugin: serves the mock API at <base>/api/index.php in dev and preview. */
export function mockApiPlugin({ dataDir }) {
  const handler = createApiHandler({ dataDir });
  // Note: must not return anything – Vite treats a returned function as a post-middleware hook.
  const mount = (server) => {
    server.middlewares.use((req, res, next) => {
      if (/\/api\/index\.php(\?|$)/.test(req.url)) return handler(req, res);
      next();
    });
  };
  return {
    name: 'secure-todo-mock-api',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
