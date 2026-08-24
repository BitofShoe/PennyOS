const crypto = require('node:crypto');

const { writeJsonFileAtomicSync } = require('./penny-atomic-json');

const CLIENT_CREDENTIALS_SCHEMA = 'penny.client-credentials.v1';
const CLIENT_SCOPES = Object.freeze(['status', 'chat', 'voice', 'workspace-request', 'workspace-approve', 'memory-read', 'memory-write', 'settings', 'admin']);
const DEFAULT_CLIENT_SCOPES = Object.freeze(['status', 'chat', 'voice', 'workspace-request', 'memory-read']);
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}
function safeTokenEqual(left, right) {
  const a = Buffer.from(String(left || ''), 'hex');
  const b = Buffer.from(String(right || ''), 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}
function normalizeScopes(scopes, { allowAdmin = false } = {}) {
  const requested = Array.isArray(scopes) && scopes.length ? scopes : DEFAULT_CLIENT_SCOPES;
  const normalized = [...new Set(requested.map((scope) => String(scope || '').trim()).filter((scope) => CLIENT_SCOPES.includes(scope)))];
  if (!allowAdmin && normalized.includes('admin')) {
    const error = new Error('Admin scope requires an explicit admin issuance path.');
    error.code = 'admin_scope_refused';
    error.statusCode = 403;
    throw error;
  }
  if (!normalized.length) {
    const error = new Error('At least one supported client scope is required.');
    error.code = 'invalid_client_scopes';
    error.statusCode = 400;
    throw error;
  }
  return normalized;
}
function defaultState(nowIso) {
  return { schema: CLIENT_CREDENTIALS_SCHEMA, revision: 0, updatedAt: nowIso, clients: {} };
}
function createPennyClientCredentialStore({ fs, path, filePath, now = () => new Date(), randomBytes = crypto.randomBytes } = {}) {
  if (!fs || !path || !filePath) throw new TypeError('createPennyClientCredentialStore requires fs, path, and filePath');
  const target = path.resolve(filePath);
  function nowIso() { return now().toISOString(); }
  function read() {
    try {
      const value = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (value?.schema !== CLIENT_CREDENTIALS_SCHEMA || !value.clients || typeof value.clients !== 'object') throw new Error('invalid');
      return value;
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        const wrapped = new Error('Penny client credential store is invalid.');
        wrapped.code = 'client_credential_store_invalid';
        wrapped.statusCode = 500;
        throw wrapped;
      }
      return defaultState(nowIso());
    }
  }
  function write(value) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    writeJsonFileAtomicSync({ fs, path, filePath: target, value });
    try { fs.chmodSync(target, 0o600); } catch {}
  }
  function mutate(callback) {
    const state = read();
    const result = callback(state);
    state.revision += 1;
    state.updatedAt = nowIso();
    write(state);
    return result;
  }
  function publicClient(client) {
    return {
      id: client.id,
      label: client.label,
      scopes: [...client.scopes],
      createdAt: client.createdAt,
      lastUsedAt: client.lastUsedAt,
      revokedAt: client.revokedAt,
      tokenSuffix: client.tokenSuffix,
    };
  }
  function list() {
    return Object.values(read().clients).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(publicClient);
  }
  function issue({ clientId = '', label = '', scopes, allowAdmin = false } = {}) {
    const id = String(clientId || `client_${randomBytes(12).toString('hex')}`).trim();
    if (!ID_PATTERN.test(id)) {
      const error = new Error('Invalid client id.');
      error.code = 'invalid_client_id';
      error.statusCode = 400;
      throw error;
    }
    const token = `penny_client_${randomBytes(32).toString('base64url')}`;
    const timestamp = nowIso();
    const client = mutate((state) => {
      if (state.clients[id] && !state.clients[id].revokedAt) {
        const error = new Error('Client credential already exists.');
        error.code = 'client_exists';
        error.statusCode = 409;
        throw error;
      }
      state.clients[id] = {
        id,
        label: String(label || 'Penny client').replace(/\s+/g, ' ').trim().slice(0, 120),
        scopes: normalizeScopes(scopes, { allowAdmin }),
        tokenHash: hashToken(token),
        tokenSuffix: token.slice(-6),
        createdAt: timestamp,
        lastUsedAt: '',
        revokedAt: '',
      };
      return publicClient(state.clients[id]);
    });
    return { client, token };
  }
  function revoke(clientId) {
    const id = String(clientId || '').trim();
    return mutate((state) => {
      const client = state.clients[id];
      if (!client) {
        const error = new Error('Client credential not found.');
        error.code = 'client_not_found';
        error.statusCode = 404;
        throw error;
      }
      if (!client.revokedAt) client.revokedAt = nowIso();
      return publicClient(client);
    });
  }
  function authenticate(token, { touch = true } = {}) {
    const suppliedHash = hashToken(token);
    const state = read();
    const client = Object.values(state.clients).find((candidate) => safeTokenEqual(candidate.tokenHash, suppliedHash));
    if (!client) return { ok: false, code: 'client_token_invalid' };
    if (client.revokedAt) return { ok: false, code: 'client_token_revoked', client: publicClient(client) };
    if (touch) {
      client.lastUsedAt = nowIso();
      state.revision += 1;
      state.updatedAt = client.lastUsedAt;
      write(state);
    }
    return { ok: true, client: publicClient(client) };
  }
  return { authenticate, issue, list, read, revoke };
}

module.exports = {
  CLIENT_CREDENTIALS_SCHEMA,
  CLIENT_SCOPES,
  DEFAULT_CLIENT_SCOPES,
  createPennyClientCredentialStore,
  hashToken,
  normalizeScopes,
};
