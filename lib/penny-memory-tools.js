'use strict';

// Two things Penny can do with her own memory: keep a fact for good, and look through
// older chats.

const { normalizeText } = require('./penny-memory');
const { words } = require('./penny-past-chats');

const MEMORY_TOOL_NAMES = new Set(['remember', 'search_past_chats']);

const MEMORY_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'remember',
      description: 'Keep something about the user for good, across all chats: their name for things, people and pets, likes, decisions, ongoing projects. Use it when they tell you something lasting or correct something you had saved. Not for small talk or what they are doing this minute.',
      parameters: {
        type: 'object',
        properties: {
          fact: { type: 'string', description: 'One short sentence the way the user would say it, like "My cat is called Tom". Leave out when only forgetting.' },
          forget: { type: 'string', description: 'With a new fact: the old fact it replaces. On its own: what they asked you to forget, in a few words, like "the cat".' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_past_chats',
      description: 'Look through older chats with this user. Use it when they refer to something from before that is not in your notes.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'What it was about, in a few words.' } }, required: ['query'], additionalProperties: false },
    },
  },
];

// "Forget about my cat", not "don't forget my appointment" or "forget it".
const asksToForget = (text = '') => /(?:^|[.!?,;\n]\s*|\b(?:please|just|now|penny|(?:can|could|would|should) you|you (?:can|should)|(?:want|need|like) you to),?\s+)forget (?!it\b|this one\b)(?:about|that|what|everything|my|the|where|who|i|we|all)\b|\b(?:delete|erase|remove)\b.{0,40}\b(?:from|in) your memory\b/i.test(text);

const share = (part, whole) => (part.length ? part.filter((word) => whole.has(word)).length / part.length : 0);

function createMemoryTools({ searchPastChats, readFacts, saveFacts, forgetPastChats = null } = {}) {
  function remember(args, { sessionId, said, latest = '' }) {
    const fact = normalizeText(args.fact || '').slice(0, 240);
    const forget = normalizeText(args.forget || '');
    if (!fact && !forget) throw new Error('Give a fact to keep, or a saved fact to forget.');
    const theirs = new Set(words(said));
    // What a web page or file says, or what Penny guessed, is not something they told her.
    if (fact && share(words(fact), theirs) < 0.5) throw new Error('That is not something the user said in this chat, so it was not saved. Only save what they told you, in their words.');
    const memory = readFacts(sessionId);
    const facts = Array.isArray(memory.memories) ? memory.memories : [];
    let dropped = null;
    if (forget) {
      const wanted = words(forget);
      const best = facts.map((item) => ({ item, score: share(wanted, new Set(words(item.text))) })).sort((left, right) => right.score - left.score)[0];
      if (best?.score >= 0.6 && words(best.item.text).some((word) => theirs.has(word))) dropped = best.item;
    }
    let chatsForgotten = 0;
    if (!fact) {
      // Forgetting for good needs their own request, about this very thing.
      if (!asksToForget(latest || said) || !share(words(forget), theirs)) throw new Error('The user did not ask to forget that.');
      chatsForgotten = Number(forgetPastChats?.(forget)) || 0;
      if (!dropped && !chatsForgotten) throw new Error('Nothing is saved about that. If they mean a reminder or a job, call cancel_reminder instead.');
    }
    saveFacts(sessionId, {
      ...memory,
      memories: [
        ...(fact ? [{ text: fact, kind: 'explicit', source: 'explicit', ts: Date.now(), evidence: [] }] : []),
        ...facts.filter((item) => item !== dropped),
      ],
    });
    return { saved: fact, forgot: dropped?.text || (fact ? '' : forget), chatsForgotten };
  }

  async function run(name, args = {}, context = {}) {
    try {
      if (name === 'remember') {
        const data = remember(args, context);
        return { ok: true, label: data.saved ? `remembered: ${data.saved}` : `forgot: ${data.forgot}`, data };
      }
      const query = normalizeText(args.query || '');
      if (!query) throw new Error('Say what to look for.');
      const found = await searchPastChats({ query, sessionId: context.sessionId });
      return { ok: true, label: `looked through older chats for "${query}"`, data: { query, found } };
    } catch (error) {
      return { ok: false, label: name === 'remember' ? 'did not save that' : 'could not look through older chats', data: { error: error.message } };
    }
  }

  return { run };
}

function renderMemoryToolResult(name, data = {}) {
  if (name === 'remember') return [data.saved ? `Saved for good: ${data.saved}` : '', data.forgot ? `Forgotten: ${data.forgot}` : '', data.chatsForgotten ? `Also dropped from what you can recall: ${data.chatsForgotten} older messages. The chats themselves are still in History, where they can delete them.` : ''].filter(Boolean).join('\n');
  if (!data.found?.length) return `Nothing about "${data.query}" in older chats. Tell them you don't remember; do not guess.`;
  return data.found.map((row) => `${row.day}\n  They said: ${row.said}\n  You answered (may have been a guess): ${row.answered}`).join('\n');
}

module.exports = { MEMORY_TOOLS, MEMORY_TOOL_NAMES, asksToForget, createMemoryTools, renderMemoryToolResult };
