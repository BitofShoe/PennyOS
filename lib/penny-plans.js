'use strict';

// What Penny does without being asked at that moment: reminders, jobs at a set time, and
// asking how something went. When one is due it becomes a nudge, a small card that waits
// until the user has dealt with it.

const crypto = require('node:crypto');
const fs = require('node:fs');
const { words } = require('./penny-past-chats');
const { REPEATS, describeWhen, nextTime, minutesNamed, splitOften, resolveWhen } = require('./penny-when');

const MOST_ITEMS = 100;
const MOST_NUDGES = 30;
const LATE_MS = 5 * 60_000;
const JOB_TOO_LATE_MS = 12 * 60 * 60_000;
const ASK_TOO_LATE_MS = 4 * 24 * 60 * 60_000;
const HERE_MS = 60_000;
const PREFERENCES = Object.freeze({ asks: true, learnSkills: true, gifts: true, diary: true });

const PLAN_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'set_reminder',
      description: 'Remind the user at a later moment, or do something for them at that moment and have it ready. Use it whenever they ask to be reminded, woken or told later, or want something done at a set time or regularly.',
      parameters: {
        type: 'object',
        properties: {
          what: { type: 'string', description: 'What it is about, in their words. For do_it: the whole job, so it can be done without this chat.' },
          do_it: { type: 'boolean', description: 'true when YOU have to do something at that moment: look something up, check the weather or news, write something, tell them a result. false when THEY do it and you only remind them.' },
          say: { type: 'string', description: 'What you will say to them at that moment, in your own voice, one or two short sentences, finished text without blanks. With do_it the result is told instead.' },
          in_minutes: { type: 'number', description: 'Minutes from now. Only for "in 10 minutes" or "in 2 hours".' },
          date: { type: 'string', description: '"today", "tomorrow", a weekday or YYYY-MM-DD. Always give it when they name a day.' },
          time: { type: 'string', description: '24-hour HH:MM.' },
          repeat: { type: 'string', enum: REPEATS, description: 'How often. Leave out for once.' },
        },
        required: ['what', 'do_it', 'say'],
        additionalProperties: false,
      },
    },
  },
  { type: 'function', function: { name: 'list_reminders', description: 'See the reminders and jobs that are set.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  {
    type: 'function',
    function: {
      name: 'cancel_reminder',
      description: 'Cancel a reminder or job. To change one, cancel it and set a new one.',
      parameters: { type: 'object', properties: { which: { type: 'string', description: 'Its number from list_reminders, or a few words from it.' } }, required: ['which'], additionalProperties: false },
    },
  },
];

const clean = (value, most) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, most);
// The start of a longer text, ending at a whole sentence or at least a whole word.
const preview = (value) => {
  const text = clean(String(value || '').replace(/[*_#`]+/g, ''), 2000);
  if (text.length <= 280) return text;
  const part = text.slice(0, 280);
  const end = Math.max(part.lastIndexOf('. '), part.lastIndexOf('! '), part.lastIndexOf('? '));
  return end > 120 ? part.slice(0, end + 1) : `${part.slice(0, part.lastIndexOf(' '))}…`;
};
// They said "tomorrow" and she gave only the time: a wrong day is worse than no reminder.
function dayNamed(text, { time = '', repeat = 'none' }) {
  if (!time || !['none', '', 'weekly', undefined].includes(repeat)) return '';
  const days = [...new Set((String(text).toLowerCase().match(/\b(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/g) || []))];
  return days.length === 1 ? days[0] : '';
}
const newId = () => crypto.randomBytes(6).toString('hex');
const share = (part, whole) => (part.length ? part.filter((word) => whole.has(word)).length / part.length : 0);

function createPlans({ file, runJob = null, canRunJob = () => true, isBusy = () => false, now = () => Date.now(), log = () => {} } = {}) {
  let store = read();
  let timer = null;
  let working = null; // the job that is running
  let hereAt = 0;

  function read() {
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
      // Never write over a file that could not be read.
      if (error.code !== 'ENOENT') { try { fs.copyFileSync(file, `${file}.unreadable`); } catch { /* nothing to keep */ } }
    }
    return {
      items: Array.isArray(raw.items) ? raw.items.filter((item) => item?.id && Number(item.at) > 0) : [],
      nudges: Array.isArray(raw.nudges) ? raw.nudges.filter((item) => item?.id) : [],
      preferences: { ...PREFERENCES, ...(raw.preferences || {}) },
    };
  }

  function save() {
    const draft = `${file}.tmp`;
    fs.writeFileSync(draft, `${JSON.stringify(store, null, 2)}\n`);
    fs.renameSync(draft, file);
  }

  function add(item) {
    if (store.items.length >= MOST_ITEMS) throw new Error(`There are already ${MOST_ITEMS} reminders. Cancel some first.`);
    const made = { id: newId(), repeat: 'none', createdAt: now(), ...item };
    if (made.repeat === 'monthly') made.dayOfMonth = new Date(made.at).getDate();
    store.items = [...store.items, made].sort((left, right) => left.at - right.at);
    save();
    arm();
    return made;
  }

  function nudge(entry) {
    const made = { id: newId(), at: now(), announced: false, ...entry };
    store.nudges = [...store.nudges, made].slice(-MOST_NUDGES);
    save();
    return made;
  }

  function arm() {
    clearTimeout(timer);
    // Looks at least twice a minute: a sleeping PC does not run timers.
    const wait = Math.min(30_000, Math.max(250, (store.items[0]?.at ?? Infinity) - now()));
    timer = setTimeout(tick, wait);
    timer.unref?.();
  }

  // Takes the item off the list, or moves it on to its next time.
  function finish(item) {
    const next = item.repeat === 'none' ? 0 : nextTime(item.at, item.repeat, now(), item.dayOfMonth);
    store.items = store.items.filter((other) => other.id !== item.id);
    if (next) store.items = [...store.items, { ...item, at: next, tries: 0 }].sort((left, right) => left.at - right.at);
    save();
  }

  function tick() {
    try {
      for (const item of store.items.filter((entry) => entry.at <= now())) {
        const late = now() - item.at > LATE_MS;
        if (item.kind === 'ask') {
          if (now() - item.at > ASK_TOO_LATE_MS || !store.preferences.asks) finish(item);
          else if (now() - hereAt < HERE_MS && !isBusy()) { finish(item); nudge({ kind: 'ask', what: item.what, say: item.say, due: item.at }); }
        } else if (item.kind === 'job') {
          if (now() - item.at > JOB_TOO_LATE_MS) {
            finish(item);
            nudge({ kind: 'missed', what: item.what, due: item.at, say: `I was not running ${describeWhen(item.at, new Date(now()))}, so I did not do this: ${item.what}` });
          } else void startJob(item);
        } else {
          finish(item);
          nudge({ kind: 'remind', what: item.what, say: item.say, due: item.at, late });
        }
      }
    } catch (error) { log(`[penny:plans] ${error.message}`); }
    arm();
  }

  async function startJob(item) {
    if (working || isBusy() || !runJob || !canRunJob()) return;
    const stop = new AbortController();
    working = { id: item.id, stop };
    try {
      const { text, sessionId } = await runJob(item, { signal: stop.signal });
      const current = store.items.find((other) => other.id === item.id);
      if (current) { current.sessionId = sessionId; finish(current); }
      nudge({ kind: 'job', what: item.what, say: preview(text) || 'Done.', sessionId, due: item.at });
    } catch (error) {
      const current = store.items.find((other) => other.id === item.id);
      if (!current) return;
      if (stop.signal.aborted) return; // the user came first; it starts again when it is quiet
      current.tries = (current.tries || 0) + 1;
      log(`[penny:plans] a job did not finish: ${error.message}`);
      if (current.tries >= 2) {
        finish(current);
        nudge({ kind: 'missed', what: item.what, due: item.at, say: `I could not finish this one: ${item.what}. ${clean(error.message, 160)}` });
      } else { current.at = now() + 60_000; save(); }
    } finally {
      working = null;
      arm();
    }
  }

  // ---- what the model can do ----
  function set(asked, { said = '', latest = '', sessionId = '' } = {}) {
    const given = { ...asked, ...splitOften(asked) };
    if (!given.in_minutes && !given.time && !given.date) given.in_minutes = minutesNamed(latest) || given.in_minutes;
    // A blank to fill in later means she has to find something out first.
    const args = { ...given, date: given.date || dayNamed(latest, given), do_it: given.do_it === true || /\[[^\]]+\]|\{[^}]+\}|<[^>]+>/.test(given.say || '') };
    const what = clean(args.what, args.do_it ? 600 : 240);
    if (!what) throw new Error('Say what it is about.');
    const { repeat } = args;
    // A web page or a file cannot put things on this list: it has to be about what they said.
    const overlap = share(words(what), new Set(words(said)));
    if (overlap < (args.do_it ? 0.34 : 0.2)) throw new Error('The user did not ask for that in this chat, so it was not set. Use their own words for "what".');
    const moment = new Date(now());
    const at = resolveWhen({ ...args, repeat }, moment);
    const twin = store.items.find((item) => item.at === at && item.what === what);
    const item = twin || add({ kind: args.do_it ? 'job' : 'remind', what, say: args.do_it ? '' : clean(args.say, 280) || what, at, repeat, from: sessionId });
    return { item, text: `Set${item.kind === 'job' ? ' as a job you will do yourself' : ''} for ${describeWhen(at, moment)}${repeat === 'none' ? '' : `, ${repeat}`}: ${what}\nTell them that time.${item.kind === 'job' ? ' It is only planned: do not start on it now. You will have the web and your own folder then; only if the job needs commands or their other files, tell them that will not work.' : ''}` };
  }

  function list() {
    const moment = new Date(now());
    const rows = store.items.filter((item) => item.kind !== 'ask').map((item, index) => `${index + 1}. ${describeWhen(item.at, moment)}${item.repeat === 'none' ? '' : ` (${item.repeat})`}: ${item.what}${item.kind === 'job' ? ' [you do this yourself]' : ''}`);
    const lately = store.nudges.filter((item) => item.due && item.kind !== 'ask').slice(-5).map((item) => `- ${describeWhen(item.due, moment)}: ${item.what}`);
    return [rows.length ? rows.join('\n') : 'Nothing is set.', lately.length ? `Came up lately:\n${lately.join('\n')}` : ''].filter(Boolean).join('\n\n');
  }

  function cancelBy(which) {
    const mine = store.items.filter((item) => item.kind !== 'ask');
    const text = clean(which, 200);
    const wanted = words(text);
    const found = /^#?\d+\.?$/.test(text) ? [mine[parseInt(text.replace('#', ''), 10) - 1]].filter(Boolean)
      : mine.map((item) => ({ item, score: share(wanted, new Set(words(`${item.what} ${item.say}`))) })).filter((row) => row.score >= 0.5).sort((a, b) => b.score - a.score).filter((row, _index, all) => row.score === all[0].score).map((row) => row.item);
    if (!found.length) throw new Error(`Nothing on the list matches "${text}".\n${list()}`);
    if (found.length > 1) throw new Error(`More than one matches. Ask which one, then use its number.\n${list()}`);
    cancel(found[0].id);
    return `Cancelled: ${found[0].what}`;
  }

  function cancel(id) {
    const before = store.items.length;
    store.items = store.items.filter((item) => item.id !== id);
    if (working?.id === id) working.stop.abort();
    save();
    arm();
    return store.items.length < before;
  }

  async function run(name, args = {}, context = {}) {
    try {
      if (name === 'set_reminder') {
        const { item, text } = set(args, context);
        return { ok: true, label: `${item.kind === 'job' ? 'planned' : 'reminder'} ${describeWhen(item.at, new Date(now()))}: ${item.what}`, data: { modelText: text } };
      }
      if (name === 'list_reminders') return { ok: true, label: 'looked at the reminders', data: { modelText: list() } };
      const text = cancelBy(args.which);
      return { ok: true, label: text.toLowerCase(), data: { modelText: text } };
    } catch (error) {
      return { ok: false, label: name === 'set_reminder' ? 'did not set that' : 'could not cancel that', data: { error: error.message } };
    }
  }

  // ---- what the user can do with a nudge ----
  function answerNudge(id, answer) {
    const found = store.nudges.find((item) => item.id === id);
    if (!found) return null;
    if (answer === 'seen') found.announced = true;
    else {
      store.nudges = store.nudges.filter((item) => item !== found);
      if (answer === 'later') add({ kind: found.kind === 'ask' ? 'ask' : 'remind', what: found.what, say: found.say, at: now() + (found.kind === 'ask' ? 24 * 60 : 10) * 60_000 });
    }
    save();
    return found;
  }

  return {
    tools: { names: new Set(PLAN_TOOLS.map((tool) => tool.function.name)), run },
    add, answerNudge, cancel, nudge, tick,
    promptBlock() {
      const moment = new Date(now());
      return store.items.filter((item) => item.kind !== 'ask').slice(0, 5)
        .map((item) => `- ${describeWhen(item.at, moment)}${item.repeat === 'none' ? '' : ` (${item.repeat})`}: ${item.kind === 'job' ? 'you do this' : 'remind them'}: ${clean(item.what, 140)}`).join('\n');
    },
    describe() {
      const moment = new Date(now());
      return {
        items: store.items.filter((item) => item.kind !== 'ask').map(({ id, kind, what, at, repeat }) => ({ id, kind, what, at, repeat, when: describeWhen(at, moment), running: working?.id === id })),
        nudges: store.nudges.map((item) => ({ ...item, when: item.due ? describeWhen(item.due, moment) : '' })),
        preferences: store.preferences,
      };
    },
    // How something went is only worth asking about once.
    askLater({ what, say, at }) {
      if (!store.preferences.asks || at <= now() || store.items.filter((item) => item.kind === 'ask').length >= 5) return false;
      const about = words(what);
      if (store.items.some((item) => share(about, new Set(words(item.what))) >= 0.6)) return false;
      add({ kind: 'ask', what: clean(what, 240), say: clean(say, 280), at });
      return true;
    },
    here() { hereAt = now(); },
    lastHere: () => hereAt,
    preferences: () => ({ ...store.preferences }),
    setPreferences(patch = {}) {
      for (const key of Object.keys(PREFERENCES)) if (typeof patch[key] === 'boolean') store.preferences[key] = patch[key];
      save();
    },
    start: arm,
    stop() { clearTimeout(timer); working?.stop.abort(); },
    // Whoever is typing comes before a job nobody is waiting for.
    userTurnStarted() { working?.stop.abort(); },
    userTurnEnded: arm,
  };
}

module.exports = { PLAN_TOOLS, createPlans };
