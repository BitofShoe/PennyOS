const test = require('node:test');
const assert = require('node:assert/strict');

const apiPromise = import('../public/js/penny-animation-policy.mjs');

test('animation policy defaults to enabled, supports explicit feature opt-out, and preserves legacy opt-in aliases', async () => {
  const api = await apiPromise;
  assert.equal(api.PENNY_ANIMATION_DEFAULT_ENABLED, true);
  assert.equal(api.isPennyAnimationFeatureEnabled({ location: { search: '' } }, 'pennyExample'), true);
  assert.equal(api.isPennyAnimationFeatureEnabled({ location: { search: '?pennyExample=0' } }, 'pennyExample'), false);
  assert.equal(api.isPennyAnimationFeatureEnabled({ location: { search: '?pennyExample=1' } }, 'pennyExample'), true);
  assert.equal(api.isPennyAnimationFeatureEnabled({ location: { search: '?legacyExample=1' } }, 'pennyExample', { aliases: ['legacyExample'] }), true);
  assert.equal(api.isPennyAnimationFeatureEnabled({ location: { search: '?pennyExample=0&legacyExample=1' } }, 'pennyExample', { aliases: ['legacyExample'] }), false);
  assert.equal(api.isPennyAnimationFeatureEnabled({ __PENNY_ENABLE_EXAMPLE__: true, location: { search: '?pennyExample=0' } }, 'pennyExample', { globalFlag: '__PENNY_ENABLE_EXAMPLE__' }), true);
});
