'use strict';

// Penny's built-in voice: a small native speech program (Kyutai Pocket TTS)
// kept running on this PC. No Docker, no graphics card, no cloud. It starts on
// first use, answers in about a second, and rests after a quiet while.

const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const MODEL_CACHE = 'models--kyutai--pocket-tts-without-voice-cloning';
const IDLE_MS = 20 * 60 * 1000;
const START_TIMEOUT_MS = 90 * 1000;

// Favourites first: these came out of the December voice auditions. Cosette and
// Jean are left out on purpose: their recordings are licensed non-commercial.
const VOICES = Object.freeze([
  { id: 'eve', label: 'Eve', note: 'Your audition pick', favorite: true },
  { id: 'azelma', label: 'Azelma', note: 'Your audition pick', favorite: true },
  { id: 'alba', label: 'Alba', note: 'Quality reference', favorite: true },
  { id: 'vera', label: 'Vera', note: 'Slower, distinct beats' },
  { id: 'anna', label: 'Anna', note: 'Quick and light' },
  ...['eponine', 'fantine', 'jane', 'mary', 'caro_davy'].map((id) => ({ id, label: titleOf(id), note: '' })),
  ...['bill_boerst', 'charles', 'george', 'javert', 'marius', 'michael', 'paul', 'peter_yearsley', 'stuart_bell'].map((id) => ({ id, label: titleOf(id), note: '' })),
]);

function titleOf(id) {
  return id.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
}

function voiceError(statusCode, code, message) {
  return Object.assign(new Error(message), { name: 'RuntimeVoiceError', statusCode, code, details: {} });
}

// The program streams its WAV, so the size fields are placeholders. Players
// and lip sync need real ones.
function repairWavSizes(wav) {
  if (!Buffer.isBuffer(wav) || wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null;
  const fixed = Buffer.from(wav);
  fixed.writeUInt32LE(fixed.length - 8, 4);
  let offset = 12;
  while (offset + 8 <= fixed.length) {
    const size = fixed.readUInt32LE(offset + 4);
    if (fixed.toString('ascii', offset, offset + 4) === 'data') {
      fixed.writeUInt32LE(fixed.length - offset - 8, offset + 4);
      return fixed.length - offset - 8 > 0 ? fixed : null;
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

// The voices were recorded at very different volumes. This brings every line to
// the same loudness, judged on the spoken parts, and never lets it clip.
function evenLoudness(wav, { target = 0.085, ceiling = 0.94 } = {}) {
  if (wav.length < 44 || wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(34) !== 16) return wav;
  let start = 12;
  while (start + 8 <= wav.length && wav.toString('ascii', start, start + 4) !== 'data') start += 8 + wav.readUInt32LE(start + 4);
  start += 8;
  const window = Math.max(1, Math.round(wav.readUInt32LE(24) * wav.readUInt16LE(22) * 0.03));
  const levels = [];
  for (let from = start; from + 1 < wav.length; from += window * 2) {
    const end = Math.min(wav.length - 1, from + window * 2);
    let sum = 0;
    for (let at = from; at < end; at += 2) {
      const sample = wav.readInt16LE(at) / 32768;
      sum += sample * sample;
    }
    levels.push(Math.sqrt(sum / window));
  }
  const loudest = Math.max(0, ...levels);
  if (loudest < 0.002) return wav;
  const spoken = levels.filter((level) => level > loudest * 0.15);
  const level = Math.sqrt(spoken.reduce((sum, value) => sum + value * value, 0) / spoken.length);
  const gain = Math.min(8, target / level);
  const limit = Math.max(ceiling * 0.7, 0.5);
  for (let at = start; at + 1 < wav.length; at += 2) {
    let sample = wav.readInt16LE(at) / 32768 * gain;
    const size = Math.abs(sample);
    // Bend the rare spike over instead of turning the whole line down for it.
    if (size > limit) sample = Math.sign(sample) * (limit + (ceiling - limit) * Math.tanh((size - limit) / (ceiling - limit)));
    wav.writeInt16LE(Math.round(sample * 32767), at);
  }
  return wav;
}

function createPocketVoiceEngine({
  binary = '',
  searchPaths = [],
  home = os.homedir(),
  env = process.env,
  port = 18095,
  spawnImpl = cp.spawn,
  fetchImpl = globalThis.fetch,
  idleMs = IDLE_MS,
  log = console.log,
} = {}) {
  const exeName = process.platform === 'win32' ? 'pocket-tts.exe' : 'pocket-tts';
  let service = null;
  let idleTimer = null;

  function findBinary() {
    const candidates = binary ? [binary] : [
      ...searchPaths.map((folder) => path.join(folder, exeName)),
      path.join(home, '.pennyos', 'voice', exeName),
    ];
    return candidates.find((file) => {
      try { return path.isAbsolute(file) && fs.statSync(file).isFile(); } catch { return false; }
    }) || '';
  }

  function modelIsCached() {
    const root = env.HF_HUB_CACHE || path.join(env.HF_HOME || path.join(home, '.cache', 'huggingface'), 'hub');
    try {
      const snapshots = path.join(root, MODEL_CACHE, 'snapshots');
      return fs.readdirSync(snapshots).some((name) => fs.existsSync(path.join(snapshots, name, 'languages', 'english', 'model.safetensors')));
    } catch { return false; }
  }

  function getStatus() {
    const file = findBinary();
    return {
      ready: Boolean(file),
      running: Boolean(service?.ready),
      downloadsOnFirstUse: Boolean(file) && !modelIsCached(),
      error: file ? '' : 'The built-in voice program is not installed.',
    };
  }

  async function freePort(first) {
    for (let candidate = first; candidate < first + 20; candidate += 1) {
      const free = await new Promise((resolve) => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.listen(candidate, '127.0.0.1', () => probe.close(() => resolve(true)));
      });
      if (free) return candidate;
    }
    throw voiceError(503, 'pocket_unavailable', 'No free port was available for the built-in voice.');
  }

  async function start() {
    if (service) return service.starting;
    const file = findBinary();
    if (!file) throw voiceError(503, 'pocket_unavailable', 'The built-in voice program is not installed.');
    const current = { child: null, base: '', ready: false, starting: null };
    service = current;
    current.starting = (async () => {
      const selected = await freePort(port);
      if (service !== current) throw voiceError(499, 'voice_cancelled', 'The voice was stopped.');
      current.base = `http://127.0.0.1:${selected}`;
      const child = spawnImpl(file, ['serve', '--host', '127.0.0.1', '--port', String(selected), '--default-voice', 'eve'], {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...env, ...(modelIsCached() ? { HF_HUB_OFFLINE: '1' } : {}) },
      });
      current.child = child;
      let ended = false;
      const gone = () => { ended = true; if (service === current) service = null; };
      child.once('error', gone);
      child.once('exit', gone);
      const deadline = Date.now() + START_TIMEOUT_MS;
      while (!ended && Date.now() < deadline) {
        try {
          const response = await fetchImpl(`${current.base}/`, { signal: AbortSignal.timeout(1000) });
          await response.arrayBuffer?.();
          if (response.ok) { current.ready = true; return current; }
        } catch { /* still starting */ }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      stop();
      throw voiceError(502, 'pocket_failed', 'The built-in voice could not start.');
    })();
    current.starting.catch(() => { if (service === current) service = null; });
    return current.starting;
  }

  function stop() {
    clearTimeout(idleTimer);
    const current = service;
    service = null;
    try { current?.child?.kill(); } catch { /* already gone */ }
  }

  function restLater() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { log('[penny:voice] resting after a quiet spell'); stop(); }, idleMs);
    idleTimer.unref?.();
  }

  async function speak({ text, voice = 'eve', timeoutMs = 90000, signal = null }) {
    if (!VOICES.some((item) => item.id === voice)) throw voiceError(400, 'invalid_voice', 'Choose one of the built-in voices.');
    const active = await start();
    const deadline = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetchImpl(`${active.base}/tts`, {
        method: 'POST',
        body: new URLSearchParams({ text, voice_url: voice }),
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      if (!response.ok) throw voiceError(502, 'pocket_failed', `The built-in voice returned an error (${response.status}).`);
      const wav = repairWavSizes(Buffer.from(await response.arrayBuffer()));
      if (!wav) throw voiceError(502, 'invalid_audio', 'The built-in voice did not return playable sound.');
      return evenLoudness(wav);
    } catch (error) {
      if (error.code && error.statusCode) throw error;
      if (signal?.aborted) throw voiceError(499, 'voice_cancelled', 'Penny stopped generating speech.');
      if (deadline.aborted) throw voiceError(504, 'timeout', 'The built-in voice took too long.');
      stop();
      throw voiceError(502, 'pocket_failed', 'The built-in voice stopped working. Try again.');
    } finally {
      restLater();
    }
  }

  // Loads the voice before it is needed, so the first sentence does not wait for it.
  async function warm() {
    await start();
    restLater();
  }

  return { findBinary, getStatus, speak, start, stop, warm, voices: VOICES };
}

module.exports = { POCKET_VOICES: VOICES, createPocketVoiceEngine, evenLoudness, repairWavSizes };
