// End-to-end encryption primitives. Uses only WebCrypto + CompressionStream,
// so the same module runs in browsers and in Node (for tests).
//
//   vaultId   = hex(SHA-256("todo-vault:" + normalized name))   – server never sees the name
//   master    = PBKDF2-SHA256(password, salt, iter)
//   encKey    = HKDF(master, "todo-enc-v1")  → AES-GCM-256, non-extractable
//   authToken = HKDF(master, "todo-auth-v1") → proves knowledge of the password to the server
//   authHash  = hex(SHA-256(authToken))                         – the only auth value the server stores

const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

export const KDF_ITERATIONS = 600_000;
export const ENVELOPE_VERSION = 1;

export class DecryptError extends Error {
  constructor(message = 'Could not decrypt: wrong password or corrupted data') {
    super(message);
    this.name = 'DecryptError';
  }
}

// ---------- encoding helpers ----------
export function toB64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toB64Url(bytes) {
  return toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export async function sha256Hex(input) {
  const data = typeof input === 'string' ? te.encode(input) : input;
  return toHex(await subtle.digest('SHA-256', data));
}

// ---------- identity & keys ----------
export function normalizeVaultName(name) {
  return String(name).normalize('NFKC').trim().toLowerCase();
}

export async function vaultIdFor(name) {
  const n = normalizeVaultName(name);
  if (!n) throw new Error('Vault name is required');
  return sha256Hex('todo-vault:' + n);
}

export function newSalt() {
  return toB64(randomBytes(16));
}

/**
 * Derive the encryption key and server auth token from a password.
 * @returns {Promise<{encKey: CryptoKey, authToken: string, authHash: string}>}
 */
export async function deriveKeys(password, saltB64, iterations = KDF_ITERATIONS) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('Password is required');
  const pwKey = await subtle.importKey('raw', te.encode(password.normalize('NFKC')), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const masterBits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations },
    pwKey,
    256,
  );
  const hkdfKey = await subtle.importKey('raw', masterBits, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const hkdf = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) });

  const encKey = await subtle.deriveKey(hkdf('todo-enc-v1'), hkdfKey, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const authBits = await subtle.deriveBits(hkdf('todo-auth-v1'), hkdfKey, 256);
  const authToken = toB64Url(authBits);
  const authHash = await sha256Hex(authToken);
  return { encKey, authToken, authHash };
}

// ---------- compression ----------
async function pipeThrough(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export const gzip = (bytes) => pipeThrough(bytes, new CompressionStream('gzip'));
export const gunzip = (bytes) => pipeThrough(bytes, new DecompressionStream('gzip'));

// ---------- document envelope ----------
// The plaintext JSON is gzipped *before* encryption (ciphertext is incompressible).
// AAD binds the ciphertext to its vault so a blob cannot be swapped between vaults.

/** @returns {Promise<string>} envelope JSON string */
export async function encryptDoc(encKey, vaultId, doc) {
  const plain = await gzip(te.encode(JSON.stringify(doc)));
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode('todo-doc:' + vaultId) },
    encKey,
    plain,
  );
  return JSON.stringify({ v: ENVELOPE_VERSION, z: 'gzip', iv: toB64(iv), ct: toB64(ct) });
}

export async function decryptDoc(encKey, vaultId, envelope) {
  let env;
  try {
    env = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
  } catch {
    throw new DecryptError('Stored data is not a valid envelope');
  }
  if (!env || env.v !== ENVELOPE_VERSION) throw new DecryptError('Unsupported data format');
  let plain;
  try {
    plain = new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(env.iv), additionalData: te.encode('todo-doc:' + vaultId) },
        encKey,
        fromB64(env.ct),
      ),
    );
  } catch {
    throw new DecryptError();
  }
  if (env.z === 'gzip') plain = await gunzip(plain);
  return JSON.parse(td.decode(plain));
}
