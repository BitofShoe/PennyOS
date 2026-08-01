const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { checkMotionPack, DEFAULT_PACK_ROOT } = require('../scripts/check-penny-avatar-motion-assets');

const motionHelpers = import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'penny-avatar-motion.mjs')).href);
const compositionHelpers = import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'penny-all-mood-composition.mjs')).href);
const { checkAllMoodCompositionPack, DEFAULT_PACK_ROOT: ALL_MOOD_PACK_ROOT } = require('../scripts/check-penny-all-mood-composition-assets');

test('all-eight registered rest-composition pack is receipted and retains each exact v1.4 fallback', async () => {
  const result = checkAllMoodCompositionPack();
  assert.equal(result.ok, true);
  assert.equal(result.assetCount, 13);
  const helpers = await compositionHelpers;
  const manifest = JSON.parse(fs.readFileSync(path.join(ALL_MOOD_PACK_ROOT, 'manifest.json'), 'utf8'));
  const pack = helpers.normalizeAllMoodCompositionPack(manifest);
  assert.equal(pack.moods.flirty.restMouth, 'mouth_flirty');
  const enabledWindow = { location: { search: '?pennyAllMoodComposition=1' }, matchMedia: () => ({ matches: true }) };
  assert.equal(helpers.shouldUseAllMoodComposition({ windowRef: enabledWindow, documentRef: { documentElement: { dataset: { vesselFit: 'D' } } }, compositionPack: pack, mood: 'annoyed' }), true);
  assert.equal(helpers.shouldUseAllMoodComposition({ windowRef: enabledWindow, documentRef: { documentElement: { dataset: { vesselFit: 'D' } } }, compositionPack: pack, mood: 'unknown' }), false);
});

test('registered layered motion pack is byte-locked to Gate A.1.1 and v1.4 calm sources', () => {
  const result = checkMotionPack();
  assert.equal(result.ok, true);
  assert.equal(result.assetCount, 14);
  assert.equal(result.totalBytes, 1256640);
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
  assert.equal(pack.layerOrder.length, 10);
  assert.equal(pack.moodPolicy.calm.renderer, 'registered-layered');
  assert.equal(pack.moodPolicy.calm.mouth, true);
  assert.equal(pack.moodPolicy.flirty.renderer, 'registered-composite');
  assert.equal(pack.moodPolicy.flirty.mouth, false);
  assert.equal(helpers.isRegisteredLayeredFeatureEnabled({ location: { search: '' } }), false);
  const enabledWindow = { location: { search: '?pennyLayeredMotion=1' }, matchMedia: () => ({ matches: true }) };
  const vesselD = { documentElement: { dataset: { vesselFit: 'D' } } };
  const vesselB = { documentElement: { dataset: { vesselFit: 'B' } } };
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselD, motionPack: pack, mood: 'calm' }), true);
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselB, motionPack: pack, mood: 'calm' }), false);
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselD, motionPack: pack, mood: 'happy' }), false);
  assert.equal(helpers.shouldUseRegisteredLayeredMotion({ windowRef: enabledWindow, documentRef: vesselD, motionPack: pack, mood: 'calm', motionMode: 'off' }), false);
});

test('layered motion manifest rejects an unknown or unsafe asset', async () => {
  const helpers = await motionHelpers;
  const manifest = JSON.parse(fs.readFileSync(path.join(DEFAULT_PACK_ROOT, 'manifest.json'), 'utf8'));
  manifest.assets[0].src = '/sprites/../private.png';
  assert.throws(() => helpers.normalizeRegisteredLayeredMotionPack(manifest), /Unsafe motion asset URL/);
});

test('motion mode persists as device-local state and fails closed to full when storage is unavailable', async () => {
  const helpers = await motionHelpers;
  const storage = new Map();
  const storageRef = {
    getItem(key) { return storage.get(key) || null; },
    setItem(key, value) { storage.set(key, value); },
  };
  assert.equal(helpers.readRegisteredLayeredMotionMode(storageRef), 'full');
  assert.equal(helpers.writeRegisteredLayeredMotionMode('subtle', storageRef), 'subtle');
  assert.equal(helpers.readRegisteredLayeredMotionMode(storageRef), 'subtle');
  assert.equal(helpers.writeRegisteredLayeredMotionMode('untrusted', storageRef), 'full');
  assert.equal(helpers.readRegisteredLayeredMotionMode({ getItem() { throw new Error('blocked'); } }), 'full');
});

function buildLayeredDom() {
  const assets = ['back-hair', 'torso', 'head-face', 'calm-overlay', 'eyes', 'gaze', 'mouth-small', 'mouth-wide', 'neck-headphones-choker', 'front-hair'];
  const nodes = assets.map((asset) => ({
    dataset: { motionAsset: asset },
    style: {},
    complete: true,
    naturalWidth: 1024,
    addEventListener() {},
    setAttribute() {},
    src: '',
  }));
  const byAsset = new Map(nodes.map((node) => [node.dataset.motionAsset, node]));
  const bySlot = new Map([
    ['eyes', byAsset.get('eyes')],
    ['gaze', byAsset.get('gaze')],
    ['mouth-small', byAsset.get('mouth-small')],
    ['mouth-wide', byAsset.get('mouth-wide')],
  ]);
  return {
    root: {
      dataset: {},
      querySelector(selector) {
        const asset = selector.match(/data-motion-asset="([^"]+)"/)?.[1];
        const slot = selector.match(/data-motion-slot="([^"]+)"/)?.[1];
        return asset ? byAsset.get(asset) : bySlot.get(slot);
      },
      querySelectorAll() { return nodes; },
    },
    byAsset,
  };
}

test('calm amplitude mouth changes only after debounce and always returns to the approved rest overlay', async () => {
  const helpers = await motionHelpers;
  const manifest = JSON.parse(fs.readFileSync(path.join(DEFAULT_PACK_ROOT, 'manifest.json'), 'utf8'));
  const { root, byAsset } = buildLayeredDom();
  let time = 0;
  const controller = helpers.createRegisteredLayeredMotionController(root, {
    motionPack: manifest,
    windowRef: {
      performance: { now: () => time },
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
    },
    documentRef: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    randomFn: () => 0,
  });
  assert.ok(controller);
  controller.setVoicePlayback({ type: 'energy', energy: 0.2 });
  assert.equal(controller.getDiagnostics().mouth.state, 'rest');
  time = 61;
  controller.setVoicePlayback({ type: 'energy', energy: 0.2 });
  assert.equal(controller.getDiagnostics().mouth.state, 'small');
  assert.equal(byAsset.get('mouth-small').style.opacity, '1');
  time = 122;
  controller.setVoicePlayback({ type: 'energy', energy: 0.5 });
  time = 183;
  controller.setVoicePlayback({ type: 'energy', energy: 0.5 });
  assert.equal(controller.getDiagnostics().mouth.state, 'wide');
  controller.setVoicePlayback({ type: 'ended' });
  assert.equal(controller.getDiagnostics().mouth.state, 'rest');
  assert.equal(byAsset.get('mouth-small').style.opacity, '0');
  assert.equal(byAsset.get('mouth-wide').style.opacity, '0');
});
