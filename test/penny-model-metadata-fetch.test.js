const assert = require('node:assert/strict');
const test = require('node:test');
const { createModelMetadataFetch } = require('../lib/penny-model-metadata-fetch');

test('LM Studio metadata uses the exact loaded alias and real context, ignoring a model’s advertised maximum', async () => {
  const standard = {
    data: [{ id: 'inkling-local', object: 'model' }, { id: 'unloaded', object: 'model' }],
  };
  let requestedNative = false;
  const metadataFetch = createModelMetadataFetch({
    nativeBase: 'http://127.0.0.1:1235/api/v1',
    fetchImpl: async (url) => {
      if (url.endsWith('/api/v1/models')) {
        requestedNative = true;
        return { ok: true, json: async () => ({ models: [{
          key: 'inkling-2-mini',
          type: 'llm',
          max_context_length: 1048576,
          loaded_instances: [{ id: 'inkling-local', config: { context_length: 16384 } }],
        }, {
          key: 'unloaded',
          type: 'llm',
          max_context_length: 32768,
          loaded_instances: [],
        }] }) };
      }
      return { ok: true, status: 200, json: async () => standard };
    },
  });
  const result = await metadataFetch('http://127.0.0.1:1235/v1/models', {});
  const { data } = await result.json();
  assert.equal(requestedNative, true);
  assert.equal(data[0].meta.n_ctx, 16384);
  assert.deepEqual(data[1], standard.data[1]);
});

test('LM Studio metadata leaves other origins untouched', async () => {
  const calls = [];
  const metadataFetch = createModelMetadataFetch({
    nativeBase: 'http://localhost:1234/api/v1',
    fetchImpl: async (url) => {
      calls.push(url);
      return { ok: true, json: async () => ({ data: [] }) };
    },
  });
  await metadataFetch('http://127.0.0.1:1234/v1/models', {});
  assert.deepEqual(calls, ['http://127.0.0.1:1234/v1/models']);
});
