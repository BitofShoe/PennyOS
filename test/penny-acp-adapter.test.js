'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { Readable, Writable } = require('node:stream');
const test = require('node:test');

const { PennyAcpAdapter } = require('../lib/penny-acp-adapter');
const { createDisposablePennyProtocolServer } = require('../lib/penny-client-conformance-harness');

const ROOT = path.resolve(__dirname, '..');
const AGENT = path.join(ROOT, 'scripts', 'penny-acp-agent.js');

function spawnAdapter(endpoint, token = 'fixture-token') {
  return childProcess.spawn(process.execPath, [AGENT], {
    cwd: ROOT,
    env: {
      ...process.env,
      PENNY_ACP_ENDPOINT: endpoint,
      PENNY_ACP_CLIENT_TOKEN: token,
      PENNY_ACP_CLIENT_ID: `penny-acp-test-${process.pid}`,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function stopChild(child) {
  if (!child || child.exitCode != null) return Promise.resolve();
  child.stdin.end();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2_000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

test('official ACP SDK negotiates, owns sessions, streams, reloads, resumes, cancels, and closes', { timeout: 30_000 }, async () => {
  const acp = await import('@agentclientprotocol/sdk');
  const fixture = createDisposablePennyProtocolServer();
  const { endpoint, accessToken } = await fixture.start();
  const child = spawnAdapter(endpoint, accessToken);
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const updates = [];
  try {
    const stream = acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout));
    const result = await acp.client({ name: 'penny-official-sdk-conformance', version: '1.0.0' })
      .onNotification(acp.methods.client.session.update, (ctx) => { updates.push(ctx.params); })
      .onRequest(acp.methods.client.session.requestPermission, () => ({ outcome: { outcome: 'selected', optionId: 'reject_once' } }))
      .connectWith(stream, async (ctx) => {
        const initialized = await ctx.request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
          clientInfo: { name: 'penny-official-sdk-conformance', version: '1.0.0' },
        });
        assert.equal(initialized.protocolVersion, 1);
        assert.equal(initialized.agentCapabilities.loadSession, true);
        assert.deepEqual(initialized.agentCapabilities.sessionCapabilities, { list: {}, resume: {}, close: {} });
        assert.equal(initialized.agentCapabilities.mcpCapabilities, undefined);

        const created = await ctx.request(acp.methods.agent.session.new, { cwd: ROOT, mcpServers: [] });
        assert.match(created.sessionId, /^acp_[a-f0-9]{32}$/);
        assert.equal(created.modes.currentModeId, 'local');
        await ctx.request(acp.methods.agent.session.setMode, { sessionId: created.sessionId, modeId: 'local' });
        const prompt = await ctx.request(acp.methods.agent.session.prompt, {
          sessionId: created.sessionId,
          prompt: [
            { type: 'text', text: 'Hello through the official ACP SDK.' },
            { type: 'resource_link', name: 'reference', uri: 'https://example.invalid/not-fetched' },
          ],
        });
        assert.equal(prompt.stopReason, 'end_turn');
        assert.match(prompt._meta.pennyos.turnId, /^acp_turn_/);

        const listed = await ctx.request(acp.methods.agent.session.list, { cwd: ROOT });
        assert.ok(listed.sessions.some((session) => session.sessionId === created.sessionId));
        await ctx.request(acp.methods.agent.session.load, { sessionId: created.sessionId, cwd: ROOT, mcpServers: [] });
        await ctx.request(acp.methods.agent.session.resume, { sessionId: created.sessionId, cwd: ROOT, mcpServers: [] });

        const cancelledPrompt = ctx.request(acp.methods.agent.session.prompt, {
          sessionId: created.sessionId,
          prompt: [{ type: 'text', text: '[wait-for-cancel]' }],
        });
        await new Promise((resolve) => setTimeout(resolve, 80));
        await ctx.notify(acp.methods.agent.session.cancel, { sessionId: created.sessionId });
        assert.equal((await cancelledPrompt).stopReason, 'cancelled');
        await ctx.request(acp.methods.agent.session.close, { sessionId: created.sessionId });
        return { sessionId: created.sessionId };
      });
    assert.match(result.sessionId, /^acp_/);
    assert.ok(updates.some((item) => item.update.sessionUpdate === 'agent_message_chunk' && /Fixture reply/.test(item.update.content.text)));
    assert.ok(updates.some((item) => item.update.sessionUpdate === 'user_message_chunk'), 'session/load must replay user history');
    assert.ok(updates.some((item) => item.update.sessionUpdate === 'current_mode_update'));
    assert.doesNotMatch(stderr, /token|fixture-token/i);
  } finally {
    await stopChild(child);
    await fixture.close();
  }
});

test('raw JSON-RPC client gets bounded errors and no hidden filesystem or terminal authority', { timeout: 15_000 }, async () => {
  const fixture = createDisposablePennyProtocolServer();
  const { endpoint, accessToken } = await fixture.start();
  const child = spawnAdapter(endpoint, accessToken);
  const lines = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim()) lines.push(JSON.parse(line));
    }
  });
  const waitFor = async (predicate) => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const found = lines.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for raw ACP response. Saw: ${JSON.stringify(lines)}`);
  };
  const send = (value) => child.stdin.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
  try {
    send('{bad json');
    assert.equal((await waitFor((item) => item.error?.code === -32700)).id, null);
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true } } });
    const initialized = await waitFor((item) => item.id === 1);
    assert.equal(initialized.result.protocolVersion, 1);
    assert.equal(initialized.result.agentCapabilities.fs, undefined);
    assert.equal(initialized.result.agentCapabilities.terminal, undefined);
    send({ jsonrpc: '2.0', id: 2, method: 'fs/read_text_file', params: { sessionId: 'x', path: ROOT, line: 1, limit: 1 } });
    assert.equal((await waitFor((item) => item.id === 2)).error.code, -32601);
    send({ jsonrpc: '2.0', id: 3, method: 'terminal/create', params: { sessionId: 'x', command: 'whoami' } });
    assert.equal((await waitFor((item) => item.id === 3)).error.code, -32601);
    send({ jsonrpc: '2.0', id: 4, method: 'session/new', params: { cwd: 'relative/path', mcpServers: [] } });
    assert.equal((await waitFor((item) => item.id === 4)).error.code, -32602);
    send({ jsonrpc: '2.0', id: 5, method: 'penny/unknown', params: {} });
    assert.equal((await waitFor((item) => item.id === 5)).error.code, -32601);
    assert.ok(!lines.some((item) => /^fs\/|^terminal\//.test(String(item.method || ''))), 'adapter must never call client filesystem or terminal methods');
  } finally {
    await stopChild(child);
    await fixture.close();
  }
});

test('ACP permission bridge applies a newly staged write only through a one-time approval token', async () => {
  let pendingVisible = false;
  let applied = false;
  const requests = [];
  const notifications = [];
  const pending = {
    id: 'pending-acp-1', path: 'output/acp.txt', operation: 'write_project_file',
    bytes: 4, patch: '--- /dev/null\n+++ output/acp.txt\n+ok\n', summary: 'write_project_file pending approval for output/acp.txt',
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const auth = req.headers.authorization;
    if (req.method === 'GET' && /^\/api\/penny\/sessions\//.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Penny-Protocol-Version': 'penny.client.v1' });
      res.end(JSON.stringify({ session: { id: 'acp_permission', revision: 1, messages: [] } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/penny/workspace-writes') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Penny-Protocol-Version': 'penny.client.v1' });
      res.end(JSON.stringify({ ok: true, pending: pendingVisible && !applied ? [pending] : [] }));
      return;
    }
    if (req.method === 'POST' && /\/turn$/.test(url.pathname)) {
      assert.equal(auth, 'Bearer base-token');
      pendingVisible = true;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Penny-Protocol-Version': 'penny.client.v1' });
      res.end(`event: done\ndata: ${JSON.stringify({ text: 'staged', meta: { toolsUsed: ['write_project_file'] } })}\n\n`);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/penny/workspace-writes/approve') {
      assert.equal(auth, 'Bearer one-time-action-token');
      applied = true;
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Penny-Protocol-Version': 'penny.client.v1' });
      res.end(JSON.stringify({ ok: true, write: { id: pending.id, applied: true } }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}`;
    let approvalTokenRevoked = false;
    const adapter = new PennyAcpAdapter({
      endpoint, token: 'base-token', productVersion: 'test',
      async withApprovalToken(callback) {
        try { return await callback('one-time-action-token'); }
        finally { approvalTokenRevoked = true; }
      },
    });
    adapter.bindPeer({
      async notify(method, params) { notifications.push({ method, params }); },
      async request(method, params) {
        requests.push({ method, params });
        return { outcome: { outcome: 'selected', optionId: 'allow_once' } };
      },
    });
    await adapter.initialize({ protocolVersion: 1 });
    const result = await adapter.prompt({ sessionId: 'acp_permission', prompt: [{ type: 'text', text: 'stage a bounded write' }] });
    assert.equal(result.stopReason, 'end_turn');
    assert.equal(applied, true);
    assert.equal(approvalTokenRevoked, true);
    assert.equal(requests[0].method, 'session/request_permission');
    assert.deepEqual(requests[0].params.options.map((item) => item.kind), ['allow_once', 'reject_once']);
    assert.ok(notifications.some((item) => item.params.update.sessionUpdate === 'tool_call' && item.params.update.status === 'pending'));
    assert.ok(notifications.some((item) => item.params.update.sessionUpdate === 'tool_call_update' && item.params.update.status === 'completed'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
