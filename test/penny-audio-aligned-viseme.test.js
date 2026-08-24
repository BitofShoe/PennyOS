const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const apiPromise = import('../public/js/penny-audio-aligned-viseme.mjs');

function manifest() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-audio-aligned-visemes-m5.5-v1', 'manifest.json'), 'utf8'));
}

function buildDom() {
  const poses = ['closed', 'narrow', 'open', 'round'].map((pose) => ({ dataset: { mouthPose: pose }, style: {}, setAttribute() {} }));
  const root = {
    dataset: { layeredState: 'mouth-vocabulary-ready' },
    querySelectorAll(selector) { return selector === '[data-mouth-pose]' ? poses : selector === 'img' ? poses : []; },
    querySelector() { return null; },
  };
  return { root, poses };
}

function buildWindow() {
  const frames = [];
  const intervals = [];
  let time = 0;
  return {
    frames,
    intervals,
    windowRef: {
      performance: { now: () => time },
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
      cancelAnimationFrame() {},
      setInterval(callback) { intervals.push(callback); return intervals.length; },
      clearInterval() {},
      location: { search: '?pennyAudioAlignedVisemes=1' },
    },
    setTime(next) { time = next; },
  };
}

function buildDocument() {
  const listeners = new Map();
  return {
    visibilityState: 'visible',
    documentElement: { dataset: { vesselFit: 'D' } },
    addEventListener(type, callback) { listeners.set(type, callback); },
    removeEventListener(type) { listeners.delete(type); },
    listeners,
  };
}

test('M5.5 manifest is default-on for desktop, bounded, and preserves M5.3 ownership', async () => {
  const api = await apiPromise;
  const pack = api.normalizeAudioAlignedVisemePack(manifest());
  assert.equal(pack.id, api.PENNY_AUDIO_ALIGNED_VISEMES_PACK_ID);
  assert.equal(pack.timing.frameMs, 20);
  assert.equal(pack.scope.manualMouthOwnershipPreserved, true);
  assert.equal(pack.scope.normalDesktopDefaultOn, true);
  assert.equal(api.isAudioAlignedVisemesFeatureEnabled({ location: { search: '' } }), true);
  assert.equal(api.isAudioAlignedVisemesFeatureEnabled({ location: { search: '?pennyAudioAlignedVisemes=0' } }), false);
  assert.equal(api.isAudioAlignedVisemesFeatureEnabled({ location: { search: '?pennyAudioAlignedVisemes=1' } }), true);
  assert.equal(api.shouldUseAudioAlignedVisemes({
    windowRef: { location: { search: '?pennyAudioAlignedVisemes=1' }, matchMedia: () => ({ matches: true }) },
    documentRef: { documentElement: { dataset: { vesselFit: 'D' } } },
    compositionPack: { normalized: true, defaultEnabled: true }, idlePack: { normalized: true, defaultEnabled: true }, mouthVocabularyPack: { normalized: true, defaultEnabled: true }, audioAlignedVisemePack: pack, mood: 'flirty', motionMode: 'full',
  }), true);
});

test('M5.5 controller selects poses from audio.currentTime, rejects stale rAF generations, and restores rest', async () => {
  const api = await apiPromise;
  const { root, poses } = buildDom();
  const { windowRef, frames, setTime } = buildWindow();
  const documentRef = buildDocument();
  const baseCalls = [];
  const baseController = {
    setMouthPose(pose) {
      baseCalls.push(['pose', pose]);
      for (const node of poses) { node.style.opacity = node.dataset.mouthPose === pose ? '1' : '0'; }
      return pose;
    },
    setVoicePlayback(event) { baseCalls.push(['voice', event.type]); return 'rest'; },
    destroy() { baseCalls.push(['destroy']); },
  };
  const controller = api.createAudioAlignedVisemeController(root, { windowRef, documentRef, audioAlignedVisemePack: manifest(), baseController });
  const audio1 = { currentTime: 0.03 };
  const timeline1 = {
    version: 'penny-native-viseme-timeline.v1', generationId: 1, durationMs: 240, clock: 'audio.currentTime',
    voicedRegions: [{ startMs: 20, endMs: 80 }, { startMs: 120, endMs: 180 }],
    cues: [{ startMs: 20, endMs: 80, pose: 'closed' }, { startMs: 120, endMs: 180, pose: 'round' }],
  };
  controller.setVoicePlayback({ type: 'start', generationId: 1, audio: audio1 });
  controller.setVoicePlayback({ type: 'native-timeline-ready', generationId: 1, timeline: timeline1, audio: audio1 });
  const firstFrame = frames.shift();
  setTime(9000);
  firstFrame(9000);
  assert.equal(controller.getDiagnostics().pose, 'closed');
  audio1.currentTime = 0.13;
  const secondFrame = frames.shift();
  setTime(1);
  secondFrame(1);
  assert.equal(controller.getDiagnostics().pose, 'round');
  const staleFrame = frames.shift();

  const audio2 = { currentTime: 0.03 };
  const timeline2 = { ...timeline1, generationId: 2, cues: [{ startMs: 20, endMs: 80, pose: 'open' }] };
  controller.setVoicePlayback({ type: 'start', generationId: 2, audio: audio2 });
  controller.setVoicePlayback({ type: 'native-timeline-ready', generationId: 2, timeline: timeline2, audio: audio2 });
  staleFrame?.(999999);
  const currentFrame = frames.shift();
  currentFrame(2);
  assert.equal(controller.getDiagnostics().generationId, 2);
  assert.equal(controller.getDiagnostics().pose, 'open');
  controller.setVoicePlayback({ type: 'ended', generationId: 2 });
  assert.equal(controller.getDiagnostics().nativeActive, false);
  assert.equal(controller.getDiagnostics().pose, 'rest');
  assert.equal(controller.getDiagnostics().phrasePersisted, false);
  assert.ok(baseCalls.some(([kind, value]) => kind === 'pose' && value === 'rest'));
  controller.destroy();
  assert.ok(baseCalls.some(([kind]) => kind === 'destroy'));
});

test('M5.5 controller keeps the audio clock moving when WebView2 starves animation frames', async () => {
  const api = await apiPromise;
  const { root } = buildDom();
  const { windowRef, intervals } = buildWindow();
  const documentRef = buildDocument();
  const baseController = { setMouthPose(pose) { return pose; }, setVoicePlayback() { return 'rest'; }, destroy() {} };
  const controller = api.createAudioAlignedVisemeController(root, { windowRef, documentRef, audioAlignedVisemePack: manifest(), baseController });
  const audio = { currentTime: 0.03 };
  const timeline = {
    version: 'penny-native-viseme-timeline.v1', generationId: 7, durationMs: 240, clock: 'audio.currentTime',
    voicedRegions: [{ startMs: 20, endMs: 200 }],
    cues: [{ startMs: 20, endMs: 100, pose: 'closed' }, { startMs: 100, endMs: 200, pose: 'round' }],
  };
  controller.setVoicePlayback({ type: 'start', generationId: 7, audio });
  controller.setVoicePlayback({ type: 'native-timeline-ready', generationId: 7, timeline, audio });
  assert.equal(controller.getDiagnostics().mediaClockFallbackActive, true);
  assert.equal(controller.getDiagnostics().pose, 'closed');
  audio.currentTime = 0.13;
  intervals[0]();
  assert.equal(controller.getDiagnostics().pose, 'round');
  controller.setVoicePlayback({ type: 'ended', generationId: 7 });
  assert.equal(controller.getDiagnostics().mediaClockFallbackActive, false);
});

test('M5.5 controller delegates energy to the existing base fallback when native timing fails', async () => {
  const api = await apiPromise;
  const { root } = buildDom();
  const { windowRef } = buildWindow();
  const documentRef = buildDocument();
  const events = [];
  const baseController = { setMouthPose() { return 'rest'; }, setVoicePlayback(event) { events.push(event.type); return 'small'; }, destroy() {} };
  const controller = api.createAudioAlignedVisemeController(root, { windowRef, documentRef, audioAlignedVisemePack: manifest(), baseController });
  controller.setVoicePlayback({ type: 'start', generationId: 4, audio: { currentTime: 0 } });
  controller.setVoicePlayback({ type: 'native-fallback', generationId: 4, reason: 'decode-failed' });
  assert.equal(controller.setVoicePlayback({ type: 'energy', generationId: 4, energy: 0.2 }), 'small');
  assert.ok(events.includes('energy'));
  assert.equal(controller.getDiagnostics().nativeActive, false);
});

test('M5.5 decorated controller preserves manual mouth control and base diagnostics', async () => {
  const api = await apiPromise;
  const { root } = buildDom();
  const { windowRef } = buildWindow();
  const documentRef = buildDocument();
  const baseController = {
    setMouthPose(pose) { root.dataset.mouthPose = pose; return pose; },
    getDiagnostics() { return { mouth: { pose: root.dataset.mouthPose || 'rest' } }; },
    setVoicePlayback() { return 'rest'; },
    destroy() {},
  };
  const controller = api.createAudioAlignedVisemeController(root, { windowRef, documentRef, audioAlignedVisemePack: manifest(), baseController });
  assert.equal(controller.setMouthPose('round'), 'round');
  assert.equal(root.dataset.nativeMouthPose, 'round');
  assert.equal(controller.getDiagnostics().baseDiagnostics.mouth.pose, 'round');
  controller.destroy();
});
