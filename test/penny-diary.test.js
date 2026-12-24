'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDiary, dayOf, invented } = require('../lib/penny-diary');
const { PLANT_DAYS, createRoom } = require('../lib/penny-room');

const HOUR = 60 * 60_000;
const NOON = new Date(2026, 4, 12, 12, 0).getTime();
function setUp(t, { said = [], did = [], answers = [] } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-diary-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const world = { now: NOON, asked: [], said, did, folder };
  const make = () => createDiary({
    folder, now: () => world.now, voice: 'V', about: () => ({ name: 'Robin' }),
    happenings: (from, to) => ({ said: world.said.filter((row) => row.at >= from && row.at < to), did: world.did.filter((row) => row.at >= from && row.at < to) }),
    ask: async (request) => { world.asked.push(request); return answers.shift() || 'They told me about the garden and I pretended not to care. I did care, quite a lot, and I would like that struck from the record.'; },
  });
  return { world, make, diary: make() };
}
const talk = (count, at = NOON - 2 * HOUR) => Array.from({ length: count }, (_, n) => ({ at: at + n * 1000, who: 'them', text: `The garden needs water ${n}` }));

test('she writes in a quiet moment, about what happened, and not again about the same', async (t) => {
  const { world, diary } = setUp(t, { said: talk(7) });
  assert.equal(diary.maybe(), false, 'someone was just here');
  world.now += 11 * 60_000;
  assert.equal(diary.maybe(), true);
  while (diary.writing()) await new Promise((done) => setImmediate(done));
  assert.equal(diary.list().length, 1);
  assert.match(world.asked[0].user, /Robin[\s\S]+They: The garden needs water 0/);
  world.now += 5 * HOUR;
  assert.equal(diary.maybe(), false, 'nothing new since');
  await assert.rejects(diary.writeNow(), /Nothing has happened/);
});

test('a page that was torn out stays out, and yesterday is caught up on', async (t) => {
  const { world, make, diary } = setUp(t, { said: talk(3) });
  const page = await diary.writeNow();
  assert.equal(diary.remove(page.id), true);
  const later = make();
  assert.deepEqual(later.list(), []);
  await assert.rejects(later.writeNow(), /Nothing has happened/);
  world.said.push(...talk(3, NOON + HOUR));
  world.now = NOON + 26 * HOUR;
  assert.equal(later.maybe(), true, 'a day that is over needs no long talk');
  while (later.writing()) await new Promise((done) => setImmediate(done));
  assert.equal(later.list()[0].day, dayOf(NOON));
});

test('what did not happen does not stay in the diary', async (t) => {
  assert.deepEqual(invented('We went to Paris with "a hat for 40 euros".', 'They: we talked'), ['"a hat for 40 euros"', '40', 'Paris']);
  assert.deepEqual(invented('They fixed Moonfall and I cheered. It took 3 tries.', 'Moonfall, 3 tries'), []);
  const lie = 'They talked about the garden and I listened with my whole face. Then we drove to Lisbon together in the rain. I liked the garden part best of all.';
  const { world, diary } = setUp(t, { said: talk(3), answers: [lie, lie] });
  const page = await diary.writeNow();
  assert.match(world.asked[1].user, /not on the list: Lisbon/);
  assert.doesNotMatch(page.text, /Lisbon/);
  assert.match(page.text, /garden part best/);
});

test('forgetting something takes it out of the diary, and she can look things up in it', async (t) => {
  const { diary } = setUp(t, { said: talk(3) });
  await diary.writeNow();
  assert.match((await diary.tools.run('read_my_diary', {})).data.modelText, /pretended not to care/);
  assert.equal(diary.forget('the garden'), 1);
  assert.doesNotMatch(diary.list()[0].text, /garden/);
  assert.match((await diary.tools.run('read_my_diary', { day: '2020-01-01' })).data.modelText, /no page for that day/);
});

test('when the diary comes up she has her latest pages at hand', async (t) => {
  const { diary } = setUp(t, { said: talk(3) });
  assert.equal(diary.mentioned('what did you write in your diary?'), '', 'no pages, nothing to say');
  await diary.writeNow();
  assert.match(diary.mentioned('What did you write in your diary about me?'), /You do keep a diary[\s\S]+pretended not to care/);
  assert.equal(diary.mentioned('what is for dinner?'), '');
});

test('the room counts only what happened', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-room-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let now = NOON;
  const make = () => createRoom({ folder, now: () => now, gifts: { list: () => [{ id: 'a', title: 'Secret', kind: 'game', opened: false, at: 1 }] }, diary: { list: () => [{ read: false }] },
    past: () => ({ days: [NOON - 30 * HOUR, NOON - 29 * HOUR], jobs: 2, folders: [{ path: 'C:/work/moon', at: NOON - 30 * HOUR }] }) });
  const room = make();
  assert.deepEqual([room.show().days, room.show().plant, room.show().jobs, room.show().books.map((book) => book.name)], [1, 0, 2, ['moon']]);
  assert.equal(room.show().gifts[0].title, '', 'what is in a parcel is not given away');
  for (let day = 0; day < PLANT_DAYS[2]; day += 1) { room.talked(); room.talked(); now += 24 * HOUR; }
  room.finished({ folder: 'c:/work/moon/' });
  const shown = make().show();
  assert.deepEqual([shown.days, shown.plant, shown.jobs, shown.books.length, shown.books[0].days], [6, 2, 3, 1, 2]);
  assert.equal(room.removeBook(shown.books[0].id), true);
  room.finished({ folder: 'C:/work/moon' });
  assert.deepEqual(room.show().books, [], 'a book that was taken away does not come back');
});
