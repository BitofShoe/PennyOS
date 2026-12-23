'use strict';

// What Penny knows about her person belongs to the person, not to one chat. The facts
// and the name live once in the memory store (`store.shared`); every chat reads and
// writes the same set.

const { mergeMemoryItems, normalizeText } = require('./penny-memory');

const FACT_LIMIT = 200;
const keyOf = (item) => normalizeText(item?.text || '').toLowerCase();
// "I prefer short answers" and "They prefer short answers." are one fact. Anything else
// that differs, a name, a number or a "not", makes it another.
const SMALL_WORDS = new Set(['i', 'my', 'me', 'they', 'their', 'them', 'the', 'user', "user's", 'users', 'a', 'an', 'is', 'are', 'that', 'has', 'have', 'said', 'am']);
const meaningOf = (item) => (keyOf(item).match(/[\p{L}\p{N}'’.-]+/gu) || []).map((word) => word.replace(/[.'’-]+$/, '').replace(/s$/, ''))
  .filter((word) => word && !SMALL_WORDS.has(word)).sort().join(' ');
function merge(items) {
  const seen = new Set();
  return mergeMemoryItems(items, Infinity).filter((item) => {
    const meaning = meaningOf(item) || keyOf(item);
    return !seen.has(meaning) && seen.add(meaning);
  }).slice(0, FACT_LIMIT);
}

// Older stores kept facts inside each chat. The newest chat comes first, so its facts
// and its name win.
function gatherFromChats(sessions = {}) {
  const records = Object.values(sessions || {}).filter((record) => record && typeof record === 'object')
    .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')));
  return {
    revision: 1,
    userName: records.map((record) => String(record.userName || '').trim()).find(Boolean) || '',
    memories: merge(records.flatMap((record) => (Array.isArray(record.memories) ? record.memories : []))),
  };
}

function createSharedFacts({ keep = 60 } = {}) {
  // What each revision looked like, so a save can tell what a turn itself changed from
  // what another window changed while that turn was running.
  const seen = new Map();
  const note = (shared) => {
    seen.delete(shared.revision);
    seen.set(shared.revision, { userName: shared.userName, memories: shared.memories });
    if (seen.size > keep) seen.delete(seen.keys().next().value);
    return shared;
  };

  function read(store = {}) {
    const shared = store.shared && typeof store.shared === 'object' ? store.shared : null;
    return note(shared
      ? { revision: Number(shared.revision) || 1, userName: String(shared.userName || ''), memories: merge(Array.isArray(shared.memories) ? shared.memories : []) }
      : gatherFromChats(store.sessions));
  }

  // `record` is a chat's memory as a turn or the memory screen left it.
  function write(store = {}, record = {}) {
    const now = read(store);
    const base = seen.get(Number(record.factsRevision) || now.revision);
    const wanted = Array.isArray(record.memories) ? record.memories : now.memories;
    const before = new Set((base?.memories || []).map(keyOf));
    const after = new Set(wanted.map(keyOf));
    const gone = new Set([...before].filter((key) => !after.has(key)));
    const added = wanted.filter((item) => !before.has(keyOf(item)));
    const name = String(record.userName ?? now.userName);
    const next = {
      userName: base && name !== base.userName ? name : (now.userName || name),
      memories: merge([...added, ...now.memories.filter((item) => !gone.has(keyOf(item)))]),
    };
    const same = next.userName === now.userName && next.memories.length === now.memories.length
      && next.memories.every((item, index) => keyOf(item) === keyOf(now.memories[index]));
    store.shared = { ...next, revision: same ? now.revision : now.revision + 1 };
    return note(store.shared);
  }

  return { read, write };
}

module.exports = { FACT_LIMIT, createSharedFacts };
