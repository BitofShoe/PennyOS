function buildAtomicTempPath(pathModule, filePath = '', {
  nowMs = () => Date.now(),
  pid = process.pid,
  random = () => Math.random(),
} = {}) {
  if (!pathModule || typeof pathModule.dirname !== 'function' || typeof pathModule.basename !== 'function' || typeof pathModule.join !== 'function') {
    throw new TypeError('buildAtomicTempPath requires path helpers');
  }
  const dir = pathModule.dirname(filePath);
  const base = pathModule.basename(filePath);
  const stamp = Number(nowMs()).toString(36);
  const nonce = Math.floor(Number(random()) * 1e9).toString(36).padStart(6, '0');
  return pathModule.join(dir, `.${base}.${pid}.${stamp}.${nonce}.tmp`);
}

function waitSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function renameAtomicWithRetry(fs, source, target, { attempts = 25, delayMs = 8 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      fs.renameSync(source, target);
      return;
    } catch (error) {
      lastError = error;
      if (!['EACCES', 'EBUSY', 'EPERM'].includes(error?.code) || attempt === attempts - 1) throw error;
      waitSync(delayMs);
    }
  }
  throw lastError;
}

function writeJsonFileAtomicSync({
  fs,
  path,
  filePath = '',
  value = {},
} = {}) {
  if (!fs
    || typeof fs.mkdirSync !== 'function'
    || typeof fs.writeFileSync !== 'function'
    || typeof fs.renameSync !== 'function'
    || typeof fs.unlinkSync !== 'function') {
    throw new TypeError('writeJsonFileAtomicSync requires fs mkdir/write/rename/unlink helpers');
  }
  if (!path || typeof path.dirname !== 'function' || typeof path.basename !== 'function' || typeof path.join !== 'function') {
    throw new TypeError('writeJsonFileAtomicSync requires path helpers');
  }
  const target = String(filePath || '').trim();
  if (!target) throw new TypeError('writeJsonFileAtomicSync requires filePath');

  const dir = path.dirname(target);
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  const tempPath = buildAtomicTempPath(path, target);
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(tempPath, payload, 'utf8');
    renameAtomicWithRetry(fs, tempPath, target);
  } catch (error) {
    try {
      fs.unlinkSync(tempPath);
    } catch {}
    throw error;
  }
  return target;
}

module.exports = {
  buildAtomicTempPath,
  renameAtomicWithRetry,
  writeJsonFileAtomicSync,
};
