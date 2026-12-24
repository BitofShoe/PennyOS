'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { addressesIn, createLinks } = require('../lib/penny-links');

test('an address nobody has seen is held back once, with the right one next to it', () => {
  const links = createLinks();
  links.saw('Try [Physika](https://github.com/voyager/physika), see https://www.example-shop.com/a/b.');
  const write = (content, path = 'a.md') => links.before('write_project_file', { path, content });
  assert.equal(write('See [Physika](https://github.com/voyager/physika/).'), '');
  assert.equal(write('From http://example-shop.com/a/b, front page https://example-shop.com'), '');
  const held = write('[Physika](https://github.com/somebody/physika) and [Tatami](https://tatami.github.io/comfy/)');
  assert.match(held, /NOT saved[\s\S]+somebody\/physika \(what you have seen is https:\/\/github\.com\/voyager\/physika\); https:\/\/tatami/);
  assert.equal(write('[Physika](https://github.com/somebody/physika)'), '', 'she says she is certain');
  assert.equal(write('fetch("https://cdn.test/x.js")', 'a.js'), '', 'code is not a list of sources');
  assert.equal(write('open http://localhost:3000/x or https://api.example.com/x'), '');
});

test('what was seen is still known after a restart', () => {
  const seen = [];
  createLinks({ seen }).saw('https://a.test/one');
  const again = createLinks({ seen: JSON.parse(JSON.stringify(seen)) });
  assert.equal(again.before('insert_in_project_file', { path: 'a.md', text: 'https://a.test/one' }), '');
  assert.match(again.before('insert_in_project_file', { path: 'a.md', text: 'https://a.test/two' }), /a\.test\/two/);
  assert.deepEqual(addressesIn('(https://a.test/x). **https://b.test/y**'), ['https://a.test/x', 'https://b.test/y']);
});

test('she is handed the addresses that belong to what she wrote', () => {
  const links = createLinks();
  links.saw('https://github.com/voyager/physika https://github.com/nem/gamedev-craft https://a.test/other-thing https://x.test/LICENSE.txt https://b.test/status/2134961438733005021');
  links.wrote('GameDev Craft has an audit. The license.txt is short. Physika: https://github.com/voyager/physika');
  assert.equal(links.fitting(), 'gamedev-craft: https://github.com/nem/gamedev-craft');
});
