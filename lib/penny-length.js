'use strict';

// They asked for something long, and she cannot feel how long her own text is. The app counts
// and tells her, for texts only: code is as long as it has to be.

const path = require('node:path');

const TEXT = /\.(?:md|markdown|txt|rst|adoc|wiki|html?)$/i;
const LONG = /\b(?:very|really|super|quite|extremely)\s+(?:long|detailed|thorough)\b|\blong (?:and|,) (?:very )?detailed\b|\bin[- ]depth\b|\bin (?:great|full|a lot of|lots of|much) detail\b|\bas (?:long|detailed|thorough) as (?:possible|you can)\b|\b(?:comprehensive|exhaustive)\b/i;
const SHORT = /\b(?:not|\w+n['’]t)\s+(?:(?:have|need) to be\s+|be\s+|make it\s+)?(?:too |very |so |really )?(?:long|detailed)\b|\b(?:short|brief|concise)\b/i;
const EACH = 700; // Words. Less than this is a summary, not a long text.
const MOST_ROUNDS = 12;

const wordsIn = (text) => (String(text || '').match(/\S+/g) || []).length;

// { each, total }: how many words a file and all of it should have at least. null: nothing was said.
function askedLength(asked = '') {
  const text = String(asked);
  const number = text.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d{3,6})(?:\s*(?:-|–|to)\s*[\d.,]+)?[\s-]+words?\b/i);
  if (number && !/\b(?:under|below|at most|max(?:imum)?|no more than|less than|up to)\s+(?:of\s+)?$/i.test(text.slice(0, number.index))) return { each: 0, total: Math.round(Number(number[1].replace(/[.,]/g, '')) * 0.85) };
  return !number && LONG.test(text) && !SHORT.test(text) ? { each: EACH, total: 0 } : null;
}

function createLength({ asked = '' } = {}) {
  const want = askedLength(asked);
  const files = new Map(); // path -> { name, words }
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
      files.set(file, { name: path.posix.basename(file), words });
      held.delete(file);
      const times = told.get(file) || 0;
      if (!want?.each || words >= want.each || times >= 4) return '';
      told.set(file, times + 1);
      return `${path.posix.basename(file)} has ${words} words now, which is short for what they asked for. Do not move on yet. While its sources are still in front of you, add one more section with insert_in_project_file, position "end", 200 to 400 words: how it was done step by step, why, with which tools, names, figures, what went wrong. Only what is true and not in it yet. If there is nothing more to say about it, go on.`;
    },
    // What she is told when she wants to finish and it is still short. Empty when all is well.
    beforeAnswer() {
      if (!want || !files.size || rounds >= MOST_ROUNDS) return '';
      const short = [...files.values()].filter((file) => file.words < want.each).sort((a, b) => a.words - b.words);
      if (want.each ? !short.length : total() >= want.total) return '';
      if (before >= 0 && total() < before + 120) return ''; // She was told and had nothing to add.
      rounds += 1;
      before = total();
      const list = [...files.values()].slice(-20).map((file) => `${file.name}: ${file.words} words`).join(', ');
      return `They asked for ${want.each ? 'something long and in depth' : `about ${Math.round(want.total / 0.85)} words`}, and this is what you wrote: ${list}. ${short.length ? `Take ${short[0].name} next. ` : ''}Open one of its sources again, then add a section of 200 to 400 words with insert_in_project_file, position "end": how it was done step by step, why, names, figures, what went wrong. Add only what is true and not in it yet, never fill it up. If there really is nothing more to say, leave it as it is and answer.`;
    },
  };
}

module.exports = { askedLength, createLength };
