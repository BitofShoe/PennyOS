'use strict';

/**
 * penny-context-budget — keep the assembled prompt inside the model's context
 * window. The local llama.cpp route serves a hard n_ctx (50k on the current
 * Llama Control chat profile); oversized prompts do NOT compact, the provider
 * hard-fails and the turn dies with a stale error card. This gate trims the
 * OLDEST history turns until the estimated prompt fits a budget, always
 * keeping the newest turns (the in-flight user message survives).
 *
 * Estimation is deliberately conservative: ~4 chars/token for prose and
 * ~1 token per 4 decoded bytes for base64 images, plus per-message overhead.
 * It only needs to be directionally right; the hard provider limit stays the
 * final authority.
 */

const CHARS_PER_TOKEN = 4;
const IMAGE_TOKEN_DIVISOR = 16; // base64 chars → ~tokens (4/3 to bytes, /4 per token)
const MESSAGE_OVERHEAD_TOKENS = 8;

function defaultContextTokenBudget(env = process.env) {
  const raw = Number(env.PENNY_CONTEXT_TOKEN_BUDGET);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return 40000; // ~0.8 × 50k n_ctx: room for system prompt + max completion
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

module.exports = {
  defaultContextTokenBudget,
  estimateTokens,
  messageTokens,
  trimMessagesToTokenBudget,
};
