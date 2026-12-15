'use strict';

const { messageTokens, estimateTokens } = require('./penny-context-budget');
const { createProviderError } = require('./penny-provider-errors');

function buildToolContextPayload(messages, budget, lane, userText, model = '') {
  if (!Number.isFinite(budget) || budget <= 0) {
    throw createProviderError({ code: 'context_window_unknown', operation: lane });
  }

  const activeRequest = messages.findLast((message) => message?.role === 'user' && message.content === userText);
  const exchanges = new Map();
  const groups = [];
  for (const message of messages) {
    if (!message) continue;
    if (message.role === 'tool') {
      exchanges.get(message.tool_call_id)?.messages.push(message);
      continue;
    }
    const group = { messages: [message], pinned: message.role === 'system' || message === activeRequest };
    groups.push(group);
    for (const call of message.tool_calls || []) {
      if (call.id) exchanges.set(call.id, group);
    }
  }

  // Keep the user’s current request and latest result together. Evict a
  // function-call message and all of its responses as a single exchange.
  const last = groups.at(-1);
  if (last) last.pinned = true;
  const latestExchange = [...exchanges.values()].at(-1);
  if (latestExchange) latestExchange.pinned = true;
  let total = 0;
  for (const group of groups) {
    group.tokens = group.messages.reduce((sum, message) => (
      sum + messageTokens(message) + (message.tool_calls ? estimateTokens(JSON.stringify(message.tool_calls)) : 0)
    ), 0);
    total += group.tokens;
  }
  for (const group of groups) {
    if (total <= budget) break;
    if (group.pinned) continue;
    total -= group.tokens;
    group.messages = [];
  }
  if (total > budget) {
    throw createProviderError({ code: 'context_budget_exhausted', operation: lane });
  }
  const retained = groups.flatMap((group) => group.messages);
  if (retained.length < messages.length) {
    console.log(`[penny:emergency-trim] ${lane}: removed ${messages.length - retained.length} history messages; budget=${budget}`);
  }
  if (/^qwen3(?:[.\-_]|$)/i.test(model.split('/').at(-1))) {
    // Qwen's chat template requires system messages at the beginning.
    // Keep verification and repair guidance trusted without threading a
    // system turn between an assistant call and its tool responses.
    const system = retained.filter(message => message.role === 'system');
    if (system.length) {
      return { messages: [
        { role: 'system', content: system.map(message => message.content).join('\n\n') },
        ...retained.filter(message => message.role !== 'system'),
      ] };
    }
  }
  return { messages: retained };
}

module.exports = { buildToolContextPayload };
