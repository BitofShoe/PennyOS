'use strict';

/**
 * Resolve the context window of the model that will actually receive this
 * request. A missing or ambiguous provider observation is UNKNOWN, never a
 * guessed numeric window.
 */

const CHARS_PER_TOKEN = 4;
const CONTEXT_WINDOW_UNKNOWN = 'context_window_unknown';
const CACHE_TTL_MS = 0;

function normalizeBase(base) {
  return String(base || '').replace(/\/+$/, '').replace(/\/v1$/, '');
}

function normalizeModelId(value) {
  return String(value || '').trim().toLowerCase();
}

function parseWindowFromMeta(meta = {}) {
  if (!meta || typeof meta !== 'object') return null;
  const candidates = [
    meta.n_ctx,
    meta.n_ctx_train,
    meta.context_length,
    meta.max_context_length,
    meta.max_model_len,
  ];
  for (const value of candidates) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return null;
}

function modelIdentifiers(model = {}) {
  return [
    model.id,
    model.model,
    model.name,
    ...(Array.isArray(model.aliases) ? model.aliases : []),
  ].map(normalizeModelId).filter(Boolean);
}

function eligibleModels(payload = {}) {
  const models = Array.isArray(payload?.data) ? payload.data : [];
  return models.filter((model) => model && typeof model === 'object' && (!model.object || model.object === 'model'));
}

/**
 * Select the configured model exactly (id/model/name/aliases). A singleton is
 * authoritative even when the provider exposes a stale alias: it is the only
 * model that can receive the request. An unmatched multi-model payload is
 * ambiguous and returns null.
 */
function windowFromModelsPayload(payload = {}, { modelId = '' } = {}) {
  const models = eligibleModels(payload);
  const requested = normalizeModelId(modelId);
  let selected = null;
  let match = '';
  if (requested) {
    selected = models.find((model) => modelIdentifiers(model)[0] === requested) || null;
    if (selected) match = 'exact';
    if (!selected) {
      selected = models.find((model) => modelIdentifiers(model).slice(1).includes(requested)) || null;
      if (selected) match = 'alias';
    }
  }
  if (!selected && models.length === 1) {
    [selected] = models;
    match = 'singleton';
  }
  if (!selected) return null;
  const parsed = parseWindowFromMeta(selected.meta)
    || (Number.isFinite(Number(selected.context_length)) && Number(selected.context_length) > 0
      ? Math.floor(Number(selected.context_length))
      : null);
  if (!parsed) return null;
  return {
    windowTokens: parsed,
    modelId: String(selected.id || selected.model || selected.name || ''),
    requestedModelId: String(modelId || ''),
    match,
  };
}

function unknownContext({ modelId = '', source = 'unprobed', reason = '', probedAtIso = '', details = {} } = {}) {
  return {
    ok: false,
    code: CONTEXT_WINDOW_UNKNOWN,
    message: 'The active model context window could not be proven from the provider.',
    windowTokens: null,
    modelId: String(modelId || ''),
    requestedModelId: String(modelId || ''),
    source,
    reason: reason || source,
    probedAtIso,
    details,
  };
}

function classifyMissingModel(payload, modelId) {
  const models = eligibleModels(payload);
  if (!models.length) return 'provider-reported-no-models';
  if (models.length > 1 && modelId) return 'active-model-not-found';
  if (models.length > 1) return 'active-model-ambiguous';
  return 'active-model-window-not-reported';
}

async function probeContextWindow({
  base = '',
  modelId = '',
  fetchImpl = null,
  timeoutMs = 4000,
  nowIso = () => new Date().toISOString(),
} = {}) {
  const probedAtIso = nowIso();
  const root = normalizeBase(base);
  if (!root) return unknownContext({ modelId, source: 'base-missing', probedAtIso });
  const fetchFn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  let raw = null;
  let providerStatus = null;
  if (fetchFn) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort('context-window-probe-timeout'), timeoutMs) : null;
    try {
      const response = await fetchFn(`${root}/v1/models`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller ? controller.signal : undefined,
      });
      providerStatus = Number(response?.status) || null;
      if (response?.ok) raw = await response.json();
    } catch (error) {
      return unknownContext({
        modelId,
        source: 'provider-unavailable',
        probedAtIso,
        details: { cause: String(error?.name || error?.message || error).slice(0, 120) },
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  } else {
    const { http, https } = requireHttpOnce();
    await new Promise((resolve) => {
      const lib = root.startsWith('https:') ? https : http;
      const request = lib.get(new URL(`${root}/v1/models`), { headers: { accept: 'application/json' }, timeout: timeoutMs }, (response) => {
        providerStatus = Number(response.statusCode) || null;
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          try { raw = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { raw = null; }
          resolve();
        });
      });
      request.on('timeout', () => { request.destroy(); resolve(); });
      request.on('error', () => resolve());
    });
  }
  if (!raw) {
    return unknownContext({ modelId, source: 'provider-unavailable', probedAtIso, details: { providerStatus } });
  }
  const found = windowFromModelsPayload(raw, { modelId });
  if (!found) {
    return unknownContext({
      modelId,
      source: 'provider-observation-incomplete',
      reason: classifyMissingModel(raw, modelId),
      probedAtIso,
      details: { modelCount: eligibleModels(raw).length },
    });
  }
  return { ok: true, ...found, source: 'provider', probedAtIso };
}

let httpModules = null;
function requireHttpOnce() {
  if (!httpModules) httpModules = { http: require('http'), https: require('https') };
  return httpModules;
}

function createContextWindowProvider({
  base = '',
  modelId = '',
  resolveModelId = null,
  fetchImpl = null,
  timeoutMs = 4000,
  ttlMs = CACHE_TTL_MS,
  computeBudget = (windowTokens) => windowTokens * 0.8,
  now = () => Date.now(),
  nowIso = () => new Date().toISOString(),
} = {}) {
  if (!base) throw new TypeError('createContextWindowProvider requires base');
  const root = normalizeBase(base);
  let cache = unknownContext({ modelId, source: 'unprobed' });
  let cacheAt = 0;
  let cacheObservationKey = '';
  let cacheRequestedModel = normalizeModelId(modelId);
  let probing = null;
  let probingKey = '';

  // Callers size conversation history from this. Unknown stays null; it is never
  // a guessed number.
  function budgetFor(entry) {
    const budget = entry?.ok === true ? Math.floor(Number(computeBudget(entry.windowTokens))) : NaN;
    return Number.isFinite(budget) && budget > 0 ? budget : null;
  }

  function activeModel(override = '') {
    return String(override || (typeof resolveModelId === 'function' ? resolveModelId() : '') || modelId || '').trim();
  }

  async function refresh({ modelId: override = '', observationKey = '' } = {}) {
    const requestedModel = activeModel(override);
    const key = `${normalizeModelId(requestedModel)}\n${String(observationKey || '')}`;
    if (probing && probingKey === key) return probing;
    probingKey = key;
    probing = probeContextWindow({ base: root, modelId: requestedModel, fetchImpl, timeoutMs, nowIso })
      .then((result) => {
        // A brief outage does not change how much the same model can hold.
        const sameModel = cacheRequestedModel === normalizeModelId(requestedModel);
        if (!result.ok && result.source === 'provider-unavailable' && cache.ok === true && sameModel) {
          return { ...cache, budgetTokens: budgetFor(cache), cacheStale: true, observationKey: cacheObservationKey };
        }
        cache = result;
        cacheAt = now();
        cacheObservationKey = String(observationKey || '');
        cacheRequestedModel = normalizeModelId(requestedModel);
        return { ...result, budgetTokens: budgetFor(result), cacheStale: false, observationKey: cacheObservationKey };
      })
      .finally(() => { probing = null; probingKey = ''; });
    return probing;
  }

  async function resolve(options = {}) {
    const requestedModel = activeModel(options.modelId);
    const observationKey = String(options.observationKey || '');
    const sameModel = cacheRequestedModel === normalizeModelId(requestedModel);
    const sameObservation = observationKey && cacheObservationKey === observationKey;
    const ttlFresh = ttlMs > 0 && (now() - cacheAt) < ttlMs;
    if (sameModel && ((sameObservation && cacheAt > 0) || (!observationKey && ttlFresh))) {
      return { ...cache, budgetTokens: budgetFor(cache), cacheStale: false, observationKey: cacheObservationKey };
    }
    return refresh({ modelId: requestedModel, observationKey });
  }

  function refetch(options = {}) {
    cacheAt = 0;
    cacheObservationKey = '';
    return refresh(options);
  }

  function currentWindow() {
    return cache.ok === true && Number.isFinite(cache.windowTokens) ? cache.windowTokens : null;
  }

  function currentBudget() {
    return budgetFor(cache);
  }

  function snapshot() {
    return { ...cache, budgetTokens: budgetFor(cache), ttlMs, observationKey: cacheObservationKey };
  }

  return { resolve, refetch, currentWindow, currentBudget, snapshot, probe: probeContextWindow };
}

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / CHARS_PER_TOKEN);
}

module.exports = {
  CONTEXT_WINDOW_UNKNOWN,
  CACHE_TTL_MS,
  probeContextWindow,
  windowFromModelsPayload,
  parseWindowFromMeta,
  normalizeModelId,
  createContextWindowProvider,
  estimateTokens,
};
