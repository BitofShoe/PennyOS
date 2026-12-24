const test = require('node:test');
const assert = require('node:assert/strict');
const { THINKING_LEVELS, levelsInRefusal, levelsInTemplate, namedThinkingLevel, normalizeThinkingLevel, thinkingRequestFields } = require('../lib/penny-thinking');

test('levels keep their old names working', () => {
  assert.deepEqual(['auto', 'off', 'short', 'full', 'DEEP', '', 'x'].map((name) => normalizeThinkingLevel(name)), ['auto', 'off', 'medium', 'high', 'high', 'auto', 'auto']);
});

test('auto answers chat at once, thinks when working, and max has no limit', () => {
  const limit = (level, working) => thinkingRequestFields({ level, working, ownEngine: true }).thinking_budget_tokens;
  assert.deepEqual([limit('auto', false), limit('auto', true) >= 1500, limit('off', true), limit('medium', false) >= 1000, limit('max', false)], [0, true, 0, true, -1]);
});

test('a level a model does not have becomes the nearest one it does', () => {
  const uses = (supported) => THINKING_LEVELS.map((level) => namedThinkingLevel(level, supported)).join(' ');
  assert.equal(uses(['low', 'medium', 'high', 'xhigh']), 'low low low medium high xhigh xhigh');
  assert.equal(uses(['off', 'low', 'high', 'xhigh']), 'low off low low high xhigh xhigh');
  assert.equal(uses(['minimal', 'low', 'medium', 'high']), 'low minimal low medium high high high');
  assert.equal(namedThinkingLevel('low', ['off', 'high']), 'high', 'thinking a little never becomes not thinking');
  assert.equal('reasoning_effort' in thinkingRequestFields({ level: 'max', ownEngine: true, supportedLevels: [] }), false);
});

test('levels are read from a chat template and from a refusal', () => {
  assert.deepEqual(levelsInTemplate("{%- set reasoning_effort_map = {'low': 8, 'medium': 32, 'high': 256, 'xhigh': 512} -%}\n{{ 'max' }}"), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(levelsInTemplate("{%- if reasoning_effort not in ('xhigh', 'high', 'low', 'off') -%}"), ['off', 'low', 'high', 'xhigh']);
  assert.deepEqual(levelsInTemplate("{%- set reasoning_effort = 'medium' %}"), ['low', 'medium', 'high']);
  assert.deepEqual(levelsInTemplate('{{ messages }}'), []);
  assert.deepEqual(levelsInRefusal('reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh', 'medium'), ['low', 'high', 'xhigh']);
  assert.deepEqual(levelsInRefusal("Unsupported value: 'xhigh' for reasoning. Supported values are: 'minimal', 'low', 'medium', and 'high'.", 'xhigh'), ['minimal', 'low', 'medium', 'high']);
  assert.deepEqual(levelsInRefusal('max_tokens is too high', 'low'), []);
});

test('the menu says when a level is not there', async () => {
  const { levelInstead, THINKING_CHOICES, createThinkingPreference } = await import('../public/js/penny-thinking-ui.mjs');
  assert.deepEqual(THINKING_CHOICES.map(([id]) => id), THINKING_LEVELS);
  assert.match(levelInstead('max', { max: 'xhigh' }), /Uses Extra high/);
  assert.match(levelInstead('off', { off: 'low' }), /always thinks/);
  for (const [level, uses] of [['high', { high: 'high' }], ['off', { off: 'none' }], ['medium', { medium: '' }], ['medium', null], ['auto', { auto: 'low' }]]) assert.equal(levelInstead(level, uses), '');
  assert.equal(createThinkingPreference({ getItem: () => 'deep' }).level(), 'high');
});

test('other servers are left alone unless the user picks a level', () => {
  assert.deepEqual(thinkingRequestFields({ level: 'auto' }), {});
  assert.deepEqual(thinkingRequestFields({ level: 'high', working: true }), { reasoning_effort: 'high' });
});

test('thinking that repeats itself is noticed, ordinary lists are not', () => {
  const { countingUp, withoutCircles } = require('../lib/penny-thinking');
  assert.equal(withoutCircles(`Start.\n${"I'll try searching again and see if it's out.\n".repeat(5)}`).match(/try searching/g).length, 1);
  assert.equal(withoutCircles('Check a.js for the bug.\nCheck b.js for the bug.\nCheck c.js for the bug.\nCheck d.js for the bug.\nCheck e.js for the bug.'), '');
  assert.equal(withoutCircles('-'.repeat(200)), '');
  assert.ok(withoutCircles(`rows,${'0'.repeat(4000)}`, { rounds: 12, least: 1500 }));
  const rows = (count) => Array.from({ length: count }, (_, i) => `Kelp,${i},Lena Fisk,a broken gate\\n`).join('');
  assert.equal(countingUp(rows(60)), false);
  assert.equal(countingUp(rows(400)), true);
});

test('Penny counts the thinking of every model on her own engine, unless it may think deep', () => {
  const { thinkingCutoff } = require('../lib/penny-thinking');
  const cut = (level, working, ownEngine = true) => thinkingCutoff({ level, working, ownEngine });
  assert.ok(cut('auto', false) > 0 && cut('auto', false) <= 200);
  assert.ok(cut('off', true) < cut('auto', false));
  assert.ok(cut('auto', true) >= 1500 && cut('auto', true) < cut('medium', true));
  assert.deepEqual([cut('max', false), cut('auto', false, false)], [Infinity, 0]);
});
