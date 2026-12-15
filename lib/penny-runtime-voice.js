const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const runFile = promisify(execFile);
const POCKET_VOICES = ['alba', 'anna', 'vera'];
const POCKET_MODEL = 'Pocket TTS English';
const DEFAULT_SPEACHES_BASE_URL = 'http://127.0.0.1:8000';
const DEFAULT_SPEACHES_MODEL = 'speaches-ai/Kokoro-82M-v1.0-ONNX';
const DEFAULT_SPEACHES_VOICE = 'af_heart';
const DEFAULT_RESPONSE_FORMAT = 'wav';
// Speaches can unload its local model after an idle period.  A 30-second
// request budget is shorter than a normal CPU cold start, so it made an
// otherwise healthy first reply fail before Speaches could return its WAV.
const DEFAULT_TIMEOUT_MS = 90000;
const LEGACY_DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_TEXT_CHARS = 6000;
const DEFAULT_SPEECH_SPEED = 1;

class RuntimeVoiceError extends Error {
  constructor(statusCode = 500, code = 'runtime_voice_error', message = 'Runtime voice failed.', details = {}) {
    super(message);
    this.name = 'RuntimeVoiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function cleanText(value = '') {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function isLoopbackSpeachesHost(hostname = '') {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1') return true;
  const ipv4 = host.match(/^(\d{1,3})(?:\.(\d{1,3})){3}$/);
  if (!ipv4) return false;
  const octets = host.split('.').map((part) => Number(part));
  return octets.length === 4
    && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    && octets[0] === 127;
}

function normalizeBaseUrl(value = '') {
  const rawInput = String(value || '').trim() || DEFAULT_SPEACHES_BASE_URL;
  const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawInput) ? rawInput : `http://${rawInput}`;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new RuntimeVoiceError(400, 'invalid_base_url', 'Speaches base URL must be a valid local HTTP URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new RuntimeVoiceError(400, 'invalid_base_url', 'Speaches base URL must use http or https.');
  }
  if (parsed.username || parsed.password) {
    throw new RuntimeVoiceError(400, 'invalid_base_url', 'Speaches base URL must not include credentials.');
  }
  if (!isLoopbackSpeachesHost(parsed.hostname)) {
    throw new RuntimeVoiceError(400, 'invalid_base_url', 'Speaches base URL must point at localhost or 127.0.0.1.');
  }
  parsed.hash = '';
  parsed.search = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '') || '/';
  return parsed.toString().replace(/\/+$/, '') || DEFAULT_SPEACHES_BASE_URL;
}

function normalizeResponseFormat(value = '') {
  const text = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '');
  return text || DEFAULT_RESPONSE_FORMAT;
}

function normalizeAudioGain(value = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.max(0.25, Math.min(4, number));
}

function normalizeSpeechSpeed(value = DEFAULT_SPEECH_SPEED) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_SPEECH_SPEED;
  return Math.max(0.25, Math.min(4, number));
}

function applyPcm16WavGain(audioBuffer, gain = 1) {
  const safeGain = normalizeAudioGain(gain);
  if (safeGain <= 1.001 || !Buffer.isBuffer(audioBuffer) || audioBuffer.length < 44) return audioBuffer;
  if (audioBuffer.toString('ascii', 0, 4) !== 'RIFF' || audioBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    return audioBuffer;
  }

  let offset = 12;
  let bitsPerSample = 0;
  let audioFormat = 0;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= audioBuffer.length) {
    const chunkId = audioBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = audioBuffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (chunkStart + chunkSize > audioBuffer.length) break;
    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = audioBuffer.readUInt16LE(chunkStart);
      bitsPerSample = audioBuffer.readUInt16LE(chunkStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = chunkStart;
      dataSize = chunkSize;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize <= 0) {
    return audioBuffer;
  }

  const boosted = Buffer.from(audioBuffer);
  const dataEnd = Math.min(boosted.length, dataOffset + dataSize);
  for (let sampleOffset = dataOffset; sampleOffset + 1 < dataEnd; sampleOffset += 2) {
    const sample = boosted.readInt16LE(sampleOffset);
    const scaled = Math.max(-32768, Math.min(32767, Math.round(sample * safeGain)));
    boosted.writeInt16LE(scaled, sampleOffset);
  }
  return boosted;
}

function normalizeRuntimeVoiceConfig(input = {}, fallback = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  const configuredTimeoutMs = Number(
    source.timeoutMs
    || base.timeoutMs
    || process.env.PENNY_SPEACHES_TIMEOUT_MS
    || process.env.SPEACHES_TIMEOUT_MS
    || DEFAULT_TIMEOUT_MS,
  ) || DEFAULT_TIMEOUT_MS;
  // There is no timeout field in the consumer UI.  Upgrade the previously
  // persisted implicit default, while preserving any other explicit value.
  const timeoutMs = Math.max(1000, Math.min(120000,
    configuredTimeoutMs === LEGACY_DEFAULT_TIMEOUT_MS ? DEFAULT_TIMEOUT_MS : configuredTimeoutMs,
  ));
  const maxTextChars = Math.max(100, Math.min(20000, Number(
    source.maxTextChars
    || base.maxTextChars
    || process.env.PENNY_SPEACHES_MAX_TEXT_CHARS
    || DEFAULT_MAX_TEXT_CHARS,
  ) || DEFAULT_MAX_TEXT_CHARS));
  return {
    provider: 'speaches',
    baseUrl: normalizeBaseUrl(
      source.baseUrl
      || base.baseUrl
      || process.env.PENNY_SPEACHES_BASE_URL
      || process.env.SPEACHES_BASE_URL
      || DEFAULT_SPEACHES_BASE_URL,
    ),
    model: cleanText(
      source.model
      || base.model
      || process.env.PENNY_SPEACHES_MODEL
      || process.env.SPEACHES_MODEL
      || DEFAULT_SPEACHES_MODEL,
    ),
    voice: cleanText(
      source.voice
      || base.voice
      || process.env.PENNY_SPEACHES_VOICE
      || process.env.SPEACHES_VOICE
      || DEFAULT_SPEACHES_VOICE,
    ),
    responseFormat: normalizeResponseFormat(
      source.responseFormat
      || source.response_format
      || base.responseFormat
      || process.env.PENNY_SPEACHES_RESPONSE_FORMAT
      || process.env.SPEACHES_RESPONSE_FORMAT
      || DEFAULT_RESPONSE_FORMAT,
    ),
    speed: normalizeSpeechSpeed(
      source.speed
      || base.speed
      || process.env.PENNY_SPEACHES_SPEED
      || process.env.SPEACHES_SPEED
      || DEFAULT_SPEECH_SPEED,
    ),
    timeoutMs,
    maxTextChars,
  };
}

function getModelList(payload = {}) {
  const list = Array.isArray(payload?.data)
    ? payload.data
    : (Array.isArray(payload) ? payload : []);
  return list;
}

function extractModelIds(payload = {}) {
  return getModelList(payload)
    .map((entry) => (typeof entry === 'string' ? entry : entry?.id))
    .map((id) => cleanText(id))
    .filter(Boolean);
}

function extractVoiceIdsForModel(payload = {}, modelId = '') {
  const targetModel = cleanText(modelId);
  const list = getModelList(payload);
  const entry = list.find((item) => typeof item === 'object' && cleanText(item?.id) === targetModel)
    || list.find((item) => typeof item === 'object' && Array.isArray(item?.voices));
  const voices = Array.isArray(entry?.voices) ? entry.voices : [];
  return voices
    .map((voice) => (typeof voice === 'string' ? voice : (voice?.id || voice?.name)))
    .map((id) => cleanText(id))
    .filter(Boolean);
}

async function readResponseText(response) {
  try {
    return cleanText(await response.text()).slice(0, 500);
  } catch {
    return '';
  }
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new RuntimeVoiceError(504, 'timeout', 'Speaches did not respond before Penny timed out.');
    }
    throw new RuntimeVoiceError(503, 'unreachable', `Speaches is not reachable: ${error?.message || error}`);
  } finally {
    clearTimeout(timeout);
  }
}

function createRuntimeVoiceApi({
  fetchImpl = globalThis.fetch,
  config = {},
  onConfigChange = null,
  pocketBinary = '',
  pocketVoice = 'alba',
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new RuntimeVoiceError(500, 'fetch_unavailable', 'Runtime voice needs fetch support.');
  }
  let currentConfig = normalizeRuntimeVoiceConfig(config);
  const usePocket = Boolean(pocketBinary);
  const preferredPocketVoice = config?.pocket?.voice || pocketVoice;
  let selectedPocketVoice = POCKET_VOICES.includes(preferredPocketVoice) ? preferredPocketVoice : 'alba';
  let pocketSpeed = normalizeSpeechSpeed(config?.pocket?.speed);

  async function pocketBinaryAvailable() {
    if (!path.isAbsolute(pocketBinary)) return false;
    return (await fs.stat(pocketBinary).catch(() => null))?.isFile() === true;
  }

  function getConfig() {
    if (usePocket) {
      return {
        ...currentConfig,
        provider: 'pocket',
        model: POCKET_MODEL,
        baseUrl: '',
        voice: selectedPocketVoice,
        responseFormat: 'wav',
        speed: pocketSpeed,
      };
    }
    return { ...currentConfig };
  }

  async function setConfig(patch = {}) {
    if (usePocket) {
      const voice = cleanText(patch.voice);
      if (voice && !POCKET_VOICES.includes(voice)) {
        throw new RuntimeVoiceError(400, 'invalid_voice', `Choose one of the Pocket TTS voices: ${POCKET_VOICES.join(', ')}.`);
      }
      selectedPocketVoice = voice || selectedPocketVoice;
      pocketSpeed = normalizeSpeechSpeed(patch.speed ?? pocketSpeed);
      if (typeof onConfigChange === 'function') await onConfigChange(getConfig());
      return { ok: true, provider: 'pocket', config: getConfig() };
    }
    currentConfig = normalizeRuntimeVoiceConfig(patch, currentConfig);
    if (typeof onConfigChange === 'function') {
      await onConfigChange(getConfig());
    }
    return { ok: true, provider: 'speaches', config: getConfig() };
  }

  async function getStatus() {
    const cfg = getConfig();
    if (usePocket) {
      const ready = await pocketBinaryAvailable();
      return {
        ok: true,
        provider: 'pocket',
        reachable: ready,
        ready,
        config: cfg,
        availableModels: ready ? [POCKET_MODEL] : [],
        availableVoices: ready ? POCKET_VOICES.slice() : [],
        error: ready ? '' : 'Penny could not find the configured Pocket TTS executable.',
      };
    }
    try {
      const response = await fetchWithTimeout(
        fetchImpl,
        `${cfg.baseUrl}/v1/models`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        Math.min(cfg.timeoutMs, 10000),
      );
      if (!response.ok) {
        return {
          ok: true,
          provider: 'speaches',
          reachable: false,
          ready: false,
          config: cfg,
          availableModels: [],
          error: `Speaches models check failed: ${response.status}`,
        };
      }
      const payload = await response.json();
      const availableModels = extractModelIds(payload);
      const availableVoices = extractVoiceIdsForModel(payload, cfg.model);
      const ready = !!cfg.model && availableModels.some((id) => id === cfg.model);
      return {
        ok: true,
        provider: 'speaches',
        reachable: true,
        ready,
        config: cfg,
        availableModels,
        availableVoices,
        error: ready ? '' : `Configured Speaches model is not loaded: ${cfg.model}`,
      };
    } catch (error) {
      return {
        ok: true,
        provider: 'speaches',
        reachable: false,
        ready: false,
        config: cfg,
        availableModels: [],
        availableVoices: [],
        error: error?.message || String(error || 'Speaches is not reachable.'),
      };
    }
  }

  async function synthesizePocket(input, voice, gain, { timeoutMs, signal } = {}) {
    if (!(await pocketBinaryAvailable())) {
      throw new RuntimeVoiceError(503, 'pocket_unavailable', 'Penny could not find the configured Pocket TTS executable.');
    }
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'penny-speech-'));
    const output = path.join(directory, 'speech.wav');
    try {
      await runFile(pocketBinary, ['generate', `--text=${input}`, '--voice', voice, '--output-path', output, '--quiet'], {
        windowsHide: true,
        timeout: timeoutMs,
        signal,
      });
      const wav = await fs.readFile(output);
      if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
        throw new RuntimeVoiceError(502, 'invalid_audio', 'Pocket TTS did not produce a playable WAV.');
      }
      return { ok: true, provider: 'pocket', contentType: 'audio/wav', audioBuffer: applyPcm16WavGain(wav, gain) };
    } catch (error) {
      if (error instanceof RuntimeVoiceError) throw error;
      if (signal?.aborted) throw new RuntimeVoiceError(499, 'voice_cancelled', 'Penny stopped generating speech.');
      if (error.killed) throw new RuntimeVoiceError(504, 'timeout', 'Pocket TTS timed out while generating speech.');
      throw new RuntimeVoiceError(502, 'pocket_failed', 'Pocket TTS could not generate speech. Check the executable and its model cache.');
    } finally {
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function synthesizeSpeech({ text = '', voice = '', gain = 1, speed = null, signal } = {}) {
    const cfg = getConfig();
    const input = cleanText(text);
    if (!input) {
      throw new RuntimeVoiceError(400, 'empty_text', 'Penny needs text before she can speak.');
    }
    if (input.length > cfg.maxTextChars) {
      throw new RuntimeVoiceError(400, 'text_too_long', `Voice text is too long for one request (${cfg.maxTextChars} characters max).`);
    }
    if (usePocket) {
      const selected = POCKET_VOICES.includes(voice) ? voice : cfg.voice;
      return synthesizePocket(input, selected, gain, { timeoutMs: cfg.timeoutMs, signal });
    }
    if (!cfg.model) {
      throw new RuntimeVoiceError(503, 'model_unconfigured', 'No Speaches model is configured.');
    }
    const payload = {
      model: cfg.model,
      voice: cleanText(voice) || cfg.voice,
      input,
      response_format: cfg.responseFormat,
      speed: normalizeSpeechSpeed(speed ?? cfg.speed),
    };
    const response = await fetchWithTimeout(fetchImpl, `${cfg.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        Accept: 'audio/*, application/octet-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }, cfg.timeoutMs);
    if (!response.ok) {
      const detail = await readResponseText(response);
      throw new RuntimeVoiceError(
        response.status === 408 ? 504 : 502,
        'upstream_error',
        `Speaches speech request failed: ${response.status}${detail ? ` ${detail}` : ''}`,
      );
    }
    const contentType = cleanText(response.headers?.get?.('content-type') || 'audio/wav') || 'audio/wav';
    if (!/^audio\//i.test(contentType) && !/application\/octet-stream/i.test(contentType)) {
      throw new RuntimeVoiceError(502, 'non_audio_response', `Speaches returned ${contentType || 'a non-audio response'}.`);
    }
    const audioBuffer = applyPcm16WavGain(Buffer.from(await response.arrayBuffer()), gain);
    if (!audioBuffer.length) {
      throw new RuntimeVoiceError(502, 'empty_audio', 'Speaches returned an empty audio response.');
    }
    return {
      ok: true,
      provider: 'speaches',
      contentType,
      audioBuffer,
    };
  }

  return {
    getConfig,
    setConfig,
    getStatus,
    synthesizeSpeech,
  };
}

module.exports = {
  RuntimeVoiceError,
  applyPcm16WavGain,
  createRuntimeVoiceApi,
  normalizeRuntimeVoiceConfig,
  normalizeSpeechSpeed,
};
