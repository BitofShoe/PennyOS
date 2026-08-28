'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { buildToolEventOutput, STDOUT_CAP, STDERR_CAP } = require('../lib/penny-tool-event-output');
const { PennyAcpAdapter } = require('../lib/penny-acp-adapter');

test('buildToolEventOutput shapes run_shell results into a bounded output payload', () => {
  const output = buildToolEventOutput('run_shell', {
    ok: true,
    data: { ok: true, exitCode: 0, stdout: 'hello\n', stderr: '', durationMs: 12, truncated: false },
  });
  assert.equal(output.kind, 'shell');
  assert.equal(output.ok, true);
  assert.equal(output.exitCode, 0);
  assert.equal(output.stdout, 'hello\n');
  assert.equal(output.stderr, '');
  assert.equal(output.truncated, false);
  assert.equal(output.durationMs, 12);
  assert.equal('timedOut' in output, false);
  assert.equal('denied' in output, false);
  assert.equal('blocked' in output, false);
});

test('buildToolEventOutput caps long tails and keeps the TAIL of the output', () => {
  const longStdout = `${'x'.repeat(STDOUT_CAP + 500)}TAIL-END`;
  const longStderr = 'e'.repeat(STDERR_CAP + 500);
  const output = buildToolEventOutput('run_shell', {
    ok: false,
    data: { ok: false, exitCode: 3, stdout: longStdout, stderr: longStderr, truncated: true, timedOut: true },
  });
  assert.equal(output.stdout.length, STDOUT_CAP);
  assert.ok(output.stdout.endsWith('TAIL-END'));
  assert.equal(output.stderr.length, STDERR_CAP);
  assert.equal(output.truncated, true);
  assert.equal(output.timedOut, true);
});

test('buildToolEventOutput carries deny/block markers so cards can show refusal', () => {
  const denied = buildToolEventOutput('run_shell', {
    ok: false,
    data: { ok: false, denied: true, exitCode: null, stdout: '', stderr: 'The user denied this command.' },
  });
  assert.equal(denied.denied, true);
  assert.equal(denied.ok, false);
  const blocked = buildToolEventOutput('run_shell', {
    ok: false,
    data: { ok: false, blocked: true, exitCode: null, stdout: '', stderr: 'refused by classifier' },
  });
  assert.equal(blocked.blocked, true);
});

test('buildToolEventOutput omits non-whitelisted tools and malformed results entirely', () => {
  assert.equal(buildToolEventOutput('read_project_file', { ok: true, data: { content: 'x'.repeat(9999) } }), undefined);
  assert.equal(buildToolEventOutput('search_web', { ok: true, data: {} }), undefined);
  assert.equal(buildToolEventOutput('run_shell', null), undefined);
  assert.equal(buildToolEventOutput('run_shell', { ok: true }), undefined);
  assert.equal(buildToolEventOutput('run_shell', { ok: true, data: 'not-an-object' }), undefined);
});

test('ACP handleToolEvent forwards event.output into rawOutput.output and omits it when absent', async () => {
  const notifications = [];
  const adapter = new PennyAcpAdapter({
    endpoint: 'http://127.0.0.1:1', token: 't', productVersion: 'test',
    async withApprovalToken(callback) { return callback('one-time'); },
  });
  adapter.bindPeer({
    async notify(method, params) { notifications.push({ method, params }); },
    async request() { return { outcome: { outcome: 'cancelled' } }; },
  });
  const toolCalls = [];
  await adapter.handleToolEvent('session_x', { type: 'tool', state: 'running', name: 'run_shell', label: 'using run_shell' }, toolCalls);
  await adapter.handleToolEvent('session_x', {
    type: 'tool', state: 'done', name: 'run_shell', label: 'ran node -e … (exit 0)', ok: true,
    output: { kind: 'shell', ok: true, exitCode: 0, stdout: 'MARKER-1\n', stderr: '', truncated: false },
  }, toolCalls);
  const update = notifications[1].params.update;
  assert.equal(update.sessionUpdate, 'tool_call_update');
  assert.equal(update.status, 'completed');
  assert.deepEqual(update.rawOutput.output, { kind: 'shell', ok: true, exitCode: 0, stdout: 'MARKER-1\n', stderr: '', truncated: false });

  // A non-whitelisted tool (no output on the event) keeps the exact pre-slice
  // rawOutput shape: { ok } and nothing else.
  const before = notifications.length;
  await adapter.handleToolEvent('session_x', { type: 'tool', state: 'running', name: 'get_git_status', label: 'using get_git_status' }, toolCalls);
  await adapter.handleToolEvent('session_x', { type: 'tool', state: 'done', name: 'get_git_status', label: 'checked git status', ok: true }, toolCalls);
  const plainUpdate = notifications[before + 1].params.update;
  assert.deepEqual(Object.keys(plainUpdate.rawOutput), ['ok']);
});
