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

function run(executable, args, { env, timeout = 120_000, input = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(executable, args, {
      cwd: ROOT,
      env,
      windowsHide: true,
      stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(executable)} timed out after ${timeout}ms`));
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    if (input != null) child.stdin.end(input);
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
  const stats = { chatRequests: 0, streamingRequests: 0, chatBodies: [], voiceRequests: 0, requests: [] };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    stats.requests.push(`${req.method} ${url.pathname}`);
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      sendJson(res, { object: 'list', data: [{ id: MODEL_ID, object: 'model', owned_by: 'fixture' }] });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/search') {
      const origin = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><body><table><tr><td><a href="${origin}/article">Penny deterministic web fixture</a><br>Source receipt canary from the local non-paid web path.</td></tr></table></body></html>`);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/article') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Penny deterministic source</title></head><body><main>WEB_SOURCE_RECEIPT_CANARY_42. This page proves direct source reading.</main></body></html>');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
      sendJson(res, { object: 'list', model: MODEL_ID, data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/audio/speech') {
      stats.voiceRequests += 1;
      await readBody(req);
      const wav = Buffer.from('524946462400000057415645666d74201000000001000100401f0000803e0000020010006461746100000000', 'hex');
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length });
      res.end(wav);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = JSON.parse((await readBody(req)) || '{}');
      stats.chatRequests += 1;
      stats.chatBodies.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const latestUserMessage = messages.filter((message) => message && message.role === 'user').at(-1);
      const isWebReceiptTurn = String(latestUserMessage?.content || '').includes('Penny receipt canary');
      const isWebReadTurn = String(latestUserMessage?.content || '').includes('Read this web source:');
      if (isWebReadTurn && body.stream !== true) {
        const toolMessages = messages.filter((message) => message && message.role === 'tool');
        const articleUrl = `http://127.0.0.1:${server.address().port}/article`;
        if (toolMessages.length === 0) {
          sendJson(res, {
            id: 'chatcmpl-cli-direct-read', object: 'chat.completion', created: 0, model: body.model || MODEL_ID,
            choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'call-cli-direct-read', type: 'function', function: { name: 'read_web_page', arguments: JSON.stringify({ url: articleUrl }) } }] } }],
          });
          return;
        }
        sendJson(res, {
          id: 'chatcmpl-cli-direct-read-done', object: 'chat.completion', created: 0, model: body.model || MODEL_ID,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: `WEB_SOURCE_RECEIPT_CANARY_42 read from ${articleUrl}` } }],
        });
        return;
      }
      if (isWebReceiptTurn && body.stream !== true) {
        const toolMessages = messages.filter((message) => message && message.role === 'tool');
        if (toolMessages.length === 0) {
          sendJson(res, {
            id: 'chatcmpl-cli-web-search', object: 'chat.completion', created: 0, model: body.model || MODEL_ID,
            choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'call-cli-web-search', type: 'function', function: { name: 'search_web', arguments: JSON.stringify({ query: 'Penny receipt canary', limit: 3 }) } }] } }],
          });
          return;
        }
        if (toolMessages.length === 1) {
          const articleUrl = `http://127.0.0.1:${server.address().port}/article`;
          sendJson(res, {
            id: 'chatcmpl-cli-web-read', object: 'chat.completion', created: 0, model: body.model || MODEL_ID,
            choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'call-cli-web-read', type: 'function', function: { name: 'read_web_page', arguments: JSON.stringify({ url: articleUrl }) } }] } }],
          });
          return;
        }
        const articleUrl = `http://127.0.0.1:${server.address().port}/article`;
        sendJson(res, {
          id: 'chatcmpl-cli-web-done', object: 'chat.completion', created: 0, model: body.model || MODEL_ID,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: `Penny deterministic web fixture: WEB_SOURCE_RECEIPT_CANARY_42 (${articleUrl})` } }],
        });
        return;
      }
      const reply = `Native CLI reply ${stats.chatRequests}.`;
      if (body.stream === true) {
        stats.streamingRequests += 1;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'close',
        });
        const streamChunks = isWebReadTurn
          ? ['WEB_SOURCE_RECEIPT_CANARY_42 read from ', `http://127.0.0.1:${server.address().port}/article`]
          : ['Native CLI ', `reply ${stats.chatRequests}.`];
        for (const content of streamChunks) {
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
  const envFile = path.join(tempRoot, 'config', '.env');
  const voiceOutput = path.join(tempRoot, 'voice', 'reply.wav');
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
    PENNY_ENV_FILE: envFile,
    PENNY_TAURI_PORT: String(runtimePort),
    PENNY_LMSTUDIO_BASE: model.baseUrl,
    PENNY_LMSTUDIO_NATIVE_BASE: model.baseUrl.replace(/\/v1$/, '/api/v1'),
    PENNY_LMSTUDIO_CHAT_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_TOOL_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_EMBED_MODEL: MODEL_ID,
    PENNY_LOCAL_LLM_TRANSPORT: 'chat',
    PENNY_SPEACHES_BASE_URL: model.baseUrl.replace(/\/v1$/, ''),
    PENNY_SPEACHES_MODEL: MODEL_ID,
    PENNY_SPEACHES_VOICE: 'fixture-voice',
    PENNY_WEB_SEARCH_ENABLED: '1',
    PENNY_WEB_ANSWER_MODE: 'direct',
    PENNY_WEB_ALLOW_PRIVATE_NET: '1',
    PENNY_WEB_SEARCH_URL_TEMPLATE: `${model.baseUrl.replace(/\/v1$/, '')}/search?q={query}`,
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

    const bundlePreview = await run(executable, ['doctor', 'bundle', '--json'], { env });
    assert.equal(bundlePreview.code, 0, bundlePreview.stderr || bundlePreview.stdout);
    const previewResult = JSON.parse(bundlePreview.stdout.trim());
    assert.equal(previewResult.schema, 'penny.cli.doctor-bundle.v1');
    assert.equal(previewResult.preview, true);
    assert.equal(previewResult.wouldInclude.privacy.contentIncluded, false);
    assert.equal(previewResult.wouldInclude.privacy.pathsIncluded, false);
    assert.equal(previewResult.wouldInclude.privacy.secretsIncluded, false);
    assert.equal(JSON.stringify(previewResult).includes('ATTACHMENT_SENTINEL_7b4f'), false);

    const supportBundlePath = path.join(tempRoot, 'exports', 'penny-support.json');
    const bundleWrite = await run(executable, ['doctor', 'bundle', '--out', supportBundlePath, '--json'], { env });
    assert.equal(bundleWrite.code, 0, bundleWrite.stderr || bundleWrite.stdout);
    const supportBundleText = fs.readFileSync(supportBundlePath, 'utf8');
    const supportBundle = JSON.parse(supportBundleText);
    assert.equal(supportBundle.schema, 'penny.support-bundle.v1');
    assert.equal(supportBundle.privacy.redacted, true);
    assert.equal(supportBundleText.includes(tempRoot), false);
    assert.equal(supportBundleText.toLowerCase().includes(String(process.env.USERNAME || '').toLowerCase()), String(process.env.USERNAME || '').length === 0);
    const bundleOverwriteRefused = await run(executable, ['doctor', 'bundle', '--out', supportBundlePath, '--json'], { env });
    assert.equal(bundleOverwriteRefused.code, 4);
    const bundleOverwrite = await run(executable, ['doctor', 'bundle', '--out', supportBundlePath, '--force', '--json'], { env });
    assert.equal(bundleOverwrite.code, 0, bundleOverwrite.stderr || bundleOverwrite.stdout);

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

    const acpHandshake = await run(executable, ['acp'], {
      env,
      input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } })}\n`,
    });
    assert.equal(acpHandshake.code, 0, acpHandshake.stderr || acpHandshake.stdout);
    const acpHandshakeResult = JSON.parse(acpHandshake.stdout.trim());
    assert.equal(acpHandshakeResult.result.protocolVersion, 1);
    assert.equal(acpHandshakeResult.result.agentInfo.name, 'pennyos');
    assert.equal(acpHandshakeResult.result.agentCapabilities.loadSession, true);
    const credentialsAfterAcp = JSON.parse(fs.readFileSync(clientCredentialsPath, 'utf8'));
    const acpClients = Object.values(credentialsAfterAcp.clients).filter((client) => client.id.startsWith('penny-acp_'));
    assert.equal(acpClients.length, 1);
    assert.deepEqual(acpClients[0].scopes, ['chat', 'workspace-request']);
    assert.ok(acpClients[0].revokedAt, 'native ACP base credential must be revoked after stdio closes');

    const mcpConfig = await run(executable, ['mcp-config', 'claude', 'read-only'], { env });
    assert.equal(mcpConfig.code, 0, mcpConfig.stderr || mcpConfig.stdout);
    const mcpConfigResult = JSON.parse(mcpConfig.stdout.trim());
    assert.equal(path.resolve(mcpConfigResult.mcpServers.pennyos.command), path.resolve(executable));
    assert.deepEqual(mcpConfigResult.mcpServers.pennyos.args, ['mcp', 'read-only']);
    assert.doesNotMatch(mcpConfig.stdout, /penny-mcp-server|\.js/i, 'host setup must launch the current native executable, not adapter source');

    const dshConfig = await run(executable, ['mcp-config', 'dsh', 'read-only'], { env });
    assert.equal(dshConfig.code, 0, dshConfig.stderr || dshConfig.stdout);
    const dshConfigResult = JSON.parse(dshConfig.stdout.trim());
    assert.equal(dshConfigResult.length, 1);
    assert.equal(dshConfigResult[0].insert.length, 1);
    const dshEntry = dshConfigResult[0].insert[0];
    assert.equal(dshEntry.name, '@deepseek-ai/dsh-mcp-client');
    assert.equal(dshEntry.config.transport, 'stdio');
    assert.equal(dshEntry.config.serverName, 'pennyos');
    assert.equal(path.resolve(dshEntry.config.command), path.resolve(executable));
    assert.deepEqual(dshEntry.config.args, ['mcp', 'read-only']);
    assert.equal(dshEntry.config.failOnStartupError, true);
    assert.doesNotMatch(dshConfig.stdout, /penny-mcp-server|\.js/i, 'DSH setup must launch the current native executable, not adapter source');

    const refusedDshMutation = await run(executable, ['mcp-config', 'dsh', 'memory'], { env });
    assert.equal(refusedDshMutation.code, 7);
    assert.match(refusedDshMutation.stderr, /read-only.*approval flow/i);

    const mcpInput = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'native-cli-fixture', version: '1.0.0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    ].map((message) => JSON.stringify(message)).join('\n') + '\n';
    const mcpHandshake = await run(executable, ['mcp'], { env, input: mcpInput });
    assert.equal(mcpHandshake.code, 0, mcpHandshake.stderr || mcpHandshake.stdout);
    const mcpMessages = mcpHandshake.stdout.trim().split(/\r?\n/).map(JSON.parse);
    const mcpInitialize = mcpMessages.find((message) => message.id === 1);
    const mcpTools = mcpMessages.find((message) => message.id === 2);
    assert.equal(mcpInitialize.result.serverInfo.name, 'pennyos');
    assert.deepEqual(mcpTools.result.tools.map((tool) => tool.name).sort(), ['penny_ask', 'penny_memory_export', 'penny_memory_inspect', 'penny_sessions_list', 'penny_status', 'penny_writes_list']);
    assert.ok(mcpTools.result.tools.every((tool) => tool.annotations.readOnlyHint === true));
    const credentialsAfterMcp = JSON.parse(fs.readFileSync(clientCredentialsPath, 'utf8'));
    const mcpClients = Object.values(credentialsAfterMcp.clients).filter((client) => client.id.startsWith('penny-mcp_'));
    assert.equal(mcpClients.length, 1);
    assert.deepEqual(mcpClients[0].scopes, ['status', 'memory-read', 'chat', 'workspace-request']);
    assert.ok(mcpClients[0].revokedAt, 'native MCP base credential must be revoked after stdio closes');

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

    const memoryInspect = await run(executable, ['memory', 'inspect', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(memoryInspect.code, 0, memoryInspect.stderr || memoryInspect.stdout);
    assert.equal(JSON.parse(memoryInspect.stdout.trim()).schema, 'penny.cli.memory-result.v1');
    const memoryAddRefused = await run(executable, ['memory', 'add', 'Remember', 'the', 'violet', 'canary', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(memoryAddRefused.code, 4);
    assert.equal(JSON.parse(memoryAddRefused.stdout.trim()).code, 'approval_required');
    const memoryAdded = await run(executable, ['memory', 'add', 'Remember', 'the', 'violet', 'canary', '--session', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(memoryAdded.code, 0, memoryAdded.stderr || memoryAdded.stdout);
    const memoryAddResult = JSON.parse(memoryAdded.stdout.trim());
    assert.equal(memoryAddResult.authorization.scopes[0], 'memory-write');
    assert.equal(memoryAddResult.authorization.revoked, true);
    const memoryExport = await run(executable, ['memory', 'export', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(memoryExport.code, 0, memoryExport.stderr || memoryExport.stdout);
    assert.match(memoryExport.stdout, /violet canary/);
    const memoryRemoved = await run(executable, ['memory', 'remove', '1', '--session', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(memoryRemoved.code, 0, memoryRemoved.stderr || memoryRemoved.stdout);
    assert.equal(JSON.parse(memoryRemoved.stdout.trim()).authorization.revoked, true);
    const memoryAddedForPurge = await run(executable, ['memory', 'add', 'Purge-boundary', 'canary', '--session', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(memoryAddedForPurge.code, 0, memoryAddedForPurge.stderr || memoryAddedForPurge.stdout);
    const memoryPurgeRefused = await run(executable, ['memory', 'purge', 'explicit', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(memoryPurgeRefused.code, 4);
    assert.equal(JSON.parse(memoryPurgeRefused.stdout.trim()).code, 'approval_required');
    const memoryPurged = await run(executable, ['memory', 'purge', 'explicit', '--session', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(memoryPurged.code, 0, memoryPurged.stderr || memoryPurged.stdout);
    assert.equal(JSON.parse(memoryPurged.stdout.trim()).authorization.revoked, true);
    const memoryAfterPurge = await run(executable, ['memory', 'export', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(memoryAfterPurge.code, 0, memoryAfterPurge.stderr || memoryAfterPurge.stdout);
    assert.doesNotMatch(memoryAfterPurge.stdout, /Purge-boundary canary/);

    const webStatus = await run(executable, ['web', 'status', '--json'], { env });
    assert.equal(webStatus.code, 0, webStatus.stderr || webStatus.stdout);
    const webSearch = await run(executable, ['web', 'search', 'Penny', 'receipt', 'canary', '--session', firstResult.sessionId, '--json'], { env });
    assert.equal(webSearch.code, 0, webSearch.stderr || webSearch.stdout);
    const webSearchResult = JSON.parse(webSearch.stdout.trim());
    assert.equal(webSearchResult.schema, 'penny.cli.ask-result.v1');
    assert.match(webSearch.stdout, /Penny deterministic source/);
    assert.match(webSearch.stdout, /WEB_SOURCE_RECEIPT_CANARY_42/);
    assert.match(webSearch.stdout, /search_web/);
    assert.match(webSearch.stdout, /read_web_page/);
    assert.match(webSearch.stdout, /http:\/\/127\.0\.0\.1:\d+\/article/);
    const articleUrl = `${model.baseUrl.replace(/\/v1$/, '')}/article`;
    const webReadHuman = await run(executable, ['web', 'read', articleUrl, '--session', firstResult.sessionId, '--no-color'], { env });
    assert.equal(webReadHuman.code, 0, webReadHuman.stderr || webReadHuman.stdout);
    assert.match(webReadHuman.stdout, /WEB_SOURCE_RECEIPT_CANARY_42/);
    assert.match(webReadHuman.stdout, /http:\/\/127\.0\.0\.1:\d+\/article/);
    assert.doesNotMatch(webReadHuman.stdout, /\x1b\[/);
    const webRefused = await run(executable, ['web', 'enable', 'model', '--json'], { env });
    assert.equal(webRefused.code, 4);
    const webEnabled = await run(executable, ['web', 'enable', 'model', '--force', '--json'], { env });
    assert.equal(webEnabled.code, 0, webEnabled.stderr || webEnabled.stdout);
    assert.equal(JSON.parse(webEnabled.stdout.trim()).authorization.scopes[0], 'settings');
    assert.match(fs.readFileSync(envFile, 'utf8'), /PENNY_WEB_SEARCH_ENABLED="1"/);

    const modelStatus = await run(executable, ['model', 'status', '--json'], { env });
    assert.equal(modelStatus.code, 0, modelStatus.stderr || modelStatus.stdout);
    const modelRefused = await run(executable, ['model', 'select', 'chat', MODEL_ID, '--json'], { env });
    assert.equal(modelRefused.code, 4);
    const modelSelected = await run(executable, ['model', 'select', 'chat', MODEL_ID, 'tool', MODEL_ID, 'embed', MODEL_ID, 'fallback', 'disabled', '--force', '--json'], { env });
    assert.equal(modelSelected.code, 0, modelSelected.stderr || modelSelected.stdout);
    assert.equal(JSON.parse(modelSelected.stdout.trim()).authorization.revoked, true);

    const providerStatus = await run(executable, ['provider', 'status', '--json'], { env });
    assert.equal(providerStatus.code, 0, providerStatus.stderr || providerStatus.stdout);
    const providerLocalConnected = await run(executable, ['provider', 'connect-local', `baseUrl=${model.baseUrl}`, `embedBaseUrl=${model.baseUrl}`, 'backend=openai_compatible', `chatModel=${MODEL_ID}`, `toolModel=${MODEL_ID}`, `embedModel=${MODEL_ID}`, '--force', '--json'], { env });
    assert.equal(providerLocalConnected.code, 0, providerLocalConnected.stderr || providerLocalConnected.stdout);
    const providerLocalResult = JSON.parse(providerLocalConnected.stdout.trim());
    assert.equal(providerLocalResult.result.modelLifecycleMutation, false);
    assert.equal(providerLocalResult.result.probe.chat.models[0].id, MODEL_ID);
    assert.equal(providerLocalResult.authorization.revoked, true);
    const providerReset = await run(executable, ['provider', 'reset-local', `baseUrl=${model.baseUrl}`, `chatModel=${MODEL_ID}`, `toolModel=${MODEL_ID}`, `embedModel=${MODEL_ID}`, '--force', '--json'], { env });
    assert.equal(providerReset.code, 0, providerReset.stderr || providerReset.stdout);
    assert.equal(JSON.parse(providerReset.stdout.trim()).result.privacy.sendsPromptsOffDevice, false);
    const providerSecretRefused = await run(executable, ['provider', 'connect-openai', '--force', '--json'], { env });
    assert.equal(providerSecretRefused.code, 4);
    const dummyCloudSecret = 'sk-penny-native-cli-fixture-only';
    const providerConnected = await run(executable, ['provider', 'connect-openai', `baseUrl=${model.baseUrl}`, `chatModel=${MODEL_ID}`, `toolModel=${MODEL_ID}`, `embedModel=${MODEL_ID}`, '--secret-stdin', '--force', '--json'], { env, input: `${dummyCloudSecret}\n` });
    assert.equal(providerConnected.code, 0, providerConnected.stderr || providerConnected.stdout);
    const providerConnectResult = JSON.parse(providerConnected.stdout.trim());
    assert.equal(providerConnectResult.result.privacy.sendsPromptsOffDevice, true);
    assert.equal(providerConnectResult.authorization.revoked, true);
    assert.doesNotMatch(providerConnected.stdout, new RegExp(dummyCloudSecret));
    const providerRestored = await run(executable, ['provider', 'reset-local', `baseUrl=${model.baseUrl}`, `chatModel=${MODEL_ID}`, `toolModel=${MODEL_ID}`, `embedModel=${MODEL_ID}`, '--force', '--json'], { env });
    assert.equal(providerRestored.code, 0, providerRestored.stderr || providerRestored.stdout);

    const voiceStatus = await run(executable, ['voice', 'status', '--json'], { env });
    assert.equal(voiceStatus.code, 0, voiceStatus.stderr || voiceStatus.stdout);
    const voiceConfigured = await run(executable, ['voice', 'configure', `baseUrl=${model.baseUrl.replace(/\/v1$/, '')}`, `model=${MODEL_ID}`, 'voice=fixture-voice', '--force', '--json'], { env });
    assert.equal(voiceConfigured.code, 0, voiceConfigured.stderr || voiceConfigured.stdout);
    assert.equal(JSON.parse(voiceConfigured.stdout.trim()).authorization.revoked, true);
    const voiceSpoken = await run(executable, ['voice', 'speak', 'Hello', 'from', 'Penny', '--out', voiceOutput, '--json'], { env });
    assert.equal(voiceSpoken.code, 0, voiceSpoken.stderr || voiceSpoken.stdout);
    assert.equal(JSON.parse(voiceSpoken.stdout.trim()).result.ambientMicrophoneCapture, false);
    assert.equal(fs.readFileSync(voiceOutput).subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(model.stats.voiceRequests, 1);
    const voiceOverwriteRefused = await run(executable, ['voice', 'speak', 'Do', 'not', 'replace', '--out', voiceOutput, '--json'], { env });
    assert.equal(voiceOverwriteRefused.code, 4);
    assert.equal(model.stats.voiceRequests, 1, 'refused overwrite must not make a synthesis request');
    const voiceOverwritten = await run(executable, ['voice', 'speak', 'Explicit', 'replacement', '--out', voiceOutput, '--force', '--json'], { env });
    assert.equal(voiceOverwritten.code, 0, voiceOverwritten.stderr || voiceOverwritten.stdout);
    assert.equal(model.stats.voiceRequests, 2);

    const externalRotation = await run(process.execPath, ['scripts/penny-runtime-host.js', 'bootstrap-client', '--json'], { env });
    assert.equal(externalRotation.code, 0, externalRotation.stderr || externalRotation.stdout);

    const resumed = await run(executable, ['ask', 'Resume after credential rotation', '--json', '--timeout-ms', '60000'], { env });
    assert.equal(resumed.code, 0, resumed.stderr || resumed.stdout);
    const resumedResult = JSON.parse(resumed.stdout.trim());
    assert.equal(resumedResult.sessionId, firstResult.sessionId, 'second process should resume the newest server-owned session');
    assert.match(resumedResult.result.text, /Native CLI reply \d+/);

    const streamed = await run(executable, ['ask', 'Stream this turn', '--json-stream', '--verbose', '--timeout-ms', '60000'], { env });
    assert.equal(streamed.code, 0, streamed.stderr || streamed.stdout);
    assert.doesNotMatch(streamed.stdout, /\x1b\[/, 'redirected JSONL must not contain ANSI controls');
    const events = streamed.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.ok(events.length >= 2);
    assert.ok(events.every((event) => event.schema === 'penny.cli.event.v1'));
    const firstDelta = events.findIndex((event) => event.event === 'message.delta');
    const done = events.findIndex((event) => event.event === 'done');
    assert.ok(firstDelta >= 0, 'stream must expose at least one message.delta event');
    assert.ok(done > firstDelta, 'done must follow message deltas');
    assert.match(streamed.stderr, /Penny receipt .* protocol penny\.client\.v1 .* session .* turn /, 'verbose output must expose content-free correlation IDs on stderr');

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
    assert.equal(persisted.messages.filter((message) => message.role === 'user').length, 5);
    assert.equal(persisted.messages.filter((message) => message.role === 'assistant').length, 5);
    const firstUserMessage = persisted.messages.find((message) => message.role === 'user');
    assert.deepEqual(firstUserMessage.attachment, { imageCount: 1, hadTextFile: true, fileName: 'turn-note.md' });
    assert.doesNotMatch(JSON.stringify(sessionStore), /ATTACHMENT_SENTINEL_7b4f|data:image\/png;base64,/, 'session persistence must retain attachment metadata, never raw bytes');
    assert.equal(model.stats.chatRequests, 3, 'deterministic web receipts should not require a fresh model call');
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
    assert.equal(refusedPurge.code, 4);
    assert.equal(JSON.parse(refusedPurge.stdout.trim()).code, 'approval_required');
    assert.match(JSON.parse(refusedPurge.stdout.trim()).message, /visible transcript only/);

    const purged = await run(executable, ['sessions', 'purge', firstResult.sessionId, '--force', '--json'], { env });
    assert.equal(purged.code, 0, purged.stderr || purged.stdout);
    const purgeResult = JSON.parse(purged.stdout.trim()).result;
    assert.equal(purgeResult.removedMessages, 10);
    assert.deepEqual(purgeResult.boundaries, { canonicalMemoryDeleted: false, archiveDeleted: false, rawAttachmentsDeleted: false });

    const finalClientState = JSON.parse(fs.readFileSync(clientCredentialsPath, 'utf8'));
    const explicitActionClients = Object.values(finalClientState.clients).filter((client) => client.id.startsWith('penny-native-cli-explicit-action'));
    assert.ok(explicitActionClients.length >= 9, 'every sensitive feature mutation should use a distinct one-time client');
    assert.ok(explicitActionClients.every((client) => Array.isArray(client.scopes) && client.scopes.length === 1));
    assert.ok(explicitActionClients.every((client) => client.revokedAt), 'all one-time action credentials must be durably revoked');
    assert.ok(model.stats.requests.every((request) => !/models\/(load|unload)|model\/(load|unload)/i.test(request)), 'CLI parity commands must not invoke model lifecycle routes');
  } finally {
    const stopped = await run(executable, ['runtime', 'stop', '--force', '--json'], { env, timeout: 30_000 }).catch(() => null);
    if (stopped) assert.equal(stopped.code, 0, stopped.stderr || stopped.stdout);
    await model.close();
    fs.rmSync(writeTarget, { force: true });
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
