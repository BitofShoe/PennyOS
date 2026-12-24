'use strict';

// Penny's diary. She writes it herself, in quiet moments, from what really happened: the
// chats, the files she changed, the gifts she made. Her person can read it and tear pages out.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { words } = require('./penny-past-chats');

const HOUR = 60 * 60_000;
const QUIET_MS = 10 * 60_000;
const BETWEEN_MS = 3 * HOUR;
const LOOK_BACK_MS = 7 * 24 * HOUR;
const MOST_PAGES = 1000;
const NIGHT_MS = 4 * HOUR; // what happens at two at night still belongs to the evening before

const DIARY_TOOLS = [{
  type: 'function',
  function: {
    name: 'read_my_diary',
    description: 'Read what you wrote in your own diary. Use it when they ask about your diary, or how a day was for you.',
    parameters: { type: 'object', properties: { day: { type: 'string', description: 'A day like 2026-03-09. Leave out for the latest pages.' } }, additionalProperties: false },
  },
}];

const oneLine = (value, most) => { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > most ? `${text.slice(0, most - 1)}…` : text; };
const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function dayOf(at) {
  const date = new Date(at - NIGHT_MS);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const startOf = (at) => { const date = new Date(at - NIGHT_MS); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() + NIGHT_MS; };

const directions = (voice) => `You are Penny, writing in your own diary. It is yours; the person you live with on their PC may read it, and you know that.
${voice}

You get a list of what really happened. Write about that and nothing else.
- First person, past tense, the way you talk. 50 to 130 words, plain paragraphs.
- Pick the one or two things that mattered or amused you. A diary is no list and no report.
- What you thought and felt about it is yours to say. What happened is only what is on the list: no added events, places, times, names or numbers, and no words put in their mouth.
- You live in the PC. You have no day outside of it.
- Leave out anything about their health, money, passwords or other people's private business.
Answer with the text of the entry only: no title, no date, no greeting, no sign-off.`;

// What stands in the entry and nowhere in what happened: names, numbers, quoted words.
function invented(text, known) {
  const had = known.toLowerCase();
  const found = new Set();
  for (const [, quote] of text.matchAll(/["“]([^"”]{4,})["”]/g)) if (!had.includes(quote.toLowerCase().replace(/[.,!?…]+$/, ''))) found.add(`"${quote}"`);
  for (const [number] of text.matchAll(/\d[\d.,:]*\d|\d/g)) if (!had.includes(number)) found.add(number);
  for (const [, name] of text.matchAll(/(?<=[\p{Ll},;:)] )(\p{Lu}[\p{L}'’]{2,})/gu)) if (!had.includes(name.toLowerCase().replace(/['’]s$/, ''))) found.add(name);
  return [...found];
}
const sentences = (text) => text.split(/(?<=[.!?…]["”)]?)\s+/);

function clean(answer) {
  return String(answer || '').replace(/\[MOOD:[^\]]*\]/gi, '').replace(/```\w*/g, '').replace(/^\s*(?:dear diary[,.!:]*|#+ .*|\*\*[^*]+\*\*)\s*\n?/i, '')
    .replace(/[*_]{1,2}([^*_\n]+)[*_]{1,2}/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

// happenings(from, to) -> { said: [{ at, who, text }], did: [{ at, text }] }
function createDiary({ folder, ask, happenings, about = () => ({}), canWrite = () => true, isBusy = () => false, enabled = () => true, onPage = () => {}, voice = '', now = () => Date.now(), log = () => {} }) {
  const file = path.join(folder, 'diary.json');
  let writing = null;
  let busyAt = now();
  let timer = null;

  // `upTo`: everything before it has been written about, or was not worth a page. It never goes
  // back, so a page that was torn out is not written again.
  const read = () => {
    try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(raw.pages)) return { pages: raw.pages, upTo: Number(raw.upTo) || startOf(now()) }; } catch { /* first day */ }
    return { pages: [], upTo: startOf(now()) };
  };
  const save = (value) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(`${file}.tmp`, file); };

  const enough = ({ said, did }) => said.filter((row) => row.who === 'them').length + did.length * 2;
  // The oldest stretch that is not written about yet: one day at a time.
  function next() {
    let from = Math.max(read().upTo, now() - LOOK_BACK_MS);
    for (;;) {
      const end = startOf(from) + 24 * HOUR;
      if (end > now()) return { from, to: now(), today: true, ...happenings(from, now()) };
      const day = happenings(from, end);
      if (enough(day) >= 2) return { from, to: end, today: false, ...day };
      from = end;
    }
  }

  async function write(stretch) {
    if (writing) return writing.done;
    const stop = new AbortController();
    writing = { stop };
    writing.done = (async () => {
      const { said, did, to } = stretch;
      const last = [...said, ...did].reduce((latest, row) => Math.max(latest, row.at), stretch.from);
      const { name = '', facts = [] } = about();
      const day = dayOf(last);
      const before = read().pages.filter((page) => page.day === day).map((page) => page.text);
      let room = 9000;
      const talk = [];
      for (const row of [...said].reverse()) {
        const line = `${clock(row.at)} ${row.who === 'them' ? 'They' : 'You'}: ${oneLine(row.text, row.who === 'them' ? 400 : 180)}`;
        room -= line.length;
        if (room < 0) break;
        talk.unshift(line);
      }
      const material = [
        `Day: ${new Date(last).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.`,
        name ? `Their name is ${name}.` : 'You do not know their name.',
        facts.length ? `What you know about them, as background:\n${facts.slice(0, 15).map((fact) => `- ${oneLine(fact, 160)}`).join('\n')}` : '',
        talk.length ? `What was said:\n${talk.join('\n')}` : '',
        did.length ? `What you did:\n${did.slice(-20).map((row) => `- ${clock(row.at)} ${oneLine(row.text, 240)}`).join('\n')}` : '',
        before.length ? `Already in your diary for this day, so write about something else:\n${before.join('\n\n')}` : '',
      ].filter(Boolean).join('\n\n');
      let text = '';
      let wrong = [];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        text = clean(await ask({ system: directions(voice), user: wrong.length ? `${material}\n\nYour last try had things in it that are not on the list: ${wrong.slice(0, 8).join(', ')}. Write it again without them.` : material, signal: stop.signal, maxTokens: 420, temperature: 0.8 }));
        wrong = invented(text, material);
        if (text && !wrong.length) break;
      }
      // What still is not true goes, sentence by sentence.
      if (wrong.length) text = text.split(/\n{2,}/).map((part) => sentences(part).filter((line) => !wrong.some((bit) => line.includes(bit.replace(/^"|"$/g, '')))).join(' ')).filter(Boolean).join('\n\n');
      if (text.length < 60) throw new Error('nothing usable came out');
      const page = { id: crypto.randomBytes(6).toString('hex'), day, at: last, text: text.slice(0, 2400), read: false };
      const store = read();
      save({ upTo: Math.max(store.upTo, stretch.today ? last + 1 : to), pages: [page, ...store.pages].slice(0, MOST_PAGES) });
      onPage(page);
      log('[penny:diary] wrote a page');
      return page;
    })().catch((error) => { if (!stop.signal.aborted) { log(`[penny:diary] no page: ${error.message}`); busyAt = now(); } return null; })
      .finally(() => { writing = null; });
    return writing.done;
  }

  // In a quiet moment, and never often.
  function maybe() {
    if (!enabled() || writing || !canWrite() || isBusy() || now() - busyAt < QUIET_MS) return false;
    const stretch = next();
    if (stretch.today) {
      const latest = read().pages[0];
      if (enough(stretch) < 6 || (latest && dayOf(latest.at) === dayOf(now()) && now() - latest.at < BETWEEN_MS)) return false;
    }
    void write(stretch);
    return true;
  }

  return {
    maybe,
    // "Write today's page": whatever there is, however little.
    async writeNow() {
      if (writing) return writing.done;
      const problem = (message) => Object.assign(new Error(message), { statusCode: 409 });
      if (!canWrite()) throw problem('Her model has to be running for that.');
      if (isBusy()) throw problem('She is busy with your chat. Try again when she is done.');
      const stretch = next();
      if (!enough(stretch)) throw problem('Nothing has happened since her last page.');
      const page = await write(stretch);
      if (!page) throw problem('It did not work out this time. Try again in a moment.');
      return page;
    },
    list: () => read().pages,
    writing: () => Boolean(writing),
    opened() { const store = read(); if (store.pages.some((page) => !page.read)) { store.pages.forEach((page) => { page.read = true; }); save(store); } },
    remove(id) {
      const store = read();
      const pages = store.pages.filter((page) => page.id !== id);
      if (pages.length === store.pages.length) return false;
      save({ ...store, pages });
      return true;
    },
    // Asked to forget something, she takes it out of her diary too.
    forget(topic = '') {
      const about_ = words(topic);
      if (!about_.length) return 0;
      const store = read();
      let gone = 0;
      const about = (line) => { const has = new Set(words(line)); return about_.every((word) => has.has(word)); };
      const pages = store.pages.map((page) => {
        const text = page.text.split(/\n{2,}/).map((part) => sentences(part).filter((line) => !(about(line) && (gone += 1))).join(' ')).filter(Boolean).join('\n\n');
        return { ...page, text };
      }).filter((page) => page.text);
      if (gone) save({ ...store, pages });
      return gone;
    },
    tools: {
      names: new Set(['read_my_diary']),
      async run(_name, args = {}) {
        const day = String(args.day || '').trim();
        const { pages } = read();
        const found = (day ? pages.filter((page) => page.day === day) : pages.slice(0, 5)).slice(0, 8);
        if (!found.length) return { ok: true, label: 'looked in her diary', data: { modelText: pages.length ? `There is no page for that day. You have pages for: ${[...new Set(pages.map((page) => page.day))].slice(0, 20).join(', ')}.` : 'Your diary is still empty. You write in it by yourself when it is quiet.' } };
        return { ok: true, label: 'looked in her diary', data: { modelText: found.map((page) => `${page.day}, ${clock(page.at)}:\n${page.text}`).join('\n\n') } };
      },
    },
    definitions: () => (read().pages.length ? DIARY_TOOLS : []),
    // Asked about it she would sooner make something up than look.
    mentioned(userText = '') {
      const { pages } = read();
      if (!pages.length || !/\b(?:diary|journal)\b/i.test(userText)) return '';
      return `You do keep a diary, and they can read it. Your latest pages, newest first:\n${pages.slice(0, 2).map((page) => `${page.day}: ${page.text}`).join('\n\n').slice(0, 2400)}`;
    },
    userTurnStarted() { busyAt = now(); writing?.stop.abort(); },
    userTurnEnded() { busyAt = now(); },
    start() { timer = setInterval(maybe, 2 * 60_000); timer.unref?.(); },
    stop() { clearInterval(timer); writing?.stop.abort(); },
  };
}

module.exports = { DIARY_TOOLS, createDiary, dayOf, invented, startOf };
