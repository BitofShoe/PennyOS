const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { RUNTIME_LOCK_SCHEMA, RUNTIME_MANIFEST_SCHEMA, safeReadJson } = require('./penny-runtime-manifest');
const { writeJsonFileAtomicSync } = require('./penny-atomic-json');

const HOST_RESULT_SCHEMA = 'penny.runtime.host-result.v1';

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function samePath(left, right) {
  const a = path.resolve(String(left || ''));
  const b = path.resolve(String(right || ''));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function processAlive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try { process.kill(value, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}
function defaultRuntimeStateDir() {
  if (process.env.PENNY_RUNTIME_STATE_DIR) return path.resolve(process.env.PENNY_RUNTIME_STATE_DIR);
  if (process.platform === 'win32') return path.join(process.env.APPDATA || os.homedir(), 'com.bitofshoe.pennyos', 'runtime');
  return path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'pennyos', 'runtime');
}
function runtimePaths(stateDir = defaultRuntimeStateDir()) {
  const root = path.resolve(stateDir);
  return {
    stateDir: root,
    manifestPath: path.join(root, 'runtime-manifest.json'),
    lockPath: path.join(root, 'runtime-launch-lock.json'),
    logPath: path.join(root, 'penny-runtime.log'),
    dataDir: path.join(root, 'data'),
    configDir: path.join(root, 'config'),
  };
}
function redactRuntimeLogText(value = '') {
  return String(value)
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s"']+/ig, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|client[_-]?token|token)\s*[:=]\s*)[^\s,"']+/ig, '$1[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_API_KEY]')
    .replace(/C:\\Users\\[^\\\s]+/ig, '%USERPROFILE%');
}
function rotateRuntimeLog(logPath, { maxBytes = 1024 * 1024, maxFiles = 5 } = {}) {
  try {
    if (!fs.existsSync(logPath) || fs.statSync(logPath).size < maxBytes) return;
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      const source = index === 1 ? logPath : `${logPath}.${index - 1}`;
      const target = `${logPath}.${index}`;
      if (!fs.existsSync(source)) continue;
      try { fs.unlinkSync(target); } catch {}
      fs.renameSync(source, target);
    }
  } catch {}
}
function readRuntimeLog(logPath, { maxBytes = 64 * 1024 } = {}) {
  try {
    const size = fs.statSync(logPath).size;
    const start = Math.max(0, size - maxBytes);
    const fd = fs.openSync(logPath, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      return redactRuntimeLogText(buffer.toString('utf8'));
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}
function probePort(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: Number(port) });
    const done = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
function probeCapabilities(endpoint, timeoutMs = 1000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; resolve(value); };
    const request = http.get(`${String(endpoint).replace(/\/$/, '')}/api/penny/capabilities`, {
      timeout: timeoutMs,
      headers: { Accept: 'application/json', 'X-Penny-Protocol-Version': 'penny.client.v1' },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          finish({ ok: response.statusCode === 200 && body?.protocolVersion === 'penny.client.v1', statusCode: response.statusCode, body });
        } catch { finish({ ok: false, statusCode: response.statusCode, body: null }); }
      });
    });
    request.on('timeout', () => { request.destroy(); finish({ ok: false, statusCode: 0, body: null }); });
    request.on('error', () => finish({ ok: false, statusCode: 0, body: null }));
  });
}
function validateManifest(manifest, expected = {}) {
  if (!manifest || manifest.schema !== RUNTIME_MANIFEST_SCHEMA) return { ok: false, code: 'manifest_invalid' };
  if (!Number.isInteger(Number(manifest.pid)) || Number(manifest.pid) <= 0) return { ok: false, code: 'manifest_invalid_pid' };
  if (!/^boot_[A-Za-z0-9._:-]+$/.test(String(manifest.bootId || ''))) return { ok: false, code: 'manifest_invalid_boot' };
  if (manifest.host !== '127.0.0.1' || !Number.isInteger(Number(manifest.port))) return { ok: false, code: 'manifest_non_loopback' };
  if (expected.serverPath && !samePath(manifest.serverPath, expected.serverPath)) return { ok: false, code: 'manifest_server_mismatch' };
  if (expected.runtimeRoot && !samePath(manifest.runtimeRoot, expected.runtimeRoot)) return { ok: false, code: 'manifest_root_mismatch' };
  if (expected.executablePath && !samePath(manifest.executablePath, expected.executablePath)) return { ok: false, code: 'manifest_executable_mismatch' };
  return { ok: true };
}
async function inspectRuntime({ paths, serverPath, runtimeRoot, executablePath, productVersion = '', timeoutMs = 1000 } = {}) {
  const manifest = safeReadJson(paths.manifestPath);
  const validation = validateManifest(manifest, { serverPath, runtimeRoot, executablePath });
  if (!validation.ok) return { state: manifest ? 'stale' : 'absent', code: validation.code, manifest };
  if (!processAlive(manifest.pid)) return { state: 'stale', code: 'manifest_pid_dead', manifest };
  const probe = await probeCapabilities(manifest.endpoint, timeoutMs);
  if (!probe.ok || probe.body?.runtime?.bootId !== manifest.bootId) return { state: 'stale', code: 'manifest_health_mismatch', manifest, probe };
  if (productVersion && manifest.productVersion !== productVersion) return { state: 'incompatible', code: 'runtime_version_conflict', manifest, probe };
  return { state: 'ready', code: 'runtime_ready', manifest, probe };
}
function removeFileIfUnchanged(filePath, expectedText) {
  try {
    if (fs.readFileSync(filePath, 'utf8') !== expectedText) return false;
    fs.unlinkSync(filePath);
    return true;
  } catch { return false; }
}
function acquireLaunchLock(paths, identity) {
  fs.mkdirSync(paths.stateDir, { recursive: true });
  const lock = {
    schema: RUNTIME_LOCK_SCHEMA,
    ownerPid: process.pid,
    nonce: crypto.randomUUID(),
    serverPath: path.resolve(identity.serverPath),
    executablePath: path.resolve(identity.executablePath),
    acquiredAt: new Date().toISOString(),
  };
  const text = `${JSON.stringify(lock, null, 2)}\n`;
  try {
    const fd = fs.openSync(paths.lockPath, 'wx', 0o600);
    try { fs.writeFileSync(fd, text, 'utf8'); } finally { fs.closeSync(fd); }
    return { acquired: true, lock, text };
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    return { acquired: false, lock: safeReadJson(paths.lockPath), text: '' };
  }
}
function removeStaleState(paths) {
  for (const filePath of [paths.manifestPath, paths.lockPath]) {
    try { fs.unlinkSync(filePath); } catch {}
  }
}
function handoffLaunchLock(paths, manifest) {
  writeJsonFileAtomicSync({
    fs,
    path,
    filePath: paths.lockPath,
    value: {
      schema: RUNTIME_LOCK_SCHEMA,
      ownerPid: Number(manifest.pid),
      bootId: String(manifest.bootId),
      serverPath: path.resolve(manifest.serverPath),
      executablePath: path.resolve(manifest.executablePath),
      acquiredAt: String(manifest.startedAt),
    },
  });
  try { fs.chmodSync(paths.lockPath, 0o600); } catch {}
}
function createHostError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  return error;
}
function childEnvironment({ paths, port, runtimeRoot, idleMs = 0, extraEnv = {} } = {}) {
  const dataDir = path.resolve(extraEnv.PENNY_DATA_DIR || process.env.PENNY_DATA_DIR || paths.dataDir);
  const configDir = path.resolve(extraEnv.PENNY_CONFIG_DIR || process.env.PENNY_CONFIG_DIR || paths.configDir);
  return {
    ...process.env,
    ...extraEnv,
    PORT: String(port),
    HOST: '127.0.0.1',
    PENNY_HOST: '127.0.0.1',
    PENNY_RUNTIME_MANAGED: '1',
    PENNY_RUNTIME_STATE_DIR: paths.stateDir,
    PENNY_RUNTIME_MANIFEST: paths.manifestPath,
    PENNY_RUNTIME_LOCK: paths.lockPath,
    PENNY_RUNTIME_LOG: paths.logPath,
    PENNY_RUNTIME_IDLE_MS: String(Math.max(0, Number(idleMs || 0))),
    PENNY_SKIP_LMSTUDIO_PREP: '1',
    PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
    PENNY_DATA_DIR: dataDir,
    PENNY_CONFIG_DIR: configDir,
    PENNY_ENV_FILE: extraEnv.PENNY_ENV_FILE || process.env.PENNY_ENV_FILE || path.join(configDir, '.env'),
    PENNY_SESSION_FILE: extraEnv.PENNY_SESSION_FILE || process.env.PENNY_SESSION_FILE || path.join(dataDir, 'penny-sessions.json'),
    PENNY_CLIENT_CREDENTIALS_FILE: extraEnv.PENNY_CLIENT_CREDENTIALS_FILE || process.env.PENNY_CLIENT_CREDENTIALS_FILE || path.join(configDir, 'penny-client-credentials.json'),
  };
}
async function ensureRuntime({ stateDir, runtimeRoot = process.cwd(), executablePath = process.execPath, serverPath = '', port = 4317, productVersion = '', timeoutMs = 30000, idleMs = 0, extraEnv = {} } = {}) {
  const paths = runtimePaths(stateDir);
  const root = path.resolve(runtimeRoot);
  const server = path.resolve(serverPath || path.join(root, 'server.js'));
  const executable = path.resolve(executablePath);
  const identity = { runtimeRoot: root, serverPath: server, executablePath: executable, productVersion };
  const existing = await inspectRuntime({ paths, ...identity });
  if (existing.state === 'ready') return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'attached', manifest: existing.manifest };
  if (existing.state === 'incompatible') throw createHostError(existing.code, 'A different Penny runtime version is already active.', { activeVersion: existing.manifest.productVersion, requestedVersion: productVersion });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const claim = acquireLaunchLock(paths, identity);
    if (!claim.acquired) {
      const lockPid = Number(claim.lock?.ownerPid || 0);
      if (!processAlive(lockPid)) {
        removeStaleState(paths);
        continue;
      }
      const observed = await inspectRuntime({ paths, ...identity });
      if (observed.state === 'ready') return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'attached', manifest: observed.manifest };
      if (observed.state === 'incompatible') throw createHostError(observed.code, 'A different Penny runtime version is already active.', { activeVersion: observed.manifest.productVersion, requestedVersion: productVersion });
      await sleep(100);
      continue;
    }

    try {
      const portOpen = await probePort(port, 350);
      if (portOpen) {
        const probe = await probeCapabilities(`http://127.0.0.1:${port}`, 750);
        throw createHostError(probe.ok ? 'unmanaged_penny_runtime' : 'port_in_use_unrelated', probe.ok
          ? 'A Penny runtime is listening without a verifiable shared-host manifest.'
          : 'The requested Penny port is owned by an unrelated process.', { port });
      }
      fs.mkdirSync(path.dirname(paths.logPath), { recursive: true });
      rotateRuntimeLog(paths.logPath);
      const logFd = fs.openSync(paths.logPath, 'a', 0o600);
      let child;
      try {
        child = spawn(executable, [server], {
          cwd: root,
          env: childEnvironment({ paths, port, runtimeRoot: root, idleMs, extraEnv }),
          detached: true,
          windowsHide: true,
          stdio: ['ignore', logFd, logFd],
        });
        child.unref();
      } finally { fs.closeSync(logFd); }
      while (Date.now() < deadline) {
        const observed = await inspectRuntime({ paths, ...identity });
        if (observed.state === 'ready') {
          if (Number(observed.manifest.pid) === Number(child.pid)) {
            handoffLaunchLock(paths, observed.manifest);
            return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'started', spawnedPid: child.pid, manifest: observed.manifest };
          }
          return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'attached', manifest: observed.manifest };
        }
        if (!processAlive(child.pid)) {
          const winner = await inspectRuntime({ paths, ...identity });
          if (winner.state === 'ready') return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'attached', manifest: winner.manifest };
          throw createHostError('runtime_start_failed', 'The Penny runtime exited before becoming ready.', { logPath: paths.logPath });
        }
        await sleep(100);
      }
      throw createHostError('runtime_start_timeout', 'Penny did not become ready before the runtime-host timeout.', { logPath: paths.logPath });
    } catch (error) {
      removeFileIfUnchanged(paths.lockPath, claim.text);
      throw error;
    }
  }
  throw createHostError('runtime_start_timeout', 'Penny runtime launch coordination timed out.');
}
async function stopRuntime(options = {}) {
  const paths = runtimePaths(options.stateDir);
  const inspected = await inspectRuntime({ paths, serverPath: options.serverPath, runtimeRoot: options.runtimeRoot, executablePath: options.executablePath, productVersion: '' });
  if (inspected.state !== 'ready') {
    if (inspected.state === 'stale' || inspected.state === 'absent') removeStaleState(paths);
    return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'already-stopped', code: inspected.code };
  }
  const pid = Number(inspected.manifest.pid);
  process.kill(pid, 'SIGTERM');
  const deadline = Date.now() + Math.max(500, Number(options.timeoutMs || 5000));
  while (Date.now() < deadline && processAlive(pid)) await sleep(100);
  if (processAlive(pid)) {
    if (!options.force) throw createHostError('runtime_stop_timeout', 'The verified Penny runtime did not stop gracefully.', { pid });
    process.kill(pid, 'SIGKILL');
    const forcedDeadline = Date.now() + 2000;
    while (Date.now() < forcedDeadline && processAlive(pid)) await sleep(50);
    if (processAlive(pid)) {
      throw createHostError('runtime_force_stop_timeout', 'The verified Penny runtime remained alive after forced termination.', { pid });
    }
  }
  removeStaleState(paths);
  return { schema: HOST_RESULT_SCHEMA, ok: true, action: 'stopped', bootId: inspected.manifest.bootId, pid };
}

module.exports = {
  HOST_RESULT_SCHEMA,
  acquireLaunchLock,
  defaultRuntimeStateDir,
  ensureRuntime,
  inspectRuntime,
  processAlive,
  probeCapabilities,
  probePort,
  readRuntimeLog,
  redactRuntimeLogText,
  rotateRuntimeLog,
  runtimePaths,
  stopRuntime,
  validateManifest,
};
