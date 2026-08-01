const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { REQUIRED } = require('../scripts/check-required-release-files');

const ROOT = path.resolve(__dirname, '..');

test('required release files exist in the repo tree', () => {
  const missing = REQUIRED.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  assert.deepEqual(missing, []);
});

test('required release files include runtime contract and P0 fixture receipt gates', () => {
  const expected = [
    'lib/penny-runtime-contract-receipt.js',
    'scripts/check-penny-runtime-contract-receipts.js',
    'test/penny-runtime-contract-receipt.test.js',
    'test/penny-runtime-contract-receipts-check.test.js',
    'lib/penny-p0-eval-pack.js',
    'scripts/eval-penny-p0-fixture-pack.js',
    'test/penny-p0-eval-pack.test.js',
  ];

  for (const rel of expected) {
    assert(
      REQUIRED.includes(rel),
      `missing required release file entry for ${rel}`,
    );
  }
});

test('required release files include every promoted dependency-free animation manifest and validator seam', () => {
  const expected = [
    'public/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/manifest.json',
    'public/sprites/packs/penny-2d25d-all-mood-idle-m5.2-v1/manifest.json',
    'public/sprites/packs/penny-2d25d-all-mood-mouth-vocabulary-m5.3-v1/manifest.json',
    'public/sprites/packs/penny-2d25d-all-mood-audio-aligned-visemes-m5.5-v1/manifest.json',
    'public/sprites/packs/penny-2d25d-personality-motion-m5.6-v1/manifest.json',
    'scripts/check-penny-all-mood-mouth-vocabulary-assets.js',
    'scripts/qa-penny-audio-aligned-visemes.js',
    'scripts/qa-penny-personality-motion.js',
    'test/penny-all-mood-mouth-vocabulary.test.js',
    'test/penny-audio-aligned-viseme.test.js',
    'test/penny-personality-motion.test.js',
  ];

  for (const rel of expected) {
    assert(REQUIRED.includes(rel), `missing required animation release file entry for ${rel}`);
  }
});
