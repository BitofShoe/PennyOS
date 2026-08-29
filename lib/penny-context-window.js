'use strict';

/**
 * penny-context-window — model-adaptive context-window detection for the Penny
 * runtime. Penny is used against locally-served models whose context window can
 * change whenever the user reloads a different model in the provider (LM Studio
 * / llama.cpp). Historically the runtime assumed a fixed budget (40k tokens);
 * that assumption is forbidden here. This module derives the adaptive budget
 * from the CURRENTLY SERVED model's reported window.
 *
 * Detection: `GET {base}/v1/models` → first model with `object: model` whose
 * meta exposes `n_ctx` (llama.cpp), falling back to `n_ctx_train`, then
 * `context_length` (OpenAI-compatible providers), then `max_context_length`.
 * If the provider reports none, we fall back to a conservative constant so
 * penalties stay on the explicit/auditable side, never a silent assumption.
 *
 * The detector is TTL-cached: a model reload mid-session is picked up without
 * a Penny restart (acceptance criterion 1), while hot chat lanes don't hammer
 * the provider on every turn.
 */

const CHARS_PER_TOKEN = 4;

const DEFAULT_WINDOW_TOKENS = 32768; // conservative floor when provider reports nothing
const DEFAULT_BUDGET_FRACTION = 0.8; // leave room for system prompt + generation
const CACHE_TTL_MS = 30_000;

function normalizeBase(base) {
  // Strip trailing slashes AND a trailing `/v1`: callers append `/v1/models`
  // themselves, and PENNY_LMSTUDIO_BASE conventionally already ends in `/v1`.
  return String(base || '').replace(/\/+$/, '').replace(/\/v1$/, '');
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

function windowFromModelsPayload(payload = {}) {
  const models = Array.isArray(payload?.data) ? payload.data : [];
  for (const model of models) {
    if (!model || typeof model !== 'object') continue;
    if (model.object && model.object !== 'model') continue;
    const parsed = parseWindowFromMeta(model.meta);
    if (parsed) return { windowTokens: parsed, modelId: String(model.id || model.model || '') };
    if (Number.isFinite(Number(model.context_length)) && Number(model.context_length) > 0) {
      return { windowTokens: Math.floor(Number(model.context_length)), modelId: String(model.id || model.model || '') };
    }
  }
  return null;
}

/**
 * Probe the provider for the served model's context window.
 * Returns { windowTokens, modelId, probedAtIso, source } or
 * { windowTokens: DEFAULT_WINDOW_TOKENS, modelId: '', probedAtIso, source: 'fallback' }.
 * Never rejects for provider unavailability — the caller keeps a workable budget.
 */
async function probeContextWindow({
  base = '',
  fetchImpl = null,
  timeoutMs = 4000,
  nowIso = () => new Date().toISOString(),
} = {}) {
  const fetchFn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const root = normalizeBase(base);
  if (!root) return { windowTokens: DEFAULT_WINDOW_TOKENS, modelId: '', probedAtIso: nowIso(), source: 'fallback-no-base' };
  let raw = null;
  if (fetchFn) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchFn(`${root}/v1/models`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller ? controller.signal : undefined,
      });
      if (response.ok) raw = await response.json();
    } catch {
      raw = null;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (raw) {
      const found = windowFromModelsPayload(raw);
      if (found && found.windowTokens > 0) {
        return { ...found, probedAtIso: nowIso(), source: 'provider' };
      }
    }
    return { windowTokens: DEFAULT_WINDOW_TOKENS, modelId: '', probedAtIso: nowIso(), source: 'provider-unavailable' };
  }
  // No fetch available in this environment: try the synchronous http(s) modules.
  const { http, https } = requireHttpOnce();
  await new Promise((resolve) => {
    const lib = root.startsWith('https:') ? https : http;
    const url = new URL(`${root}/v1/models`);
    const request = lib.get(url, { headers: { accept: 'application/json' }, timeout: timeoutMs }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        try {
          const body = Buffer.concat(chunks).toString('utf8');
          const found = windowFromModelsPayload(JSON.parse(body));
          if (found && found.windowTokens > 0) raw = found;
        } catch { /* provider-unavailable path below */ }
        resolve();
      });
    });
    request.on('timeout', () => { request.destroy(); resolve(); });
    request.on('error', () => resolve());
  });
  if (raw && raw.windowTokens > 0) {
    return { ...raw, probedAtIso: nowIso(), source: 'provider' };
  }
  return { windowTokens: DEFAULT_WINDOW_TOKENS, modelId: '', probedAtIso: nowIso(), source: 'provider-unavailable' };
}

let httpModules = null;
function requireHttpOnce() {
  if (!httpModules) {
    // eslint-disable-next-line global-require
    httpModules = { http: require('http'), https: require('https') };
  }
  return httpModules;
}

/**
 * Create a shared, TTL-cached context-window provider.
 * `computeBudget(windowTokens)` maps a window to the adaptive prompt budget.
 */
function createContextWindowProvider({
  base = '',
  fetchImpl = null,
  timeoutMs = 4000,
  ttlMs = CACHE_TTL_MS,
  computeBudget = (windowTokens) => Math.max(1024, Math.floor(windowTokens * DEFAULT_BUDGET_FRACTION)),
  defaultBudget = Math.floor(DEFAULT_WINDOW_TOKENS * DEFAULT_BUDGET_FRACTION),
  now = () => Date.now(),
  nowIso = () => new Date().toISOString(),
} = {}) {
  if (!base) throw new TypeError('createContextWindowProvider requires base');
  const root = normalizeBase(base);
  let cache = { windowTokens: null, modelId: '', at: 0, source: 'unprobed', probedAtIso: '' };
  let probing = null;

  async function refresh() {
    if (probing) return probing;
    probing = (async () => {
      const probed = await probeContextWindow({ base: root, fetchImpl, timeoutMs, nowIso });
      if (probed.source === 'provider') {
        cache = {
          windowTokens: probed.windowTokens,
          modelId: probed.modelId,
          at: now(),
          source: 'provider',
          probedAtIso: probed.probedAtIso,
        };
      }
      return cache;
    })().finally(() => { probing = null; });
    return probing;
  }

  /**
   * Resolve the current window + budget, probing when the cache is stale.
   * Returns { windowTokens, modelId, budgetTokens, source, cacheStale, probedAtIso }.
   * Never throws: provider outages degrade to the previous (or default) budget.
   */
  async function resolve() {
    const stale = !cache.windowTokens || (now() - cache.at) >= ttlMs;
    let current = cache;
    if (stale) {
      try { current = await refresh(); } catch { current = cache; }
    }
    if (!current || !current.windowTokens) {
      current = { windowTokens: DEFAULT_WINDOW_TOKENS, modelId: '', at: now(), source: 'fallback', probedAtIso: nowIso() };
    }
    const windowTokens = current.windowTokens;
    return {
      windowTokens,
      modelId: current.modelId || '',
      budgetTokens: computeBudget(windowTokens),
      source: current.source || 'fallback',
      cacheStale: stale,
      probedAtIso: current.probedAtIso || '',
    };
  }

  /** Force a fresh probe now; returns the same shape as resolve(). */
  function refetch() {
    cache.at = 0;
    return resolve();
  }

  /** Synchronous last-known budget (no I/O) for hot paths that can't await. */
  function currentBudget() {
    if (cache.windowTokens) return computeBudget(cache.windowTokens);
    return defaultBudget;
  }

  function snapshot() {
    return {
      windowTokens: cache.windowTokens || DEFAULT_WINDOW_TOKENS,
      modelId: cache.modelId || '',
      budgetTokens: currentBudget(),
      source: cache.source || 'unprobed',
      probedAtIso: cache.probedAtIso || '',
      ttlMs,
    };
  }

  return { resolve, refetch, currentBudget, snapshot, probe: probeContextWindow };
}

function estimateTokens(text) {
  const s = String(text || '');
  return Math.ceil(s.length / CHARS_PER_TOKEN);
}

module.exports = {
  DEFAULT_WINDOW_TOKENS,
  DEFAULT_BUDGET_FRACTION,
  CACHE_TTL_MS,
  probeContextWindow,
  windowFromModelsPayload,
  parseWindowFromMeta,
  createContextWindowProvider,
  estimateTokens,
};