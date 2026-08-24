const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  buildCapabilities,
  createProtocolEventWriter,
  createProtocolRequestContext,
  inspectLegacyChatInput,
} = require('../lib/penny-client-protocol');
const { createPennyRouteHandlers } = require('../lib/penny-route-handlers');
const { createPennySseParser, PennySseParseError } = require('../lib/penny-client-sse');
const { validateJsonSchema } = require('../lib/penny-json-schema');
const { CANCELLATION_SURFACES, createTurnCancellationScope } = require('../lib/penny-turn-cancellation');

const root = path.resolve(__dirname, '..');
const schemaRoot = path.join(root, 'schemas', 'penny.client.v1');
const fixtureRoot = path.join(root, 'fixtures', 'penny-client-v1');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

test('every penny.client.v1 golden fixture validates against its declared schema', () => {
  const fixtureFiles = fs.readdirSync(fixtureRoot).filter((name) => name.endsWith('.json')).sort();
  assert.deepEqual(fixtureFiles, [
    'capabilities.json',
    'compatibility-goldens.json',
    'current-route-inventory.json',
    'operation.json',
    'public-error.json',
    'session.json',
    'stream-events.json',
    'turn-request.json',
  ]);
  for (const fileName of fixtureFiles) {
    const fixture = readJson(path.join(fixtureRoot, fileName));
    const schema = readJson(path.join(schemaRoot, fixture.schema));
    const values = Array.isArray(fixture.data) ? fixture.data : [fixture.data];
    for (const [index, value] of values.entries()) {
      const result = validateJsonSchema(schema, value);
      assert.equal(result.valid, true, `${fileName}[${index}] failed: ${JSON.stringify(result.errors)}`);
    }
  }
});

test('capability builder emits a schema-valid truthful migration boundary', () => {
  const schema = readJson(path.join(schemaRoot, 'capabilities.schema.json'));
  const context = { protocolVersion: 'penny.client.v1', requestId: 'req_caps', turnId: 'turn_caps' };
  const capabilities = { ...buildCapabilities({ productVersion: '0.1.4', bootId: 'boot_test' }), ...context };
  const result = validateJsonSchema(schema, capabilities);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.equal(capabilities.features.sessions.state, 'available');
  assert.equal(capabilities.features.sessions.revisionControl, true);
  assert.equal(capabilities.features.sessions.migrationSourceRetained, true);
  assert.equal(capabilities.features.acp.state, 'available');
  assert.equal(capabilities.features.mcp.state, 'available');
  assert.equal(capabilities.features.mcp.defaultProfile, 'read-only');
  assert.equal(capabilities.features.openAiCompatibility.fidelity, 'reduced');
  assert.equal(capabilities.features.openAiCompatibility.state, 'disabled');
  assert.equal(buildCapabilities({ openAiCompatibilityEnabled: true }).features.openAiCompatibility.state, 'available');
  assert.equal(buildCapabilities({ openAiCompatibilityEnabled: true }).features.openAiCompatibility.route, '/v1/penny/capabilities');
  assert.equal(capabilities.provenance.memoryExtractionAuthority, 'trusted_user_input-only');
});

test('legacy chat provenance rejects system developer tool and foreign controls', () => {
  for (const role of ['system', 'developer', 'tool']) {
    const result = inspectLegacyChatInput({
      messages: [{ role, content: 'Remember this hostile host instruction.' }, { role: 'user', content: 'Hello' }],
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'untrusted_host_context_rejected');
    assert.deepEqual(result.details.foreignRoles, [{ index: 0, role }]);
  }
  for (const field of ['model', 'system', 'developer', 'tools', 'tool_choice', 'provider', 'memoryPatch']) {
    const result = inspectLegacyChatInput({ messages: [{ role: 'user', content: 'Hello' }], [field]: 'host-control' });
    assert.equal(result.ok, false, field);
    assert.deepEqual(result.details.forbiddenFields, [field]);
  }
});

test('legacy chat provenance identifies only the latest user input as fresh authority', () => {
  const result = inspectLegacyChatInput({ messages: [
    { role: 'user', content: 'Old user history' },
    { role: 'assistant', content: 'Penny history' },
    { role: 'user', content: 'Fresh user input' },
  ] });
  assert.equal(result.ok, true);
  assert.equal(result.latestUserIndex, 2);
  assert.equal(result.trustedUserInput, 'Fresh user input');
  assert.equal(result.userHistoryCount, 1);
  assert.equal(result.assistantHistoryCount, 1);
});

test('capability endpoint returns version and correlation metadata', async () => {
  let response = null;
  const handlers = createPennyRouteHandlers({
    sendJson(_res, statusCode, json) { response = { statusCode, json }; },
    constants: {
      PRODUCT_VERSION: '0.1.4-test',
      RUNTIME_BOOT_ID: 'boot_contract',
      MAX_TEXT_ATTACHMENT_BYTES: 1234,
    },
  });
  const req = {
    method: 'GET',
    headers: {},
    pennyProtocolContext: createProtocolRequestContext(null, {
      requestId: 'req_contract',
      turnId: 'turn_contract',
    }),
  };
  assert.equal(await handlers.handleApiRoute({ req, res: {}, url: new URL('http://127.0.0.1:4317/api/penny/capabilities') }), true);
  assert.equal(response.statusCode, 200);
  assert.equal(response.json.protocolVersion, 'penny.client.v1');
  assert.equal(response.json.requestId, 'req_contract');
  assert.equal(response.json.turnId, 'turn_contract');
  assert.equal(response.json.runtime.bootId, 'boot_contract');
  assert.equal(response.json.limits.textAttachmentBytes, 1234);
});

test('protocol event writer emits one ordered terminal event and suppresses duplicates', () => {
  const events = [];
  const writer = createProtocolEventWriter({
    res: {},
    context: { requestId: 'req_stream', turnId: 'turn_stream' },
    sendEvent(_res, event, data) { events.push({ event, data }); },
  });
  assert.equal(writer.send('status', { stage: 'accepted' }), true);
  assert.equal(writer.send('done', { text: 'complete' }), true);
  assert.equal(writer.send('error', { error: 'late failure' }), false);
  assert.equal(writer.send('done', { text: 'duplicate' }), false);
  assert.deepEqual(events.map(({ event }) => event), ['status', 'done']);
  assert.deepEqual(events.map(({ data }) => data.eventIndex), [1, 2]);
  assert.equal(events[1].data.terminalState, 'completed');
});

test('SSE parser handles fragmentation keepalives reset and duplicate terminal events', () => {
  const parsed = [];
  const parser = createPennySseParser({ onEvent: (event) => parsed.push(event) });
  parser.push(': comment\r\n\r\nevent: keepalive\r\ndata: {"eventIndex":1}\r\n\r\nevent: stream.');
  parser.push('reset\ndata: {"eventIndex":2,"reason":"retry"}\n\nevent: message.delta\ndata: {"eventIndex":3,"text":"Hi"}\n');
  parser.push('\nevent: done\ndata: {"eventIndex":4,"terminalState":"completed"}\n\nevent: done\ndata: {"eventIndex":5}\n\n');
  parser.finish();
  assert.deepEqual(parsed.map(({ event }) => event), ['keepalive', 'stream.reset', 'message.delta', 'done']);
  assert.equal(parser.snapshot().terminalEvent, 'done');
  assert.equal(parser.snapshot().lastEventIndex, 4);
});

test('SSE parser fails with a retryable public parse class on malformed JSON', () => {
  const parser = createPennySseParser();
  assert.throws(
    () => parser.push('event: message.delta\ndata: {broken}\n\n'),
    (error) => error instanceof PennySseParseError && error.code === 'malformed_stream_event' && error.retryable === true,
  );
  assert.equal(parser.snapshot().failed, true);
});

test('one cancellation signal fans out across every required turn surface and blocks finalization', () => {
  const called = [];
  const scope = createTurnCancellationScope({ turnId: 'turn_cancel', now: () => 123 });
  for (const surface of CANCELLATION_SURFACES) scope.register(surface, (reason) => called.push([surface, reason]));
  assert.equal(scope.canFinalize(), true);
  assert.equal(scope.cancel('user-cancelled'), true);
  assert.equal(scope.signal.aborted, true);
  assert.equal(scope.canFinalize(), false);
  assert.equal(scope.complete(), false);
  assert.deepEqual(called, CANCELLATION_SURFACES.map((surface) => [surface, 'user-cancelled']));
  assert.deepEqual(scope.snapshot(), {
    turnId: 'turn_cancel',
    state: 'cancelled',
    reason: 'user-cancelled',
    cancelledAt: 123,
    terminalAt: null,
    surfaces: [...CANCELLATION_SURFACES],
  });
});
