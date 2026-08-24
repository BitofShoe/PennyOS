const assert = require('node:assert/strict');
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

async function waitFor(url, options = {}, timeoutMs = 8000) {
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
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

test('production server wires the opt-in facade to one disposable canonical Penny runtime', { timeout: 30000 }, async (t) => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-openai-product-'));
  const providerPort = await freePort();
  const pennyPort = await freePort();
  const token = 'phase9-product-route-token';
  const provider = spawn(process.execPath, [path.join(ROOT, 'scripts', 'penny-openai-compatible-mock-server.js'), '--port', String(providerPort), '--model-id', 'phase9-mock-model'], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const providerOutput = [];
  provider.stdout.on('data', (chunk) => providerOutput.push(chunk.toString()));
  provider.stderr.on('data', (chunk) => providerOutput.push(chunk.toString()));
  let penny = null;
  t.after(async () => {
    await stop(penny);
    await stop(provider);
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });
  await waitFor(`http://127.0.0.1:${providerPort}/health`);

  penny = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(pennyPort),
      PENNY_HOST: '127.0.0.1',
      PENNY_ENV_FILE: path.join(fixtureRoot, 'empty.env'),
      PENNY_DATA_DIR: path.join(fixtureRoot, 'data'),
      PENNY_CONFIG_DIR: path.join(fixtureRoot, 'config'),
      PENNY_RUNTIME_STATE_DIR: path.join(fixtureRoot, 'runtime'),
      PENNY_API_TOKEN: token,
      PENNY_OPENAI_FACADE: '1',
      PENNY_LAN_SHARE: '0',
      PENNY_LMSTUDIO_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LMSTUDIO_EMBED_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LMSTUDIO_NATIVE_BASE: `http://127.0.0.1:${providerPort}/v1`,
      PENNY_LOCAL_LLM_BACKEND: 'openai_compatible',
      PENNY_LOCAL_LLM_TRANSPORT: 'chat',
      PENNY_LMSTUDIO_CHAT_MODEL: 'phase9-mock-model',
      PENNY_LMSTUDIO_TOOL_MODEL: 'phase9-mock-model',
      PENNY_LMSTUDIO_EMBED_MODEL: '',
      PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
      PENNY_SKIP_LMSTUDIO_PREP: '1',
      PENNY_WEB_SEARCH_ENABLED: '0',
      PENNY_OPENCLAW_ENABLED: '0',
    },
  });
  const pennyOutput = [];
  penny.stdout.on('data', (chunk) => pennyOutput.push(chunk.toString()));
  penny.stderr.on('data', (chunk) => pennyOutput.push(chunk.toString()));

  const headers = { Authorization: `Bearer ${token}` };
  const models = await waitFor(`http://127.0.0.1:${pennyPort}/v1/models`, { headers });
  assert.equal(models.status, 200, pennyOutput.join(''));
  assert.deepEqual((await models.json()).data.map((item) => item.id), ['penny-agent']);

  const pennyCapabilities = await fetch(`http://127.0.0.1:${pennyPort}/api/penny/capabilities`, { headers }).then((response) => response.json());
  assert.equal(pennyCapabilities.features.openAiCompatibility.state, 'available');
  assert.equal(pennyCapabilities.features.openAiCompatibility.defaultEnabled, false);

  const completion = await fetch(`http://127.0.0.1:${pennyPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'penny-agent', messages: [{ role: 'user', content: 'Production facade fixture.' }] }),
  });
  const completionBody = await completion.json();
  assert.equal(completion.status, 200, JSON.stringify(completionBody));
  assert.equal(completionBody.object, 'chat.completion');
  assert.equal(completionBody.model, 'penny-agent');
  assert.ok(String(completionBody.choices[0].message.content || '').trim());
  const sessionId = completion.headers.get('x-penny-session-id');

  const sessionResponse = await fetch(`http://127.0.0.1:${pennyPort}/api/penny/sessions/${sessionId}`, { headers });
  const session = (await sessionResponse.json()).session;
  assert.equal(session.source, 'openai-facade');
  assert.equal(session.messages.length, 2);

  const providerStats = await fetch(`http://127.0.0.1:${providerPort}/stats`).then((response) => response.json());
  assert.ok(providerStats.chat_requests >= 1);
  assert.equal(providerStats.last_chat_model, 'phase9-mock-model');
  assert.match(pennyOutput.join(''), /"schema":"penny\.openai-facade\.receipt\.v1"/);
  assert.doesNotMatch(pennyOutput.join(''), /Production facade fixture/);
});
