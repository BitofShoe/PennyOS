'use strict';

/** Shared request-aware context budgeting for chat and tool lanes. */

const { createProviderError } = require('./penny-provider-errors');

const CHARS_PER_TOKEN = 4;
const IMAGE_TOKEN_DIVISOR = 16;
const MESSAGE_OVERHEAD_TOKENS = 8;
const REQUEST_FRAMING_TOKENS = 64;
const FALLBACK_BUDGET_TOKENS = 40000;

let adaptiveDelegate = null;
function setAdaptiveBudgetDelegate(delegate) {
  adaptiveDelegate = delegate && typeof delegate.budgetTokens === 'function' ? delegate : null;
}

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / CHARS_PER_TOKEN);
}

function jsonTokens(value) {
  if (value === null || value === undefined) return 0;
  try { return estimateTokens(JSON.stringify(value)); } catch { return 0; }
}

function calculateRequestTokenBudget({
  windowTokens,
  maxOutputTokens = 0,
  tools = null,
  responseFormat = null,
  extraReserveTokens = 0,
} = {}) {
  const window = Number(windowTokens);
  if (!Number.isFinite(window) || window <= 0) {
    return {
      ok: false,
      code: 'context_window_unknown',
      message: 'A provider-reported active-model context window is required.',
      windowTokens: null,
      promptBudgetTokens: null,
    };
  }
  const outputTokens = Math.max(0, Math.floor(Number(maxOutputTokens) || 0));
  const toolSchemaTokens = jsonTokens(Array.isArray(tools) && tools.length ? tools : null);
  const responseFormatTokens = jsonTokens(responseFormat);
  const extraTokens = Math.max(0, Math.floor(Number(extraReserveTokens) || 0));
  const reservedTokens = REQUEST_FRAMING_TOKENS + outputTokens + toolSchemaTokens + responseFormatTokens + extraTokens;
  const promptBudgetTokens = Math.floor(window) - reservedTokens;
  if (promptBudgetTokens <= 0) {
    return {
      ok: false,
      code: 'context_budget_exhausted',
      message: 'The request reserves more tokens than the active model context window.',
      windowTokens: Math.floor(window),
      promptBudgetTokens: 0,
      reservedTokens,
      outputTokens,
      toolSchemaTokens,
      responseFormatTokens,
      extraReserveTokens: extraTokens,
    };
  }
  return {
    ok: true,
    windowTokens: Math.floor(window),
    promptBudgetTokens,
    reservedTokens,
    outputTokens,
    toolSchemaTokens,
    responseFormatTokens,
    extraReserveTokens: extraTokens,
  };
}

function defaultContextTokenBudget(options = {}) {
  // Unified semantics (2026-12-15 merge): adaptive delegate when it can
  // prove a window, else PENNY_CONTEXT_TOKEN_BUDGET env, else the
  // conservative fallback. This tree's callers and tests contract on a
  // concrete number here; contextBudgetForRequest keeps the installed
  // line's fail-closed request-aware path for callers that opt into it.
  const env = options && typeof options === 'object' && !Array.isArray(options) && ('PENNY_CONTEXT_TOKEN_BUDGET' in options || options === process.env)
    ? options
    : process.env;
  if (adaptiveDelegate) {
    const value = adaptiveDelegate.budgetTokens(options);
    if (value && typeof value === 'object') {
      if (value.ok === true && Number.isFinite(value.promptBudgetTokens) && value.promptBudgetTokens > 0) {
        return Math.floor(value.promptBudgetTokens);
      }
    } else if (Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
  }
  const raw = Number(env.PENNY_CONTEXT_TOKEN_BUDGET);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return FALLBACK_BUDGET_TOKENS;
}

function contextBudgetError(code = 'context_window_unknown', message = 'The active model context window is unknown.') {
  const error = createProviderError({
    code,
    provider: 'local',
    operation: 'context-budget',
    retryable: code === 'context_window_unknown',
  });
  error.statusCode = code === 'context_budget_exhausted' ? 413 : 503;
  error.causeMessage = message;
  return error;
}

function messageTokens(msg) {
  if (!msg || typeof msg !== 'object') return 0;
  let tokens = MESSAGE_OVERHEAD_TOKENS;
  const content = msg.content;
  if (typeof content === 'string') tokens += estimateTokens(content);
  else if (Array.isArray(content)) {
    for (const part of content) {
      if (!part) continue;
      if (part.type === 'text') tokens += estimateTokens(part.text);
      else if (part.type === 'image_url') {
        const url = String(part.image_url?.url || part.image_url || '');
        const comma = url.indexOf(',');
        tokens += Math.ceil((comma >= 0 ? url.length - comma - 1 : url.length) / IMAGE_TOKEN_DIVISOR);
      }
    }
  }
  const images = msg.images;
  if (Array.isArray(images)) {
    for (const url of images) {
      const text = String(url || '');
      const comma = text.indexOf(',');
      tokens += Math.ceil((comma >= 0 ? text.length - comma - 1 : text.length) / IMAGE_TOKEN_DIVISOR);
    }
  } else if (typeof images === 'string' && images) {
    const comma = images.indexOf(',');
    tokens += Math.ceil((comma >= 0 ? images.length - comma - 1 : images.length) / IMAGE_TOKEN_DIVISOR);
  }
  return tokens;
}

function trimMessagesToTokenBudget(messages, { budgetTokens } = {}) {
  if (!Number.isFinite(budgetTokens) || budgetTokens <= 0) {
    throw contextBudgetError('context_window_unknown', 'Trimming requires an explicit request budget derived from the active model window.');
  }
  const list = Array.isArray(messages) ? messages.filter(Boolean) : [];
  if (!list.length) return [];
  const costs = list.map(messageTokens);
  const keep = list.map(() => true);
  let total = costs.reduce((sum, cost) => sum + cost, 0);
  if (total <= budgetTokens) return list.slice();
  for (let index = 0; index < list.length - 1 && total > budgetTokens; index += 1) {
    if (list[index].role === 'system') continue;
    keep[index] = false;
    total -= costs[index];
  }
  return list.filter((_, index) => keep[index]);
}

function buildEmergencyTrimPayload(rawMessages, budgetTokens, laneTag) {
  const messages = trimMessagesToTokenBudget(rawMessages || [], { budgetTokens });
  const trimmed = (rawMessages || []).length - messages.length;
  if (trimmed > 0) {
    console.log(`[penny:emergency-trim] ${laneTag}: dropped ${trimmed} oldest turn(s); budget=${budgetTokens}`);
  }
  return messages.length ? { messages } : {};
}

module.exports = {
  defaultContextTokenBudget,
  calculateRequestTokenBudget,
  contextBudgetError,
  estimateTokens,
  messageTokens,
  trimMessagesToTokenBudget,
  buildEmergencyTrimPayload,
  setAdaptiveBudgetDelegate,
  REQUEST_FRAMING_TOKENS,
  FALLBACK_BUDGET_TOKENS,
};
