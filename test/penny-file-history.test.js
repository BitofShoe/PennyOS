'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileHistory, createFileHistoryRoutes } = require('../lib/penny-file-history');

function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-undo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = () => createFileHistory({ folder: path.join(dir, 'history'), ...options });
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const at = (name) => path.join(work, name);
  const history = make();
  const write = (name, text, turn = {}, from = history) => from.during(turn, () => from.around(at(name), () => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); return 'written'; }));
  const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : null);
  return { dir, work, at, history, make, write, read };
}
const turn = (asked = 'Do it', sessionId = 's1') => ({ sessionId, asked });

test('one answer is taken back as a whole and can be done again', (t) => {
  const { at, history, write, read, make } = setup(t);
  const odd = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0xff, 0x00]);
  fs.writeFileSync(at('odd.txt'), odd);
  fs.writeFileSync(at('a.txt'), 'one');
  const first = turn('Change them');
  assert.equal(write('a.txt', 'two', first), 'written');
  write('a.txt', 'three', first);
  write('odd.txt', 'plain', first);
  write('new/deep/b.txt', 'fresh', first);
  const [set] = history.list({ sessionId: 's1' });
  assert.equal(set.asked, 'Change them');
  assert.deepEqual(set.files.map((file) => [file.name, file.what]), [['a.txt', 'changed'], ['odd.txt', 'changed'], ['b.txt', 'new']]);

  const later = make(); // Penny was closed and opened in between.
  const back = later.undo(set.id);
  assert.equal(back.done.length, 3);
  assert.equal(back.set.undone, true);
  assert.equal(read('a.txt'), 'one');
  assert.ok(fs.readFileSync(at('odd.txt')).equals(odd), 'byte for byte');
  assert.equal(fs.existsSync(at('new')), false, 'folders made for it go too');
  assert.equal(later.undo(set.id).done.length, 0, 'twice does nothing');
  assert.equal(later.redo(set.id).done.length, 3);
  assert.deepEqual([read('a.txt'), read('new/deep/b.txt')], ['three', 'fresh']);
});

test('what someone else changed since is never overwritten', (t) => {
  const { at, history, write, read } = setup(t);
  fs.writeFileSync(at('a.txt'), 'one');
  write('a.txt', 'two', turn());
  write('b.txt', 'mine', turn('Another'));
  fs.writeFileSync(at('a.txt'), 'by the user');
  fs.writeFileSync(at('b.txt'), 'by the user too');
  for (const set of history.list()) {
    const result = history.undo(set.id);
    assert.equal(result.done.length, 0);
    assert.match(result.skipped[0].why, /changed again since, so it was left/);
  }
  assert.deepEqual([read('a.txt'), read('b.txt')], ['by the user', 'by the user too']);
});

test('later answers are undone first', (t) => {
  const { at, history, write, read } = setup(t);
  fs.writeFileSync(at('a.txt'), 'one');
  write('a.txt', 'two', turn());
  write('a.txt', 'three', turn());
  const [newest, oldest] = history.list();
  assert.match(history.undo(oldest.id).skipped[0].why, /Undo that first/);
  history.undo(newest.id);
  assert.equal(read('a.txt'), 'two');
  history.undo(oldest.id);
  assert.equal(read('a.txt'), 'one');
});

test('what a terminal command changed, made or deleted comes back too', async (t) => {
  const { work, at, history, read } = setup(t);
  for (const name of ['keep.txt', 'gone.txt', 'edit.txt', '.env']) fs.writeFileSync(at(name), name);
  fs.mkdirSync(at('node_modules'));
  const result = await history.during(turn('Clean up'), () => history.aroundCommand(work, async () => {
    fs.rmSync(at('gone.txt'));
    fs.writeFileSync(at('edit.txt'), 'edited');
    fs.writeFileSync(at('made.txt'), 'made');
    fs.writeFileSync(at('.env'), 'KEY=1234');
    fs.writeFileSync(at('node_modules/x.js'), 'x');
    return 'ran';
  }));
  assert.equal(result, 'ran');
  const [set] = history.list();
  assert.deepEqual(set.files.map((file) => [file.name, file.what, Boolean(file.lost)]).sort(), [['.env', 'changed', true], ['edit.txt', 'changed', false], ['gone.txt', 'deleted', false], ['made.txt', 'new', false]]);
  const back = history.undo(set.id);
  assert.match(back.skipped[0].why, /private, so there is no copy/);
  assert.deepEqual([read('gone.txt'), read('edit.txt'), read('made.txt'), read('.env')], ['gone.txt', 'edit.txt', null, 'KEY=1234']);
  await history.during(turn('Look'), () => history.aroundCommand(work, async () => {}));
  assert.equal(history.list().length, 1, 'a command that changes nothing leaves no trace');
});

test('a huge folder is left alone, and only tried once', async (t) => {
  const { work, at, history } = setup(t, { watch: { files: 5, bytes: 1e6, fileBytes: 1e6, ms: 1000, changes: 10 } });
  for (let i = 0; i < 9; i += 1) fs.writeFileSync(at(`${i}.txt`), 'x');
  for (let i = 0; i < 2; i += 1) assert.equal(await history.aroundCommand(work, async () => { fs.writeFileSync(at('0.txt'), `y${i}`); return i; }), i);
  assert.deepEqual(history.list(), []);
});

test('Penny can take her own change back when asked, only in that chat', async (t) => {
  const { at, history, write, read } = setup(t);
  fs.writeFileSync(at('a.txt'), 'one');
  const both = turn();
  write('a.txt', 'two', both);
  write('b.txt', 'b', both);
  const ask = (args, sessionId = 's1') => history.tools.run('undo_my_changes', args, { sessionId });
  assert.match((await ask({}, 'other')).data.error, /no change of yours in this chat/);
  assert.match((await ask({ file: 'a.txt' })).data.modelText, /Taken back: .*a\.txt/);
  assert.deepEqual([read('a.txt'), read('b.txt')], ['one', 'b']);
  assert.equal((await ask({})).ok, true);
  assert.equal(read('b.txt'), null);
  assert.equal((await ask({ again: true })).ok, true);
  assert.deepEqual([read('a.txt'), read('b.txt')], ['two', 'b']);
});

test('she hears once what the user took back', (t) => {
  const { history, write } = setup(t);
  write('a.txt', 'two', turn());
  history.undo(history.list()[0].id);
  assert.match(history.takeNews('s1'), /The user took back your changes to a\.txt/);
  assert.equal(history.takeNews('s1'), '');
});

test('old changes and copies nobody needs are cleared away', (t) => {
  let time = 1e12;
  const { dir, history, write } = setup(t, { now: () => time, keepDays: 2, keepSets: 3 });
  for (let i = 0; i < 6; i += 1) write(`${i}.txt`, `text ${i}`, turn());
  assert.equal(history.list().length, 3);
  time += 3 * 24 * 60 * 60_000;
  write('last.txt', 'last', turn());
  assert.equal(history.list().length, 1);
  write('more.txt', 'more', turn());
  assert.ok(fs.readdirSync(path.join(dir, 'history', 'copies')).length <= 2);
});

test('the page can list, take back and do again', async (t) => {
  const { history, write, read } = setup(t);
  write('a.txt', 'two', turn());
  const routes = createFileHistoryRoutes({ fileHistory: history, sendJson: (res, status, body) => Object.assign(res, { status, body }) });
  const go = async (method, where) => { const res = {}; res.taken = await routes({ req: { method }, res, url: new URL(`http://x${where}`) }); return res; };
  const { body: { changes: [set] } } = await go('GET', '/api/penny/changes?session=s1');
  assert.deepEqual((await go('GET', '/api/penny/changes?session=s2')).body.changes, []);
  const { body } = await go('POST', `/api/penny/changes/${set.id}/undo`);
  assert.deepEqual([body.done, body.change.undone, read('a.txt')], [1, true, null]);
  assert.equal((await go('POST', `/api/penny/changes/${set.id}/redo`)).body.done, 1);
  assert.equal((await go('POST', '/api/penny/changes/0123456789abcdef/undo')).status, 404);
  assert.equal((await go('POST', '/api/penny/changes/../x/undo')).taken, false);
  assert.equal((await go('GET', `/api/penny/changes/${set.id}/undo`)).status, 405);
});

test('the answer that changed files gets the button, also when the same words were said twice', async () => {
  const { changeLine, matchChanges } = await import('../public/js/penny-changes.mjs');
  const say = (role, content) => ({ role, content });
  const messages = [say('user', 'again'), say('assistant', 'one'), say('user', 'hi'), say('assistant', 'hey'), say('user', 'again '), say('assistant', 'two'), say('user', 'later')];
  const found = matchChanges(messages, [{ id: 'new', asked: 'again' }, { id: 'old', asked: 'again' }, { id: 'other', asked: 'not here' }]);
  assert.deepEqual([...found].map(([index, set]) => [index, set.id]), [[5, 'new'], [1, 'old']]);
  const file = (name, what) => ({ name, what });
  assert.equal(changeLine({ files: [file('a.py', 'new')] }), 'Made a.py');
  assert.equal(changeLine({ files: [file('a.py', 'new'), file('b.py', 'deleted')] }), 'Changed 2 files: a.py, b.py');
  assert.equal(changeLine({ undone: true, files: [file('a.py', 'new')] }), 'Taken back: a.py');
});

test('what became of it when she tried it is kept with the changes', (t) => {
  const { history, write, make } = setup(t);
  const mine = turn('Make a page');
  write('page.html', '<p>hi</p>', mine);
  history.checked(mine, { tried: [], untried: ['page.html'], failed: '' });
  assert.deepEqual(make().list()[0].check.untried, ['page.html']);
  history.checked({}, { tried: ['x'], untried: [], failed: '' });
  assert.equal(history.list().length, 1);
});
