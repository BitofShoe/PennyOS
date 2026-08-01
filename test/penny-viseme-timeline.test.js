const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const apiPromise = import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'penny-viseme-timeline.mjs')).href);

test('native cue sequence is deterministic and covers coarse spelling families without phrase persistence', async () => {
  const api = await apiPromise;
  const input = "Penny, move fast! Wow-bee? 42 https://example.test/a_b";
  const a = api.buildNativeVisemeCueSequence(input, { generationId: 7 });
  const b = api.buildNativeVisemeCueSequence(input, { generationId: 7 });
  assert.deepEqual(a, b);
  assert.equal(a.cueSource, 'native-heuristic');
  assert.equal(a.diagnostics.phrasePersisted, false);
  assert.ok(a.cues.some((cue) => cue.pose === 'closed'));
  assert.ok(a.cues.some((cue) => cue.pose === 'narrow'));
  assert.ok(a.cues.some((cue) => cue.pose === 'open'));
  assert.ok(a.cues.some((cue) => cue.pose === 'round'));
  assert.equal(JSON.stringify(a).includes(input), false);
});

test('native cue sequence is safe for empty, unicode, contractions, repeated letters, and oversized input', async () => {
  const api = await apiPromise;
  assert.deepEqual(api.buildNativeVisemeCueSequence('').cues, []);
  const unicode = api.buildNativeVisemeCueSequence("PENNY isn't coooool");
  assert.ok(unicode.cues.length > 0 && unicode.cues.length <= api.MAX_VISEME_CUES);
  const oversized = api.buildNativeVisemeCueSequence('m'.repeat(api.MAX_VISEME_INPUT_CHARS + 200));
  assert.equal(oversized.diagnostics.inputTruncated, true);
  assert.ok(oversized.cues.length <= api.MAX_VISEME_CUES);
  assert.equal(oversized.diagnostics.inputChars, api.MAX_VISEME_INPUT_CHARS);
});

function fakeAudioBuffer({ sampleRate = 1000, values = [] } = {}) {
  const channel = Float32Array.from(values);
  return {
    sampleRate,
    length: channel.length,
    numberOfChannels: 1,
    duration: channel.length / sampleRate,
    getChannelData() { return channel; },
  };
}

test('native envelope is bounded, adaptive, and exposes voiced regions without retaining phrase text', async () => {
  const api = await apiPromise;
  const envelope = api.deriveAudioRmsEnvelope(fakeAudioBuffer({ values: [0, 0, 0.2, 0.2, 0, 0.35, 0.35, 0] }));
  assert.equal(envelope.frameMs, 20);
  assert.equal(envelope.frames.length, 1);
  assert.ok(envelope.threshold > 0);
  assert.ok(envelope.voicedRegions.length >= 1);
  assert.equal(envelope.diagnostics.phrasePersisted, false);
  assert.ok(envelope.frames.length <= api.MAX_AUDIO_ENVELOPE_FRAMES);
});

test('native timeline aligns coarse cues to voiced audio, weights punctuation boundaries, and follows only audio time', async () => {
  const api = await apiPromise;
  const envelope = {
    frameMs: 20,
    durationMs: 240,
    voicedRegions: [
      { startMs: 20, endMs: 80 },
      { startMs: 120, endMs: 180 },
      { startMs: 200, endMs: 240 },
    ],
  };
  const sequence = {
    generationId: 9,
    cueSource: 'native-heuristic',
    cues: [
      { pose: 'closed', units: 1 },
      { pose: 'rest', units: 3 },
      { pose: 'round', units: 1 },
    ],
  };
  const timeline = api.alignNativeVisemeCuesToEnvelope(sequence, envelope, { generationId: 9, durationMs: 240 });
  assert.equal(timeline.clock, 'audio.currentTime');
  assert.equal(timeline.generationId, 9);
  assert.ok(timeline.diagnostics.punctuationPauseWeight >= 3);
  assert.ok(timeline.diagnostics.punctuationSkips >= 1);
  assert.equal(api.poseAtNativeVisemeAudioTime(timeline, 0), 'rest');
  assert.equal(api.poseAtNativeVisemeAudioTime(timeline, 30), 'closed');
  assert.equal(api.poseAtNativeVisemeAudioTime(timeline, 210), 'round');
  assert.equal(api.poseAtNativeVisemeAudioTime(timeline, 90), 'rest');
  const rebound = api.rebindNativeVisemeTimelineGeneration(timeline, 10);
  assert.equal(rebound.generationId, 10);
  assert.deepEqual(rebound.cues, timeline.cues);
  assert.equal(JSON.stringify(rebound).includes('Penny'), false);
});

test('silent or cue-less audio fails closed instead of producing a native timeline', async () => {
  const api = await apiPromise;
  const silent = api.deriveAudioRmsEnvelope(fakeAudioBuffer({ values: new Array(40).fill(0) }));
  assert.equal(silent.voicedRegions.length, 0);
  assert.equal(api.alignNativeVisemeCuesToEnvelope({ cues: [{ pose: 'open', units: 1 }] }, silent), null);
  assert.throws(() => api.buildAudioAlignedNativeVisemeTimeline({ cues: [{ pose: 'open', units: 1 }] }, fakeAudioBuffer({ values: new Array(40).fill(0) })), /no usable voiced cue range/);
});
