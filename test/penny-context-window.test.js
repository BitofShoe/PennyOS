'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_WINDOW_TOKENS,
  probeContextWindow,
  windowFromModelsPayload,
  parseWindowFromMeta,
  createContextWindowProvider,
} = require('../lib/penny-context-window');

function jsonResponse(payload) {
  return {
    ok: true,
    json: async () => payload,
  };
}

test('parseWindowFromMeta prefers n_ctx and falls through candidates', () => {
  assert.equal(parseWindowFromMeta({ n_ctx: 50176 }), 50176);
  assert.equal(parseWindowFromMeta({ n_ctx_train: 32768 }), 32768);
  assert.equal(parseWindowFromMeta({ context_length: 8192 }), 8192);
  assert.equal(parseWindowFromMeta({ max_model_len: 4096 }), 4096);
  assert.equal(parseWindowFromMeta({}), null);
  assert.equal(parseWindowFromMeta({ n_ctx: 0 }), null);
  assert.equal(parseWindowFromMeta({ n_ctx: 'nonsense' }), null);
  assert.equal(parseWindowFromMeta(null), null);
});

test('windowFromModelsPayload finds the first object:model with a window', () => {
  const payload = {
    data: [
      { object: 'embedding', id: 'embed-1', meta: { n_ctx: 999 } },
      { object: 'model', id: 'qwen3.8-27b@q6_k_xl', meta: { n_ctx: 50176 } },
    ],
  };
  const found = windowFromModelsPayload(payload);
  assert.equal(found.windowTokens, 50176);
  assert.equal(found.modelId, 'qwen3.8-27b@q6_k_xl');
});

test('windowFromModelsPayload falls back to top-level context_length', () => {
  const found = windowFromModelsPayload({
    data: [{ id: 'some-model', context_length: 16384 }],
  });
  assert.equal(found.windowTokens, 16384);
  assert.equal(found.modelId, 'some-model');
});

test('windowFromModelsPayload returns null when nothing reports a window', () => {
  assert.equal(windowFromModelsPayload({ data: [{ id: 'm', meta: {} }] }), null);
  assert.equal(windowFromModelsPayload({}), null);
  assert.equal(windowFromModelsPayload(null), null);
});

test('probeContextWindow returns provider window from a live probe', async () => {
  const fetchImpl = async () => jsonResponse({
    data: [{ object: 'model', id: 'served-model', meta: { n_ctx: 32768 } }],
  });
  const result = await probeContextWindow({ base: 'http://127.0.0.1:18080', fetchImpl });
  assert.equal(result.windowTokens, 32768);
  assert.equal(result.modelId, 'served-model');
  assert.equal(result.source, 'provider');
  assert.ok(result.probedAtIso);
});

test('probeContextWindow degrades to a conservative fallback when provider errors', async () => {
  const fetchImpl = async () => { throw new Error('connection refused'); };
  const result = await probeContextWindow({ base: 'http://127.0.0.1:18080', fetchImpl });
  assert.equal(result.windowTokens, DEFAULT_WINDOW_TOKENS);
  assert.equal(result.modelId, '');
  assert.equal(result.source, 'provider-unavailable');
});

test('probeContextWindow with no base short-circuits', async () => {
  const result = await probeContextWindow({ base: '' });
  assert.equal(result.source, 'fallback-no-base');
  assert.equal(result.windowTokens, DEFAULT_WINDOW_TOKENS);
});

test('provider resolves the adaptive budget from the served window', async () => {
  const fetchImpl = async () => jsonResponse({
    data: [{ object: 'model', id: 'm1', meta: { n_ctx: 50176 } }],
  });
  const provider = createContextWindowProvider({
    base: 'http://127.0.0.1:18080',
    fetchImpl,
    computeBudget: (w) => Math.floor(w * 0.8),
  });
  const resolved = await provider.resolve();
  assert.equal(resolved.windowTokens, 50176);
  assert.equal(resolved.budgetTokens, Math.floor(50176 * 0.8));
  assert.equal(resolved.source, 'provider');
});

test('provider picks up a model reload WITHOUT restart (TTL cache refresh)', async () => {
  let served = { object: 'model', id: 'model-a', meta: { n_ctx: 8192 } };
  const fetchImpl = async () => jsonResponse({ data: [served] });
  let clock = 1000;
  const provider = createContextWindowProvider({
    base: 'http://127.0.0.1:18080',
    fetchImpl,
    ttlMs: 1000,
    now: () => clock,
  });
  const first = await provider.resolve();
  assert.equal(first.windowTokens, 8192);

  // User reloads a different model with a different window; clock advances
  // past the TTL so the next resolve() re-probes instead of reusing cache.
  served = { object: 'model', id: 'model-b', meta: { n_ctx: 131072 } };
  clock += 2000;
  const second = await provider.resolve();
  assert.equal(second.windowTokens, 131072);
  assert.equal(second.modelId, 'model-b');
});

test('provider serves the cached window while the TTL is fresh (no hammering)', async () => {
  let probes = 0;
  const fetchImpl = async () => {
    probes += 1;
    return jsonResponse({ data: [{ object: 'model', id: 'm', meta: { n_ctx: 4096 } }] });
  };
  const provider = createContextWindowProvider({
    base: 'http://127.0.0.1:18080',
    fetchImpl,
    ttlMs: 60_000,
  });
  await provider.resolve();
  await provider.resolve();
  await provider.resolve();
  assert.equal(probes, 1, 'fresh cache should not re-probe');
});

test('provider degrade path keeps a workable budget when the provider dies', async () => {
  let fail = false;
  const fetchImpl = async () => {
    if (fail) throw new Error('provider down');
    return jsonResponse({ data: [{ object: 'model', id: 'm', meta: { n_ctx: 4096 } }] });
  };
  const provider = createContextWindowProvider({
    base: 'http://127.0.0.1:18080',
    fetchImpl,
    ttlMs: 1000,
  });
  const good = await provider.resolve();
  assert.equal(good.windowTokens, 4096);
  fail = true;
  const degraded = await provider.refetch();
  assert.equal(degraded.windowTokens, 4096, 'keeps last-known window on outage');
  assert.equal(degraded.source, 'provider');
});

test('provider exposes a synchronous currentBudget for hot paths', async () => {
  const provider = createContextWindowProvider({
    base: 'http://127.0.0.1:18080',
    fetchImpl: async () => jsonResponse({ data: [{ object: 'model', id: 'm', meta: { n_ctx: 2048 } }] }),
    computeBudget: (w) => w * 0.5,
  });
  assert.equal(provider.currentBudget(), Math.floor(DEFAULT_WINDOW_TOKENS * 0.8), 'default before first probe');
  await provider.resolve();
  assert.equal(provider.currentBudget(), 1024, 'adaptive after probe');
  const snap = provider.snapshot();
  assert.equal(snap.windowTokens, 2048);
  assert.equal(snap.source, 'provider');
});
