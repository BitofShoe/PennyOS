const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildApprovalReceipt,
  buildTurnReceipt,
} = require('../lib/penny-observability');

test('turn receipts retain correlation and timing facts without content, paths, or secrets', () => {
  const privateCanaries = [
    'PRIVATE_PROMPT_CANARY_81',
    'C:\\Users\\someone\\secret-project',
    'sk-private-provider-key',
  ];
  const receipt = buildTurnReceipt({
    productVersion: '0.1.4',
    protocolVersion: 'penny.client.v1',
    bootId: 'boot_123',
    requestId: 'req_123',
    turnId: 'turn_123',
    sessionId: 'session_123',
    clientId: 'penny-native-cli',
    adapter: 'native-cli',
    fidelity: 'canonical',
    lane: 'tool',
    provider: 'lm-studio',
    model: 'fixture-model',
    executionPath: 'llm-tool-loop',
    tools: [{ name: 'read_text_file', status: 'completed', arguments: privateCanaries.join(' ') }],
    performance: { firstToken: { durationMs: 87.4 }, request: { durationMs: 541.9 } },
    terminalState: 'completed',
    replayed: false,
    retry: true,
    idempotency: true,
  });
  assert.equal(receipt.schema, 'penny.turn-observability.v1');
  assert.equal(receipt.turnId, 'turn_123');
  assert.equal(receipt.timingMs.firstToken, 87);
  assert.equal(receipt.timingMs.total, 542);
  assert.deepEqual(receipt.tools, [{ name: 'read_text_file', status: 'completed' }]);
  assert.deepEqual(receipt.privacy, { contentIncluded: false, pathsIncluded: false, secretsIncluded: false });
  const serialized = JSON.stringify(receipt);
  for (const canary of privateCanaries) assert.equal(serialized.includes(canary), false);
});

test('approval receipts retain only the request identifier and decision', () => {
  const receipt = buildApprovalReceipt({
    productVersion: '0.1.4',
    protocolVersion: 'penny.client.v1',
    bootId: 'boot_456',
    requestId: 'req_456',
    turnId: 'turn_456',
    clientId: 'penny-acp',
    decision: 'denied',
    approvalRequestId: 'write_456',
  });
  assert.equal(receipt.terminalState, 'approval-denied');
  assert.deepEqual(receipt.approval, { type: 'workspace-write', decision: 'denied', requestId: 'write_456' });
  assert.equal(Object.prototype.hasOwnProperty.call(receipt.approval, 'path'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(receipt.approval, 'patch'), false);
});
