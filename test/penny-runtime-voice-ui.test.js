const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const helpersPromise = import('../public/js/penny-runtime-voice.mjs');

function buildEls() {
  return {
    voiceToggle: { checked: false, disabled: true },
    voiceStatus: { textContent: '', dataset: {} },
    voiceSetupNote: { textContent: '', dataset: {} },
    voiceBaseUrl: { value: '' },
    voiceModel: { value: '' },
    voiceName: { value: '' },
    voiceOptions: { innerHTML: '' },
    voiceGain: { value: '1.6' },
    voiceSpeed: { value: '1' },
    voiceTest: { disabled: true },
    voiceStop: { disabled: true },
    voiceReplay: { disabled: true },
  };
}

function createAudioHarness() {
  const instances = [];
  class FakeAudio {
    constructor(url) {
      this.url = url;
      this.paused = true;
      this.currentTime = 0;
      this.duration = 2.4;
      this.events = {};
      this.playCalls = 0;
      this.pauseCalls = 0;
      instances.push(this);
    }

    addEventListener(event, listener) {
      this.events[event] = listener;
    }

    async play() {
      this.playCalls += 1;
      this.paused = false;
    }

    pause() {
      this.pauseCalls += 1;
      this.paused = true;
    }
  }
  return { FakeAudio, instances };
}

function createWebAudioHarness({ energy = 0.2, resumeError = null } = {}) {
  const contexts = [];
  class FakeAudioContext {
    constructor() {
      this.destination = { id: 'destination' };
      this.closed = false;
      this.sources = [];
      this.analysers = [];
      contexts.push(this);
    }

    createMediaElementSource(audio) {
      const source = {
        audio,
        connections: [],
        disconnected: false,
        connect(target) { this.connections.push(target); },
        disconnect() { this.disconnected = true; },
      };
      this.sources.push(source);
      return source;
    }

    createAnalyser() {
      const analyser = {
        fftSize: 0,
        smoothingTimeConstant: 0,
        connections: [],
        disconnected: false,
        connect(target) { this.connections.push(target); },
        disconnect() { this.disconnected = true; },
        getByteTimeDomainData(values) {
          values.fill(128 + Math.round(energy * 128));
        },
      };
      this.analysers.push(analyser);
      return analyser;
    }

    async resume() {
      if (resumeError) throw resumeError;
    }
    async close() { this.closed = true; }
  }
  return { FakeAudioContext, contexts };
}

function createNativeWebAudioHarness({ decode = true } = {}) {
  const contexts = [];
  const values = new Float32Array(400);
  values.fill(0);
  values.fill(0.32, 20, 80);
  values.fill(0.48, 150, 220);
  class FakeAudioContext {
    constructor() {
      this.destination = { id: 'destination' };
      this.closed = false;
      this.sources = [];
      this.analysers = [];
      contexts.push(this);
    }

    createMediaElementSource(audio) {
      const source = { audio, connect() {}, disconnect() {} };
      this.sources.push(source);
      return source;
    }

    createAnalyser() {
      const analyser = {
        fftSize: 512,
        smoothingTimeConstant: 0,
        connect() {},
        disconnect() {},
        getByteTimeDomainData(target) { target.fill(128); },
      };
      this.analysers.push(analyser);
      return analyser;
    }

    async resume() {}
    async close() { this.closed = true; }
    decodeAudioData() {
      if (!decode) return Promise.reject(new Error('fixture-decode-failed'));
      return Promise.resolve({ sampleRate: 1000, length: values.length, numberOfChannels: 1, duration: values.length / 1000, getChannelData() { return values; } });
    }
  }
  return { FakeAudioContext, contexts };
}

test('runtime voice controller enables the toggle only when Speaches is ready', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const calls = [];
  const controller = createRuntimeVoiceController({
    els,
    apiFetch: async (path) => {
      calls.push(path);
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            provider: 'speaches',
            reachable: true,
            ready: true,
            config: {
              baseUrl: 'http://127.0.0.1:8000',
              model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
              voice: 'af_heart',
              speed: 0.92,
            },
          };
        },
      };
    },
  });

  const status = await controller.refreshStatus();

  assert.equal(status.ready, true);
  assert.deepEqual(calls, ['/api/penny/voice/status']);
  assert.equal(els.voiceToggle.disabled, false);
  assert.equal(els.voiceBaseUrl.value, 'http://127.0.0.1:8000');
  assert.equal(els.voiceModel.value, 'speaches-ai/Kokoro-82M-v1.0-ONNX');
  assert.equal(els.voiceName.value, 'af_heart');
  assert.equal(els.voiceSpeed.value, '0.92');
  assert.match(els.voiceStatus.textContent, /ready/i);
});

test('runtime voice controller preserves requested reply voice while Speaches becomes ready', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const controller = createRuntimeVoiceController({ els });

  controller.setStatus({ ready: false, reachable: false, config: { voice: 'af_heart' } });
  const initiallyEnabled = controller.setEnabled(true);

  assert.equal(initiallyEnabled, false);
  assert.equal(controller.isEnabled(), false);
  assert.equal(els.voiceToggle.disabled, true);
  assert.equal(els.voiceToggle.checked, false);

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });

  assert.equal(controller.isEnabled(), true);
  assert.equal(els.voiceToggle.disabled, false);
  assert.equal(els.voiceToggle.checked, true);
});

test('runtime voice controller replaces setup boilerplate with ready copy and discovered voices', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const controller = createRuntimeVoiceController({ els });

  controller.setStatus({
    ok: true,
    provider: 'speaches',
    reachable: true,
    ready: true,
    availableVoices: ['af_heart', 'af_bella', 'am_puck'],
    config: {
      baseUrl: 'http://127.0.0.1:8000',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_bella',
      speed: 0.95,
    },
  });

  assert.equal(els.voiceToggle.disabled, false);
  assert.match(els.voiceSetupNote.textContent, /Speaches is connected/i);
  assert.match(els.voiceSetupNote.textContent, /af_bella/i);
  assert.doesNotMatch(els.voiceSetupNote.textContent, /Start it locally/i);
  assert.doesNotMatch(els.voiceSetupNote.textContent, /not bundled/i);
  assert.match(els.voiceOptions.innerHTML, /value="af_heart"/);
  assert.match(els.voiceOptions.innerHTML, /value="af_bella"/);
  assert.match(els.voiceOptions.innerHTML, /value="am_puck"/);
});

test('runtime voice controller fetches audio for enabled assistant replies and cancels previous playback', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  els.voiceSpeed.value = '0.88';
  const audio = createAudioHarness();
  const objectUrls = [];
  const revokedUrls = [];
  const fetchCalls = [];
  let objectCounter = 0;
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    URLApi: {
      createObjectURL(blob) {
        objectUrls.push(blob);
        objectCounter += 1;
        return `blob:voice-${objectCounter}`;
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
      },
    },
    apiFetch: async (path, options = {}) => {
      fetchCalls.push({ path, options });
      return {
        ok: true,
        status: 200,
        async blob() {
          return { type: 'audio/wav', bytes: [82, 73, 70, 70] };
        },
      };
    },
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  await controller.speak('First assistant reply.');
  await controller.speak('Second assistant reply.');

  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].path, '/api/penny/voice/speech');
  assert.deepEqual(JSON.parse(fetchCalls[0].options.body), {
    text: 'First assistant reply.',
    voice: 'af_heart',
    gain: 1.6,
    speed: 0.88,
  });
  assert.equal(audio.instances.length, 2);
  assert.equal(audio.instances[0].pauseCalls, 1);
  assert.equal(audio.instances[1].playCalls, 1);
  assert.deepEqual(revokedUrls, ['blob:voice-1']);
  assert.equal(els.voiceStop.disabled, false);
  assert.equal(els.voiceReplay.disabled, false);
});

test('runtime voice controller revokes a completed replay URL before replacing it', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const revokedUrls = [];
  let objectCounter = 0;
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    URLApi: {
      createObjectURL() {
        objectCounter += 1;
        return `blob:completed-${objectCounter}`;
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
      },
    },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() {
        return { type: 'audio/wav' };
      },
    }),
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  await controller.speak('First completed reply.');
  audio.instances[0].events.ended();
  await controller.speak('Second reply.');

  assert.deepEqual(revokedUrls, ['blob:completed-1']);
  assert.equal(audio.instances.length, 2);
  assert.equal(els.voiceReplay.disabled, false);
});

test('runtime voice controller test button path speaks even before reply voice is enabled', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  els.voiceGain.value = '2.25';
  els.voiceSpeed.value = '1.12';
  const audio = createAudioHarness();
  const fetchCalls = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    URLApi: {
      createObjectURL() {
        return 'blob:test-voice';
      },
      revokeObjectURL() {},
    },
    apiFetch: async (path, options = {}) => {
      fetchCalls.push({ path, options });
      return {
        ok: true,
        status: 200,
        async blob() {
          return { type: 'audio/wav', bytes: [82, 73, 70, 70] };
        },
      };
    },
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  const result = await controller.testSpeak('Testing the selected Penny voice.');

  assert.equal(result.ok, true);
  assert.equal(els.voiceTest.disabled, false);
  assert.equal(fetchCalls[0].path, '/api/penny/voice/speech');
  assert.deepEqual(JSON.parse(fetchCalls[0].options.body), {
    text: 'Testing the selected Penny voice.',
    voice: 'af_heart',
    gain: 2.25,
    speed: 1.12,
  });
  assert.equal(audio.instances.length, 1);
  assert.equal(audio.instances[0].playCalls, 1);
  assert.match(els.voiceSetupNote.textContent, /playing|voice/i);
});

test('runtime voice controller primes browser playback from a user gesture', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    onPlaybackEvent(event) { events.push(event); },
  });

  const primed = await controller.primePlayback();

  assert.equal(primed, true);
  assert.equal(controller.getPlaybackDiagnostics().playbackUnlocked, true);
  assert.equal(audio.instances.length, 1);
  assert.equal(audio.instances[0].playCalls, 1);
  assert.ok(events.some((event) => event.type === 'playback-primed'));
  assert.equal(audio.instances[0].pauseCalls, 1);
});

test('runtime voice controller reports a bounded playback-start failure', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audioInstances = [];
  class HangingAudio {
    constructor(url) {
      this.url = url;
      this.currentTime = 0;
      this.duration = 2;
      this.events = {};
      this.playCalls = 0;
      this.pauseCalls = 0;
      audioInstances.push(this);
    }

    addEventListener(event, listener) { this.events[event] = listener; }
    play() { this.playCalls += 1; return new Promise(() => {}); }
    pause() { this.pauseCalls += 1; }
  }
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: HangingAudio,
    onPlaybackEvent(event) { events.push(event); },
    URLApi: { createObjectURL() { return 'blob:hanging'; }, revokeObjectURL() {} },
    apiFetch: async () => ({ ok: true, status: 200, async blob() { return { type: 'audio/wav' }; } }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);

  const result = await controller.speak('This playback should time out.');

  assert.equal(result.ok, false);
  assert.match(result.error.message, /playback start timed out/i);
  assert.ok(events.some((event) => event.type === 'request-error' && /playback start timed out/i.test(event.reason)));
  assert.equal(els.voiceStop.disabled, true);
  assert.equal(audioInstances.length, 1);
});

test('runtime voice controller stops and replays the last generated audio', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    URLApi: {
      createObjectURL() {
        return 'blob:last-audio';
      },
      revokeObjectURL() {},
    },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() {
        return { type: 'audio/wav' };
      },
    }),
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  await controller.speak('Replay me.');
  controller.stop();
  await controller.replay();

  assert.equal(audio.instances[0].pauseCalls, 1);
  assert.equal(audio.instances.length, 2);
  assert.equal(audio.instances[1].url, 'blob:last-audio');
  assert.equal(audio.instances[1].playCalls, 1);
});

test('runtime voice controller measures completed Audio playback without changing output and resets on stop/error', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const webAudio = createWebAudioHarness({ energy: 0.22 });
  const playbackEvents = [];
  const frames = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: webAudio.FakeAudioContext,
    audioAlignedVisemesEnabled: false,
    requestFrame(callback) { frames.push(callback); return frames.length; },
    cancelFrame() {},
    onPlaybackEvent(event) { playbackEvents.push(event); },
    URLApi: { createObjectURL() { return 'blob:metered-voice'; }, revokeObjectURL() {} },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() { return { type: 'audio/wav' }; },
    }),
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  const result = await controller.speak('Measure the finished audio.');

  assert.equal(result.ok, true);
  assert.equal(audio.instances[0].volume, 1);
  assert.equal(webAudio.contexts.length, 1);
  assert.equal(webAudio.contexts[0].sources[0].connections[0], webAudio.contexts[0].analysers[0]);
  assert.equal(webAudio.contexts[0].analysers[0].connections[0], webAudio.contexts[0].destination);
  assert.ok(playbackEvents.some((event) => event.type === 'start' && event.analyser === true));
  frames.shift()();
  assert.ok(playbackEvents.some((event) => event.type === 'energy' && event.energy > 0.2 && event.energy < 0.25));

  controller.stop();
  assert.ok(playbackEvents.some((event) => event.type === 'stop' && event.energy === 0));
  assert.equal(webAudio.contexts[0].closed, true);

  await controller.replay();
  audio.instances[1].events.error();
  assert.ok(playbackEvents.some((event) => event.type === 'error' && event.energy === 0));
  assert.equal(controller.getPlaybackDiagnostics().active, false);
});

test('runtime voice controller leaves direct audio playback intact when Web Audio cannot resume', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const webAudio = createWebAudioHarness({ resumeError: new Error('web-audio-resume-denied') });
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: webAudio.FakeAudioContext,
    audioAlignedVisemesEnabled: false,
    onPlaybackEvent(event) { events.push(event); },
    URLApi: { createObjectURL() { return 'blob:direct-audio'; }, revokeObjectURL() {} },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() { return { type: 'audio/wav' }; },
    }),
  });

  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  const result = await controller.speak('Keep the direct audio route.');

  assert.equal(result.ok, true);
  assert.equal(audio.instances[0].playCalls, 1);
  assert.equal(webAudio.contexts.length, 1);
  assert.equal(webAudio.contexts[0].sources.length, 0);
  assert.equal(webAudio.contexts[0].closed, true);
  assert.ok(events.some((event) => event.type === 'unavailable' && event.reason === 'web-audio-resume-denied'));
});

test('runtime voice controller falls back to a static mouth signal when Web Audio is unavailable', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: undefined,
    audioAlignedVisemesEnabled: false,
    onPlaybackEvent(event) { events.push(event); },
    URLApi: { createObjectURL() { return 'blob:no-meter'; }, revokeObjectURL() {} },
    apiFetch: async () => ({ ok: true, status: 200, async blob() { return { type: 'audio/wav' }; } }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);
  await controller.speak('No Web Audio available.');
  assert.ok(events.some((event) => event.type === 'unavailable' && event.reason === 'web-audio-unavailable'));
  assert.equal(audio.instances[0].playCalls, 1);
});

test('runtime voice controller prepares immutable native timelines without putting phrase text in diagnostics and rebinds replay generations', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const webAudio = createNativeWebAudioHarness();
  const frames = [];
  const events = [];
  let urlCount = 0;
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: webAudio.FakeAudioContext,
    requestFrame(callback) { frames.push(callback); return frames.length; },
    cancelFrame() {},
    onPlaybackEvent(event) { events.push(event); },
    URLApi: {
      createObjectURL() { urlCount += 1; return `blob:native-${urlCount}`; },
      revokeObjectURL() {},
    },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() { return { async arrayBuffer() { return new ArrayBuffer(8); } }; },
    }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'qa_fixture' } });
  controller.setEnabled(true);
  const first = await controller.speak('Penny, round vowels.');
  assert.equal(first.ok, true);
  const firstReady = events.find((event) => event.type === 'native-timeline-ready');
  assert.ok(firstReady);
  assert.equal(firstReady.timeline.clock, 'audio.currentTime');
  assert.equal(firstReady.audio, audio.instances[0]);
  assert.equal(controller.getPlaybackDiagnostics().nativeActive, true);
  assert.equal(webAudio.contexts[0].sources.length, 0);
  assert.ok(events.some((event) => event.type === 'meter-skipped' && event.reason === 'native-viseme-timeline'));
  assert.equal(JSON.stringify(controller.getPlaybackDiagnostics()).includes('Penny'), false);
  assert.equal(webAudio.contexts.filter((context) => context.closed).length, 1);
  const firstGeneration = firstReady.generationId;
  controller.stop();
  assert.equal(controller.getPlaybackDiagnostics().nativeActive, false);
  const replay = await controller.replay();
  assert.equal(replay.ok, true);
  const readyEvents = events.filter((event) => event.type === 'native-timeline-ready');
  assert.equal(readyEvents.length, 2);
  assert.ok(readyEvents[1].generationId > firstGeneration);
  assert.equal(readyEvents[1].timeline.generationId, readyEvents[1].generationId);
  assert.notEqual(readyEvents[0].audio, readyEvents[1].audio);
  frames.shift()?.();
});

test('runtime voice controller keeps native mouth timing when audio decoding fails', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const webAudio = createNativeWebAudioHarness({ decode: false });
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: webAudio.FakeAudioContext,
    audioAlignedVisemesEnabled: true,
    requestFrame() { return 1; },
    cancelFrame() {},
    onPlaybackEvent(event) { events.push(event); },
    URLApi: { createObjectURL() { return 'blob:decode-fallback'; }, revokeObjectURL() {} },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() { return { async arrayBuffer() { return new ArrayBuffer(8); } }; },
    }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'qa_fixture' } });
  controller.setEnabled(true);

  const result = await controller.speak('Penny, keep talking while decoding fails.');
  const ready = events.find((event) => event.type === 'native-timeline-ready');

  assert.equal(result.ok, true);
  assert.ok(ready);
  assert.equal(ready.alignment, 'duration-timed-fallback');
  assert.equal(ready.fallbackReason, 'fixture-decode-failed');
  assert.equal(ready.timeline.clock, 'audio.currentTime');
  assert.equal(ready.timeline.cueSource, 'native-duration-timed-fallback');
  assert.equal(ready.timeline.durationMs, 2400);
  assert.equal(controller.getPlaybackDiagnostics().nativeActive, true);
  assert.equal(controller.getPlaybackDiagnostics().timeline.envelopeEstimated, true);
});

test('runtime voice controller reports speech request failures instead of silently stopping', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const events = [];
  const controller = createRuntimeVoiceController({
    els,
    onPlaybackEvent(event) { events.push(event); },
    apiFetch: async () => ({
      ok: false,
      status: 502,
      async json() { return { error: 'Speaches returned no audio' }; },
    }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'qa_fixture' } });
  controller.setEnabled(true);

  const result = await controller.speak('This request should fail.');

  assert.equal(result.ok, false);
  assert.equal(result.error.message, 'Speaches returned no audio');
  assert.ok(events.some((event) => event.type === 'request-error' && event.reason === 'Speaches returned no audio'));
  assert.match(els.voiceStatus.textContent, /Speaches returned no audio/);
});

test('runtime voice controller exposes a layered-motion bridge for avatar resync', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const webAudio = createNativeWebAudioHarness();
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: webAudio.FakeAudioContext,
    requestFrame() { return 1; },
    cancelFrame() {},
    URLApi: { createObjectURL() { return 'blob:bridge'; }, revokeObjectURL() {} },
    apiFetch: async () => ({
      ok: true,
      status: 200,
      async blob() { return { async arrayBuffer() { return new ArrayBuffer(8); } }; },
    }),
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);

  assert.equal(controller.getLayeredMotionPlaybackBridge(), null);
  await controller.speak('Bridge this playback to a rebuilt avatar controller.');
  const bridge = controller.getLayeredMotionPlaybackBridge();

  assert.ok(bridge?.start);
  assert.equal(bridge.start.type, 'start');
  assert.equal(bridge.start.audio, audio.instances[0]);
  assert.ok(bridge.timelineReady);
  assert.equal(bridge.timelineReady.type, 'native-timeline-ready');
  assert.equal(bridge.timelineReady.timeline.generationId, bridge.start.generationId);
});

test('runtime voice controller reports when an in-flight speak is invalidated', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const events = [];
  let releaseFetch;
  const controller = createRuntimeVoiceController({
    els,
    onPlaybackEvent(event) { events.push(event); },
    URLApi: { createObjectURL() { return 'blob:invalidated'; }, revokeObjectURL() {} },
    apiFetch: async () => {
      await new Promise((resolve) => { releaseFetch = resolve; });
      return { ok: true, status: 200, async blob() { return { type: 'audio/wav' }; } };
    },
  });
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'af_heart' } });
  controller.setEnabled(true);

  const pending = controller.speak('This generation should be invalidated mid-fetch.');
  controller.stop();
  releaseFetch();
  const result = await pending;

  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
  assert.ok(events.some((event) => event.type === 'speak-skipped' && event.reason === 'generation-invalidated'));
});

test('runtime voice controller saves provider config through the runtime route', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  els.voiceBaseUrl.value = 'http://127.0.0.1:8001';
  els.voiceModel.value = 'kokoro';
  els.voiceName.value = 'af_bella';
  els.voiceSpeed.value = '0.9';
  const calls = [];
  const controller = createRuntimeVoiceController({
    els,
    apiFetch: async (path, options = {}) => {
      calls.push({ path, options });
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            status: {
              ok: true,
              ready: true,
              config: {
                baseUrl: 'http://127.0.0.1:8001',
                model: 'kokoro',
                voice: 'af_bella',
                speed: 0.9,
              },
            },
          };
        },
      };
    },
  });

  await controller.saveConfig();

  assert.equal(calls[0].path, '/api/penny/voice/config');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    baseUrl: 'http://127.0.0.1:8001',
    model: 'kokoro',
    voice: 'af_bella',
    speed: 0.9,
  });
  assert.equal(els.voiceToggle.disabled, false);
});

test('runtime voice boost range has a visible track, not only a floating thumb', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

  assert.match(css, /input\[type="range"\]\.input-lite::\-webkit-slider-runnable-track\s*\{/);
  assert.match(css, /input\[type="range"\]\.input-lite::\-webkit-slider-thumb\s*\{/);
  assert.match(css, /input\[type="range"\]\.input-lite::\-moz-range-track\s*\{/);
  assert.match(css, /input\[type="range"\]\.input-lite::\-moz-range-thumb\s*\{/);
});

test('a reply is read out part by part, starting after its first sentence', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const asked = [];
  const revoked = [];
  const events = [];
  let urls = 0;
  const wav = (samples) => {
    const bytes = Buffer.alloc(44 + samples);
    bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
    bytes.write('data', 36); bytes.writeUInt32LE(samples, 40);
    return new Blob([bytes], { type: 'audio/wav' });
  };
  const made = [];
  const controller = createRuntimeVoiceController({
    els,
    AudioCtor: audio.FakeAudio,
    AudioContextCtor: null,
    URLApi: { createObjectURL(blob) { made.push(blob); urls += 1; return `blob:part-${urls}`; }, revokeObjectURL(url) { revoked.push(url); } },
    onPlaybackEvent: (event) => events.push(event.type),
    apiFetch: async (path, options) => { asked.push(JSON.parse(options.body).text); return { ok: true, status: 200, blob: async () => wav(100) }; },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'eve' } });
  controller.setEnabled(true);
  const long = 'This is the first sentence of the reply. Here comes a second one that goes on for a while, so that it stands on its own. And then she adds a third thought, long enough to be heard as a part by itself.';
  await controller.speak(long);
  assert.equal(audio.instances.length, 1);
  assert.equal(asked[0], 'This is the first sentence of the reply.');
  assert.equal(asked.length, 2, 'the next part is recorded while the first one plays');

  audio.instances[0].events.ended();
  await settle();
  assert.equal(audio.instances.length, 2);
  assert.equal(events.includes('ended'), false, 'she has not finished talking yet');
  audio.instances[1].events.ended();
  await settle();
  assert.equal(asked.join(' '), long);
  assert.equal(events.filter((type) => type === 'ended').length, 1);
  assert.equal(els.voiceStop.disabled, true);

  await controller.replay();
  assert.equal(made.at(-1).size, 44 + 200, 'replay is one recording of the whole reply');
  controller.stop();

  await controller.speak(long);
  const before = asked.length;
  controller.stop();
  audio.instances.at(-1).events.ended();
  await settle();
  assert.equal(asked.length, before, 'nothing more is recorded once she is stopped');
  assert.equal(controller.getPlaybackDiagnostics().active, false);
});

test('spoken text leaves out what only makes sense on screen', async () => {
  const { spokenText, speechParts } = await import('../public/js/penny-speech-parts.mjs');
  assert.equal(spokenText('## Title\n- **one** `thing`\n\n```js\nlet a;\n```\nSee [the docs](http://x.test/y) 😀'), 'Title\none thing\nSee the docs');
  assert.deepEqual(speechParts('18.\n\nAll but nine ran away.'), ['18. All but nine ran away.']);
  assert.deepEqual(speechParts('Version 3.5 is out now.'), ['Version 3.5 is out now.']);
  assert.deepEqual(speechParts('```\ncode only\n```'), []);
  assert.ok(speechParts('word '.repeat(400)).every((part) => part.length <= 380));
});

test('she reads a reply aloud while it is still being written', async () => {
  const { createRuntimeVoiceController } = await helpersPromise;
  const els = buildEls();
  const audio = createAudioHarness();
  const asked = [];
  const controller = createRuntimeVoiceController({
    els, AudioCtor: audio.FakeAudio, AudioContextCtor: null, URLApi: { createObjectURL: () => `blob:${asked.length}`, revokeObjectURL() {} },
    apiFetch: async (_path, options) => { asked.push(JSON.parse(options.body).text); return { ok: true, status: 200, blob: async () => new Blob(['x']) }; },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const ended = async () => { audio.instances.at(-1).events.ended(); await settle(); };
  controller.setStatus({ ready: true, reachable: true, config: { voice: 'eve' } });
  controller.setEnabled(true);
  const [one, two, three] = ['This is the first sentence of the reply.', 'Here comes a second one that goes on for a while, so that it easily stands on its own feet.', 'And that was it.'];

  controller.follow(1, one.slice(0, -5));
  assert.equal(controller.isFollowing(), false);
  controller.follow(1, `${one} Here`);
  await settle();
  assert.deepEqual(asked, [one]);
  await ended();
  assert.equal(audio.instances.length, 1, 'she waits for the next sentence');
  controller.follow(1, `${one} ${two} And`);
  await settle();
  assert.equal(audio.instances.length, 2);
  controller.lower(true);
  assert.ok(audio.instances[1].volume < 0.3);
  controller.lower(false);
  assert.equal(audio.instances[1].volume, 1);
  controller.follow(1, `${one} ${two} ${three}`, { done: true });
  await settle();
  await ended();
  await ended();
  assert.deepEqual(asked, [one, two, three]);
  assert.equal(els.voiceStop.disabled, true);

  // A withdrawn draft: what was said stays said, the new answer follows it.
  asked.length = 0;
  controller.follow(2, `${one} `);
  await settle();
  controller.followAgain(2);
  controller.follow(2, `${two} `);
  controller.follow(2, `${two} ${three}`, { done: true });
  await settle();
  await ended();
  await ended();
  await ended();
  assert.deepEqual(asked, [one, two, three]);

  // Interrupted: the rest of that reply stays silent, the next one does not.
  asked.length = 0;
  controller.follow(3, `${one} `);
  await settle();
  controller.stop();
  controller.follow(3, `${one} ${two} ${three}`, { done: true });
  await settle();
  assert.deepEqual(asked, [one]);
  controller.follow(4, 'Fine.', { done: true });
  await settle();
  assert.deepEqual(asked, [one, 'Fine.']);
  controller.stop();
});
