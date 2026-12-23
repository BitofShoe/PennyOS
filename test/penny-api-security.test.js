const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createPennyApiSecurity,
  resolveBindHost,
} = require('../lib/penny-api-security');

function buildSecurity(env = {}) {
  return createPennyApiSecurity({
    env,
    accessToken: 'test-token',
    lanAddresses: () => ['192.168.1.50'],
    sendJson: () => {},
  });
}

function req({
  method = 'GET',
  host = 'localhost:4317',
  origin = '',
  contentType = '',
  token = '',
  remoteAddress = '127.0.0.1',
} = {}) {
  const headers = { host };
  if (origin) headers.origin = origin;
  if (contentType) headers['content-type'] = contentType;
  if (token) headers.authorization = `Bearer ${token}`;
  return { method, headers, socket: { remoteAddress } };
}

test('API bind host defaults to loopback unless LAN sharing is enabled', () => {
  assert.equal(resolveBindHost({ lanShare: false }), '127.0.0.1');
  assert.equal(resolveBindHost({ lanShare: true }), '0.0.0.0');
  assert.equal(resolveBindHost({ lanShare: true, host: '127.0.0.1' }), '127.0.0.1');
  assert.equal(resolveBindHost({ lanShare: false, host: '0.0.0.0' }), '127.0.0.1');
  assert.equal(resolveBindHost({ lanShare: false, host: '192.168.1.50' }), '127.0.0.1');
  assert.equal(resolveBindHost({ lanShare: false, host: 'localhost' }), 'localhost');
});

test('API security rejects unexpected host and origin headers', () => {
  const security = buildSecurity();
  const statusUrl = new URL('http://localhost:4317/api/penny/status');

  assert.equal(security.validateApiRequest(req({ host: 'evil.example' }), statusUrl).code, 'host_rejected');
  assert.equal(security.validateApiRequest(req({ origin: 'https://evil.example' }), statusUrl).code, 'origin_rejected');
  assert.equal(security.validateApiRequest(req({ origin: 'http://localhost:4317' }), statusUrl).ok, true);
});

test('static CSP allows runtime voice blob audio playback', () => {
  const security = buildSecurity();
  const headers = security.staticSecurityHeaders(req());
  const csp = headers['Content-Security-Policy'];

  assert.match(csp, /media-src[^;]*'self'/);
  assert.match(csp, /media-src[^;]*blob:/);
  assert.match(csp, /media-src[^;]*data:/);
});

test('API mutations require JSON content type', () => {
  const security = buildSecurity();
  const chatUrl = new URL('http://localhost:4317/api/penny/chat');
  const result = security.validateApiRequest(req({ method: 'POST', contentType: 'text/plain' }), chatUrl);
  assert.equal(result.code, 'json_required');
  const sound = (pathname, contentType) => security.validateApiRequest(req({ method: 'POST', contentType }), new URL(pathname, 'http://localhost:4317')).code;
  assert.equal(sound('/api/penny/hearing/text', 'audio/wav'), 'token_required');
  assert.equal(sound('/api/penny/hearing/text', 'text/plain'), 'json_required');
  assert.equal(sound('/api/penny/chat', 'audio/wav'), 'json_required');
});

test('LAN mode requires token on every API route and admits configured LAN host', () => {
  const security = buildSecurity({ PENNY_LAN_SHARE: '1' });
  const statusUrl = new URL('http://192.168.1.50:4317/api/penny/status');
  assert.equal(security.validateApiRequest(req({ host: '192.168.1.50:4317', remoteAddress: '192.168.1.51' }), statusUrl).code, 'token_required');
  assert.equal(security.validateApiRequest(req({
    host: '192.168.1.50:4317',
    remoteAddress: '192.168.1.51',
    token: 'test-token',
  }), statusUrl).ok, true);
});

test('sensitive mutation routes require a token outside LAN mode', () => {
  const security = buildSecurity();
  const cases = [
    '/api/penny/lmstudio/model',
    '/api/penny/provider/openai/connect',
    '/api/penny/provider/local/connect',
    '/api/penny/provider/local/reset',
    '/api/penny/web-settings',
    '/api/penny/voice/config',
    '/api/penny/voice/speech',
    '/api/penny/voice/diagnostics',
    '/api/penny/integrations/path',
  ];

  for (const pathname of cases) {
    const url = new URL(`http://localhost:4317${pathname}`);
    assert.equal(
      security.validateApiRequest(req({ method: 'POST', contentType: 'application/json' }), url).code,
      'token_required',
      `${pathname} should require a local token`,
    );
    assert.equal(security.validateApiRequest(req({
      method: 'POST',
      contentType: 'application/json',
      token: 'test-token',
    }), url).ok, true);
  }
});

test('local no-token opt-out bypasses loopback sensitive-route tokens only', () => {
  const security = buildSecurity({ PENNY_API_ALLOW_LOCAL_NO_TOKEN: '1', PENNY_LAN_SHARE: '1' });
  const url = new URL('http://localhost:4317/api/penny/provider/openai/connect');

  assert.equal(security.validateApiRequest(req({
    method: 'POST',
    contentType: 'application/json',
    remoteAddress: '127.0.0.1',
  }), url).ok, true);

  assert.equal(security.validateApiRequest(req({
    method: 'POST',
    contentType: 'application/json',
    host: '192.168.1.50:4317',
    remoteAddress: '192.168.1.51',
  }), new URL('http://192.168.1.50:4317/api/penny/provider/openai/connect')).code, 'token_required');
});

test('API security ignores malformed cookie encoding instead of throwing', () => {
  const security = buildSecurity();
  const url = new URL('http://localhost:4317/api/penny/memory/purge');
  const request = req({ method: 'POST', contentType: 'application/json' });
  request.headers.cookie = 'penny_access_token=%E0%A4%A';
  assert.doesNotThrow(() => security.validateApiRequest(request, url));
  assert.equal(security.validateApiRequest(request, url).code, 'token_required');
});

test('memory read, inspector, mutation, and review routes require a local token outside LAN mode', () => {
  const security = buildSecurity();
  const cases = [
    ['GET', '/api/penny/memory'],
    ['GET', '/api/penny/memory/inspector'],
    ['POST', '/api/penny/memory'],
    ['PATCH', '/api/penny/memory'],
    ['GET', '/api/penny/memory/export'],
    ['POST', '/api/penny/memory/review'],
    ['POST', '/api/penny/memory/purge'],
    ['POST', '/api/penny/consolidate'],
  ];

  for (const [method, pathname] of cases) {
    const url = new URL(`http://localhost:4317${pathname}`);
    const needsJson = method !== 'GET';
    assert.equal(
      security.validateApiRequest(req({ method, contentType: needsJson ? 'application/json' : '' }), url).code,
      'token_required',
      `${method} ${pathname} should require a token`,
    );
    assert.equal(
      security.validateApiRequest(req({ method, contentType: needsJson ? 'application/json' : '', token: 'test-token' }), url).ok,
      true,
      `${method} ${pathname} should admit the configured token`,
    );
  }
});

test('chat and review sidecar POST routes require a local token outside LAN mode', () => {
  const security = buildSecurity();
  const cases = [
    '/api/penny/chat',
    '/api/penny/consult',
    '/api/companion/chat',
    '/api/penny/sidecars/search',
    '/api/penny/sidecars/docs',
    '/api/penny/sidecars/audio',
  ];

  for (const pathname of cases) {
    const url = new URL(`http://localhost:4317${pathname}`);
    assert.equal(
      security.validateApiRequest(req({ method: 'POST', contentType: 'application/json' }), url).code,
      'token_required',
      `${pathname} should require a token`,
    );
    assert.equal(
      security.validateApiRequest(req({ method: 'POST', contentType: 'application/json', token: 'test-token' }), url).ok,
      true,
      `${pathname} should admit the configured token`,
    );
  }
});

test('memory export admits the configured header token without a JSON content type', () => {
  const security = buildSecurity();
  const url = new URL('http://localhost:4317/api/penny/memory/export');
  const request = req({ method: 'GET' });
  request.headers['x-penny-access-token'] = 'test-token';

  assert.equal(security.validateApiRequest(request, url).ok, true);
  assert.equal(request.headers['content-type'], undefined);
});

test('all session and turn persistence routes require a strong token', () => {
  const security = buildSecurity();
  const cases = [
    ['GET', '/api/penny/sessions'],
    ['POST', '/api/penny/sessions'],
    ['GET', '/api/penny/sessions/example'],
    ['PATCH', '/api/penny/sessions/example'],
    ['DELETE', '/api/penny/sessions/example'],
    ['GET', '/api/penny/sessions/example/export'],
    ['POST', '/api/penny/sessions/example/turns'],
    ['POST', '/api/penny/turns/example/cancel'],
  ];
  for (const [method, pathname] of cases) {
    const contentType = ['POST', 'PATCH'].includes(method) ? 'application/json' : '';
    assert.equal(security.validateApiRequest(req({ method, contentType }), new URL(`http://localhost:4317${pathname}`)).code, 'token_required');
    assert.equal(security.validateApiRequest(req({ method, contentType, token: 'test-token' }), new URL(`http://localhost:4317${pathname}`)).ok, true);
  }
});
