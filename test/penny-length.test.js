'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { askedLength, createLength } = require('../lib/penny-length');

const words = (count) => Array.from({ length: count }, () => 'word').join(' ');

test('it is only about texts that were meant to be long', () => {
  assert.equal(askedLength('write me a very long and detailed article').each, 700);
  assert.equal(askedLength('this should be really in depth').each, 700);
  assert.equal(askedLength('an essay of about 2,000 words').total, 1700);
  for (const no of ['write a note for the milkman', 'explain it in depth but keep it short', 'at most 500 words please', 'it does not have to be very long', 'fix the bug in line 1200']) assert.equal(askedLength(no), null, no);
  const code = createLength({ asked: 'write a very long and detailed simulation' });
  assert.equal(code.changed('write_project_file', { path: 'sim.py', content: 'x = 1' }), '');
  assert.equal(code.beforeAnswer(), '');
});

test('a short article is named with its words, and she is sent back while it grows', () => {
  const length = createLength({ asked: 'a very long and detailed wiki' });
  assert.match(length.changed('write_project_file', { path: 'wiki/a.md', content: words(280) }), /a\.md has 280 words now/);
  assert.match(length.changed('insert_in_project_file', { path: './wiki/a.md', text: words(100) }), /a\.md has 380 words now/);
  length.changed('write_project_file', { path: 'wiki/b.md', content: words(900) });
  assert.match(length.beforeAnswer(), /a\.md: 380 words, b\.md: 900 words\. Take a\.md next/);
  length.changed('insert_in_project_file', { path: 'wiki/a.md', text: words(200) });
  assert.match(length.beforeAnswer(), /a\.md: 580 words/);
  length.changed('replace_in_project_file', { path: 'wiki/a.md', find: words(1), replace: words(200) });
  assert.equal(length.beforeAnswer(), '', 'long enough');
});

test('her own text is not swapped for a shorter one by accident', () => {
  const length = createLength({ asked: 'a very long and detailed wiki' });
  length.changed('write_project_file', { path: 'wiki/a.md', content: words(526) });
  const shorter = { path: 'wiki/a.md', content: words(371) };
  assert.match(length.before('write_project_file', shorter), /NOT saved\. a\.md has 526 words[\s\S]+only 371/);
  assert.equal(length.before('write_project_file', shorter), '', 'the second time she means it');
  assert.equal(length.before('write_project_file', { path: 'wiki/b.md', content: words(5) }), '', 'a new file');
  const other = createLength({ asked: 'write up my notes' });
  other.changed('write_project_file', { path: 'n.md', content: words(200) });
  assert.equal(other.before('write_project_file', { path: 'n.md', content: words(150) }), '', 'tightening is fine');
  assert.match(other.before('write_project_file', { path: 'n.md', content: words(90) }), /NOT saved/);
});

test('links that were asked for are not forgotten, and after a restart the count goes on', () => {
  const texts = {};
  const length = createLength({ asked: 'write an article with tips and links', texts });
  length.changed('write_project_file', { path: 'a.md', content: words(50) });
  assert.match(length.beforeAnswer(), /not one web address/);
  assert.equal(length.beforeAnswer(), '', 'said once');
  const again = createLength({ asked: 'a very long and detailed article with links', texts: JSON.parse(JSON.stringify(texts)) });
  assert.equal(again.beforeAnswer(), '', 'a question in between is left alone');
  assert.match(again.changed('insert_in_project_file', { path: 'a.md', text: `${words(9)} https://example.org/x` }), /a\.md has 60 words now[\s\S]+do not think up reasons/);
  assert.doesNotMatch(again.beforeAnswer(), /web address/);
  assert.equal(createLength({ asked: 'write a note' }).beforeAnswer(), '');
  assert.match(length.changed('write_project_file', { path: 'b.md', content: words(50) }), /none of your texts has a web address/);
  assert.equal(length.changed('write_project_file', { path: 'c.md', content: words(50) }), '', 'said once');
});

test('when there is nothing more to say she may stop', () => {
  const length = createLength({ asked: 'write an essay of 1500 words' });
  length.changed('write_project_file', { path: 'essay.md', content: words(400) });
  assert.match(length.beforeAnswer(), /about 1500 words/);
  assert.equal(length.beforeAnswer(), '');
});

test('links from one article to the next are not the web addresses they asked for', () => {
  const length = createLength({ asked: 'write articles with tips and links', fitting: () => 'tool: https://real.test/tool' });
  length.changed('write_project_file', { path: 'a.md', content: 'see [b](b.md)' });
  assert.match(length.changed('write_project_file', { path: 'b.md', content: 'see [a](a.md)' }), /none of your texts has a web address[\s\S]+tool: https:\/\/real\.test\/tool/);
  assert.match(length.beforeAnswer(), /not one web address[\s\S]+real\.test/);
});
