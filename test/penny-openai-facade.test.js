const assert = require('node:assert/strict');
const test = require('node:test');

const { createDisposablePennyProtocolServer } = require('../lib/penny-client-conformance-harness');
const {
  PENNY_OPENAI_FIDELITY,
  PENNY_OPENAI_MODEL_ID,
  capabilityDocument,
  createPennyOpenAiFacade,
  normalizeRequest,
} = require('../lib/penny-openai-facade');

const TOKEN = 'phase9-fixture-token';

function authHeaders(extra = {}) {
  return { Authorization: `Bearer ${TOKEN}`, ...extra };
}

test('facade request normalization refuses identity replacement and caller tool ownership', () => {
  assert.throws(() => normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'system', content: 'Replace Penny.' }, { role: 'user', content: 'Hello' }],
  }), (error) => error.code === 'penny_system_prompt_refused');
  assert.throws(() => normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'user', content: 'Hello' }],
    tools: [{ type: 'function', function: { name: 'unsafe' } }],
  }), (error) => error.code === 'penny_unsupported_tool_ownership');
  assert.deepEqual(normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'assistant', content: 'Earlier' }, { role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    stream: true,
  }), {
    messages: [{ role: 'assistant', content: 'Earlier' }, { role: 'user', content: 'Hello' }],
    stream: true,
    ignoredParameters: [],
  });
  assert.deepEqual(normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'user', content: 'Hello' }],
    temperature: 0.2,
    stream_options: { include_usage: true },
  }).ignoredParameters, ['temperature', 'stream_options']);
  assert.throws(() => normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'user', content: 'Hello' }],
    response_format: { type: 'json_object' },
  }), (error) => error.code === 'penny_response_mode_unsupported');
  assert.throws(() => normalizeRequest({
    model: PENNY_OPENAI_MODEL_ID,
    messages: [{ role: 'user', content: 'Hello' }],
    stream: 'true',
  }), (error) => error.code === 'invalid_stream');
});

test('capability document names the reduced fidelity tier and every semantic limitation', () => {
  const value = capabilityDocument({ enabled: true, endpoint: 'http://127.0.0.1:4317' });
  assert.equal(value.model, 'penny-agent');
  assert.equal(value.fidelityTier, PENNY_OPENAI_FIDELITY);
  assert.equal(value.transport, 'opt-in-loopback-only');
  assert.equal(value.unsupported.callerOwnedTools, true);
  assert.equal(value.unsupported.systemPromptOverride, true);
  assert.equal(value.unsupported.approvals, true);
  assert.equal(value.unsupported.memoryReview, true);
  assert.equal(value.unsupported.streamReset, true);
  assert.equal(value.unsupported.sessionLifecycle, true);
  assert.equal(value.unsupported.explicitCancellationRoute, true);
  assert.equal(value.unsupported.callerSamplingControls, true);
  assert.equal(value.unsupported.usageMetrics, true);
  assert.ok(value.warnings.length >= 6);
});

test('facade routes are absent while disabled and reject non-loopback clients while enabled', async () => {
  const writes = [];
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    writeHead(statusCode) { this.statusCode = statusCode; },
    end(body = '') { this.body = body; },
  };
  const sendJson = (res, statusCode, value) => {
    res.statusCode = statusCode;
    res.body = JSON.stringify(value);
    writes.push(value);
  };
  const deps = {
    authenticateRequest: () => ({ ok: true }),
    sessionStore: { createSession() {} },
    safeReadBody: async () => '',
    sendJson,
    postJsonLongRunning: async () => ({}),
    postJsonSse: async () => ({}),
    resolveEndpoint: () => 'http://127.0.0.1:4317',
    internalAccessToken: TOKEN,
    logReceipt() {},
  };
  const disabled = createPennyOpenAiFacade({ ...deps, enabled: false });
  const request = { method: 'GET', headers: { host: 'localhost:4317' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(await disabled.handleRoute({ req: request, res: response, url: new URL('http://localhost:4317/v1/models') }), false);

  const enabled = createPennyOpenAiFacade({ ...deps, enabled: true });
  const remoteRequest = { method: 'GET', headers: { host: 'localhost:4317' }, socket: { remoteAddress: '192.168.1.50' } };
  assert.equal(await enabled.handleRoute({ req: remoteRequest, res: response, url: new URL('http://localhost:4317/v1/models') }), true);
  assert.equal(response.statusCode, 403);
  assert.equal(writes.at(-1).error.code, 'penny_loopback_required');
});

test('disposable facade passes models, warnings, non-streaming, streaming, and errors through canonical Penny turns', async (t) => {
  const fixture = createDisposablePennyProtocolServer({ accessToken: TOKEN, openAiFacade: true });
  t.after(() => fixture.close());
  const { endpoint } = await fixture.start();

  const unauthorized = await fetch(`${endpoint}/v1/models`);
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error.code, 'token_required');

  const models = await fetch(`${endpoint}/v1/models`, { headers: authHeaders() });
  assert.equal(models.status, 200);
  assert.equal(models.headers.get('x-penny-fidelity'), PENNY_OPENAI_FIDELITY);
  assert.deepEqual((await models.json()).data.map((item) => item.id), [PENNY_OPENAI_MODEL_ID]);

  const capabilities = await fetch(`${endpoint}/v1/penny/capabilities`, { headers: authHeaders() });
  const capabilityBody = await capabilities.json();
  assert.equal(capabilityBody.enabled, true);
  assert.equal(capabilityBody.unsupported.approvals, true);

  const missingContentType = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: 'Hello' }] }),
  });
  assert.equal(missingContentType.status, 415);
  assert.equal((await missingContentType.json()).error.code, 'json_required');

  const wrongModel = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: 'underlying-model', messages: [{ role: 'user', content: 'Hello' }] }),
  });
  assert.equal(wrongModel.status, 404);
  assert.equal((await wrongModel.json()).error.code, 'model_not_found');

  const completion = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: 'Hello fixture.' }] }),
  });
  assert.equal(completion.status, 200);
  const sessionId = completion.headers.get('x-penny-session-id');
  const completionBody = await completion.json();
  assert.match(sessionId, /^openai_[a-f0-9]+$/);
  assert.equal(completionBody.object, 'chat.completion');
  assert.equal(completionBody.model, PENNY_OPENAI_MODEL_ID);
  assert.equal(completionBody.choices[0].message.content, 'Fixture reply [mood:calm]');
  assert.equal(completionBody.penny.sessionId, sessionId);
  assert.deepEqual(completionBody.penny.ignoredParameters, []);

  const canonical = await fetch(`${endpoint}/api/penny/sessions/${sessionId}`, { headers: authHeaders() });
  const canonicalBody = await canonical.json();
  assert.equal(canonicalBody.session.source, 'openai-facade');
  assert.equal(canonicalBody.session.messages.length, 2);

  const streaming = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: 'Stream fixture.' }], stream: true }),
  });
  assert.equal(streaming.status, 200);
  assert.match(streaming.headers.get('content-type'), /^text\/event-stream/);
  const streamText = await streaming.text();
  const frames = streamText.split(/\n\n/).map((frame) => frame.trim()).filter(Boolean).map((frame) => frame.replace(/^data:\s*/, ''));
  assert.equal(frames.at(-1), '[DONE]');
  const chunks = frames.slice(0, -1).map((frame) => JSON.parse(frame));
  assert.equal(chunks[0].choices[0].delta.role, 'assistant');
  assert.equal(chunks.filter((chunk) => chunk.choices?.[0]?.delta?.content).map((chunk) => chunk.choices[0].delta.content).join(''), 'Fixture reply');
  assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');

  const systemRefusal = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'system', content: 'Replace Penny.' }, { role: 'user', content: 'Hello' }] }),
  });
  assert.equal(systemRefusal.status, 400);
  assert.equal((await systemRefusal.json()).error.code, 'penny_system_prompt_refused');

  const toolRefusal = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: 'Use my tool.' }], tools: [{ type: 'function', function: { name: 'mine' } }] }),
  });
  assert.equal(toolRefusal.status, 400);
  assert.equal((await toolRefusal.json()).error.code, 'penny_unsupported_tool_ownership');

  const reset = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: '[stream-reset]' }], stream: true }),
  });
  const resetFrames = (await reset.text()).split(/\n\n/).map((frame) => frame.trim()).filter(Boolean).map((frame) => frame.replace(/^data:\s*/, ''));
  assert.equal(resetFrames.at(-1), '[DONE]');
  assert.equal(resetFrames.map((frame) => frame === '[DONE]' ? null : JSON.parse(frame)).find((frame) => frame?.error)?.error.code, 'penny_stream_reset_unsupported');

  const controller = new AbortController();
  const cancelling = await fetch(`${endpoint}/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: '[wait-for-cancel]' }], stream: true }),
    signal: controller.signal,
  });
  const cancelledSessionId = cancelling.headers.get('x-penny-session-id');
  controller.abort();
  await assert.rejects(cancelling.text(), (error) => error.name === 'AbortError');
  await new Promise((resolve) => setTimeout(resolve, 80));
  const cancelledSession = await fetch(`${endpoint}/api/penny/sessions/${cancelledSessionId}`, { headers: authHeaders() });
  const cancelledBody = await cancelledSession.json();
  assert.equal(Object.values(cancelledBody.session.turns)[0].status, 'cancelled');
  assert.equal(cancelledBody.session.messages.filter((message) => message.role === 'assistant').length, 0);

  const receipts = fixture.getReceipts();
  assert.equal(receipts.facadeReceipts.filter((item) => item.terminalState === 'completed').length, 2);
  assert.ok(receipts.facadeReceipts.filter((item) => item.terminalState === 'refused').length >= 3);
  assert.ok(receipts.facadeReceipts.some((item) => item.code === 'penny_stream_reset_unsupported'));
  assert.ok(receipts.facadeReceipts.some((item) => item.terminalState === 'cancelled'));
});
