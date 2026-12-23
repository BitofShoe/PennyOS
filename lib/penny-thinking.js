'use strict';

// How long Penny may think before she answers. One place decides it, so the chat
// picker, a model's own default and every kind of server agree.
//
// auto   answers casual chat straight away and thinks once there is work to do
// quick  never stops to think
// medium thinks before every answer
// deep   thinks for as long as the model wants, with no limit
const THINKING_LEVELS = ['auto', 'quick', 'medium', 'deep'];

// Older per-model settings used these names.
const OLD_NAMES = { default: 'auto', off: 'quick', short: 'medium', full: 'deep' };

// Limits exist to stop a model that is going in circles, not to hurry one that is
// getting somewhere: ordinary thinking ends well before them. In plain chat that takes
// less room: some models will spend a minute deciding how to say hello.
const LIMITS = {
  auto: { chat: 0, working: 2000 },
  quick: { chat: 0, working: 0 },
  medium: { chat: 1600, working: 6000 },
  deep: { chat: -1, working: -1 },
};

// Some models take a level by name instead of a length. "auto" stays low because
// those models start at their highest, which can mean minutes before "hello".
const NAMED = { auto: 'low', quick: 'low', medium: 'medium', deep: 'high' };

function normalizeThinkingLevel(value, fallback = 'auto') {
  const name = String(value || '').trim().toLowerCase();
  if (THINKING_LEVELS.includes(name)) return name;
  return OLD_NAMES[name] || fallback;
}

function thinkingLimit(level, working = false) {
  const limits = LIMITS[normalizeThinkingLevel(level)];
  return working ? limits.working : limits.chat;
}

function namedThinkingLevel(level, supported = []) {
  const name = NAMED[normalizeThinkingLevel(level)];
  return supported.includes(name) ? name : '';
}

// The length limit is not always kept: models that take a level by name ignore it, and
// Gemma does after a tool result. So Penny counts as well and cuts in herself. A little
// is allowed at every level, because some models cannot decide to use a tool without it.
const SMALLEST_CUT = { quick: 60, auto: 140 };

function thinkingCutoff({ level = 'auto', working = false, ownEngine = false } = {}) {
  const chosen = normalizeThinkingLevel(level);
  if (!ownEngine) return 0;
  const limit = thinkingLimit(chosen, working);
  return limit < 0 ? Infinity : Math.max(limit, SMALLEST_CUT[chosen] || 0);
}

// Going in circles: the same stretch of words four times in a row at the very end.
// Gives back the thinking with a single round of it left, or '' when all is well.
function withoutCircles(thought = '') {
  const text = String(thought).trimEnd();
  for (let size = 16; size * 4 <= text.length && size <= 400; size += 1) {
    const round = text.slice(-size);
    let start = text.length - size;
    while (start >= size && text.slice(start - size, start) === round) start -= size;
    if (text.length - start >= size * 4 && /[a-z]{3}/i.test(round)) return text.slice(0, start + size);
  }
  return '';
}

// Fields for one request. Penny's own engine takes a length limit and, where the
// model knows them, a named level. Other servers only get a level the user chose:
// "auto" leaves them exactly as they are set up.
function thinkingRequestFields({ level = 'auto', working = false, ownEngine = false, supportedLevels = [] } = {}) {
  const chosen = normalizeThinkingLevel(level);
  if (ownEngine) {
    const named = namedThinkingLevel(chosen, supportedLevels);
    return { thinking_budget_tokens: thinkingLimit(chosen, working), ...(named ? { reasoning_effort: named } : {}) };
  }
  return chosen === 'auto' ? {} : { reasoning_effort: NAMED[chosen] };
}

module.exports = { THINKING_LEVELS, namedThinkingLevel, normalizeThinkingLevel, thinkingCutoff, thinkingLimit, thinkingRequestFields, withoutCircles };
