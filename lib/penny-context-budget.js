'use strict';

/**
 * penny-context-budget — shared adaptive context-budget policy for Penny.
 *
 * CHAT AND TOOL LANES SHARE ONE POLICY. Both server.js (chat/route prompt
 * building) and lib/penny-tool-loop.js (tool-loop trimming) import THIS module
 * and call `defaultContextTokenBudget()` — so making that function resolve the
 * budget from the adaptive provider updates both lanes at once.
 *
 * Adaptive policy: the context window comes from the CURRENTLY SERVED model
 * (probed via `GET {base}/v1/models`, which llama.cpp/LM Studio report through
 * `n_ctx`/`n_ctx_train`), never a hard-coded 40k/50k/50176 assumption. When
 * the provider has detected a window, the budget ≈ 0.8 × window. Until the
 * first successful probe, the env override (`PENNY_CONTEXT_TOKEN_BUDGET`) or a
 * conservative default is used so startup remains safe.
 *
 * Emergency trimming stays EXPLICIT (auditable utility), but is no longer the
 * normal path: durable compaction (lib/penny-compaction.js) is what preserves
 * older-turn state while keeping the raw transcript intact.
 *
 * Estimation is deliberately conservative: ~4 chars/token for prose and
 * ~1 token per 4 decoded bytes for base64 images, plus per-message overhead.
 * It only needs to be directionally right; the hard provider limit stays the
 * final authority.
 */

const CHARS_PER_TOKEN = 4;
const IMAGE_TOKEN_DIVISOR = 16; // base64 chars → ~tokens (4/3 to bytes, /4 per token)
const MESSAGE_OVERHEAD_TOKENS = 8;

// Default before any probe has landed: conservative ~0.8 × 50k n_ctx.
const FALLBACK_BUDGET_TOKENS = 40000;

// Injected by server.js after the adaptive provider is created. Kept as a
// module-level mutable delegate so both lanes resolve the SAME window without
// import-order gymnastics. Always has budgetTokens: a real number.
let adaptiveDelegate = null;
function setAdaptiveBudgetDelegate(delegate) {
  if (delegate && typeof delegate.budgetTokens === 'function') {
    adaptiveDelegate = delegate;
  }
}

function defaultContextTokenBudget(env = process.env) {
  if (adaptiveDelegate && typeof adaptiveDelegate.budgetTokens === 'function') {
    const adaptive = adaptiveDelegate.budgetTokens(env);
    if (Number.isFinite(adaptive) && adaptive > 0) return Math.floor(adaptive);
  }
  const raw = Number(env.PENNY_CONTEXT_TOKEN_BUDGET);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return FALLBACK_BUDGET_TOKENS;
}

function estimateTokens(text) {
  const s = String(text || '');
  return Math.ceil(s.length / CHARS_PER_TOKEN);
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
      const s = String(url || '');
      const comma = s.indexOf(',');
      tokens += Math.ceil((comma >= 0 ? s.length - comma - 1 : s.length) / IMAGE_TOKEN_DIVISOR);
    }
  } else if (typeof images === 'string' && images) {
    const comma = images.indexOf(',');
    tokens += Math.ceil((comma >= 0 ? images.length - comma - 1 : images.length) / IMAGE_TOKEN_DIVISOR);
  }
  return tokens;
}

/**
 * Trim a message array to fit `budgetTokens`, dropping oldest first.
 * Returns a NEW array; input untouched. Guarantees:
 *  - every `system` message is PINNED (counted, never dropped — tool loops
 *    lead with several);
 *  - the last message is never dropped (the in-flight turn survives);
 *  - when budget >= estimate(input), returns a copy unchanged (no work).
 *  - order preserved.
 *
 * NOTE: this is the EXPLICIT emergency path, kept for hard guarantees when
 * compaction cannot run. Compaction (not trimming) is the normal path.
 */
function trimMessagesToTokenBudget(messages, {
  budgetTokens = defaultContextTokenBudget(),
} = {}) {
  const list = Array.isArray(messages) ? messages.filter(Boolean) : [];
  if (!list.length) return [];
  const costs = list.map(messageTokens);
  const keep = list.map(() => true);
  let total = costs.reduce((sum, c) => sum + c, 0);
  if (total <= budgetTokens) return list.slice();
  for (let i = 0; i < list.length - 1 && total > budgetTokens; i++) {
    if (list[i].role === 'system') continue;
    keep[i] = false;
    total -= costs[i];
  }
  return list.filter((_, i) => keep[i]);
}

/**
 * Explicit EMERGENCY trim: build the `messages` payload field after dropping
 * the oldest non-system turns that exceed the budget. Never silent — every
 * drop is logged with the count, budget, and lane tag. Returns `{}` (no
 * messages field) when there is nothing to drop, so callers can spread it.
 */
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
  estimateTokens,
  messageTokens,
  trimMessagesToTokenBudget,
  buildEmergencyTrimPayload,
  setAdaptiveBudgetDelegate,
  FALLBACK_BUDGET_TOKENS,
};