const test = require('node:test');
const assert = require('node:assert/strict');

const {
  RuntimeVoiceError,
  createRuntimeVoiceApi,
  normalizeRuntimeVoiceConfig,
} = require('../lib/penny-runtime-voice');
const {
  createPennyRouteHandlers,
} = require('../lib/penny-route-handlers');

function makeJsonResponse(body, options = {}) {
  return {
    ok: options.ok !== false,
    status: options.status || 200,
    statusText: options.statusText || 'OK',
    headers: {
      get(name) {
        return String(name || '').toLowerCase() === 'content-type'
          ? (options.contentType || 'application/json')
          : null;
      },
    },
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

function makeAudioResponse(bytes, options = {}) {
  const buffer = Buffer.from(bytes);
  return {
    ok: options.ok !== false,
    status: options.status || 200,
    statusText: options.statusText || 'OK',
    headers: {
      get(name) {
        return String(name || '').toLowerCase() === 'content-type'
          ? (options.contentType || 'audio/wav')
          : null;
      },
    },
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
    async text() {
      return 'upstream error';
    },
  };
}

function makePcm16Wav(samples = []) {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24000, 24);
  buffer.writeUInt32LE(48000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, 44 + index * 2));
  return buffer;
}

function createBinaryResponseRecorder() {
  return {
    statusCode: null,
    headers: null,
    body: null,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

test('runtime voice status reports Speaches readiness from the configured model list', async () => {
  const calls = [];
  const voice = createRuntimeVoiceApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return makeJsonResponse({
        data: [
          {
            id: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
            voices: [
              { id: 'af_heart', language: 'en-us', gender: 'female' },
              { name: 'af_bella', language: 'en-us', gender: 'female' },
            ],
          },
          { id: 'other-model' },
        ],
      });
    },
    config: {
      baseUrl: 'http://127.0.0.1:8000',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_heart',
    },
  });

  const status = await voice.getStatus();

  assert.equal(status.ok, true);
  assert.equal(status.provider, 'speaches');
  assert.equal(status.reachable, true);
  assert.equal(status.ready, true);
  assert.equal(status.config.baseUrl, 'http://127.0.0.1:8000');
  assert.equal(status.config.model, 'speaches-ai/Kokoro-82M-v1.0-ONNX');
  assert.equal(status.config.voice, 'af_heart');
  assert.deepEqual(status.availableModels, [
    'speaches-ai/Kokoro-82M-v1.0-ONNX',
    'other-model',
  ]);
  assert.deepEqual(status.availableVoices, ['af_heart', 'af_bella']);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/v1/models');
});

test('runtime voice config accepts scheme-less loopback Speaches addresses', () => {
  const voice = createRuntimeVoiceApi({
    fetchImpl: async () => makeJsonResponse({ data: [] }),
    config: {
      baseUrl: '127.0.0.1:8000',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_heart',
    },
  });

  assert.equal(voice.getConfig().baseUrl, 'http://127.0.0.1:8000');
});

test('runtime voice config upgrades the legacy hidden 30-second default for local cold starts', () => {
  assert.equal(normalizeRuntimeVoiceConfig({ timeoutMs: 30000 }).timeoutMs, 90000);
  assert.equal(normalizeRuntimeVoiceConfig({ timeoutMs: 45000 }).timeoutMs, 45000);
  assert.equal(normalizeRuntimeVoiceConfig({}).timeoutMs, 90000);
});

test('runtime voice config rejects non-local or credentialed Speaches addresses', () => {
  const badBaseUrls = [
    'file:///etc/passwd',
    'http://example.com:8000',
    'http://169.254.169.254',
    'http://user:pass@127.0.0.1:8000',
  ];

  for (const baseUrl of badBaseUrls) {
    assert.throws(
      () => createRuntimeVoiceApi({
        fetchImpl: async () => makeJsonResponse({ data: [] }),
        config: { baseUrl, model: 'kokoro', voice: 'af_heart' },
      }),
      (error) => error instanceof RuntimeVoiceError
        && error.statusCode === 400
        && error.code === 'invalid_base_url',
      `${baseUrl} should be rejected`,
    );
  }
});

test('runtime voice config accepts localhost and IPv6 loopback Speaches addresses', () => {
  const cases = [
    ['localhost:8000/v1', 'http://localhost:8000'],
    ['foo.localhost:8000/', 'http://foo.localhost:8000'],
    ['http://127.12.34.56:8000', 'http://127.12.34.56:8000'],
    ['http://[::1]:8000/v1', 'http://[::1]:8000'],
  ];

  for (const [baseUrl, expected] of cases) {
    const voice = createRuntimeVoiceApi({
      fetchImpl: async () => makeJsonResponse({ data: [] }),
      config: { baseUrl, model: 'kokoro', voice: 'af_heart' },
    });
    assert.equal(voice.getConfig().baseUrl, expected);
  }
});

test('runtime voice synthesis posts Speaches speech payload and returns audio bytes', async () => {
  const calls = [];
  const voice = createRuntimeVoiceApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return makeAudioResponse([82, 73, 70, 70], { contentType: 'audio/wav' });
    },
    config: {
      baseUrl: 'http://127.0.0.1:8000/',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_heart',
      responseFormat: 'wav',
      speed: 0.9,
    },
  });

  const result = await voice.synthesizeSpeech({ text: 'Hello from Penny.' });

  assert.equal(result.ok, true);
  assert.equal(result.contentType, 'audio/wav');
  assert.deepEqual([...result.audioBuffer], [82, 73, 70, 70]);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/v1/audio/speech');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
    voice: 'af_heart',
    input: 'Hello from Penny.',
    response_format: 'wav',
    speed: 0.9,
  });
});

test('runtime voice synthesis can override speed without mixing it into the volume boost', async () => {
  const sourceWav = makePcm16Wav([1000, -1200, 20000]);
  const calls = [];
  const voice = createRuntimeVoiceApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return makeAudioResponse(sourceWav, { contentType: 'audio/wav' });
    },
    config: {
      baseUrl: 'http://127.0.0.1:8000/',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_heart',
      responseFormat: 'wav',
      speed: 1.2,
    },
  });

  const result = await voice.synthesizeSpeech({ text: 'Boost me.', gain: 2, speed: 0.85 });

  assert.equal(result.ok, true);
  assert.equal(result.audioBuffer.readInt16LE(44), 2000);
  assert.equal(result.audioBuffer.readInt16LE(46), -2400);
  assert.equal(result.audioBuffer.readInt16LE(48), 32767);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
    voice: 'af_heart',
    input: 'Boost me.',
    response_format: 'wav',
    speed: 0.85,
  });
});

test('runtime voice synthesis rejects empty text and zero-byte upstream audio honestly', async () => {
  const voice = createRuntimeVoiceApi({
    fetchImpl: async () => makeAudioResponse([], { contentType: 'audio/wav' }),
    config: {
      baseUrl: 'http://127.0.0.1:8000',
      model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
      voice: 'af_heart',
    },
  });

  await assert.rejects(
    () => voice.synthesizeSpeech({ text: '   ' }),
    (error) => error instanceof RuntimeVoiceError
      && error.statusCode === 400
      && error.code === 'empty_text',
  );
  await assert.rejects(
    () => voice.synthesizeSpeech({ text: 'not empty' }),
    (error) => error instanceof RuntimeVoiceError
      && error.statusCode === 502
      && error.code === 'empty_audio',
  );
});

test('runtime voice route returns binary audio and does not call review sidecars', async () => {
  let runnerCalled = false;
  let speechPayload = null;
  const handlers = createPennyRouteHandlers({
    sendJson() {
      throw new Error('voice speech route should not JSON-serialize audio');
    },
    async safeReadBody() {
      return JSON.stringify({ text: 'Say the line.', voice: 'af_heart', gain: 1.75, speed: 0.95 });
    },
    runSidecarWorkflow() {
      runnerCalled = true;
    },
    runtimeVoice: {
      async synthesizeSpeech(payload) {
        speechPayload = payload;
        return {
          ok: true,
          contentType: 'audio/wav',
          audioBuffer: Buffer.from([82, 73, 70, 70]),
        };
      },
    },
  });
  const res = createBinaryResponseRecorder();

  const handled = await handlers.handleApiRoute({
    req: { method: 'POST' },
    res,
    url: new URL('http://localhost/api/penny/voice/speech'),
  });

  assert.equal(handled, true);
  assert.equal(runnerCalled, false);
  const { signal, ...speechFields } = speechPayload;
  assert.equal(signal instanceof AbortSignal, true);
  assert.equal(signal.aborted, false);
  assert.deepEqual(speechFields, { text: 'Say the line.', voice: 'af_heart', gain: 1.75, speed: 0.95 });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'audio/wav');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['X-Penny-Voice-Provider'], 'speaches');
  assert.equal(res.headers['Content-Length'], 4);
  assert.deepEqual([...res.body], [82, 73, 70, 70]);
});

test('the built-in voice is used when installed, and never needs the speech server', async () => {
  const fetchImpl = () => assert.fail('the built-in voice must not contact Speaches');
  const spoken = [];
  const wav = Buffer.alloc(60);
  const engine = (ready) => ({
    voices: [{ id: 'eve' }, { id: 'azelma' }], stop() {}, getStatus: () => ({ ready, error: ready ? '' : 'missing' }),
    speak: async (request) => { spoken.push(request.voice); return wav; },
  });
  const saved = [];
  const voice = createRuntimeVoiceApi({ fetchImpl, pocketEngine: engine(true), onConfigChange: (config) => saved.push(config) });
  const status = await voice.getStatus();
  assert.equal(status.provider, 'pocket');
  assert.equal(status.config.voice, 'eve');
  await assert.rejects(voice.setConfig({ voice: 'https://example.com/sample.wav' }), { code: 'invalid_voice' });
  assert.equal((await voice.setConfig({ voice: 'azelma', speed: 1.1 })).config.voice, 'azelma');
  assert.equal(saved.at(-1).engine, 'pocket');
  assert.equal((await voice.synthesizeSpeech({ text: 'Preview' })).provider, 'pocket');
  assert.deepEqual(spoken, ['azelma']);

  const missing = createRuntimeVoiceApi({ fetchImpl: async () => { throw new Error('refused'); }, pocketEngine: engine(false) });
  assert.equal((await missing.getStatus()).provider, 'speaches');
  await assert.rejects(missing.setConfig({ engine: 'pocket' }), { code: 'pocket_unavailable' });
});

test('switching between the built-in voice and a speech server is remembered', async () => {
  const pocketEngine = { voices: [{ id: 'eve' }], stop() {}, getStatus: () => ({ ready: true }), speak: async () => Buffer.alloc(60) };
  const voice = createRuntimeVoiceApi({ fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }), pocketEngine });
  assert.equal((await voice.setConfig({ engine: 'speaches' })).config.engine, 'speaches');
  assert.equal((await voice.getStatus()).provider, 'speaches');
  assert.equal((await voice.setConfig({ engine: 'pocket' })).config.voice, 'eve');
  const kept = createRuntimeVoiceApi({ fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }), pocketEngine, config: { engine: 'speaches' } });
  assert.equal((await kept.getStatus()).provider, 'speaches');
});

test('streamed WAV headers are repaired so players and lip sync can read them', () => {
  const { repairWavSizes } = require('../lib/penny-pocket-voice');
  const wav = Buffer.alloc(144);
  wav.write('RIFF', 0); wav.writeUInt32LE(0xffffffff, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.write('data', 36); wav.writeUInt32LE(0xffffffff, 40);
  const fixed = repairWavSizes(wav);
  assert.equal(fixed.readUInt32LE(4), 136);
  assert.equal(fixed.readUInt32LE(40), 100);
  assert.equal(repairWavSizes(Buffer.from('not sound')), null);
});

test('runtime voice routes expose status and config without the review sidecar gate', async () => {
  const responses = [];
  let configured = null;
  const handlers = createPennyRouteHandlers({
    sendJson(_res, statusCode, json) {
      responses.push({ statusCode, json });
    },
    async safeReadBody() {
      return JSON.stringify({
        baseUrl: 'http://127.0.0.1:8001',
        model: 'kokoro',
        voice: 'af_bella',
        speed: 0.9,
      });
    },
    runtimeVoice: {
      getConfig() {
        return {
          provider: 'speaches',
          baseUrl: 'http://127.0.0.1:8000',
          model: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
          voice: 'af_heart',
          responseFormat: 'wav',
          speed: 1,
        };
      },
      async getStatus() {
        return { ok: true, provider: 'speaches', reachable: true, ready: true };
      },
      async setConfig(nextConfig) {
        configured = nextConfig;
        return { ok: true, config: nextConfig };
      },
    },
  });

  assert.equal(await handlers.handleApiRoute({
    req: { method: 'GET' },
    res: {},
    url: new URL('http://localhost/api/penny/voice/status'),
  }), true);
  assert.equal(await handlers.handleApiRoute({
    req: { method: 'POST' },
    res: {},
    url: new URL('http://localhost/api/penny/voice/config'),
  }), true);

  assert.equal(responses[0].statusCode, 200);
  assert.equal(responses[0].json.ready, true);
  assert.equal(responses[1].statusCode, 200);
  assert.deepEqual(configured, {
    baseUrl: 'http://127.0.0.1:8001',
    model: 'kokoro',
    voice: 'af_bella',
    speed: 0.9,
  });
});

test('runtime voice diagnostics retain only the local WebView2 playback receipt', async () => {
  const responses = [];
  let requestBody = JSON.stringify({
    event: { type: 'native-timeline-ready', generationId: 4 },
    runtime: {
      active: true,
      nativeEnabled: true,
      nativeActive: true,
      generationId: 4,
      timeline: { durationMs: 1820, cueCount: 12, voicedRegionCount: 4, clock: 'audio.currentTime', cueSource: 'audio-envelope' },
      events: [{ type: 'start', generationId: 4, atMs: 1000 }, { type: 'native-timeline-ready', generationId: 4, atMs: 1050 }],
    },
    avatar: {
      compositionMode: 'all-mood-mouth-vocabulary', layeredState: 'running', layeredReady: true, audioAlignedVisemes: true,
      nativeMouthPose: 'open', nativeMouthSource: 'native', avatarMotionMode: 'full', vesselFit: 'D', viewportWidth: 1280,
      controller: { nativeActive: true, running: true, pose: 'open', renderedPose: 'open', eventTypes: ['generation-start', 'native-active'] },
    },
  });
  const handlers = createPennyRouteHandlers({
    sendJson(_res, statusCode, json) { responses.push({ statusCode, json }); },
    async safeReadBody() { return requestBody; },
    runtimeVoice: {},
  });

  assert.equal(await handlers.handleApiRoute({ req: { method: 'POST' }, res: {}, url: new URL('http://localhost/api/penny/voice/diagnostics') }), true);
  assert.deepEqual(responses[0], { statusCode: 200, json: { ok: true } });
  requestBody = '';
  assert.equal(await handlers.handleApiRoute({ req: { method: 'GET' }, res: {}, url: new URL('http://localhost/api/penny/voice/diagnostics') }), true);
  const receipt = responses[1].json.diagnostics;
  assert.equal(receipt.schema, 'penny-voice-diagnostics.v1');
  assert.equal(receipt.runtime.nativeEnabled, true);
  assert.equal(receipt.runtime.timeline.cueCount, 12);
  assert.equal(receipt.avatar.nativeMouthSource, 'native');
  assert.deepEqual(receipt.avatar.controller.eventTypes, ['generation-start', 'native-active']);
  assert.equal(JSON.stringify(receipt).includes('Penny'), false);
});

test('built-in voices are brought to one loudness without clipping', () => {
  const { evenLoudness } = require('../lib/penny-pocket-voice');
  const make = (amplitude) => {
    const count = 24000;
    const wav = Buffer.alloc(44 + count * 2);
    wav.write('RIFF', 0); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24000, 24); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i += 1) wav.writeInt16LE(Math.round(Math.sin(i * 0.05) * amplitude * (i < 12000 ? 32767 : 0)), 44 + i * 2);
    return wav;
  };
  const level = (wav) => { let sum = 0; let peak = 0; for (let i = 44; i < 44 + 24000; i += 2) { const x = wav.readInt16LE(i) / 32768; sum += x * x; peak = Math.max(peak, Math.abs(x)); } return { rms: Math.sqrt(sum / 12000), peak }; };
  const quiet = level(evenLoudness(make(0.03)));
  const loud = level(evenLoudness(make(0.9)));
  assert.ok(Math.abs(quiet.rms - loud.rms) < 0.004, `${quiet.rms} vs ${loud.rms}`);
  assert.ok(level(evenLoudness(make(0.9), { target: 0.9 })).peak <= 0.95);
  assert.equal(level(evenLoudness(make(0))).peak, 0);
});
