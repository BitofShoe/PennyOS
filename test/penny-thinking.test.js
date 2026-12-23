const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeThinkingLevel, thinkingRequestFields } = require('../lib/penny-thinking');

test('levels keep their old names working', () => {
  assert.deepEqual(['auto', 'off', 'short', 'full', 'DEEP', '', 'x'].map((name) => normalizeThinkingLevel(name)), ['auto', 'quick', 'medium', 'deep', 'deep', 'auto', 'auto']);
});

test('auto answers chat at once, thinks when working, and deep has no limit', () => {
  const limit = (level, working) => thinkingRequestFields({ level, working, ownEngine: true }).thinking_budget_tokens;
  assert.deepEqual([limit('auto', false), limit('auto', true) >= 1500, limit('quick', true), limit('medium', false) >= 1000, limit('deep', false)], [0, true, 0, true, -1]);
});

test('models with named levels get the matching name', () => {
  const named = (level) => thinkingRequestFields({ level, ownEngine: true, supportedLevels: ['low', 'medium', 'high'] }).reasoning_effort;
  assert.deepEqual(['auto', 'quick', 'medium', 'deep'].map(named), ['low', 'low', 'medium', 'high']);
  assert.equal('reasoning_effort' in thinkingRequestFields({ level: 'deep', ownEngine: true, supportedLevels: [] }), false);
});

test('other servers are left alone unless the user picks a level', () => {
  assert.deepEqual(thinkingRequestFields({ level: 'auto' }), {});
  assert.deepEqual(thinkingRequestFields({ level: 'deep', working: true }), { reasoning_effort: 'high' });
});

test('thinking that repeats itself is noticed, ordinary lists are not', () => {
  const { withoutCircles } = require('../lib/penny-thinking');
  assert.equal(withoutCircles(`Start.\n${"I'll try searching again and see if it's out.\n".repeat(5)}`).match(/try searching/g).length, 1);
  assert.equal(withoutCircles('Check a.js for the bug.\nCheck b.js for the bug.\nCheck c.js for the bug.\nCheck d.js for the bug.\nCheck e.js for the bug.'), '');
  assert.equal(withoutCircles('-'.repeat(200)), '');
});

test('Penny counts the thinking of every model on her own engine, unless it may think deep', () => {
  const { thinkingCutoff } = require('../lib/penny-thinking');
  const cut = (level, working, ownEngine = true) => thinkingCutoff({ level, working, ownEngine });
  assert.ok(cut('auto', false) > 0 && cut('auto', false) <= 200);
  assert.ok(cut('quick', true) < cut('auto', false));
  assert.ok(cut('auto', true) >= 1500 && cut('auto', true) < cut('medium', true));
  assert.deepEqual([cut('deep', false), cut('auto', false, false)], [Infinity, 0]);
});
