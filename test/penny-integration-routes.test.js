const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createPennyIntegrationRoutes,
  resolveInstalledCli,
} = require('../lib/penny-integration-routes');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-integrations-'));
  const executable = path.join(root, process.platform === 'win32' ? 'penny.exe' : 'penny');
  fs.writeFileSync(executable, 'fixture', 'utf8');
  let registered = false;
  let clock = Date.parse('2026-08-24T12:00:00.000Z');
  const calls = [];
  const responses = [];
  const runCli = async (target, args) => {
    calls.push({ target, args: [...args] });
    assert.equal(target, executable);
    if (args[0] === '--version') return { stdout: 'PennyOS 0.1.4\n', stderr: '' };
    if (args.join(' ') === 'path status --json') {
      return { stdout: JSON.stringify({ schema: 'penny.cli-path.v1', ok: true, action: 'status', registered, changed: false, installDir: root, scope: 'current-user' }) };
    }
    if (args.join(' ') === 'path enable --json') {
      registered = true;
      return { stdout: JSON.stringify({ schema: 'penny.cli-path.v1', ok: true, action: 'enable', registered, changed: true, installDir: root, scope: 'current-user' }) };
    }
    if (args.join(' ') === 'path disable --json') {
      registered = false;
      return { stdout: JSON.stringify({ schema: 'penny.cli-path.v1', ok: true, action: 'disable', registered, changed: true, installDir: root, scope: 'current-user' }) };
    }
    throw new Error(`Unexpected CLI call: ${args.join(' ')}`);
  };
  const routes = createPennyIntegrationRoutes({
    env: {
      PENNY_INSTALLED_CLI_PATH: executable,
      PENNY_RUNTIME_IDLE_MS: '90000',
      PENNY_LAN_SHARE: '0',
    },
    runCli,
    sendJson: (_res, statusCode, payload) => responses.push({ statusCode, payload }),
    safeReadBody: async (req) => JSON.stringify(req.body || {}),
    sessionStore: {
      listSessions: () => [
        { id: 'visible' },
        { id: 'archived', archivedAt: '2026-08-24T00:00:00.000Z' },
      ],
    },
    credentialStore: {
      list: () => [{ id: 'active', revokedAt: '' }, { id: 'old', revokedAt: '2026-08-23T00:00:00.000Z' }],
    },
    now: () => clock,
    randomBytes: () => Buffer.alloc(24, 7),
    endpoint: () => 'http://127.0.0.1:45678',
  });
  return {
    root,
    executable,
    calls,
    responses,
    routes,
    setClock(value) { clock = value; },
    setRegistered(value) { registered = value; },
  };
}

test('integration status is secret-free and exposes a bounded PATH dry-run', async (t) => {
  const value = fixture();
  t.after(() => fs.rmSync(value.root, { recursive: true, force: true }));
  const handled = await value.routes.handleIntegrationRoutes({
    req: { method: 'GET' },
    res: {},
    url: new URL('http://localhost/api/penny/integrations'),
  });
  assert.equal(handled, true);
  assert.equal(value.responses[0].statusCode, 200);
  const status = value.responses[0].payload;
  assert.equal(status.schema, 'penny.integrations.v1');
  assert.equal(status.cli.available, true);
  assert.equal(status.cli.version, '0.1.4');
  assert.equal(status.cli.onPath, false);
  assert.equal(status.runtime.endpoint, 'http://127.0.0.1:45678');
  assert.equal(status.runtime.bind, 'loopback-only');
  assert.equal(status.runtime.idlePolicy, '90s-after-last-client');
  assert.equal(status.activity.visibleSessions, 1);
  assert.equal(status.activity.archivedSessions, 1);
  assert.equal(status.activity.activeClients, 1);
  assert.equal(status.pathPlan.action, 'enable');
  assert.equal(status.pathPlan.diff.preservesMemoryAndAppData, true);
  assert.equal(status.setup.secretsIncluded, false);
  assert.equal(JSON.stringify(status).includes(value.root), false, 'status must not disclose the installed executable path');
  assert.deepEqual(value.calls.map((call) => call.args), [['path', 'status', '--json'], ['--version']]);
});

test('reviewed PATH plan is single-use, exact, and preserves data', async (t) => {
  const value = fixture();
  t.after(() => fs.rmSync(value.root, { recursive: true, force: true }));
  const status = await value.routes.statusPayload();
  const body = { action: status.pathPlan.action, confirmationToken: status.pathPlan.confirmationToken, executable: 'C:\\evil.exe', command: 'anything' };
  await value.routes.handleIntegrationRoutes({
    req: { method: 'POST', body },
    res: {},
    url: new URL('http://localhost/api/penny/integrations/path'),
  });
  const changed = value.responses.at(-1);
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.payload.action, 'enable');
  assert.equal(changed.payload.registered, true);
  assert.equal(changed.payload.memoryAndAppDataPreserved, true);
  assert.equal(value.calls.some((call) => call.target === 'C:\\evil.exe'), false);
  assert.equal(value.calls.some((call) => call.args.join(' ') === 'path enable --json'), true);

  await value.routes.handleIntegrationRoutes({
    req: { method: 'POST', body },
    res: {},
    url: new URL('http://localhost/api/penny/integrations/path'),
  });
  assert.equal(value.responses.at(-1).statusCode, 409);
  assert.equal(value.responses.at(-1).payload.code, 'path_confirmation_invalid');
});

test('expired or stale PATH plans are refused before mutation', async (t) => {
  const value = fixture();
  t.after(() => fs.rmSync(value.root, { recursive: true, force: true }));
  const expired = await value.routes.statusPayload();
  value.setClock(Date.parse(expired.pathPlan.expiresAt) + 1);
  await value.routes.handleIntegrationRoutes({
    req: { method: 'POST', body: { action: 'enable', confirmationToken: expired.pathPlan.confirmationToken } },
    res: {},
    url: new URL('http://localhost/api/penny/integrations/path'),
  });
  assert.equal(value.responses.at(-1).statusCode, 409);
  assert.equal(value.calls.some((call) => call.args.join(' ') === 'path enable --json'), false);

  value.setClock(Date.parse('2026-08-24T12:02:00.000Z'));
  const stale = await value.routes.statusPayload();
  value.setRegistered(true);
  await value.routes.handleIntegrationRoutes({
    req: { method: 'POST', body: { action: 'enable', confirmationToken: stale.pathPlan.confirmationToken } },
    res: {},
    url: new URL('http://localhost/api/penny/integrations/path'),
  });
  assert.equal(value.responses.at(-1).statusCode, 409);
  assert.equal(value.responses.at(-1).payload.code, 'path_state_changed');
});

test('installed CLI resolution rejects missing and renamed executables', () => {
  assert.deepEqual(resolveInstalledCli({}), { available: false, reason: 'not-packaged' });
  assert.equal(resolveInstalledCli({ PENNY_INSTALLED_CLI_PATH: path.join(os.tmpdir(), 'other.exe') }).reason, 'invalid-bundled-cli-name');
  const missing = path.join(os.tmpdir(), `penny-missing-${process.pid}-${Date.now()}`, process.platform === 'win32' ? 'penny.exe' : 'penny');
  assert.equal(resolveInstalledCli({ PENNY_INSTALLED_CLI_PATH: missing }).reason, 'bundled-cli-missing');
});
