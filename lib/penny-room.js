'use strict';

// What Penny's room shows of the two of you. It counts what really happened and nothing else:
// the days you talked, the jobs she finished, the folders you worked in together.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { dayOf } = require('./penny-diary');

// Days together until the plant on her sill takes its next step.
const PLANT_DAYS = [0, 2, 5, 10, 20, 40, 75, 120];
const MOST_BOOKS = 12;
const KINDS = new Set(['letter', 'award', 'poem', 'picture', 'game', 'coupons', 'quiz', 'forecast', 'revenge']);

function createRoom({ folder, gifts, diary, now = () => Date.now(), log = () => {},
  // What is already known from before the room began to count: { days: [ms], jobs, folders: [{ path, at }] }.
  past = () => ({}) }) {
  const file = path.join(folder, 'room.json');
  let kept = null;
  const idOf = (folderPath) => crypto.createHash('sha256').update(path.resolve(folderPath).toLowerCase()).digest('hex').slice(0, 12);
  const save = () => {
    try { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(kept, null, 2)}\n`); fs.renameSync(`${file}.tmp`, file); } catch (error) { log(`[penny:room] could not be written down: ${error.message}`); }
  };
  function worked(folderPath, at) {
    const id = idOf(folderPath);
    const book = kept.books.find((row) => row.id === id);
    const day = dayOf(at);
    if (book) { if (!book.days.includes(day)) book.days.push(day); book.last = Math.max(book.last, at); book.first = Math.min(book.first, at); return; }
    if (kept.gone.includes(id)) return;
    kept.books.push({ id, name: path.basename(path.resolve(folderPath)) || folderPath, first: at, last: at, days: [day] });
  }
  function read() {
    if (kept) return kept;
    try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(raw.days) && Array.isArray(raw.books)) kept = { days: raw.days, jobs: Number(raw.jobs) || 0, books: raw.books, gone: raw.gone || [] }; } catch { /* first time */ }
    if (kept) return kept;
    kept = { days: [], jobs: 0, books: [], gone: [] };
    try {
      const { days = [], jobs = 0, folders = [] } = past();
      kept.days = [...new Set(days.filter(Number.isFinite).map(dayOf))].sort();
      kept.jobs = jobs;
      for (const row of folders) worked(row.path, row.at);
    } catch (error) { log(`[penny:room] could not look back: ${error.message}`); }
    save();
    return kept;
  }

  return {
    talked() { const store = read(); const day = dayOf(now()); if (!store.days.includes(day)) { store.days.push(day); save(); } },
    finished({ folder: where = '' } = {}) { const store = read(); store.jobs += 1; if (where) worked(where, now()); save(); },
    removeBook(id) {
      const store = read();
      if (!store.books.some((row) => row.id === id)) return false;
      store.books = store.books.filter((row) => row.id !== id);
      store.gone.push(id);
      save();
      return true;
    },
    show() {
      const { days, jobs, books } = read();
      const plant = PLANT_DAYS.findLastIndex((need) => days.length >= need);
      const pages = diary.list();
      return {
        days: days.length, since: days[0] || '', plant, plantNext: PLANT_DAYS[plant + 1] || 0, jobs,
        books: [...books].sort((a, b) => a.first - b.first).slice(-MOST_BOOKS).map(({ id, name, first, days: on }) => ({ id, name, first, days: on.length })),
        gifts: gifts.list().slice(0, 40).map(({ id, title, kind, opened, at }) => ({ id, title: opened ? title : '', kind: KINDS.has(kind) ? kind : 'letter', opened: Boolean(opened), at })),
        diary: { pages: pages.length, unread: pages.filter((page) => !page.read).length },
      };
    },
  };
}

module.exports = { PLANT_DAYS, createRoom };
