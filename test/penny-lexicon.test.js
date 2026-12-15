const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildLexiconStore,
  observeLexiconTurn,
  selectActiveLexiconEntries,
  buildLiveLexiconPromptBridge,
} = require('../lib/penny-lexicon');

const T0 = Date.parse('2026-12-15T10:00:00.000Z');

function turn(store, userText, sessionId = 's1', dayOffsetMs = 0) {
  return observeLexiconTurn(store, {
    userText,
    sessionId,
    nowMs: () => T0 + dayOffsetMs,
  }).store;
}

test('explicit naming creates a candidate entry', () => {
  const store = turn(buildLexiconStore(), 'From now on call me Captain Biscuit.');
  assert.equal(store.entries.length, 1);
  assert.equal(store.entries[0].text, 'Captain Biscuit');
  assert.equal(store.entries[0].supportState, 'candidate');
  assert.equal(store.entries[0].observationCount, 1);
});

test('plain reuse counts observations and promotes across sessions', () => {
  let store = turn(buildLexiconStore(), 'From now on call me Captain Biscuit.', 's1');
  store = turn(store, 'Captain Biscuit approves the plan.', 's1');
  // Same session + same day: observed twice, but promotion needs a
  // second session or a second day.
  assert.equal(store.entries[0].observationCount, 2);
  assert.equal(store.entries[0].supportState, 'candidate');

  store = turn(store, 'Captain Biscuit sails at dawn.', 's2');
  assert.equal(store.entries[0].observationCount, 3);
  assert.equal(store.entries[0].supportState, 'active');
  assert.equal(selectActiveLexiconEntries(store).length, 1);
});

test('a re-naming turn counts once, not twice', () => {
  let store = turn(buildLexiconStore(), 'From now on call me Captain Biscuit.', 's1');
  store = turn(store, 'Seriously, call me Captain Biscuit.', 's1');
  assert.equal(store.entries[0].observationCount, 2);
});

test('retired terms are not re-observed by reuse', () => {
  let store = turn(buildLexiconStore(), 'From now on call me Captain Biscuit.', 's1');
  store = turn(store, "don't call me Captain Biscuit anymore", 's1');
  assert.equal(store.entries[0].supportState, 'retired');
  const count = store.entries[0].observationCount;
  store = turn(store, 'Captain Biscuit approves the plan.', 's2');
  assert.equal(store.entries[0].observationCount, count);
  assert.equal(store.entries[0].supportState, 'retired');
});

test('bridge renders active entries only when enabled', () => {
  let store = turn(buildLexiconStore(), 'From now on call me Captain Biscuit.', 's1');
  store = turn(store, 'Captain Biscuit approves.', 's2');
  const off = buildLiveLexiconPromptBridge({ store });
  assert.equal(off.enabled, false);
  assert.equal(off.promptBridge.renderedCount, 0);

  const on = buildLiveLexiconPromptBridge({ store, enabled: true });
  assert.equal(on.enabled, true);
  assert.equal(on.promptBridge.renderedCount, 1);
  assert.match(on.promptBridge.promptText, /Captain Biscuit/);
});
