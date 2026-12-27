import { describe, expect, it } from 'vitest';
import {
  DecryptError,
  decryptDoc,
  deriveKeys,
  encryptDoc,
  fromB64,
  newSalt,
  sha256Hex,
  toB64,
  vaultIdFor,
} from '../../src/lib/crypto.js';

const ITER = 100_000; // smaller than production for test speed

describe('crypto', () => {
  it('vaultId is a stable, case/whitespace-insensitive hex hash that hides the name', async () => {
    const a = await vaultIdFor('My Vault');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await vaultIdFor('  my vault ')).toBe(a);
    expect(await vaultIdFor('other')).not.toBe(a);
    expect(a).not.toContain('vault');
  });

  it('base64 round-trips binary', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    expect([...fromB64(toB64(bytes))]).toEqual([...bytes]);
  });

  it('derives deterministic auth material; different salt/password → different keys', async () => {
    const salt = newSalt();
    const k1 = await deriveKeys('correct horse', salt, ITER);
    const k2 = await deriveKeys('correct horse', salt, ITER);
    const k3 = await deriveKeys('correct horse!', salt, ITER);
    const k4 = await deriveKeys('correct horse', newSalt(), ITER);
    expect(k1.authToken).toBe(k2.authToken);
    expect(k1.authHash).toBe(await sha256Hex(k1.authToken));
    expect(k3.authToken).not.toBe(k1.authToken);
    expect(k4.authToken).not.toBe(k1.authToken);
    expect(k1.encKey.extractable).toBe(false);
  });

  it('encrypts and decrypts a document (with gzip) and hides the plaintext', async () => {
    const id = await vaultIdFor('v');
    const { encKey } = await deriveKeys('pw', newSalt(), ITER);
    const doc = { schema: 1, seq: 3, todos: { a: { title: 'Secret plan', tags: ['x'] } }, prefs: {} };
    const env = await encryptDoc(encKey, id, doc);
    expect(env).not.toContain('Secret');
    const parsed = JSON.parse(env);
    expect(parsed).toMatchObject({ v: 1, z: 'gzip' });
    expect(fromB64(parsed.iv)).toHaveLength(12);
    expect(await decryptDoc(encKey, id, env)).toEqual(doc);
  });

  it('uses a fresh IV every time', async () => {
    const id = await vaultIdFor('v');
    const { encKey } = await deriveKeys('pw', newSalt(), ITER);
    const a = JSON.parse(await encryptDoc(encKey, id, { x: 1 }));
    const b = JSON.parse(await encryptDoc(encKey, id, { x: 1 }));
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('compresses large repetitive documents well', async () => {
    const id = await vaultIdFor('v');
    const { encKey } = await deriveKeys('pw', newSalt(), ITER);
    const todos = {};
    for (let i = 0; i < 2000; i++) todos['id' + i] = { title: 'Buy groceries for the week', tags: ['home', 'errand'], priority: 2 };
    const doc = { todos };
    const env = await encryptDoc(encKey, id, doc);
    expect(env.length).toBeLessThan(JSON.stringify(doc).length / 5);
  });

  it('rejects a wrong password', async () => {
    const id = await vaultIdFor('v');
    const salt = newSalt();
    const good = await deriveKeys('pw', salt, ITER);
    const bad = await deriveKeys('pw2', salt, ITER);
    const env = await encryptDoc(good.encKey, id, { a: 1 });
    await expect(decryptDoc(bad.encKey, id, env)).rejects.toBeInstanceOf(DecryptError);
  });

  it('rejects ciphertext tampering and blobs moved to another vault (AAD)', async () => {
    const id = await vaultIdFor('v');
    const other = await vaultIdFor('w');
    const { encKey } = await deriveKeys('pw', newSalt(), ITER);
    const env = JSON.parse(await encryptDoc(encKey, id, { a: 1 }));
    const ct = fromB64(env.ct);
    ct[5] ^= 1;
    await expect(decryptDoc(encKey, id, { ...env, ct: toB64(ct) })).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptDoc(encKey, other, env)).rejects.toBeInstanceOf(DecryptError);
  });

  it('rejects garbage envelopes', async () => {
    const { encKey } = await deriveKeys('pw', newSalt(), ITER);
    await expect(decryptDoc(encKey, 'x', 'not json')).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptDoc(encKey, 'x', { v: 99 })).rejects.toBeInstanceOf(DecryptError);
  });
});
