'use strict';

// How long Penny may think before she answers. One place decides it, so the chat
// picker, a model's own default and every kind of server agree.
//
// auto   answers casual chat straight away and thinks once there is work to do
// off    never stops to think
// low .. xhigh   thinks before every answer, for longer and longer
// max    thinks for as long as the model wants
const THINKING_LEVELS = ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max'];

// Names used by older settings.
const OLD_NAMES = { default: 'auto', quick: 'off', none: 'off', short: 'medium', deep: 'high', full: 'high' };

// Limits exist to stop a model that is going in circles, not to hurry one that is
// getting somewhere: ordinary thinking ends well before them. In plain chat that takes
// less room: some models will spend a minute deciding how to say hello.
const LIMITS = {
  auto: { chat: 0, seeing: 200, working: 2000 },
  off: { chat: 0, working: 0 },
  low: { chat: 600, working: 2000 },
  medium: { chat: 1600, working: 6000 },
  high: { chat: 6000, working: 12000 },
  xhigh: { chat: 16000, working: 24000 },
  max: { chat: -1, working: -1 },
};

// Every name a model may know a level by, from none at all to the most.
const NAMED_LEVELS = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const STRENGTH = { off: 0, none: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6 };

function normalizeThinkingLevel(value, fallback = 'auto') {
  const name = String(value || '').trim().toLowerCase();
  if (THINKING_LEVELS.includes(name)) return name;
  return OLD_NAMES[name] || fallback;
}

// No model knows every level. The nearest one below the choice is used, or the lowest
// one there is when nothing is below. Thinking a little never turns into not thinking.
// "auto" stays low because some models start at their highest, which can mean minutes
// before "hello".
function namedThinkingLevel(level, supported = []) {
  const chosen = normalizeThinkingLevel(level);
  const wanted = STRENGTH[chosen === 'auto' ? 'low' : chosen];
  const known = NAMED_LEVELS.filter((name) => supported.includes(name) && (wanted === 0 || STRENGTH[name] > 0));
  return known.filter((name) => STRENGTH[name] <= wanted).pop() || known[0] || '';
}

// Which levels a model's chat template knows, read from the lines about effort.
function levelsInTemplate(template = '') {
  if (!/reasoning_effort/.test(template)) return [];
  const lines = String(template).split('\n').filter((line) => /effort/i.test(line)).join('\n');
  const found = NAMED_LEVELS.filter((name) => new RegExp(`['"]${name}['"]`).test(lines));
  // One name is only the template's default: it passes on whatever it is given.
  return found.length > 1 ? found : ['low', 'medium', 'high'];
}

// A server that refuses a level often lists the ones it has.
function levelsInRefusal(message = '', refused = '') {
  const text = String(message);
  if (!/effort|reasoning|thinking/i.test(text)) return [];
  return NAMED_LEVELS.filter((name) => name !== refused && new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'i').test(text.replace(/\bis not\b[^,.:]*/i, '')));
}

// `seeing`: there is a picture in what they are talking about. Answering about one off the top
// of her head goes wrong two times out of three; a few seconds of thought put that right.
function thinkingLimit(level, working = false, seeing = false) {
  const limits = LIMITS[normalizeThinkingLevel(level)];
  return working ? limits.working : (seeing && limits.seeing) || limits.chat;
}

// The length limit is not always kept: models that take a level by name ignore it, and
// Gemma does after a tool result. So Penny counts as well and cuts in herself. A little
// is allowed at every level, because some models cannot decide to use a tool without it.
const SMALLEST_CUT = { off: 60, auto: 140 };

// `brief` is for a moment that needs no thought, whatever level is chosen.
function thinkingCutoff({ level = 'auto', working = false, seeing = false, ownEngine = false, brief = false } = {}) {
  const chosen = brief ? 'off' : normalizeThinkingLevel(level);
  if (!ownEngine) return 0;
  const limit = thinkingLimit(chosen, working, seeing);
  return limit < 0 ? Infinity : Math.max(limit, SMALLEST_CUT[chosen] || 0);
}

// Going in circles: the same stretch of words four times in a row at the very end.
// Gives back the thinking with a single round of it left, or '' when all is well.
// A list or code may repeat a line for good reason, so answers are given more rounds.
function withoutCircles(thought = '', { rounds = 4, least = 0 } = {}) {
  const text = String(thought).trimEnd();
  for (let size = 16; size * rounds <= text.length && size <= 400; size += 1) {
    const round = text.slice(-size);
    let start = text.length - size;
    while (start >= size && text.slice(start - size, start) === round) start -= size;
    // A line of dashes is a line of dashes. Thousands of them are not.
    if (text.length - start >= Math.max(size * rounds, least) && (/[a-z]{3}/i.test(round) || (least && text.length - start >= least * 2))) return text.slice(0, start + size);
  }
  return '';
}

// The same row again and again with only a number counting up. A real table can look a
// little like that, so it takes far more of it.
function countingUp(text = '', { rounds = 60, least = 4000 } = {}) {
  return Boolean(withoutCircles(String(text).slice(-3 * least).replace(/\d+/g, '0'), { rounds, least }));
}

// Fields for one request. Penny's own engine takes a length limit and, where the
// model knows them, a named level. Other servers only get a level the user chose:
// "auto" leaves them exactly as they are set up.
function thinkingRequestFields({ level = 'auto', working = false, seeing = false, ownEngine = false, supportedLevels = [], brief = false } = {}) {
  const chosen = normalizeThinkingLevel(level);
  if (ownEngine) {
    // The named level is part of what the model has already read, so `brief` leaves it.
    const named = namedThinkingLevel(chosen, supportedLevels);
    return { thinking_budget_tokens: brief ? 0 : thinkingLimit(chosen, working, seeing), ...(named ? { reasoning_effort: named } : {}) };
  }
  if (chosen === 'auto') return {};
  return { reasoning_effort: supportedLevels.length ? namedThinkingLevel(chosen, supportedLevels) : chosen === 'off' ? 'none' : chosen };
}

// Gemma can fall into opening and closing empty thoughts without end. The engine takes them out,
// so from here it looks like silence: only the engine can end it.
const EMPTY_THOUGHT = '<|channel>thought<channel|>';
const stopFields = (model = '') => (/gemma/i.test(model) ? { stop: [EMPTY_THOUGHT.repeat(4)] } : {});

module.exports = {
  stopFields,
  NAMED_LEVELS, THINKING_LEVELS, levelsInRefusal, levelsInTemplate, namedThinkingLevel, normalizeThinkingLevel,
  countingUp, thinkingCutoff, thinkingLimit, thinkingRequestFields, withoutCircles,
};
