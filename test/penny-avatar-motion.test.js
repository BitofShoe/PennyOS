const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { checkMotionPack, DEFAULT_PACK_ROOT } = require('../scripts/check-penny-avatar-motion-assets');

const motionHelpers = import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'penny-avatar-motion.mjs')).href);

test('registered layered motion pack is byte-locked to Gate A.1.1 and v1.4 calm sources', () => {
  const result = checkMotionPack();
  assert.equal(result.ok, true);
  assert.equal(result.assetCount, 12);
  assert.equal(result.totalBytes, 1238802);
});

test('registered layered motion checker fails closed on a temporary asset mutation', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-avatar-motion-pack-'));
  const packRoot = path.join(tempRoot, 'pack');
  fs.cpSync(DEFAULT_PACK_ROOT, packRoot, { recursive: true });
  const file = path.join(packRoot, 'layers', '02_torso_jacket_base.png');
  const bytes = fs.readFileSync(file);
  bytes[bytes.length - 1] ^= 0x01;
  fs.writeFileSync(file, bytes);
  assert.throws(() => checkMotionPack({ packRoot }), /torso sha256 differs/);
});

test('layered motion manifest stays default-off, calm-only, and Vessel-D desktop-gated', async () => {
  const helpers = await motionHelpers;
  const manifest = JSON.parse(fs.readFileSync(path.join(DEFAULT_PACK_ROOT, 'manifest.json'), 'utf8'));
  const pack = helpers.normalizeRegisteredLayeredMotionPack(manifest);
  assert.equal(pack.id, 'penny-registered-layered-motion-gate-a1.1-v1');
  assert.equal(pack.layerOrder.length, 8);
  assert.equal(helpers.isRegisteredLayeredFeatureEnabled({ location: { search: '' } }), false);
  const enabledWindow = { location: { search: '?pennyLayeredMotion=1' }, matchMedia: () => ({ matches: true }) };
  const vesselD = { documentElement: { dataset: { vesselFit: 'D' } } };
  const vesselB = { documentElement: { dataset: { vesselFit: 'B' } } };
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselD, motionPack: pack, mood: 'calm' }), true);
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselB, motionPack: pack, mood: 'calm' }), false);
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselD, motionPack: pack, mood: 'happy' }), false);
});

test('layered motion manifest rejects an unknown or unsafe asset', async () => {
  const helpers = await motionHelpers;
  const manifest = JSON.parse(fs.readFileSync(path.join(DEFAULT_PACK_ROOT, 'manifest.json'), 'utf8'));
  manifest.assets[0].src = '/sprites/../private.png';
  assert.throws(() => helpers.normalizeRegisteredLayeredMotionPack(manifest), /Unsafe motion asset URL/);
});
