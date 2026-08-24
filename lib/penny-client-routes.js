const { createPublicProtocolError, getProtocolRequestContext, withProtocolMetadata } = require('./penny-client-protocol');

function createPennyClientRoutes({ credentialStore, sendJson, safeReadBody } = {}) {
  if (!credentialStore || typeof credentialStore.issue !== 'function') throw new TypeError('createPennyClientRoutes requires credentialStore');
  async function readJson(req) {
    const raw = await safeReadBody(req);
    return raw ? JSON.parse(raw) : {};
  }
  function send(req, res, statusCode, value) {
    sendJson(res, statusCode, withProtocolMetadata(value, getProtocolRequestContext(req)));
  }
  async function handleClientRoutes({ req, res, url } = {}) {
    const pathname = String(url?.pathname || '');
    const method = String(req?.method || 'GET').toUpperCase();
    if (!pathname.startsWith('/api/penny/clients')) return false;
    try {
      if (pathname === '/api/penny/clients' && method === 'GET') {
        send(req, res, 200, { ok: true, clients: credentialStore.list() });
        return true;
      }
      if (pathname === '/api/penny/clients' && method === 'POST') {
        const payload = await readJson(req);
        const issued = credentialStore.issue({ clientId: payload.clientId, label: payload.label, scopes: payload.scopes, allowAdmin: payload.allowAdmin === true });
        send(req, res, 201, { ok: true, ...issued, tokenDisclosure: 'one-time' });
        return true;
      }
      const match = pathname.match(/^\/api\/penny\/clients\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\/revoke$/);
      if (match && method === 'POST') {
        send(req, res, 200, { ok: true, client: credentialStore.revoke(match[1]) });
        return true;
      }
      return false;
    } catch (error) {
      const statusCode = Number(error?.statusCode || 500);
      sendJson(res, statusCode, createPublicProtocolError({
        code: String(error?.code || 'client_credential_error'),
        message: statusCode >= 500 ? 'Penny client credentials could not be completed.' : String(error?.message || 'Client credential request failed.'),
        statusCode,
        retryable: false,
        context: getProtocolRequestContext(req),
      }));
      return true;
    }
  }
  return { handleClientRoutes };
}

module.exports = { createPennyClientRoutes };
