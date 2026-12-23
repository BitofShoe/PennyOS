const fs = require('node:fs');
const path = require('node:path');

const { writeJsonFileAtomicSync } = require('./penny-atomic-json');

const RUNTIME_MANIFEST_SCHEMA = 'penny.runtime.manifest.v1';
const RUNTIME_LOCK_SCHEMA = 'penny.runtime.launch-lock.v1';

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function removeOwnedFile(filePath, predicate) {
  if (!filePath) return false;
  const current = safeReadJson(filePath);
  if (!current || !predicate(current)) return false;
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function createServerRuntimeLifecycle({
  manifestPath = process.env.PENNY_RUNTIME_MANIFEST || '',
  lockPath = process.env.PENNY_RUNTIME_LOCK || '',
  bootId,
  productVersion,
  protocolVersion = 'penny.client.v1',
  serverPath = require.main?.filename || '',
  runtimeRoot = process.cwd(),
  executablePath = process.execPath,
  idleMs = Number(process.env.PENNY_RUNTIME_IDLE_MS || 0),
  now = () => new Date(),
} = {}) {
  let manifest = null;
  let idleTimer = null;
  let installWatchTimer = null;
  let lastActivityAt = Date.now();

  function touch() {
    lastActivityAt = Date.now();
  }

  function writeReady({ host = '127.0.0.1', port } = {}) {
    if (!manifestPath) return null;
    const resolvedManifest = path.resolve(manifestPath);
    fs.mkdirSync(path.dirname(resolvedManifest), { recursive: true });
    manifest = {
      schema: RUNTIME_MANIFEST_SCHEMA,
      protocolVersion,
      productVersion: String(productVersion || ''),
      bootId: String(bootId || ''),
      pid: process.pid,
      host: String(host || '127.0.0.1'),
      port: Number(port),
      endpoint: `http://127.0.0.1:${Number(port)}`,
      startedAt: now().toISOString(),
      executablePath: path.resolve(executablePath),
      serverPath: path.resolve(serverPath),
      runtimeRoot: path.resolve(runtimeRoot),
      managed: process.env.PENNY_RUNTIME_MANAGED === '1',
    };
    writeJsonFileAtomicSync({ fs, path, filePath: resolvedManifest, value: manifest });
    try { fs.chmodSync(resolvedManifest, 0o600); } catch {}
    return { ...manifest };
  }

  function cleanup() {
    if (idleTimer) clearInterval(idleTimer);
    idleTimer = null;
    if (installWatchTimer) clearInterval(installWatchTimer);
    installWatchTimer = null;
    if (!manifest) return;
    removeOwnedFile(manifestPath, (value) => value.bootId === manifest.bootId && Number(value.pid) === process.pid);
    removeOwnedFile(lockPath, (value) => value.bootId === manifest.bootId && Number(value.ownerPid) === process.pid);
  }

  function startIdleWatch(server) {
    const boundedIdleMs = Number.isFinite(idleMs) ? Math.max(0, idleMs) : 0;
    if (!server || boundedIdleMs <= 0 || idleTimer) return;
    const intervalMs = Math.max(250, Math.min(5000, Math.floor(boundedIdleMs / 4)));
    let lastTickAt = Date.now();
    idleTimer = setInterval(() => {
      // A long gap means the PC was asleep. An open window needs a moment to
      // check in again before silence means that nobody is there.
      const slept = Date.now() - lastTickAt > intervalMs * 3 + 10_000;
      lastTickAt = Date.now();
      if (slept) touch();
      if (Date.now() - lastActivityAt < boundedIdleMs) return;
      clearInterval(idleTimer);
      idleTimer = null;
      server.close(() => cleanup());
    }, intervalMs);
    idleTimer.unref?.();
  }

  function startInstallWatch(server) {
    if (!server || process.env.PENNY_RUNTIME_MANAGED !== '1' || installWatchTimer) return;
    const resolvedServerPath = path.resolve(serverPath);
    installWatchTimer = setInterval(() => {
      if (fs.existsSync(resolvedServerPath)) return;
      clearInterval(installWatchTimer);
      installWatchTimer = null;
      server.close(() => cleanup());
    }, 500);
    installWatchTimer.unref?.();
  }

  return {
    writeReady,
    touch,
    cleanup,
    startIdleWatch,
    startInstallWatch,
    getManifest: () => (manifest ? { ...manifest } : null),
  };
}

module.exports = {
  RUNTIME_LOCK_SCHEMA,
  RUNTIME_MANIFEST_SCHEMA,
  createServerRuntimeLifecycle,
  removeOwnedFile,
  safeReadJson,
};
