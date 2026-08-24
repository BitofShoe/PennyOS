'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function waitFor(url, options = {}, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, options);
      if (response.status < 500) return response;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3_000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

function hashTree(root) {
  if (!fs.existsSync(root)) return {};
  const result = {};
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile()) {
        result[path.relative(root, target).replaceAll('\\', '/')] = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
      }
    }
  };
  visit(root);
  return result;
}

function stableState({ sessions, memory, writes, data }) {
  return {
    sessions: {
      sessions: sessions.sessions,
      retention: sessions.retention,
      storeStatus: sessions.storeStatus,
    },
    memory: {
      source: memory.export.source,
      memory: { ...memory.export.memory, updatedAt: '<generated>' },
      boundaries: memory.export.boundaries,
    },
    writes: {
      pending: writes.pending,
      count: writes.count,
      directWritesEnabled: writes.directWritesEnabled,
    },
    data,
  };
}

test('production stateless consult preserves sessions, memory, archive, attachments, and workspace state', { timeout: 30_000 }, async (t) => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-stateless-consult-'));
  const providerPort = await freePort();
  const pennyPort = await freePort();
  const token = 'stateless-consult-product-token';
  const provider = spawn(process.execPath, [path.join(ROOT, 'scripts', 'penny-openai-compatible-mock-server.js'), '--port', String(providerPort), '--model-id', 'stateless-mock-model'], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let penny = null;
  const output = [];
  t.after(async () => {
    await stop(penny);
    await stop(provider);
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });
  await waitFor(`http://127.0.0.1:${providerPort}/health`);

  const dataDir = path.join(fixtureRoot, 'data');
  const configDir = path.join(fixtureRoot, 'config');
  penny = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(pennyPort),
      PENNY_HOST: '127.0.0.1',
      PENNY_ENV_FILE: path.join(fixtureRoot, 'empty.env'),
      PENNY_DATA_DIR: dataDir,
      PENNY_CONFIG_DIR: configDir,
      PENNY_LOG_DIR: path.join(fixtureRoot, 'logs'),
      PENNY_RUNTIME_STATE_DIR: path.join(fixtureRoot, 'runtime'),
      PENNY_API_TOKEN: token,
      PENNY_LAN_SHARE: '0',
      PENNY_LMSTUDIO_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LMSTUDIO_EMBED_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LMSTUDIO_NATIVE_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LOCAL_LLM_BACKEND: 'openai_compatible',
      PENNY_LOCAL_LLM_TRANSPORT: 'chat',
      PENNY_LMSTUDIO_CHAT_MODEL: 'stateless-mock-model',
      PENNY_LMSTUDIO_TOOL_MODEL: 'stateless-mock-model',
      PENNY_LMSTUDIO_EMBED_MODEL: '',
      PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
      PENNY_SKIP_LMSTUDIO_PREP: '1',
      PENNY_WEB_SEARCH_ENABLED: '0',
      PENNY_OPENCLAW_ENABLED: '0',
    },
  });
  penny.stdout.on('data', (chunk) => output.push(chunk.toString()));
  penny.stderr.on('data', (chunk) => output.push(chunk.toString()));

  const headers = { Authorization: `Bearer ${token}` };
  const status = await waitFor(`http://127.0.0.1:${pennyPort}/api/penny/status`, { headers });
  assert.equal(status.status, 200, output.join(''));

  const getJson = (route) => fetch(`http://127.0.0.1:${pennyPort}${route}`, { headers }).then((response) => response.json());
  const before = {
    sessions: await getJson('/api/penny/sessions?includeArchived=1&includeDeleted=1'),
    memory: await getJson('/api/penny/memory/export?sessionId=default'),
    writes: await getJson('/api/penny/workspace-writes'),
    data: hashTree(dataDir),
  };

  const response = await fetch(`http://127.0.0.1:${pennyPort}/api/penny/consult`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'default',
      messages: [{ role: 'user', content: 'Read-only canary: explain the color orange in one sentence.' }],
      stream: false,
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(String(body.text || '').trim());
  assert.equal(body.meta.persistence, 'none');
  assert.equal(body.meta.durableMemory, false);
  assert.equal(body.meta.toolPolicy, 'disabled');
  assert.deepEqual(body.meta.toolsUsed, []);

  const after = {
    sessions: await getJson('/api/penny/sessions?includeArchived=1&includeDeleted=1'),
    memory: await getJson('/api/penny/memory/export?sessionId=default'),
    writes: await getJson('/api/penny/workspace-writes'),
    data: hashTree(dataDir),
  };
  assert.deepEqual(stableState(after), stableState(before));

  const providerStats = await fetch(`http://127.0.0.1:${providerPort}/stats`).then((item) => item.json());
  assert.equal(providerStats.chat_requests, 1);
  assert.equal(providerStats.last_chat_model, 'stateless-mock-model');
});
