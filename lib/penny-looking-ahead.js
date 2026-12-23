'use strict';

// After a conversation: did they mention something coming up that a friend would ask about
// afterwards? Only asks the model when the words point to a day or an event.

const { words } = require('./penny-past-chats');
const { resolveWhen } = require('./penny-when');

const POINTS_AHEAD = /\b(?:tomorrow|tonight|weekend|next (?:week|month)|later (?:today|this)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:january|february|march|april|june|july|august|september|october|november|december)|\d{1,2}(?:st|nd|rd|th)|interview|exam|appointment|deadline|presentation|surgery|wedding|flight|trip|first day|date with)\b/i;

const instructions = (voice) => `Someone told their companion Penny the things below. Find at most ONE thing coming up in their life that a close friend would ask about afterwards: an interview, exam, trip, date, deadline, visit, or something they said they will do.
Not things they only asked about, not reminders they already asked for, not things without any day or time.
${voice}
Answer with JSON only: {"about": "what it is, in their words", "date": "YYYY-MM-DD it happens", "time": "HH:MM it starts, or empty", "ask": "what Penny asks afterwards, one short sentence in her voice"} or {} when there is nothing.`;

function readAnswer(text = '') {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0 || to <= from) return null;
  try { return JSON.parse(text.slice(from, to + 1)); } catch { return null; }
}

function createLookingAhead({ ask, plans, voice = '', now = () => new Date() }) {
  return async function lookAhead(said, signal) {
    if (!plans.preferences().asks || !POINTS_AHEAD.test(said)) return false;
    const found = readAnswer(await ask({ system: instructions(voice), user: `Today is ${now().toDateString()} (${now().toLocaleDateString('en-CA')}).\n\n${said}`, signal }));
    const about = String(found?.about || '').trim();
    const question = String(found?.ask || '').trim();
    if (!about || question.length < 8 || !found.date) return false;
    const theirs = new Set(words(said));
    if (!words(about).some((word) => theirs.has(word))) return false;
    try {
      // Two hours after it starts, between eleven and nine. In the evening if the time is unknown.
      const hour = /^\d/.test(String(found.time || '')) ? Math.min(21, Math.max(11, parseInt(found.time, 10) + 2)) : 19;
      const at = resolveWhen({ date: found.date, time: `${hour}:00` }, now());
      return plans.askLater({ what: about, say: question, at });
    } catch { return false; }
  };
}

module.exports = { POINTS_AHEAD, createLookingAhead };
