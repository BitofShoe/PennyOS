const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const COMPOSITION_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-motion-m5.1-v1');
const IDLE_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-idle-m5.2-v1');
const MOUTH_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-mouth-vocabulary-m5.3-v1');
const compositionHelpers = import(pathToFileURL(path.join(ROOT, 'public', 'js', 'penny-all-mood-composition.mjs')).href);
const idleHelpers = import(pathToFileURL(path.join(ROOT, 'public', 'js', 'penny-all-mood-idle.mjs')).href);
const mouthHelpers = import(pathToFileURL(path.join(ROOT, 'public', 'js', 'penny-all-mood-mouth-vocabulary.mjs')).href);
const { checkAllMoodMouthVocabularyPack } = require('../scripts/check-penny-all-mood-mouth-vocabulary-assets');

function manifests() {
  return {
    composition: JSON.parse(fs.readFileSync(path.join(COMPOSITION_ROOT, 'manifest.json'), 'utf8')),
    idle: JSON.parse(fs.readFileSync(path.join(IDLE_ROOT, 'manifest.json'), 'utf8')),
    mouth: JSON.parse(fs.readFileSync(path.join(MOUTH_ROOT, 'manifest.json'), 'utf8')),
  };
}

function buildDom() {
  const images = [];
  const createNode = (dataset = {}) => ({
    dataset: { ...dataset }, style: {}, complete: true, naturalWidth: 1024, src: '', className: '',
    addEventListener() {}, removeEventListener() {}, setAttribute() {},
  });
  for (const id of ['back-hair', 'torso', 'head-face', 'neck-headphones-choker', 'front-hair', 'overlay-calm']) images.push(createNode({ compositionAsset: id }));
  const frontHair = images.find((node) => node.dataset.compositionAsset === 'front-hair');
  const stack = { insertBefore(node, before) { const index = images.indexOf(before); images.splice(index < 0 ? images.length : index, 0, node); } };
  const doc = { visibilityState: 'visible', createElement() { return createNode(); }, addEventListener() {}, removeEventListener() {} };
  const root = {
    dataset: { compositionMood: 'smug' }, ownerDocument: doc,
    querySelector(selector) {
      if (selector === '.penny-layered-stack') return stack;
      const id = selector.match(/data-composition-asset="([^"]+)"/)?.[1];
      return id ? images.find((node) => node.dataset.compositionAsset === id) : null;
    },
    querySelectorAll(selector) { return selector === 'img[data-composition-asset]' ? images.filter((node) => node.dataset.compositionAsset) : []; },
  };
  return { root, images, doc };
}

test('M5.3 mouth vocabulary is receipted, default-on for desktop, and preserves every mood-specific rest source', async () => {
  const receipt = checkAllMoodMouthVocabularyPack();
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.poses, ['closed', 'narrow', 'open', 'round']);
  const compositionApi = await compositionHelpers;
  const idleApi = await idleHelpers;
  const mouthApi = await mouthHelpers;
  const values = manifests();
  const composition = compositionApi.normalizeAllMoodCompositionPack(values.composition);
  const idle = idleApi.normalizeAllMoodIdlePack(values.idle, composition);
  const mouth = mouthApi.normalizeAllMoodMouthVocabularyPack(values.mouth, composition, idle);
  assert.equal(mouth.poses.open.sourceControl, 'mouth_open_fangs');
  assert.match(mouth.poses.open.src, /mouth_open_fangs\.png$/);
  assert.equal(mouth.moodPolicy.smug.restSource, 'mouth_smug');
  assert.equal(mouth.moodPolicy.flirty.restSource, 'mouth_flirty');
  assert.equal(mouth.moodPolicy.annoyed.restSource, 'mouth_annoyed');
  assert.equal(mouth.moodPolicy.surprised.restSource, 'mouth_surprised');
  assert.equal(mouth.defaultEnabled, true);
  const enabledWindow = { location: { search: '?pennyAllMoodMouth=1' }, matchMedia: () => ({ matches: true }) };
  assert.equal(mouthApi.shouldUseAllMoodMouthVocabulary({ windowRef: enabledWindow, documentRef: { documentElement: { dataset: { vesselFit: 'D' } } }, compositionPack: composition, idlePack: idle, mouthVocabularyPack: mouth, mood: 'smug' }), true);
  assert.equal(mouthApi.isAllMoodMouthVocabularyFeatureEnabled({ location: { search: '' } }), true);
  assert.equal(mouthApi.isAllMoodMouthVocabularyFeatureEnabled({ location: { search: '?pennyAllMoodMouth=0' } }), false);
  assert.equal(mouthApi.shouldUseAllMoodMouthVocabulary({ windowRef: { location: { search: '' }, matchMedia: () => ({ matches: true }) }, documentRef: { documentElement: { dataset: { vesselFit: 'D' } } }, compositionPack: composition, idlePack: idle, mouthVocabularyPack: mouth, mood: 'smug' }), true);
});

test('M5.3 controller shows exactly one manual pose, restores rest exactly, and has no voice ownership', async () => {
  const compositionApi = await compositionHelpers;
  const idleApi = await idleHelpers;
  const mouthApi = await mouthHelpers;
  const values = manifests();
  const composition = compositionApi.normalizeAllMoodCompositionPack(values.composition);
  const idle = idleApi.normalizeAllMoodIdlePack(values.idle, composition);
  const mouth = mouthApi.normalizeAllMoodMouthVocabularyPack(values.mouth, composition, idle);
  const { root, images, doc } = buildDom();
  const frames = [];
  const windowRef = { performance: { now: () => 0 }, matchMedia: () => ({ matches: false }), requestAnimationFrame(callback) { frames.push(callback); return frames.length; }, cancelAnimationFrame() {} };
  const controller = mouthApi.createAllMoodMouthVocabularyController(root, { windowRef, documentRef: doc, compositionPack: composition, idlePack: idle, mouthVocabularyPack: mouth });
  assert.ok(controller);
  assert.equal(root.dataset.mouthPose, 'rest');
  const overlayIndex = images.findIndex((node) => node.dataset.compositionAsset === 'overlay-calm');
  assert.ok(images.filter((node) => node.dataset.mouthPose).every((node) => images.indexOf(node) > overlayIndex), 'dynamic mouth controls must render above the painted rest-mouth overlay');
  for (const pose of ['closed', 'narrow', 'open', 'round']) {
    assert.equal(controller.setMouthPose(pose), pose);
    const active = images.filter((node) => node.dataset.mouthPose && node.style.opacity === '1');
    assert.deepEqual(active.map((node) => node.dataset.mouthPose), [pose]);
  }
  assert.equal(controller.setVoicePlayback({ type: 'energy', energy: 1 }), 'rest');
  assert.equal(controller.setMouthPose('not-a-pose'), 'rest');
  assert.equal(images.filter((node) => node.dataset.mouthPose).every((node) => node.style.opacity === '0'), true);
  assert.equal(controller.getDiagnostics().mouth.voiceOwnership, 'not-owned');
  controller.destroy();
  assert.equal(root.dataset.mouthPose, 'rest');
});
