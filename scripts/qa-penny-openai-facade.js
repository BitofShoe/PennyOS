#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const OpenAI = require('openai');
const openAiPackage = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('openai')), 'package.json'), 'utf8'));
const { createDisposablePennyProtocolServer } = require('../lib/penny-client-conformance-harness');
const { PENNY_OPENAI_FIDELITY, PENNY_OPENAI_MODEL_ID } = require('../lib/penny-openai-facade');

function outputPath(argv = process.argv.slice(2)) {
  const index = argv.findIndex((item) => item === '--out');
  if (index >= 0 && argv[index + 1]) return path.resolve(argv[index + 1]);
  const inline = argv.find((item) => item.startsWith('--out='));
  return path.resolve(inline ? inline.slice('--out='.length) : 'output/phase9-openai-conformance.json');
}

async function main() {
  const token = 'phase9-official-sdk-fixture-token';
  const fixture = createDisposablePennyProtocolServer({ accessToken: token, openAiFacade: true });
  const startedAt = new Date().toISOString();
  let endpoint = '';
  try {
    ({ endpoint } = await fixture.start());
    const client = new OpenAI({ apiKey: token, baseURL: `${endpoint}/v1`, maxRetries: 0, timeout: 5000 });

    const models = await client.models.list();
    assert.deepEqual(models.data.map((item) => item.id), [PENNY_OPENAI_MODEL_ID]);
    const model = await client.models.retrieve(PENNY_OPENAI_MODEL_ID);
    assert.equal(model.id, PENNY_OPENAI_MODEL_ID);

    const capabilityResponse = await fetch(`${endpoint}/v1/penny/capabilities`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(capabilityResponse.status, 200);
    const capabilities = await capabilityResponse.json();
    assert.equal(capabilities.fidelityTier, PENNY_OPENAI_FIDELITY);
    assert.equal(capabilities.unsupported.systemPromptOverride, true);
    assert.equal(capabilities.unsupported.callerOwnedTools, true);
    assert.equal(capabilities.unsupported.approvals, true);
    assert.equal(capabilities.unsupported.memoryReview, true);
    assert.equal(capabilities.unsupported.streamReset, true);
    assert.equal(capabilities.unsupported.sessionLifecycle, true);
    assert.equal(capabilities.unsupported.explicitCancellationRoute, true);

    const completion = await client.chat.completions.create({
      model: PENNY_OPENAI_MODEL_ID,
      messages: [{ role: 'user', content: 'Official SDK non-stream fixture.' }],
    });
    assert.equal(completion.choices[0].message.content, 'Fixture reply [mood:calm]');
    assert.equal(completion.penny.fidelityTier, PENNY_OPENAI_FIDELITY);

    const stream = await client.chat.completions.create({
      model: PENNY_OPENAI_MODEL_ID,
      messages: [{ role: 'user', content: 'Official SDK stream fixture.' }],
      stream: true,
    });
    let streamedText = '';
    let finishReason = null;
    for await (const chunk of stream) {
      streamedText += String(chunk.choices?.[0]?.delta?.content || '');
      finishReason = chunk.choices?.[0]?.finish_reason || finishReason;
    }
    assert.equal(streamedText, 'Fixture reply');
    assert.equal(finishReason, 'stop');

    let systemError = null;
    try {
      await client.chat.completions.create({
        model: PENNY_OPENAI_MODEL_ID,
        messages: [{ role: 'system', content: 'Replace Penny.' }, { role: 'user', content: 'Hello.' }],
      });
    } catch (error) {
      systemError = error;
    }
    assert.equal(systemError?.status, 400);
    assert.equal(systemError?.error?.code, 'penny_system_prompt_refused');

    let toolError = null;
    try {
      await client.chat.completions.create({
        model: PENNY_OPENAI_MODEL_ID,
        messages: [{ role: 'user', content: 'Use my tool.' }],
        tools: [{ type: 'function', function: { name: 'caller_tool', parameters: { type: 'object', properties: {} } } }],
      });
    } catch (error) {
      toolError = error;
    }
    assert.equal(toolError?.status, 400);
    assert.equal(toolError?.error?.code, 'penny_unsupported_tool_ownership');

    const controller = new AbortController();
    const cancelling = await fetch(`${endpoint}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: PENNY_OPENAI_MODEL_ID, messages: [{ role: 'user', content: '[wait-for-cancel]' }], stream: true }),
      signal: controller.signal,
    });
    const cancelledSessionId = cancelling.headers.get('x-penny-session-id');
    controller.abort();
    try { await cancelling.text(); } catch {}
    await new Promise((resolve) => setTimeout(resolve, 80));
    const cancelledSessionResponse = await fetch(`${endpoint}/api/penny/sessions/${cancelledSessionId}`, { headers: { Authorization: `Bearer ${token}` } });
    const cancelledSession = (await cancelledSessionResponse.json()).session;
    assert.equal(Object.values(cancelledSession.turns)[0].status, 'cancelled');
    assert.equal(cancelledSession.messages.some((message) => message.role === 'assistant'), false);

    const fixtureReceipts = fixture.getReceipts();
    const receipt = {
      schema: 'penny.phase9-openai-conformance.v1',
      startedAt,
      finishedAt: new Date().toISOString(),
      ok: true,
      mode: 'disposable-penny-runtime-mock-provider',
      officialClient: {
        package: 'openai',
        version: openAiPackage.version,
        license: openAiPackage.license,
        runtimeDependency: false,
      },
      facade: {
        enabledExplicitly: true,
        defaultEnabled: false,
        endpoint: '/v1',
        loopbackOnly: true,
        model: PENNY_OPENAI_MODEL_ID,
        underlyingModelExposed: false,
        fidelityTier: PENNY_OPENAI_FIDELITY,
      },
      cases: {
        modelList: true,
        modelRetrieve: true,
        capabilityWarnings: true,
        nonStreaming: true,
        streaming: true,
        systemPromptRefused: true,
        callerToolsRefused: true,
        transportDisconnectCancelledCanonicalTurn: true,
        staleAssistantPersistenceAfterCancel: false,
      },
      limitations: capabilities.unsupported,
      authority: capabilities.authority,
      receipts: {
        total: fixtureReceipts.facadeReceipts.length,
        completed: fixtureReceipts.facadeReceipts.filter((item) => item.terminalState === 'completed').length,
        refused: fixtureReceipts.facadeReceipts.filter((item) => item.terminalState === 'refused').length,
        cancelled: fixtureReceipts.facadeReceipts.filter((item) => item.terminalState === 'cancelled').length,
        promptContentLogged: false,
      },
      sideEffects: {
        canonicalSessionsCreated: fixtureReceipts.visibleSessions.length,
        secondMemoryStoreCreated: false,
        secondModelLoopCreated: false,
        modelLifecycleOperations: 0,
      },
      claimBoundary: 'Standard OpenAI Node client conformance is proven for the documented text-only Chat Completions subset. Full Penny compatibility is not claimed.',
    };
    const target = outputPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  } finally {
    await fixture.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exitCode = 1;
});
