'use strict';

// Finding what was said in other chats. Only the person's own words count as something
// they said: Penny's old replies can hold guesses, and quoting those back as memories
// is how a wrong guess turns into a "fact".

const { tokenizeMemoryText } = require('./penny-memory');

// Words that turn up in any sentence say nothing about what it is about.
const FILLER = new Set(('what which who whom whose where when why how the and but for nor not you did does done doing was were are has had having can could '
  + 'should shall will may might must any all one its his her him she our out off into over under than too still only even ever yes yeah okay please thanks thank hey '
  + "it's i'm i've i'll i'd that's what's don't can't let let's get got make made tell told say says saying remember need going think thing things something anything").split(' '));
const stem = (word) => word.replace(/'s$/, '').replace(/ies$/, 'y').replace(/(?:ch|sh|x|ss|z)es$/, (end) => end.slice(0, -2))
  .replace(/([^s])s$/, '$1').replace(/([a-z]{3})(?:ing|ed|e)$/, '$1');
const words = (text) => [...new Set(tokenizeMemoryText(text).filter((word) => !FILLER.has(word)).map(stem))].filter((word) => word.length > 2);

// Questions say what they wondered, not what is so.
function statementsIn(text = '') {
  const parts = String(text).split(/(?<=[.!?])\s+|\n+/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return parts.filter((part) => !part.endsWith('?') && !/^(?:please )?forget\b/i.test(part) && words(part).length >= 2).join(' ');
}

function cosine(left, right) {
  let dot = 0; let a = 0; let b = 0;
  for (let index = 0; index < left.length; index += 1) { dot += left[index] * right[index]; a += left[index] ** 2; b += right[index] ** 2; }
  return a && b ? dot / Math.sqrt(a * b) : 0;
}

function dayOf(iso = '') {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// entries: [{ id, createdAt, text }]. vectorsFor(texts) gives one vector or null each.
async function rankPastChats({ entries = [], query = '', limit = 4, vectorsFor = null, minimum = 0.45 } = {}) {
  const asked = words(query);
  if (!asked.length || !entries.length) return [];
  const prepared = entries.map((entry) => ({ ...entry, words: new Set(words(entry.text)) }));
  const weight = new Map(asked.map((word) => {
    const found = prepared.filter((entry) => entry.words.has(word)).length;
    return [word, Math.log(1 + prepared.length / (found || 1))];
  }));
  const total = [...weight.values()].reduce((sum, value) => sum + value, 0) || 1;
  for (const entry of prepared) entry.shared = asked.reduce((sum, word) => sum + (entry.words.has(word) ? weight.get(word) : 0), 0) / total;
  const vectors = vectorsFor ? await vectorsFor([query, ...prepared.map((entry) => entry.text)]) : [];
  const wanted = vectors[0];
  return prepared.map((entry, index) => {
    const vector = vectors[index + 1];
    entry.meaning = wanted && vector && wanted.length === vector.length ? cosine(wanted, vector) : null;
    // Unrelated sentences already sit around 0.3 to 0.4, so only what is above counts.
    const meaning = entry.meaning == null ? 0 : Math.max(0, Math.min(1, (entry.meaning - 0.35) / 0.4));
    entry.score = Math.max(entry.shared, meaning) * 0.75 + Math.min(entry.shared, meaning) * 0.25 + (entry.shared && meaning ? 0.15 : 0);
    return entry;
  }).filter((entry) => entry.score >= minimum)
    .sort((left, right) => right.score - left.score || String(right.createdAt).localeCompare(String(left.createdAt)))
    .slice(0, limit)
    .map(({ words: _words, ...entry }) => ({ ...entry, day: dayOf(entry.createdAt) }));
}

module.exports = { dayOf, rankPastChats, statementsIn, words };
