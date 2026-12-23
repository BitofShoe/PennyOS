'use strict';

function readLoadedWindows(payload) {
  const windows = new Map();
  const models = Array.isArray(payload?.models) ? payload.models : [];
  for (const model of models) {
    if (model?.type !== 'llm' || !Array.isArray(model.loaded_instances)) continue;
    for (const instance of model.loaded_instances) {
      const id = String(instance?.id || '').trim();
      const context = instance?.config?.context_length;
      if (!id || !Number.isSafeInteger(context) || context <= 0) continue;
      const previous = windows.get(id);
      windows.set(id, previous === undefined || previous === context ? context : null);
    }
  }
  return windows;
}

// llama-server lists the context a model was trained for; /props has the
// context it was actually started with, which is the one that matters.
function withServedContext(fetchImpl) {
  return async (url, init) => {
    const response = await fetchImpl(url, init);
    if (!response?.ok || !/\/v1\/models$/.test(String(url))) return response;
    const data = await response.json();
    const models = Array.isArray(data?.data) ? data.data : [];
    if (models.length === 1) {
      try {
        const props = await fetchImpl(String(url).replace(/\/v1\/models$/, '/props'), init);
        const served = props?.ok ? Number((await props.json())?.default_generation_settings?.n_ctx) : 0;
        if (Number.isFinite(served) && served > 0) {
          data.data = [{ ...models[0], meta: { ...models[0].meta, n_ctx: Math.floor(served) } }];
        }
      } catch {
        // Not a llama.cpp server; its own model list stands.
      }
    }
    return { ok: true, status: response.status, json: async () => data };
  };
}

function createModelMetadataFetch({ nativeBase = '', apiKey = '', fetchImpl = fetch } = {}) {
  if (!nativeBase) return withServedContext(fetchImpl);
  const nativeModelsUrl = `${nativeBase.replace(/\/+$/, '')}/models`;

  return async (url, init) => {
    const headers = { ...init?.headers, ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
    const request = { ...init, headers, redirect: 'error' };
    const response = await fetchImpl(url, request);
    if (!response.ok) return response;
    const data = await response.json();

    let loaded = new Map();
    try {
      if (new URL(nativeModelsUrl).origin === new URL(url).origin) {
        const nativeResponse = await fetchImpl(nativeModelsUrl, request);
        if (nativeResponse.ok) loaded = readLoadedWindows(await nativeResponse.json());
      }
    } catch {
      // Older LM Studio builds still expose their OpenAI-compatible metadata.
    }

    const models = Array.isArray(data?.data) ? data.data : [];
    const merged = models.map((model) => {
      const windowTokens = loaded.get(model?.id);
      if (!windowTokens) return model;
      return { ...model, meta: { ...model.meta, n_ctx: windowTokens }, context_length: windowTokens };
    });
    const listed = new Set(models.map((model) => model?.id));
    for (const [id, windowTokens] of loaded) {
      if (!windowTokens || listed.has(id)) continue;
      merged.push({ id, object: 'model', context_length: windowTokens });
    }
    return { ok: true, status: response.status, json: async () => ({ ...data, data: merged }) };
  };
}

module.exports = { createModelMetadataFetch, withServedContext };
