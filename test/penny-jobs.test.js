'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJobs, onlyLooks, readTodo } = require('../lib/penny-jobs');

function room(t) {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'penny-jobs-')), 'jobs');
  t.after(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));
  return folder;
}
const step = (job, key, { changes = true, ok = true, name = 'insert_in_project_file' } = {}) => {
  const held = job.before({ name, key, label: `doing ${key}`, changes });
  if (!held) job.after({ name, key, label: `did ${key}`, changes, ok });
  return held;
};

test('her list is read in the ways models write one', () => {
  assert.deepEqual(readTodo(['[x] read a', '[>] read b', '[ ] read c', '- [X] d', '2. e', { task: 'f', status: 'completed' }, { text: 'g', state: 'in_progress' }, '']).map((row) => `${row.state} ${row.text}`),
    ['done read a', 'doing read b', 'open read c', 'done d', 'open e', 'done f', 'doing g']);
  assert.equal(readTodo('[x] a\n[ ] b').length, 2);
});

test('looking around is told from changing something', () => {
  for (const command of ['dir /b', 'type a.txt | findstr x', 'cd x && git status', 'powershell -NoProfile -Command "Get-ChildItem | Select-Object Name"', 'python --version', 'dir missing 2>nul']) assert.equal(onlyLooks(command), true, command);
  for (const command of ['echo hi > a.txt', 'python run.py', 'type a.txt > b.txt', 'del a.txt', 'git push', 'cd x && npm test', 'powershell -Command "Get-ChildItem | Remove-Item"']) assert.equal(onlyLooks(command), false, command);
});

test('a small job leaves nothing behind, a list is kept', (t) => {
  const folder = room(t);
  const jobs = createJobs({ folder });
  const small = jobs.open({ sessionId: 'a', asked: 'make a file' });
  step(small, 'write');
  assert.equal(jobs.list('a')[0].state, 'running');
  small.finish('done');
  assert.deepEqual(jobs.list('a'), []);
  assert.deepEqual(fs.readdirSync(folder), []);
  const long = jobs.open({ sessionId: 'a', asked: 'do three things' });
  long.write({ todo: ['[x] one', '[ ] two'], note: 'the key is 42' });
  long.finish('done');
  assert.equal(jobs.list('a')[0].state, 'open', 'a list with open points is not done');
  assert.match(createJobs({ folder }).unfinishedBusiness('a'), /do three things[\s\S]*\[ \] two[\s\S]*the key is 42/);
});

test('after a crash she gets everything back, and nothing that was done is done again unasked', (t) => {
  const folder = room(t);
  const first = createJobs({ folder });
  const job = first.open({ sessionId: 's', asked: 'add ten rows' });
  job.write({ todo: ['[x] row 1', '[>] row 2'], note: 'rows go to table.csv' });
  step(job, 'row 1');
  step(job, 'read', { changes: false });
  assert.equal(job.before({ name: 'run_shell', key: 'send', label: 'running send.py', changes: true }), '');
  // The app is gone here, in the middle of the second change.
  const second = createJobs({ folder });
  const found = second.recover();
  assert.equal(found.length, 1);
  assert.equal(found[0].sessionId, 's');
  assert.equal(second.list('s')[0].state, 'broken-off');
  const paper = second.unfinishedBusiness('s');
  for (const part of [/add ten rows/, /\[>\] row 2/, /rows go to table\.csv/, /- did row 1/, /nobody knows whether it went through: running send\.py/, /only looked, nothing changed: did read/]) assert.match(paper, part);
  const next = second.open({ sessionId: 's', asked: 'Go on where you left off.' });
  assert.match(step(next, 'row 1'), /already did exactly this/);
  assert.equal(step(next, 'row 1'), '', 'the same call once more means it is wanted');
  assert.match(step(next, 'send', { name: 'run_shell' }), /nobody knows whether it went through/);
  assert.equal(step(next, 'row 2'), '');
  next.write({ todo: ['[x] row 1', '[x] row 2'] });
  next.finish('done');
  assert.equal(second.list('s').length, 1, 'one book for both halves');
  assert.equal(second.list('s')[0].state, 'done');
  assert.equal(second.unfinishedBusiness('s'), '');
  assert.deepEqual(createJobs({ folder }).recover(), []);
});

test('an unfinished job is brought up three times, or again when they press the button', (t) => {
  const jobs = createJobs({ folder: room(t) });
  const job = jobs.open({ sessionId: 's', asked: 'x' });
  step(job, 'a');
  job.finish('stopped');
  for (let i = 0; i < 3; i += 1) assert.notEqual(jobs.unfinishedBusiness('s'), '');
  assert.equal(jobs.unfinishedBusiness('s'), '');
  const [{ id }] = jobs.list('s');
  assert.equal(jobs.offer('s', id), true);
  assert.notEqual(jobs.unfinishedBusiness('s'), '');
  assert.equal(jobs.drop('s', id), true);
  assert.equal(jobs.unfinishedBusiness('s'), '');
  jobs.forget('s');
  assert.deepEqual(jobs.list('s'), []);
});

test('what was put away is not repeated by accident, a test run after a change is fine', (t) => {
  const jobs = createJobs({ folder: room(t) });
  const job = jobs.open({ sessionId: 's', asked: 'x' });
  step(job, 'append');
  assert.equal(step(job, 'append'), '', 'she still sees the first one');
  step(job, 'python test.py', { name: 'run_shell' });
  assert.match(job.putAway('Row one is in.'), /Row one is in\.[\s\S]*- did append/);
  assert.match(step(job, 'append'), /NOT been done a second time/);
  step(job, 'edit', { name: 'write_project_file' });
  assert.equal(step(job, 'python test.py', { name: 'run_shell' }), '');
});

test('the card belongs to the message that asked, also without an answer', async () => {
  const { jobHeading, matchJobs } = await import('../public/js/penny-jobs.mjs');
  const messages = [{ role: 'user', content: 'sort it' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'read all' }];
  const found = matchJobs(messages, [{ id: 'b', asked: 'read all' }, { id: 'a', asked: 'sort it' }, { id: 'x', asked: 'never said' }]);
  assert.equal(found.get(2).id, 'b');
  assert.equal(found.get(1).id, 'a');
  assert.equal(found.size, 2);
  assert.equal(jobHeading({ state: 'broken-off', todo: [{ state: 'done' }, { state: 'open' }] }), 'Broken off when the app stopped · 1 of 2 done');
});

test('the book is behind the same lock as her memory', () => {
  const { createPennyApiSecurity, requiredScopeForRequest } = require('../lib/penny-api-security');
  const security = createPennyApiSecurity({ env: {}, sendJson() {} });
  const url = new URL('http://127.0.0.1/api/penny/jobs?session=s');
  assert.equal(security.requestNeedsToken({ method: 'GET' }, url), true);
  assert.equal(requiredScopeForRequest({ method: 'GET' }, url), 'memory-read');
});

test('a folder she goes through is not finished while files in it were never opened', (t) => {
  const jobs = createJobs({ folder: room(t) });
  const job = jobs.open({ sessionId: 's', asked: 'read them all' });
  const files = Array.from({ length: 10 }, (_, n) => `reports/${n}.txt`);
  const look = (label, more) => job.after({ name: 'x', key: label, label, changes: false, ok: true, ...more });
  look('list', { listed: [...files, 'readme.md'] });
  for (const file of files.slice(0, 4)) look(file, { opened: file });
  assert.equal(job.unfinished(), '', 'a few files out of many is ordinary looking around');
  assert.match(job.putAway('Four read.\n[x] read 0 to 3\n- [ ] read 4.txt'), /opened 4 of 10 files\. Not opened yet: 4\.txt, 5\.txt/);
  assert.deepEqual(jobs.list('s')[0].todo.map((row) => row.state), ['done', 'open'], 'the list at the end of her summary is her to-do list');
  for (const file of files.slice(4, 8)) look(file, { opened: file.replace('/', '\\') });
  job.write({ todo: ['[x] read all'] });
  assert.match(job.unfinished(), /opened 8 of 10 files\. Not opened yet: 8\.txt, 9\.txt/);
  for (const file of files.slice(8)) look(file, { opened: file });
  assert.equal(job.unfinished(), '');
});

test('asked for every file, a third of the way counts as not finished, and the job stays open', (t) => {
  const jobs = createJobs({ folder: room(t) });
  const files = Array.from({ length: 20 }, (_, i) => `in/${i}.txt`);
  const book = jobs.open({ sessionId: 's', asked: 'Read every one of them and make a table.' });
  book.after({ name: 'list_project_files', key: 'l', label: 'listed in', changes: false, ok: true, listed: files });
  for (const file of files.slice(0, 7)) book.after({ name: 'read_project_file', key: file, label: `read ${file}`, changes: false, ok: true, opened: file });
  const before = book.leftCount();
  assert.match(book.unfinished(), /13/);
  book.after({ name: 'read_project_file', key: 'x', label: 'read', changes: false, ok: true, opened: files[7] });
  assert.equal(book.leftCount(), before - 1);
  book.finish('done');
  assert.equal(jobs.list('s')[0].state, 'open');
});

test('a file written in pieces, over a view that filled up, is read once more before she is done', (t) => {
  const jobs = createJobs({ folder: room(t) });
  const job = jobs.open({ sessionId: 's', asked: 'a table' });
  const write = (text) => { const step = { name: 'insert_in_project_file', key: text, label: 'inserted text into t.csv', changes: true }; job.before(step); job.after({ ...step, ok: true, opened: 't.csv', wrote: text }); };
  write('Thyme,257\nUmber,3');
  assert.equal(job.unfinished(), '');
  assert.match(job.putAway('Two rows in.'), /inserted text into t\.csv: Thyme,257 \/ Umber,3/, 'she can see which rows are in');
  write('Violet,9');
  assert.match(job.unfinished(), /wrote t\.csv in pieces[\s\S]+twice\?/);
  job.after({ name: 'read_project_file', key: 'r', label: 'read t.csv', changes: false, ok: true, opened: 't.csv' });
  assert.equal(job.unfinished(), '');
});

test('what it was all about is still known after a second restart', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-jobs-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const write = { name: 'write_project_file', label: 'created a.md', changes: true };
  const work = (asked, key) => {
    const jobs = createJobs({ folder });
    const job = jobs.open({ sessionId: 's', asked });
    job.before({ ...write, key });
    job.after({ ...write, key, ok: true });
    job.finish('stopped');
    return job.asked;
  };
  work('a very long and detailed wiki with links', '1');
  assert.equal(work('Go on where you left off.', '2'), 'a very long and detailed wiki with links');
  assert.equal(work('Go on where you left off.', '3'), 'a very long and detailed wiki with links');
  const last = createJobs({ folder });
  assert.match(last.unfinishedBusiness('s'), /They asked: "a very long and detailed wiki with links", and last: "Go on/);
  assert.equal(last.list('s')[0].asked, 'Go on where you left off.', 'the card stays with its message');
});
