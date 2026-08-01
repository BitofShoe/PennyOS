const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const COMPOSITION_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-motion-m5.1-v1');
const PERSONALITY_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-personality-motion-m5.6-v1');
const compositionHelpers = import(pathToFileURL(path.join(ROOT, 'public', 'js', 'penny-all-mood-composition.mjs')).href);
const personalityHelpers = import(pathToFileURL(path.join(ROOT, 'public', 'js', 'penny-personality-motion.mjs')).href);

function values() {
  return {
    composition: JSON.parse(fs.readFileSync(path.join(COMPOSITION_ROOT, 'manifest.json'), 'utf8')),
    personality: JSON.parse(fs.readFileSync(path.join(PERSONALITY_ROOT, 'manifest.json'), 'utf8')),
  };
}

function buildDom(mood = 'flirty') {
  const images = [];
  const listeners = new Map();
  const createNode = (dataset = {}) => ({
    dataset: { ...dataset }, style: {}, complete: true, naturalWidth: 1024, src: '', className: '',
    addEventListener(type, listener) { listeners.set(`${this.dataset.personalityControl || this.dataset.compositionAsset || 'doc'}:${type}`, listener); },
    removeEventListener(type) { listeners.delete(`${this.dataset.personalityControl || this.dataset.compositionAsset || 'doc'}:${type}`); },
    setAttribute() {},
  });
  for (const id of ['back-hair', 'torso', 'head-face', 'neck-headphones-choker', 'front-hair', `overlay-${mood}`]) images.push(createNode({ compositionAsset: id }));
  const frontHair = images.find((node) => node.dataset.compositionAsset === 'front-hair');
  const stack = { insertBefore(node, before) { const index = images.indexOf(before); images.splice(index < 0 ? images.length : index, 0, node); } };
  const visibilityListeners = new Map();
  const documentRef = {
    visibilityState: 'visible',
    createElement() { return createNode(); },
    addEventListener(type, listener) { visibilityListeners.set(type, listener); },
    removeEventListener(type) { visibilityListeners.delete(type); },
  };
  const root = {
    dataset: { compositionMood: mood }, ownerDocument: documentRef,
    querySelector(selector) {
      if (selector === '.penny-layered-stack') return stack;
      const compositionAsset = selector.match(/data-composition-asset="([^"]+)"/)?.[1];
      if (compositionAsset) return images.find((node) => node.dataset.compositionAsset === compositionAsset) || null;
      const personalityControl = selector.match(/data-personality-control="([^"]+)"/)?.[1];
      if (personalityControl) return images.find((node) => node.dataset.personalityControl === personalityControl) || null;
      const idleControl = selector.match(/data-idle-control="([^"]+)"/)?.[1];
      if (idleControl) return images.find((node) => node.dataset.idleControl === idleControl) || null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'img') return images;
      return selector === 'img[data-composition-asset]' ? images.filter((node) => node.dataset.compositionAsset) : [];
    },
  };
  return { root, images, documentRef, visibilityListeners };
}

test('M5.6 manifest is default-on for desktop, existing-control-only, and explicit for all eight moods', async () => {
  const compositionApi = await compositionHelpers;
  const personalityApi = await personalityHelpers;
  const raw = values();
  const composition = compositionApi.normalizeAllMoodCompositionPack(raw.composition);
  const personality = personalityApi.normalizePersonalityMotionPack(raw.personality, composition);
  assert.equal(personality.id, 'penny-registered-layered-personality-motion-m5.6-v1');
  assert.equal(personality.scope.defaultOn, true);
  assert.equal(personality.scope.existingControlsOnly, true);
  assert.deepEqual(Object.keys(personality.moodPolicy), ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed']);
  assert.equal(personality.moodPolicy.flirty.wink, 'wink_flirty');
  assert.equal(personality.moodPolicy.thinking.glance, 'left');
  const vesselD = { documentElement: { dataset: { vesselFit: 'D' } } };
  const enabled = { location: { search: '?pennyPersonalityMotion=1' }, matchMedia: () => ({ matches: true }) };
  assert.equal(personalityApi.shouldUsePersonalityMotion({ windowRef: enabled, documentRef: vesselD, compositionPack: composition, personalityPack: personality, mood: 'happy' }), true);
  assert.equal(personalityApi.isPersonalityMotionFeatureEnabled({ location: { search: '' } }), true);
  assert.equal(personalityApi.isPersonalityMotionFeatureEnabled({ location: { search: '?pennyPersonalityMotion=0' } }), false);
  assert.equal(personalityApi.shouldUsePersonalityMotion({ windowRef: { location: { search: '' }, matchMedia: () => ({ matches: true }) }, documentRef: vesselD, compositionPack: composition, personalityPack: personality, mood: 'happy' }), true);
  const broken = structuredClone(raw.personality); broken.moodPolicy.happy.brows = 'unknown';
  assert.throws(() => personalityApi.normalizePersonalityMotionPack(broken, composition), /Unsafe personality happy brows control/);
});

test('M5.6 controller bounds cadence, keeps mouth priority, and emits sparse speech beats', async () => {
  const compositionApi = await compositionHelpers;
  const personalityApi = await personalityHelpers;
  const raw = values();
  const composition = compositionApi.normalizeAllMoodCompositionPack(raw.composition);
  const personality = personalityApi.normalizePersonalityMotionPack(raw.personality, composition);
  const { root } = buildDom('happy');
  let time = 0;
  const frames = [];
  const windowRef = { performance: { now: () => time }, matchMedia: () => ({ matches: false }), requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; }, cancelAnimationFrame() {}, setTimeout() {} };
  const base = { setVoicePlayback(event) { return event.type === 'energy' && Number(event.energy) > 0 ? 'open' : 'rest'; }, destroy() {} };
  const controller = personalityApi.createPersonalityMotionController(root, { windowRef, documentRef: root.ownerDocument, compositionPack: composition, personalityPack: personality, baseController: base, randomFn: () => 0 });
  assert.ok(controller);
  assert.equal(root.dataset.personalityReady, '1');
  controller.setVoicePlayback({ type: 'start', generationId: 1 });
  controller.setVoicePlayback({ type: 'energy', energy: 0.22, generationId: 1 });
  controller.setVoicePlayback({ type: 'energy', energy: 0.22, generationId: 1 });
  assert.equal(controller.getDiagnostics().events.filter((event) => event.type === 'speech-beat').length, 1);
  time = 200; frames.shift()?.(time);
  time = 3200; frames.shift()?.(time);
  time = 3700; frames.shift()?.(time);
  const diagnostic = controller.getDiagnostics();
  assert.ok(diagnostic.events.some((event) => event.type === 'accent-start'));
  assert.ok(diagnostic.eventCount <= personality.motion.eventLimit);
  assert.ok(diagnostic.sampleCount <= personality.motion.sampleLimit);
  const restBase = { setVoicePlayback() { return 'rest'; }, destroy() {} };
  const { root: restRoot } = buildDom('happy');
  const restController = personalityApi.createPersonalityMotionController(restRoot, { windowRef, documentRef: restRoot.ownerDocument, compositionPack: composition, personalityPack: personality, baseController: restBase, randomFn: () => 0 });
  restController.setVoicePlayback({ type: 'start', generationId: 1 });
  restController.setVoicePlayback({ type: 'energy', energy: 0.9, generationId: 1 });
  assert.equal(restController.getDiagnostics().events.some((event) => event.type === 'speech-beat'), false);
  controller.destroy(); restController.destroy();
});

test('M5.6 controller rejects stale generations and resets accents on stop, visibility, and reduced motion', async () => {
  const compositionApi = await compositionHelpers;
  const personalityApi = await personalityHelpers;
  const raw = values();
  const composition = compositionApi.normalizeAllMoodCompositionPack(raw.composition);
  const personality = personalityApi.normalizePersonalityMotionPack(raw.personality, composition);
  const { root, documentRef, visibilityListeners } = buildDom('flirty');
  let reducedMotion = false; let time = 0; const frames = [];
  const windowRef = { performance: { now: () => time }, matchMedia: () => ({ matches: reducedMotion }), requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; }, cancelAnimationFrame() {} };
  const base = { setVoicePlayback(event) { return event.type === 'energy' ? 'round' : 'rest'; }, destroy() {} };
  const controller = personalityApi.createPersonalityMotionController(root, { windowRef, documentRef, compositionPack: composition, personalityPack: personality, baseController: base, randomFn: () => 0 });
  controller.setVoicePlayback({ type: 'start', generationId: 4 });
  controller.setVoicePlayback({ type: 'energy', energy: 0.5, generationId: 3 });
  assert.equal(controller.getDiagnostics().events.some((event) => event.type === 'speech-beat'), false);
  controller.setVoicePlayback({ type: 'stop', generationId: 4 });
  assert.equal(controller.getDiagnostics().events.at(-1).type, 'accent-reset');
  documentRef.visibilityState = 'hidden'; visibilityListeners.get('visibilitychange')();
  assert.equal(controller.getDiagnostics().running, false);
  documentRef.visibilityState = 'visible'; visibilityListeners.get('visibilitychange')();
  reducedMotion = true; frames.shift()?.(time + 16);
  assert.equal(controller.getDiagnostics().running, false);
  controller.destroy();
});
