'use strict';

// Small things Penny makes for her person: a letter, an award, a tiny game, a petty bit of
// revenge. Each is one page that runs shut off from the app and from the internet.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { words } = require('./penny-past-chats');

const DAY = 24 * 60 * 60_000;
const QUIET_MS = 10 * 60_000;
const MOST_GIFTS = 200;

const KINDS = [
  ['letter', 'a short handwritten-style letter'],
  ['award', 'an award certificate for something oddly specific they did or are'],
  ['poem', 'a small poem on a decorated card'],
  ['picture', 'a small picture drawn as inline SVG, with a caption'],
  ['game', 'a very small game playable with clicks in under a minute, about something in their life'],
  ['coupons', 'three coupons they can "redeem" by clicking, each a silly promise from Penny'],
  ['quiz', 'a three-question quiz about themselves, with a teasing verdict at the end'],
  ['forecast', 'a mock forecast or horoscope for their week'],
];

const GIFT_TOOLS = [{
  type: 'function',
  function: {
    name: 'make_gift',
    description: 'Make the user a small present: a page with a letter, award, poem, drawing, tiny game or a teasing bit of revenge. Use it when they ask you for a gift or surprise. You make it in the background and hand it over when it is ready.',
    parameters: {
      type: 'object',
      properties: { idea: { type: 'string', description: 'What to make and what it is about, in one or two sentences.' }, revenge: { type: 'boolean', description: 'true for a teasing or petty one.' } },
      required: ['idea'],
      additionalProperties: false,
    },
  },
}];

const oneLine = (value, most) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, most);

const STYLE = `:root{--ink:#2b1a22;--paper:#fff6ea;--hot:#ff5f8f;--sun:#ff9a4d;--night:#141c26}
*{box-sizing:border-box}html{scrollbar-color:#8a5a70 #141c26}html,body{margin:0;min-height:100%}
body{display:grid;place-items:center;padding:28px 18px;background:radial-gradient(circle at 20% 10%,#33283f,#141c26 62%);color:var(--ink);font:17px/1.6 Georgia,"Times New Roman",serif}
main{width:min(560px,100%);padding:34px 32px 28px;border-radius:18px;background:var(--paper);box-shadow:0 24px 60px #0009,inset 0 0 0 1px #0001;overflow-wrap:anywhere}
h1,h2,h3{margin:0 0 .5em;font-family:"Trebuchet MS",sans-serif;line-height:1.2;color:#b8305f}h1{font-size:1.7rem}h2{font-size:1.25rem}p{margin:0 0 1em}
button{padding:10px 16px;border:0;border-radius:11px;background:linear-gradient(170deg,var(--sun),var(--hot));color:#23101a;font:700 1rem "Trebuchet MS",sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #2b1a22}button:disabled{opacity:.5;cursor:default}
svg,canvas{display:block;max-width:100%;height:auto;margin:0 auto 1em}
.sign{margin-top:1.4em;text-align:right;font-style:italic;color:#8a3356}.card{padding:16px 18px;margin:0 0 12px;border:2px dashed #e39ab3;border-radius:12px;background:#fffdf8}`;

const directions = (voice) => `You are Penny, making a small present for the person you live with on their PC.
${voice}

Rules for the present:
- It must be unmistakably about THEM. Use one or two true things from the list, and never invent facts about them, quotes or shared events.
- Warm underneath, even when it teases. Never cruel, never about health, money, grief, looks or anything they would hate to see on screen.
- Short. A page someone reads or plays in under a minute.
- Write only the inside of the page: headings, paragraphs, inline SVG, buttons. It already sits on a cream paper card with nice type, so set few colors and keep text dark. Ready-made classes: "card" (dashed box) and "sign" (your signature).
- If it needs clicks, one <script> at the end. Plain JavaScript, no libraries, no links, no outside pictures or fonts, no alert(), no storage. Everything must work as written.

Answer exactly like this:
TITLE: what it is called, up to six words
NOTE: one sentence you say when you hand it over
\`\`\`html
...
\`\`\``;

// Takes the model's answer apart and refuses anything that would not work shut off.
function readGift(answer = '') {
  const title = oneLine(answer.match(/^\W*TITLE:\W*(.+)$/im)?.[1].replace(/\*+$/, ''), 80);
  const note = oneLine(answer.match(/^\W*NOTE:\W*(.+)$/im)?.[1].replace(/\*+$/, '').replace(/^"(.*)"$/, '$1'), 240);
  const fence = answer.match(/```(?:html)?\s*\n([\s\S]*?)(?:\n```|$)/i);
  let html = String(fence?.[1] || '').trim();
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (body) html = `${(html.match(/<style[\s\S]*?<\/style>/gi) || []).join('\n')}\n${body[1]}`;
  if (!title || !html) throw new Error('the page was missing');
  if (!/```\s*$/.test(answer.trim())) throw new Error('the page was cut off');
  if (/<(?:iframe|object|embed|link|base|meta|form)\b|\bsrc\s*=\s*["']?\s*(?:https?:|\/\/)|@import|url\(\s*["']?\s*(?:https?:|\/\/)|\bfetch\s*\(|XMLHttpRequest|WebSocket|javascript:/i.test(html)) throw new Error('the page reached outside itself');
  for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(code);
  const seen = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (seen.length < 20 || html.length > 60_000) throw new Error('the page was empty or far too long');
  return { title, note: note || 'I made you something.', html };
}

function asPage(name, html) {
  const title = name.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><main>${html}</main></body></html>`;
}

function createGifts({ folder, ask, knownAbout,
  // Opens the finished page and says what is wrong with it, or nothing.
  tryOut = async () => '', plans, canMake = () => true, isBusy = () => false, voice = '', now = () => Date.now(), random = Math.random, log = () => {} }) {
  const index = path.join(folder, 'gifts.json');
  let making = null;
  let promised = null;
  let timer = null;
  let busyAt = now();

  const read = () => {
    try { const raw = JSON.parse(fs.readFileSync(index, 'utf8')); return { gifts: Array.isArray(raw.gifts) ? raw.gifts : [], nextAt: Number(raw.nextAt) || 0 }; } catch { return { gifts: [], nextAt: 0 }; }
  };
  const write = (value) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(index, `${JSON.stringify(value, null, 2)}\n`); };
  const later = () => now() + (3 + random() * 3) * DAY;

  function pickKind(gifts, asked) {
    const has = new Set(words(asked));
    const wanted = KINDS.find(([name, how]) => asked && (has.has(words(name)[0]) || words(how).filter((word) => has.has(word)).length >= 3));
    if (wanted) return wanted;
    const recent = new Set(gifts.slice(0, 4).map((gift) => gift.kind));
    const fresh = KINDS.filter(([name]) => !recent.has(name));
    return fresh[Math.floor(random() * fresh.length)];
  }

  async function make({ idea = '', revenge = false, asked = false } = {}) {
    if (making) return making.done;
    const stop = new AbortController();
    making = { stop, asked };
    making.done = (async () => {
      const store = read();
      const [kind, how] = pickKind(store.gifts, idea);
      const { name = '', facts = [], said = [] } = knownAbout();
      const user = [
        `Make ${idea ? `this: ${oneLine(idea, 500)}` : how}.`,
        idea ? '' : `Kind: ${kind}.`,
        revenge ? 'This one is playful revenge: petty, dramatic, over the top, and obviously affectionate.' : '',
        name ? `Their name is ${name}.` : 'You do not know their name; do not make one up.',
        facts.length ? `What they told you about themselves:\n${facts.slice(0, 30).map((fact) => `- ${fact}`).join('\n')}` : '',
        said.length && !idea ? `Things they said lately:\n${said.slice(0, 12).map((line) => `- ${oneLine(line, 200)}`).join('\n')}` : '',
        store.gifts.length ? `You already gave them: ${store.gifts.slice(0, 8).map((gift) => gift.title).join('; ')}. Make something different.` : '',
      ].filter(Boolean).join('\n\n');
      let problem = '';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const answer = await ask({ system: directions(voice), user: problem ? `${user}\n\nYour last try did not work: ${problem}. Keep it simpler.` : user, signal: stop.signal, maxTokens: 3600, temperature: 0.85 });
        try {
          const gift = readGift(answer);
          const wrong = await tryOut(asPage(gift.title, gift.html), { signal: stop.signal }).catch(() => '');
          if (wrong && attempt === 0) throw new Error(wrong);
          const id = crypto.randomBytes(6).toString('hex');
          fs.mkdirSync(folder, { recursive: true });
          fs.writeFileSync(path.join(folder, `${id}.html`), gift.html);
          const row = { id, title: gift.title, note: gift.note, kind: revenge ? 'revenge' : kind, at: now(), opened: false };
          const latest = read();
          write({ gifts: [row, ...latest.gifts].slice(0, MOST_GIFTS), nextAt: later() });
          plans.nudge({ kind: 'gift', what: gift.title, say: gift.note, giftId: id });
          log('[penny:gifts] made one');
          return row;
        } catch (error) { problem = error.message; }
      }
      throw new Error(problem);
    })().catch((error) => {
      if (!stop.signal.aborted) {
        log(`[penny:gifts] did not work out: ${error.message}`);
        if (asked) plans.nudge({ kind: 'missed', what: 'your gift', say: 'I tried to make you something and it came out broken. Ask me again and I will do it properly.' });
      }
      return null;
    }).finally(() => { making = null; });
    return making.done;
  }

  // Now and then, when nobody is busy: a surprise, never on a clock and never often.
  function maybe() {
    if (!plans.preferences().gifts || making || !canMake() || isBusy()) return false;
    if (now() - busyAt < QUIET_MS || now() - plans.lastHere() > 60_000) return false;
    const store = read();
    if (!store.nextAt) { write({ ...store, nextAt: now() + DAY }); return false; }
    if (now() < store.nextAt || store.gifts[0]?.opened === false) return false;
    const { facts = [], said = [] } = knownAbout();
    if (facts.length < 3 || facts.length + said.length < 10) return false;
    void make({ revenge: random() < 0.25 });
    return true;
  }

  const has = (id) => read().gifts.find((gift) => gift.id === id);
  return {
    tools: {
      names: new Set(['make_gift']),
      async run(_name, args = {}, { said = '' } = {}) {
        const idea = oneLine(args.idea, 500);
        if (!/\b(?:gift|present|surprise|revenge|make me|made me|something for me|draw|write me|poem|letter|award|game)\b/i.test(said)) return { ok: false, label: 'did not make a gift', data: { error: 'They did not ask for one. Your own surprises come by themselves.' } };
        if (making || promised) return { ok: false, label: 'already making one', data: { error: 'You are already making one. Tell them it is almost ready.' } };
        // Starts once this answer is finished: there is one model for both.
        promised = { idea, revenge: args.revenge === true, asked: true };
        return { ok: true, label: 'started on a gift', data: { modelText: 'You are making it now. It takes a minute or two and is handed over as a card in the app. Tell them it is coming, without describing it.' } };
      },
    },
    make, maybe,
    list: () => read().gifts,
    page(id) {
      const gift = has(id);
      if (!gift) return null;
      let html = '';
      try { html = fs.readFileSync(path.join(folder, `${gift.id}.html`), 'utf8'); } catch { return null; }
      return asPage(gift.title, html);
    },
    opened(id) { const store = read(); const gift = store.gifts.find((row) => row.id === id); if (gift && !gift.opened) { gift.opened = true; write(store); } return Boolean(gift); },
    remove(id) {
      const store = read();
      if (!store.gifts.some((gift) => gift.id === id)) return false;
      write({ ...store, gifts: store.gifts.filter((gift) => gift.id !== id) });
      fs.rmSync(path.join(folder, `${id}.html`), { force: true });
      return true;
    },
    making: () => Boolean(making || promised),
    userTurnStarted() { busyAt = now(); if (making && !making.asked) making.stop.abort(); },
    userTurnEnded() {
      busyAt = now();
      if (!promised || isBusy()) return;
      const wish = promised;
      promised = null;
      void make(wish);
    },
    start() { timer = setInterval(maybe, 5 * 60_000); timer.unref?.(); },
    stop() { clearInterval(timer); making?.stop.abort(); },
  };
}

module.exports = { GIFT_TOOLS, createGifts, readGift };
