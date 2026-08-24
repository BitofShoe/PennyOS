const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MODEL_ID = 'penny-native-cli-fixture';

function run(executable, args, { env, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(executable, args, {
      cwd: ROOT,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(executable)} timed out after ${timeout}ms`));
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, payload) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(`${JSON.stringify(payload)}\n`);
}

async function startModelFixture() {
  const stats = { chatRequests: 0, streamingRequests: 0, chatBodies: [] };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      sendJson(res, { object: 'list', data: [{ id: MODEL_ID, object: 'model', owned_by: 'fixture' }] });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
      sendJson(res, { object: 'list', model: MODEL_ID, data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = JSON.parse((await readBody(req)) || '{}');
      stats.chatRequests += 1;
      stats.chatBodies.push(body);
      const reply = `Native CLI reply ${stats.chatRequests}.`;
      if (body.stream === true) {
        stats.streamingRequests += 1;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'close',
        });
        for (const content of ['Native CLI ', `reply ${stats.chatRequests}.`]) {
          res.write(`data: ${JSON.stringify({ id: 'chatcmpl-cli-fixture', object: 'chat.completion.chunk', model: body.model || MODEL_ID, choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-cli-fixture', object: 'chat.completion.chunk', model: body.model || MODEL_ID, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      sendJson(res, {
        id: 'chatcmpl-cli-fixture',
        object: 'chat.completion',
        created: 0,
        model: body.model || MODEL_ID,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: reply } }],
        usage: { prompt_tokens: 1, completion_tokens: 4, total_tokens: 5 },
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Unhandled model fixture route: ${req.method} ${url.pathname}` }));
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    stats,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function nativeCliPath() {
  if (process.env.PENNY_NATIVE_CLI_EXE) return path.resolve(process.env.PENNY_NATIVE_CLI_EXE);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const entries = fs.readdirSync(path.join(ROOT, 'src-tauri', 'binaries'))
    .filter((name) => name.startsWith('penny-') && name.endsWith(suffix) && !name.startsWith('penny-node-'));
  assert.equal(entries.length, 1, `Expected one staged Penny CLI binary, found: ${entries.join(', ')}`);
  return path.join(ROOT, 'src-tauri', 'binaries', entries[0]);
}

test('native penny.exe owns sessions, rotates stale credentials, and streams deterministic JSONL', { timeout: 180_000 }, async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-native-cli-e2e-'));
  const model = await startModelFixture();
  const runtimePort = await freePort();
  const executable = nativeCliPath();
  const credentialPath = path.join(tempRoot, 'config', 'penny-cli-credential.json');
  const sessionPath = path.join(tempRoot, 'data', 'penny-sessions.json');
  const clientCredentialsPath = path.join(tempRoot, 'config', 'penny-client-credentials.json');
  const pendingWritesPath = path.join(tempRoot, 'data', 'penny-pending-workspace-writes.json');
  const writeTargetRelative = `output/penny-native-cli-write-fixture-${process.pid}.txt`;
  const writeTarget = path.join(ROOT, ...writeTargetRelative.split('/'));
  const stagedText = 'NATIVE_CLI_EXPLICIT_APPROVAL_OK\n';
  const now = Date.now();
  const textAttachment = path.join(tempRoot, 'turn-note.md');
  const imageAttachment = path.join(tempRoot, 'pixel.png');
  fs.writeFileSync(textAttachment, '# Current-turn fixture\nATTACHMENT_SENTINEL_7b4f\n', 'utf8');
  fs.writeFileSync(imageAttachment, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  fs.mkdirSync(path.dirname(pendingWritesPath), { recursive: true });
  fs.writeFileSync(pendingWritesPath, `${JSON.stringify({
    schema: 'penny-pending-workspace-writes.v1',
    updatedAt: new Date(now).toISOString(),
    pending: [{
      id: 'native-cli-explicit-approval',
      path: writeTargetRelative,
      operation: 'write_project_file',
      action: 'created',
      before: '',
      after: stagedText,
      baseHash: crypto.createHash('sha256').update('').digest('hex'),
      nextHash: crypto.createHash('sha256').update(stagedText).digest('hex'),
      bytes: Buffer.byteLength(stagedText),
      lines: 2,
      createdAt: now,
      expiresAt: now + 300_000,
      patch: `--- a/${writeTargetRelative}\n+++ b/${writeTargetRelative}\n+${stagedText.trim()}\n`,
      summary: `write_project_file pending approval for ${writeTargetRelative}`,
      metadata: { source: 'native-cli-e2e' },
    }],
  }, null, 2)}\n`, 'utf8');
  const env = {
    ...process.env,
    PENNY_CLI_NODE: process.execPath,
    PENNY_CLI_RUNTIME_ROOT: ROOT,
    PENNY_CLI_CREDENTIAL_FILE: credentialPath,
    PENNY_RUNTIME_STATE_DIR: path.join(tempRoot, 'runtime'),
    PENNY_CONFIG_DIR: path.join(tempRoot, 'config'),
    PENNY_DATA_DIR: path.join(tempRoot, 'data'),
    PENNY_CLIENT_CREDENTIALS_FILE: clientCredentialsPath,
    PENNY_PENDING_WORKSPACE_WRITES_FILE: pendingWritesPath,
    PENNY_TAURI_PORT: String(runtimePort),
    PENNY_LMSTUDIO_BASE: model.baseUrl,
    PENNY_LMSTUDIO_NATIVE_BASE: model.baseUrl.replace(/\/v1$/, '/api/v1'),
    PENNY_LMSTUDIO_CHAT_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_TOOL_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_EMBED_MODEL: MODEL_ID,
    PENNY_LOCAL_LLM_TRANSPORT: 'chat',
    PENNY_SKIP_LMSTUDIO_PREP: '1',
    PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
  };
  try {
    const pathStatus = await run(executable, ['path', 'status', '--json'], { env });
    assert.equal(pathStatus.code, 0, pathStatus.stderr || pathStatus.stdout);
    const pathResult = JSON.parse(pathStatus.stdout.trim());
    assert.equal(pathResult.schema, 'penny.cli-path.v1');
    assert.equal(pathResult.action, 'status');
    assert.equal(pathResult.changed, false, 'PATH status must be read-only');
    assert.equal(pathResult.scope, 'current-user');

    const invalidPath = await run(executable, ['path', 'surprise', '--json'], { env });
    assert.equal(invalidPath.code, 2);
    assert.equal(JSON.parse(invalidPath.stdout.trim()).code, 'invalid_input');

    const absentDoctor = await run(executable, ['doctor', '--json'], { env });
    assert.equal(absentDoctor.code, 0, absentDoctor.stderr || absentDoctor.stdout);
    const absentDiagnostics = JSON.parse(absentDoctor.stdout.trim());
    assert.equal(absentDiagnostics.schema, 'penny.cli.doctor.v1');
    assert.equal(absentDiagnostics.diagnosticOnly, true);
    assert.equal(absentDiagnostics.fixesApplied, false);
    assert.equal(absentDiagnostics.checks.find((check) => check.name === 'runtime-state').ok, false);

    const first = await run(executable, ['ask', 'First native turn', '--attach', textAttachment, '--attach', imageAttachment, '--new-session', '--json', '--timeout-ms', '60000'], { env });
    assert.equal(first.code, 0, first.stderr || first.stdout);
    const firstResult = JSON.parse(first.stdout.trim());
    assert.equal(firstResult.schema, 'penny.cli.ask-result.v1');
    assert.equal(firstResult.ok, true);
    assert.match(firstResult.result.text, /Native CLI reply 1/);
    assert.match(firstResult.sessionId, /^cli_/);
    const firstModelBody = JSON.stringify(model.stats.chatBodies[0]);
    assert.match(firstModelBody, /ATTACHMENT_SENTINEL_7b4f/, 'bounded text attachment must reach the current model turn');
    assert.match(firstModelBody, /data:image\/png;base64,/, 'bounded image attachment must reach the current model turn');

    const storedCredential = fs.readFileSync(credentialPath, 'utf8');
    assert.match(storedCredential, /windows-dpapi-current-user/);
    assert.doesNotMatch(storedCredential, /penny_client_/i);
    assert.match(storedCredential, /ciphertext_hex/);

    const listedWrites = await run(executable, ['writes', 'list', '--json'], { env });
    assert.equal(listedWrites.code, 0, listedWrites.stderr || listedWrites.stdout);
    assert.equal(JSON.parse(listedWrites.stdout.trim()).pending[0].id, 'native-cli-explicit-approval');
    const shownWrite = await run(executable, ['writes', 'show', 'native-cli-explicit-approval', '--json'], { env });
    assert.equal(shownWrite.code, 0, shownWrite.stderr || shownWrite.stdout);
    assert.match(JSON.parse(shownWrite.stdout.trim()).write.patch, /NATIVE_CLI_EXPLICIT_APPROVAL_OK/);
    const approvedWrite = await run(executable, ['writes', 'approve', 'native-cli-explicit-approval', '--json'], { env });
    assert.equal(approvedWrite.code, 0, approvedWrite.stderr || approvedWrite.stdout);
    const approvalReceipt = JSON.parse(approvedWrite.stdout.trim());
    assert.equal(approvalReceipt.decision, 'approve');
    assert.equal(approvalReceipt.authorization.oneTime, true);
    assert.equal(approvalReceipt.authorization.revoked, true);
    assert.equal(fs.readFileSync(writeTarget, 'utf8'), stagedText);
    const clientState = JSON.parse(fs.readFileSync(clientCredentialsPath, 'utf8'));
    const actionClient = Object.values(clientState.clients).find((client) => client.id === approvalReceipt.authorization.clientId);
    assert.deepEqual(actionClient.scopes, ['workspace-approve']);
    assert.ok(actionClient.revokedAt, 'one-time approval credential must be durably revoked after the decision');

    const externalRotation = await run(process.execPath, ['scripts/penny-runtime-host.js', 'bootstrap-client', '--json'], { env });
    assert.equal(externalRotation.code, 0, externalRotation.stderr || externalRotation.stdout);

    const resumed = await run(executable, ['ask', 'Resume after credential rotation', '--json', '--timeout-ms', '60000'], { env });
    assert.equal(resumed.code, 0, resumed.stderr || resumed.stdout);
    const resumedResult = JSON.parse(resumed.stdout.trim());
    assert.equal(resumedResult.sessionId, firstResult.sessionId, 'second process should resume the newest server-owned session');
    assert.match(resumedResult.result.text, /Native CLI reply 2/);

    const streamed = await run(executable, ['ask', 'Stream this turn', '--json-stream', '--timeout-ms', '60000'], { env });
    assert.equal(streamed.code, 0, streamed.stderr || streamed.stdout);
    assert.doesNotMatch(streamed.stdout, /\x1b\[/, 'redirected JSONL must not contain ANSI controls');
    const events = streamed.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.ok(events.length >= 2);
    assert.ok(events.every((event) => event.schema === 'penny.cli.event.v1'));
    const firstDelta = events.findIndex((event) => event.event === 'message.delta');
    const done = events.findIndex((event) => event.event === 'done');
    assert.ok(firstDelta >= 0, 'stream must expose at least one message.delta event');
    assert.ok(done > firstDelta, 'done must follow message deltas');

    const beforeRestart = await run(executable, ['runtime', 'status', '--json'], { env });
    assert.equal(beforeRestart.code, 0, beforeRestart.stderr || beforeRestart.stdout);
    const firstBootId = JSON.parse(beforeRestart.stdout.trim()).manifest.bootId;
    const restarted = await run(executable, ['runtime', 'restart', '--json'], { env });
    assert.equal(restarted.code, 0, restarted.stderr || restarted.stdout);
    const restartResult = JSON.parse(restarted.stdout.trim());
    assert.equal(restartResult.schema, 'penny.runtime.restart.v1');
    assert.notEqual(restartResult.started.manifest.bootId, firstBootId);

    const readyDoctor = await run(executable, ['doctor', '--json'], { env });
    assert.equal(readyDoctor.code, 0, readyDoctor.stderr || readyDoctor.stdout);
    const readyDiagnostics = JSON.parse(readyDoctor.stdout.trim());
    assert.equal(readyDiagnostics.diagnosticOnly, true);
    assert.equal(readyDiagnostics.fixesApplied, false);
    assert.equal(readyDiagnostics.checks.find((check) => check.name === 'runtime-state').ok, true);
    assert.equal(readyDiagnostics.checks.find((check) => check.name === 'protocol').actual, 'penny.client.v1');

    const sessionStore = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    const persisted = sessionStore.sessions[firstResult.sessionId];
    assert.ok(persisted, 'server-owned session must persist across CLI processes');
    assert.equal(persisted.messages.filter((message) => message.role === 'user').length, 3);
    assert.equal(persisted.messages.filter((message) => message.role === 'assistant').length, 3);
    const firstUserMessage = persisted.messages.find((message) => message.role === 'user');
    assert.deepEqual(firstUserMessage.attachment, { imageCount: 1, hadTextFile: true, fileName: 'turn-note.md' });
    assert.doesNotMatch(JSON.stringify(sessionStore), /ATTACHMENT_SENTINEL_7b4f|data:image\/png;base64,/, 'session persistence must retain attachment metadata, never raw bytes');
    assert.equal(model.stats.chatRequests, 3);
    assert.equal(model.stats.streamingRequests, 1);

    const listed = await run(executable, ['sessions', 'list', '--json'], { env });
    assert.equal(listed.code, 0, listed.stderr || listed.stdout);
    const listedResult = JSON.parse(listed.stdout.trim());
    assert.equal(listedResult.result.retention.maxSessions, 100);
    assert.equal(listedResult.result.retention.maxMessagesPerSession, 200);
    assert.equal(listedResult.result.sessions[0].id, firstResult.sessionId);

    const renamed = await run(executable, ['sessions', 'rename', firstResult.sessionId, 'Native', 'acceptance', '--json'], { env });
    assert.equal(renamed.code, 0, renamed.stderr || renamed.stdout);
    assert.equal(JSON.parse(renamed.stdout.trim()).result.session.title, 'Native acceptance');

    const exported = await run(executable, ['sessions', 'export', firstResult.sessionId, '--json'], { env });
    assert.equal(exported.code, 0, exported.stderr || exported.stdout);
    const exportResult = JSON.parse(exported.stdout.trim()).result.export;
    assert.equal(exportResult.memoryIncluded, false);
    assert.equal(exportResult.archiveIncluded, false);
    assert.equal(exportResult.boundaries.rawAttachments, 'never-retained');
    assert.equal(exportResult.retention.maxMessagesPerSession, 200);

    const refusedPurge = await run(executable, ['sessions', 'purge', firstResult.sessionId, '--json'], { env });
    assert.equal(refusedPurge.code, 2);
    assert.match(JSON.parse(refusedPurge.stdout.trim()).message, /visible transcript only/);

    const purged = await run(executable, ['sessions', 'purge', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(purged.code, 0, purged.stderr || purged.stdout);
    const purgeResult = JSON.parse(purged.stdout.trim()).result;
    assert.equal(purgeResult.removedMessages, 6);
    assert.deepEqual(purgeResult.boundaries, { canonicalMemoryDeleted: false, archiveDeleted: false, rawAttachmentsDeleted: false });
  } finally {
    const stopped = await run(executable, ['runtime', 'stop', '--force', '--json'], { env, timeout: 30_000 }).catch(() => null);
    if (stopped) assert.equal(stopped.code, 0, stopped.stderr || stopped.stdout);
    await model.close();
    fs.rmSync(writeTarget, { force: true });
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
