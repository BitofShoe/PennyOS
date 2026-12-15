const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function requestJson(port, method, requestPath, token, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? '' : JSON.stringify(body);
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: requestPath,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body == null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
      },
    }, (response) => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => resolve({ statusCode: response.statusCode, body: raw ? JSON.parse(raw) : null }));
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

async function startFreshServer(modulePath) {
  delete require.cache[modulePath];
  const serverModule = require('../server.js');
  const started = serverModule.startServer({ port: 0, host: '127.0.0.1', silent: true });
  await new Promise((resolve, reject) => {
    if (started.listening) return resolve();
    started.once('listening', resolve);
    started.once('error', reject);
  });
  return started;
}

test('desktop-created visible session resumes through another client after runtime restart', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-session-http-'));
  const token = 'session-http-token';
  const sessionFile = path.join(root, 'penny-sessions.json');
  const envKeys = ['PENNY_DATA_DIR', 'PENNY_SESSION_FILE', 'PENNY_MEMORY_FILE', 'PENNY_MEMORY_ARCHIVE_FILE', 'PENNY_MEMORY_EMBEDDINGS_FILE', 'PENNY_MEMORY_LEDGER_FILE', 'PENNY_MEMORY_BOOKS_FILE', 'PENNY_API_TOKEN', 'PENNY_SKIP_LMSTUDIO_PREP', 'PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY'];
  const original = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const modulePath = require.resolve('../server.js');
  let server = null;
  try {
    process.env.PENNY_DATA_DIR = root;
    process.env.PENNY_SESSION_FILE = sessionFile;
    process.env.PENNY_MEMORY_FILE = path.join(root, 'penny-memory.json');
    process.env.PENNY_MEMORY_ARCHIVE_FILE = path.join(root, 'penny-memory-archive.json');
    process.env.PENNY_MEMORY_EMBEDDINGS_FILE = path.join(root, 'penny-memory-embeddings.json');
    process.env.PENNY_MEMORY_LEDGER_FILE = path.join(root, 'penny-memory-ledger.json');
    process.env.PENNY_MEMORY_BOOKS_FILE = path.join(root, 'penny-memory-books.json');
    process.env.PENNY_API_TOKEN = token;
    process.env.PENNY_SKIP_LMSTUDIO_PREP = '1';
    process.env.PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY = '1';

    server = await startFreshServer(modulePath);
    let port = server.address().port;
    const created = await requestJson(port, 'POST', '/api/penny/sessions', token, { sessionId: 'desktop-to-cli', title: 'Desktop continuity' });
    assert.equal(created.statusCode, 201);
    const begun = await requestJson(port, 'POST', '/api/penny/sessions/desktop-to-cli/turns', token, {
      turnId: 'turn-cross-client',
      idempotencyKey: 'idem-cross-client',
      expectedRevision: 1,
      userMessage: { id: 'user-cross-client', role: 'user', content: 'Resume me elsewhere' },
    });
    const completed = await requestJson(port, 'POST', '/api/penny/sessions/desktop-to-cli/turns/turn-cross-client/complete', token, {
      expectedRevision: begun.body.session.revision,
      assistantMessage: { id: 'assistant-cross-client', role: 'assistant', content: 'Persisted Penny reply' },
    });
    assert.equal(completed.statusCode, 201);
    const origin = '/api/penny/sessions/desktop-to-cli';
    const later = await requestJson(port, 'POST', `${origin}/turns`, token, {
      turnId: 'turn-later',
      idempotencyKey: 'idem-later',
      expectedRevision: completed.body.session.revision,
      userMessage: { content: 'Later instruction' },
    });
    assert.equal(later.statusCode, 201);
    const sourceRevision = later.body.session.revision;
    const stale = await requestJson(port, 'POST', `${origin}/fork`, token, {
      turnId: 'turn-cross-client', expectedRevision: completed.body.session.revision,
    });
    assert.equal(stale.statusCode, 409);
    const unfinished = await requestJson(port, 'POST', `${origin}/fork`, token, {
      turnId: 'turn-later', expectedRevision: sourceRevision,
    });
    assert.equal(unfinished.statusCode, 409);
    const forked = await requestJson(port, 'POST', `${origin}/fork`, token, {
      turnId: 'turn-cross-client', expectedRevision: sourceRevision, title: 'Alternative take',
    });
    assert.equal(forked.statusCode, 201);
    const forkPath = `/api/penny/sessions/${forked.body.session.id}`;
    await new Promise((resolve) => server.close(resolve));
    server = null;

    server = await startFreshServer(modulePath);
    port = server.address().port;
    const resumed = await requestJson(port, 'GET', '/api/penny/sessions/desktop-to-cli', token);
    assert.equal(resumed.statusCode, 200);
    assert.deepEqual(resumed.body.session.messages.map(({ role, content }) => [role, content]), [
      ['user', 'Resume me elsewhere'],
      ['assistant', 'Persisted Penny reply'],
      ['user', 'Later instruction'],
    ]);
    assert.equal(resumed.body.session.revision, sourceRevision);
    const reopenedFork = await requestJson(port, 'GET', forkPath, token);
    assert.equal(reopenedFork.statusCode, 200);
    assert.deepEqual(reopenedFork.body.session.messages, resumed.body.session.messages.slice(0, 2));
    assert.equal(reopenedFork.body.session.title, 'Alternative take');
    assert.deepEqual(reopenedFork.body.session.forkedFrom, { sessionId: 'desktop-to-cli', turnId: 'turn-cross-client' });
    const continued = await requestJson(port, 'POST', `${forkPath}/turns`, token, {
      turnId: 'turn-on-fork',
      idempotencyKey: 'idem-cross-client',
      expectedRevision: reopenedFork.body.session.revision,
      userMessage: { content: 'Continue this fork' },
    });
    assert.equal(continued.statusCode, 201);
    assert.equal(continued.body.session.messages.at(-1).content, 'Continue this fork');
    const memoryFile = process.env.PENNY_MEMORY_FILE;
    if (fs.existsSync(memoryFile)) assert.doesNotMatch(fs.readFileSync(memoryFile, 'utf8'), /Resume me elsewhere|Persisted Penny reply/);
  } finally {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    delete require.cache[modulePath];
    for (const [key, value] of Object.entries(original)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
