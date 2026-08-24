const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const { processAlive, redactRuntimeLogText, runtimePaths } = require('../lib/penny-runtime-host');
const { createServerRuntimeLifecycle } = require('../lib/penny-runtime-manifest');

const execFileAsync = promisify(execFile);
const root = path.join(__dirname, '..');
const hostScript = path.join(root, 'scripts', 'penny-runtime-host.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function parseResult(text) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines.at(-1));
}
async function host(command, { stateDir, port, productVersion = '', idleMs = 0, force = false } = {}) {
  const args = [hostScript, command, '--state-dir', stateDir, '--port', String(port), '--runtime-root', root, '--timeout-ms', '20000', '--json'];
  if (productVersion) args.push('--product-version', productVersion);
  if (idleMs) args.push('--idle-ms', String(idleMs));
  if (force) args.push('--force');
  try {
    const result = await execFileAsync(process.execPath, args, {
      cwd: root,
      timeout: 30000,
      windowsHide: true,
      env: {
        ...process.env,
        PENNY_SKIP_LMSTUDIO_PREP: '1',
        PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
      },
    });
    return { exitCode: 0, ...parseResult(result.stdout) };
  } catch (error) {
    return { exitCode: Number(error.code || 1), ...parseResult(error.stdout) };
  }
}
async function waitFor(predicate, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

test('twenty concurrent clients converge on one boot and crash recovery replaces only that verified runtime', { timeout: 90000 }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-runtime-concurrency-'));
  const port = await freePort();
  t.after(async () => {
    await host('stop', { stateDir, port, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  const results = await Promise.all(Array.from({ length: 20 }, () => host('ensure', { stateDir, port })));
  assert.equal(results.every((result) => result.ok === true), true, JSON.stringify(results));
  assert.equal(results.filter((result) => result.action === 'started').length, 1);
  assert.equal(new Set(results.map((result) => result.manifest.bootId)).size, 1);
  assert.equal(new Set(results.map((result) => result.manifest.pid)).size, 1);
  const first = results[0].manifest;
  assert.equal(processAlive(first.pid), true);

  const versionConflict = await host('ensure', { stateDir, port, productVersion: '99.0.0' });
  assert.equal(versionConflict.ok, false);
  assert.equal(versionConflict.error.code, 'runtime_version_conflict');
  assert.equal(processAlive(first.pid), true);

  process.kill(first.pid, 'SIGKILL');
  assert.equal(await waitFor(() => !processAlive(first.pid)), true);
  const recovered = await host('ensure', { stateDir, port });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.action, 'started');
  assert.notEqual(recovered.manifest.bootId, first.bootId);
  assert.notEqual(recovered.manifest.pid, first.pid);

  const stopped = await host('stop', { stateDir, port, force: true });
  assert.equal(stopped.action, 'stopped');
  assert.equal(await waitFor(() => !processAlive(recovered.manifest.pid)), true);
  assert.equal(fs.existsSync(runtimePaths(stateDir).manifestPath), false);
});

test('an unrelated port owner is refused and never killed', { timeout: 30000 }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-runtime-collision-'));
  const server = http.createServer((_req, res) => res.end('not Penny'));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const refused = await host('ensure', { stateDir, port });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'port_in_use_unrelated');
  const body = await new Promise((resolve, reject) => http.get(`http://127.0.0.1:${port}`, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  }).on('error', reject));
  assert.equal(body, 'not Penny');
});

test('managed runtime idle policy removes its owned manifest and process', { timeout: 30000 }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-runtime-idle-'));
  const port = await freePort();
  t.after(async () => {
    await host('stop', { stateDir, port, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const started = await host('ensure', { stateDir, port, idleMs: 750 });
  assert.equal(started.ok, true);
  assert.equal(await waitFor(() => !processAlive(started.manifest.pid), 10000), true);
  assert.equal(fs.existsSync(runtimePaths(stateDir).manifestPath), false);
});

test('runtime log redaction removes credentials and local usernames', () => {
  const username = os.userInfo().username;
  const privatePath = path.join(process.env.SystemDrive || 'C:', 'Users', username, 'private.txt');
  const redacted = redactRuntimeLogText(`Authorization: Bearer abc123 token=secret sk-example123456 ${privatePath}`);
  assert.doesNotMatch(redacted, /abc123|secret|sk-example123456/);
  assert.equal(redacted.toLowerCase().includes(username.toLowerCase()), false);
  assert.match(redacted, /\[REDACTED\]|%USERPROFILE%/);
});

test('managed install watch closes the owning runtime when its installed server is removed', { timeout: 10000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-runtime-install-watch-'));
  const serverPath = path.join(root, 'server.js');
  const manifestPath = path.join(root, 'manifest.json');
  const lockPath = path.join(root, 'lock.json');
  fs.writeFileSync(serverPath, '// disposable installed runtime');
  const previousManaged = process.env.PENNY_RUNTIME_MANAGED;
  process.env.PENNY_RUNTIME_MANAGED = '1';
  t.after(() => {
    if (previousManaged === undefined) delete process.env.PENNY_RUNTIME_MANAGED;
    else process.env.PENNY_RUNTIME_MANAGED = previousManaged;
    fs.rmSync(root, { recursive: true, force: true });
  });
  let closed = false;
  const lifecycle = createServerRuntimeLifecycle({
    manifestPath,
    lockPath,
    bootId: 'boot_install_watch',
    productVersion: '0.1.4',
    serverPath,
    runtimeRoot: root,
  });
  lifecycle.writeReady({ port: 4317 });
  lifecycle.startInstallWatch({ close(callback) { closed = true; callback(); } });
  fs.unlinkSync(serverPath);
  assert.equal(await waitFor(() => closed, 5000), true);
  assert.equal(fs.existsSync(manifestPath), false);
  assert.equal(fs.existsSync(lockPath), false);
});
