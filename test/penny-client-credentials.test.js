const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const { createPennyApiSecurity } = require('../lib/penny-api-security');
const { createPennyClientCredentialStore } = require('../lib/penny-client-credentials');
const { ensureRuntime, processAlive, stopRuntime } = require('../lib/penny-runtime-host');
const { execFileSync } = require('node:child_process');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-client-credentials-'));
  const filePath = path.join(root, 'clients.json');
  const store = createPennyClientCredentialStore({ fs, path, filePath });
  return { root, filePath, store };
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function requestJson({ port, method = 'GET', pathname, token = '', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const text = body === null ? '' : JSON.stringify(body);
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: pathname,
      method,
      headers: {
        Host: `127.0.0.1:${port}`,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }),
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        try { resolve({ statusCode: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    if (text) request.write(text);
    request.end();
  });
}

test('client credentials are hashed at rest, default under-scoped, and revocable', (t) => {
  const { root, filePath, store } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const issued = store.issue({ clientId: 'cli-test', label: 'Penny CLI' });
  assert.deepEqual(issued.client.scopes, ['status', 'chat', 'voice', 'workspace-request', 'memory-read']);
  assert.equal(fs.readFileSync(filePath, 'utf8').includes(issued.token), false);
  assert.equal(store.authenticate(issued.token, { touch: false }).ok, true);
  assert.equal(store.authenticate('wrong-token', { touch: false }).code, 'client_token_invalid');
  store.revoke('cli-test');
  assert.equal(store.authenticate(issued.token, { touch: false }).code, 'client_token_revoked');
  assert.throws(() => store.issue({ clientId: 'admin-refused', scopes: ['admin'] }), (error) => error.code === 'admin_scope_refused');
});

test('local runtime host bootstrap rotates a default native CLI credential without persisting its token', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-client-bootstrap-'));
  const credentials = path.join(root, 'clients.json');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, PENNY_RUNTIME_STATE_DIR: path.join(root, 'runtime'), PENNY_CONFIG_DIR: root, PENNY_CLIENT_CREDENTIALS_FILE: credentials };
  const run = () => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'penny-runtime-host.js'), 'bootstrap-client', '--json'], { env, encoding: 'utf8' }).trim());
  const first = run();
  const second = run();
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.notEqual(first.token, second.token);
  const raw = fs.readFileSync(credentials, 'utf8');
  assert.equal(raw.includes(first.token), false);
  assert.equal(raw.includes(second.token), false);
  const store = createPennyClientCredentialStore({ fs, path, filePath: credentials });
  assert.equal(store.authenticate(first.token, { touch: false }).ok, false);
  assert.equal(store.authenticate(second.token, { touch: false }).ok, true);
});

test('runtime host issues and revokes a narrowly scoped explicit-action credential', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-client-explicit-action-'));
  const credentials = path.join(root, 'clients.json');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, PENNY_RUNTIME_STATE_DIR: path.join(root, 'runtime'), PENNY_CONFIG_DIR: root, PENNY_CLIENT_CREDENTIALS_FILE: credentials };
  const host = path.join(__dirname, '..', 'scripts', 'penny-runtime-host.js');
  const issued = JSON.parse(execFileSync(process.execPath, [host, 'issue-client', '--json', '--client-id', 'approval-once', '--label', 'Explicit approval', '--scopes', 'workspace-approve'], { env, encoding: 'utf8' }).trim());
  assert.equal(issued.ok, true);
  assert.deepEqual(issued.client.scopes, ['workspace-approve']);
  const store = createPennyClientCredentialStore({ fs, path, filePath: credentials });
  assert.equal(store.authenticate(issued.token, { touch: false }).ok, true);
  const revoked = JSON.parse(execFileSync(process.execPath, [host, 'revoke-client', '--json', '--client-id', 'approval-once'], { env, encoding: 'utf8' }).trim());
  assert.equal(revoked.ok, true);
  assert.ok(revoked.client.revokedAt);
  assert.equal(store.authenticate(issued.token, { touch: false }).code, 'client_token_revoked');
  assert.equal(fs.readFileSync(credentials, 'utf8').includes(issued.token), false);
});

test('scope enforcement rejects a settings mutation before its handler', (t) => {
  const { root, store } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const issued = store.issue({ clientId: 'chat-only', scopes: ['chat'] });
  const sent = [];
  const security = createPennyApiSecurity({
    env: {},
    accessToken: 'admin-token',
    clientCredentialStore: store,
    lanAddresses: () => [],
    sendJson(_res, statusCode, body) { sent.push({ statusCode, body }); },
  });
  const req = { method: 'POST', headers: { host: '127.0.0.1:4317', authorization: `Bearer ${issued.token}`, 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' } };
  const result = security.validateApiRequest(req, new URL('http://127.0.0.1:4317/api/penny/web-settings'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'insufficient_scope');
  assert.equal(result.requiredScope, 'settings');
  assert.deepEqual(result.grantedScopes, ['chat']);
  assert.equal(sent.length, 0);
});

test('issued client works only within scope and revocation is immediate over HTTP', { timeout: 60000 }, async (t) => {
  const root = path.join(__dirname, '..');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-client-http-'));
  const port = await freePort();
  let manifest = null;
  t.after(async () => {
    await stopRuntime({ stateDir, runtimeRoot: root, serverPath: path.join(root, 'server.js'), executablePath: process.execPath, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const started = await ensureRuntime({
    stateDir,
    runtimeRoot: root,
    serverPath: path.join(root, 'server.js'),
    executablePath: process.execPath,
    port,
    productVersion: require('../package.json').version,
    timeoutMs: 20000,
    extraEnv: { PENNY_API_TOKEN: 'phase3-admin-token' },
  });
  manifest = started.manifest;
  assert.equal(processAlive(manifest.pid), true);

  const issued = await requestJson({
    port,
    method: 'POST',
    pathname: '/api/penny/clients',
    token: 'phase3-admin-token',
    body: { clientId: 'phase3-cli', label: 'Penny CLI', scopes: ['status', 'chat'] },
  });
  assert.equal(issued.statusCode, 201);
  const clientToken = issued.body.token;

  const runtimeManifest = await requestJson({ port, pathname: '/api/penny/runtime/manifest', token: clientToken });
  assert.equal(runtimeManifest.statusCode, 200);
  assert.equal(runtimeManifest.body.runtime.bootId, manifest.bootId);
  assert.equal(runtimeManifest.body.runtime.pid, manifest.pid);
  assert.equal(Object.hasOwn(runtimeManifest.body.runtime, 'serverPath'), false);
  const runtimeLogs = await requestJson({ port, pathname: '/api/penny/runtime/logs', token: clientToken });
  assert.equal(runtimeLogs.statusCode, 200);
  assert.equal(runtimeLogs.body.logs.schema, 'penny.runtime.logs.v1');
  assert.equal(runtimeLogs.body.logs.redacted, true);

  const created = await requestJson({ port, method: 'POST', pathname: '/api/penny/sessions', token: clientToken, body: { sessionId: 'phase3-client-session' } });
  assert.equal(created.statusCode, 201);
  const refused = await requestJson({ port, method: 'POST', pathname: '/api/penny/memory/purge', token: clientToken, body: { sessionId: 'phase3-client-session', purgeCanonical: true } });
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.body.code, 'insufficient_scope');

  const revoked = await requestJson({ port, method: 'POST', pathname: '/api/penny/clients/phase3-cli/revoke', token: 'phase3-admin-token', body: {} });
  assert.equal(revoked.statusCode, 200);
  const afterRevoke = await requestJson({ port, pathname: '/api/penny/sessions', token: clientToken });
  assert.equal(afterRevoke.statusCode, 401);
  assert.equal(afterRevoke.body.code, 'client_token_revoked');
});
