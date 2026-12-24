'use strict';

// They asked for something long, and she cannot feel how long her own text is. The app counts
// and tells her, for texts only: code is as long as it has to be.

const path = require('node:path');

const TEXT = /\.(?:md|markdown|txt|rst|adoc|wiki|html?)$/i;
const LONG = /\b(?:very|really|super|quite|extremely)\s+(?:long|detailed|thorough)\b|\blong (?:and|,) (?:very )?detailed\b|\bin[- ]depth\b|\bin (?:great|full|a lot of|lots of|much) detail\b|\bas (?:long|detailed|thorough) as (?:possible|you can)\b|\b(?:comprehensive|exhaustive)\b/i;
const SHORT = /\b(?:not|\w+n['’]t)\s+(?:(?:have|need) to be\s+|be\s+|make it\s+)?(?:too |very |so |really )?(?:long|detailed)\b|\b(?:short|brief|concise)\b/i;
const WANTS_LINKS = /\blinks\b|\b(?:with|and|include|add)\s+(?:the\s+|a\s+)?(?:link|urls?|sources|references)\b/i;
const EACH = 700; // Words. Less than this is a summary, not a long text.
const MOST_ROUNDS = 12;

// Asked for reasons and problems she makes some up when the source has none.
const ONLY_THERE = 'Every sentence has to come from the source: do not think up reasons, problems or solutions that are not written there.';

const wordsIn = (text) => (String(text || '').match(/\S+/g) || []).length;

// { each, total }: how many words a file and all of it should have at least. null: nothing was said.
function askedLength(asked = '') {
  const text = String(asked);
  const number = text.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d{3,6})(?:\s*(?:-|–|to)\s*[\d.,]+)?[\s-]+words?\b/i);
  if (number && !/\b(?:under|below|at most|max(?:imum)?|no more than|less than|up to)\s+(?:of\s+)?$/i.test(text.slice(0, number.index))) return { each: 0, total: Math.round(Number(number[1].replace(/[.,]/g, '')) * 0.85) };
  return !number && LONG.test(text) && !SHORT.test(text) ? { each: EACH, total: 0 } : null;
}

function createLength({ asked = '', texts = {}, fitting = () => '' } = {}) {
  const want = askedLength(asked);
  const files = new Map(Object.entries(texts)); // path -> { name, words, links }
  const keep = (file, row) => { files.set(file, row); texts[file] = row; };
  const wantsLinks = WANTS_LINKS.test(asked);
  let wrote = false; // in this answer
  const these = () => { const list = fitting(); return list ? ` These you have seen, and they belong to things you wrote about: ${list}.` : ''; };
  let askedForLinks = false;
  let remindedOfLinks = false;
  const noLinks = () => wantsLinks && ![...files.values()].some((file) => file.links);
  const told = new Map(); // path -> how often
  let rounds = 0;
  let before = -1;
  const total = () => [...files.values()].reduce((sum, file) => sum + file.words, 0);

  const nameOf = (args) => String(args.path || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const held = new Set();

  return {
    // She has put her own text out of view and writes the whole file anew from memory: that loses
    // what was in it. Held back once, with the reason; the second time it is what she wants.
    before(name, args = {}) {
      const file = nameOf(args);
      const had = files.get(file);
      if (name !== 'write_project_file' || !had || had.words < 80 || held.has(file)) return '';
      const words = wordsIn(args.content);
      if (words >= had.words * (want ? 1 : 0.6)) return '';
      held.add(file);
      return `NOT saved. ${had.name} has ${had.words} words that you wrote before, and this version has only ${words}: it would throw away what is in it. To add to it, use insert_in_project_file with position "end". If you cannot see the text any more, read it first. Only if you really want to replace it with the shorter one, make the same call again.`;
    },
    // Gives back a line for the tool result.
    changed(name, args = {}) {
      const file = nameOf(args);
      if (!TEXT.test(file)) return '';
      const had = files.get(file);
      if (name !== 'write_project_file' && !had) return ''; // Only what she writes herself, not a word mended in theirs.
      const words = Math.max(0, name === 'write_project_file' ? wordsIn(args.content)
        : had.words + (name === 'insert_in_project_file' ? wordsIn(args.text) : wordsIn(args.replace) - wordsIn(args.find)));
      const links = /https?:\/\/\S/.test(`${args.content || ''}${args.text || ''}${args.replace || ''}`) || Boolean(name !== 'write_project_file' && had.links);
      keep(file, { name: path.posix.basename(file), words, links });
      held.delete(file);
      wrote = true;
      if (files.size >= 2 && !remindedOfLinks && noLinks()) {
        remindedOfLinks = true;
        return 'They also asked for links, and none of your texts has a web address yet. When a source has one that belongs to what you write, put it in, copied exactly as it is there.' + these();
      }
      const times = told.get(file) || 0;
      if (!want?.each || words >= want.each || times >= 4) return '';
      told.set(file, times + 1);
      return `${path.posix.basename(file)} has ${words} words now, which is short for what they asked for. Do not move on yet. Add one more section with insert_in_project_file, position "end", 200 to 400 words, from a source you can see right now; if you see none, open one first. Take over what is there and not in it yet: steps, tools, names, figures, problems. ${ONLY_THERE} If the sources have nothing more about it, go on.`;
    },
    // What she is told when she wants to finish and it is still short. Empty when all is well.
    beforeAnswer() {
      if (!wrote) return '';
      if (!askedForLinks && files.size && noLinks()) {
        askedForLinks = true;
        return 'They asked for links, and there is not one web address in what you wrote. Find them with a search for "http" in the sources, and add the ones that belong to your text where they fit, each copied exactly as it is there. If there are none, say so in your answer.' + these();
      }
      if (!want || !files.size || rounds >= MOST_ROUNDS) return '';
      const short = [...files.values()].filter((file) => file.words < want.each).sort((a, b) => a.words - b.words);
      if (want.each ? !short.length : total() >= want.total) return '';
      if (before >= 0 && total() < before + 120) return ''; // She was told and had nothing to add.
      rounds += 1;
      before = total();
      const list = [...files.values()].slice(-20).map((file) => `${file.name}: ${file.words} words`).join(', ');
      return `They asked for ${want.each ? 'something long and in depth' : `about ${Math.round(want.total / 0.85)} words`}, and this is what you wrote: ${list}. ${short.length ? `Take ${short[0].name} next. ` : ''}Open one of its sources again, then add a section of 200 to 400 words with insert_in_project_file, position "end", with what is there and not in it yet. ${ONLY_THERE} If the sources have nothing more about it, leave it as it is and answer.`;
    },
  };
}

module.exports = { askedLength, createLength };
