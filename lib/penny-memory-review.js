'use strict';

// Once a conversation pauses, Penny goes over what her person said and keeps the lasting
// parts, the way people do. It runs on the model that is already loaded, never while she
// is answering, and gives way the moment a new message arrives.

const { statementsIn, words } = require('./penny-past-chats');

const IDLE_MS = 60_000;
const INSTRUCTIONS = `You keep a short list of lasting facts about one person, from what they typed to their assistant.
Keep: names of people and pets, where they live, work, lasting likes and dislikes, projects and decisions about them, plans with a date.
Leave out: moods, small talk, what they are doing right now, requests to the assistant, anything you would have to guess.
Write each fact the way they would say it themselves, with "I" or "My": "I live in Oslo", "My cat is called Tom". One thing per fact, so a job and a home are two facts. It must make sense on its own.
If a new fact makes a known one wrong, put the known one, copied exactly, in "replaces". If part of that known fact is still true, write that part as a fact of its own too.
Answer with JSON only: [{"fact": "...", "replaces": ""}] or [] when there is nothing lasting. Most of the time it is [].`;

function readFactsFrom(text = '') {
  const body = String(text);
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const rows = JSON.parse(body.slice(start, end + 1));
    return (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row.fact === 'string' && row.fact.trim()).slice(0, 8);
  } catch { return []; }
}

function createMemoryReview({ ask, remember, readFacts, canRun = () => true, more = () => false, afterwards = null, idleMs = IDLE_MS, log = () => {}, now = () => new Date() } = {}) {
  let waiting = [];
  let timer = null;
  let running = null;
  let answering = 0;

  const schedule = () => {
    clearTimeout(timer);
    if (!waiting.length && !more()) return;
    timer = setTimeout(() => { void review(); }, idleMs);
    timer.unref?.();
  };

  async function review() {
    if (answering || running || (!waiting.length && !more())) return 0;
    if (!canRun()) { waiting = []; return 0; }
    const batch = waiting.slice(-20);
    waiting = [];
    running = new AbortController();
    try {
      const said = batch.map((item) => item.text).join('\n');
      const kept = batch.length ? await keepFacts(batch, said) : 0;
      // The facts are safe by now, so an interruption from here on does not repeat them.
      batch.length = 0;
      await afterwards?.(said, running.signal);
      return kept;
    } catch (error) {
      // Interrupted by a new message: look again at the next pause.
      if (running.signal.aborted) waiting = [...batch, ...waiting].slice(-40);
      else log(`[penny:memory] review skipped: ${error.message}`);
      return 0;
    } finally {
      running = null;
      if (!answering) schedule();
    }
  }

  async function keepFacts(batch, said) {
    const { sessionId } = batch.at(-1);
    const known = (readFacts(sessionId).memories || []).map((item) => `- ${item.text}`).join('\n') || '(none)';
    const answer = await ask({
      system: INSTRUCTIONS,
      user: `Today is ${now().toDateString()}.\n\nKnown facts:\n${known}\n\nThey said:\n${batch.map((item) => `- ${item.text}`).join('\n')}`,
      signal: running.signal,
    });
    let kept = 0;
    for (const row of readFactsFrom(answer)) {
      if (known.toLowerCase().includes(row.fact.trim().replace(/[.!]+$/, '').toLowerCase())) continue;
      const result = await remember({ fact: row.fact, forget: typeof row.replaces === 'string' ? row.replaces : '' }, { sessionId, said });
      if (result.ok) kept += 1;
    }
    if (kept) log(`[penny:memory] kept ${kept} new ${kept === 1 ? 'fact' : 'facts'} from the conversation`);
    return kept;
  }

  return {
    turnStarted() { answering += 1; clearTimeout(timer); running?.abort(); },
    turnEnded() { answering = Math.max(0, answering - 1); if (!answering) schedule(); },
    heard(sessionId, userText) {
      const text = statementsIn(userText).slice(0, 600);
      if (text) waiting.push({ sessionId, text });
      if (waiting.length > 40) waiting.shift();
      if (!answering) schedule();
    },
    forget(topic) {
      const about = words(topic);
      waiting = waiting.filter((item) => !about.every((word) => words(item.text).includes(word)));
    },
    review,
  };
}

module.exports = { createMemoryReview, readFactsFrom };
