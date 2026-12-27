// Client for the zero-knowledge storage API (public/api/index.php or dev/mock-api.js).

export class ApiError extends Error {
  constructor(status, code, body = {}) {
    super(code || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class OfflineError extends Error {
  constructor(cause) {
    super('Network unavailable');
    this.name = 'OfflineError';
    this.cause = cause;
  }
}

export function createApi(baseUrl, fetchImpl = (...a) => globalThis.fetch(...a)) {
  const url = (action, vaultId) => `${baseUrl}?a=${action}&v=${vaultId}`;

  async function call(method, action, vaultId, { token, body } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) headers['X-Vault-Token'] = token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetchImpl(url(action, vaultId), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } catch (e) {
      throw new OfflineError(e);
    }
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* non-JSON error page from the host */
    }
    if (!res.ok) throw new ApiError(res.status, json.error, json);
    return json;
  }

  return {
    params: (vaultId) => call('GET', 'params', vaultId),
    create: (vaultId, { salt, iter, authHash, blob }) =>
      call('POST', 'create', vaultId, { body: { salt, iter, authHash, blob } }),
    head: (vaultId, token) => call('GET', 'head', vaultId, { token }),
    load: (vaultId, token) => call('GET', 'load', vaultId, { token }),
    save: (vaultId, token, payload) => call('POST', 'save', vaultId, { token, body: payload }),
    remove: (vaultId, token) => call('POST', 'delete', vaultId, { token }),
  };
}

export const api = createApi(new URL('api/index.php', globalThis.location?.href ?? 'http://localhost/').href);
