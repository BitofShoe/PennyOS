'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProof, triesSomething, wantsNoTrying } = require('../lib/penny-proof');

test('looking around in a folder is no trial, running something is', () => {
  for (const command of ['dir', 'type total.js', 'cd shop && dir', 'git status', 'powershell -NoProfile -Command "Get-Content a.py"', 'npm install', 'python --version', 'mkdir x && copy a b']) assert.equal(triesSomething(command), false, command);
  for (const command of ['node total.js', 'cd shop && node --test', 'npm test', 'python a.py', '"C:\\Python\\python.exe" a.py', 'type in.txt | python a.py', 'powershell -NoProfile -Command "& ./run.ps1"', 'dotnet build', '.\\game.exe']) assert.equal(triesSomething(command), true, command);
});

test('a change stays open until something was run', () => {
  const proof = createProof();
  assert.match(proof.changed('shop/total.js'), /Not tried yet/);
  assert.equal(proof.changed('shop/total.js'), '', 'said once');
  proof.ran('dir', { exitCode: 0 });
  assert.match(proof.beforeAnswer('Done!'), /total\.js but have not run/);
  assert.match(proof.beforeAnswer('Done!'), /was never tried.*say that plainly/);
  assert.equal(proof.beforeAnswer('Done!'), '', 'and then it rests');
  assert.deepEqual(proof.result(), { tried: [], untried: ['total.js'], failed: '' });
  assert.match(proof.ran('node total.js', { exitCode: 0 }), /compare what it gave/);
  assert.equal(proof.beforeAnswer('Done!'), '');
  assert.deepEqual(proof.result(), { tried: ['total.js'], untried: [], failed: '' });
});

test('a run that fails has to be put right or admitted', () => {
  const proof = createProof();
  proof.changed('a.py');
  proof.ran('python a.py', { exitCode: 1 });
  assert.match(proof.beforeAnswer('All done.'), /last thing you ran failed/);
  assert.match(proof.beforeAnswer('All done.'), /did not work the last time/);
  const honest = createProof();
  honest.changed('a.py');
  honest.ran('python a.py', { exitCode: 1 });
  honest.beforeAnswer('All done.');
  assert.equal(honest.beforeAnswer("It still doesn't run, sorry."), '');
  const fixed = createProof();
  fixed.changed('a.py');
  fixed.ran('python a.py', { exitCode: 1 });
  fixed.changed('a.py');
  fixed.ran('python a.py', { exitCode: 0 });
  assert.equal(fixed.beforeAnswer('Works.'), '');
  assert.equal(fixed.result().failed, '');
});

test('failing tests of the user are news, not her work', () => {
  const proof = createProof();
  proof.ran('npm test', { exitCode: 1 });
  assert.equal(proof.beforeAnswer('Two tests fail.'), '');
  assert.equal(proof.beforeAnswer('Here is the list.'), '');
});

test('a page is looked at, with everything that belongs to it, and its errors count', () => {
  const proof = createProof();
  assert.match(proof.changed('site/index.html'), /look_at_picture/);
  proof.changed('site/style.css');
  proof.changed('site/game.js');
  assert.match(proof.beforeAnswer('Done.'), /game\.js.*index\.html, style\.css/);
  proof.looked('C:\\x\\site\\index.html', { errors: ['go is not defined'] });
  assert.match(proof.beforeAnswer('Done.'), /still has errors in its code: go is not defined/);
  proof.changed('site/game.js');
  assert.match(proof.looked('site/index.html'), /Compare it with what they asked/);
  assert.equal(proof.beforeAnswer('Done.'), '');
  proof.looked('holiday.png');
  assert.equal(proof.result().untried.length, 0);
});

test('only reading the words of a page is not looking, unless the model is blind', () => {
  const run = (sees) => { const proof = createProof({ sees: () => sees }); proof.changed('a.html'); proof.opened('C:/x/a.html'); proof.looked('', { seen: false }); return proof.result().untried.length; };
  assert.deepEqual([run(true), run(false)], [1, 0]);
});

test('plain text needs no trial, and "do not run it" is respected', () => {
  const notes = createProof();
  assert.equal(notes.changed('list.md'), '');
  assert.equal(notes.beforeAnswer('Saved.'), '');
  assert.equal(wantsNoTrying("write it, but don't run it"), true);
  assert.equal(wantsNoTrying("it doesn't run, fix it"), false);
  const quiet = createProof({ asked: 'Write a.py, do not run it' });
  quiet.changed('a.py');
  assert.equal(quiet.beforeAnswer('Done.'), '');
  assert.deepEqual(quiet.result().untried, ['a.py'], 'the card still says so');
});

test('when only a look is missing, it is known at what', () => {
  const proof = createProof({ asked: 'make a page' });
  proof.changed('cafe/theme.css');
  proof.changed('cafe/menu.html');
  assert.equal(proof.unseen(), '', 'not before she wants to answer');
  assert.match(proof.beforeAnswer('Done.'), /menu\.html/);
  assert.equal(proof.onlyTry(), true);
  assert.equal(proof.unseen(), 'cafe/menu.html');
  proof.changed('cafe/run.py');
  proof.beforeAnswer('Done.');
  assert.equal(proof.unseen(), '');
});
