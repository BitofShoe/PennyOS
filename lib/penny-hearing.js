'use strict';

// Penny's ears: a small speech recogniser (whisper.cpp) that she starts herself, hidden,
// when the microphone is used, and stops after a quiet while. It runs on the processor, so
// it takes nothing from the model's graphics memory. Sound is never written to disk.

const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const IDLE_MS = 15 * 60 * 1000;
const START_TIMEOUT_MS = 60 * 1000;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // about two minutes
const MODEL = 'ggml-small.en.bin';
const EXE = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server';
// Exact versions, checked by fingerprint before anything is used.
const DOWNLOADS = Object.freeze([
  {
    name: 'whisper-bin-x64.zip', size: 9168428,
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  },
  {
    name: MODEL, size: 487614201,
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL}`,
    sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
  },
]);

function hearingError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

// The recogniser writes sounds as "[BLANK_AUDIO]" or "(sighs)", and makes up a few stock
// lines from its training when it hears only noise.
function cleanTranscript(text = '') {
  const said = String(text).replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪[^♪]*♪?/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(said)) return '';
  return /^(?:you|thanks? (?:you )?for watching|please subscribe|subtitles by .*)[.!]*$/i.test(said) ? '' : said;
}

function isWav(audio) {
  return Buffer.isBuffer(audio) && audio.length > 44 && audio.toString('ascii', 0, 4) === 'RIFF' && audio.toString('ascii', 8, 12) === 'WAVE';
}

function createHearing({
  configFile = '',
  searchPaths = [],
  suggestFolder = () => '',
  home = os.homedir(),
  platform = process.platform,
  port = 18120,
  downloads = DOWNLOADS,
  spawnImpl = cp.spawn,
  fetchImpl = globalThis.fetch,
  unpack = unpackZip,
  idleMs = IDLE_MS,
  log = console.log,
} = {}) {
  let service = null;
  let idleTimer = null;
  let setup = null; // { received, total, error, controller }

  const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
  const savedFolder = () => { try { return String(JSON.parse(fs.readFileSync(configFile, 'utf8')).folder || ''); } catch { return ''; } };

  function find() {
    for (const folder of [savedFolder(), ...searchPaths, path.join(home, '.pennyos', 'hearing')]) {
      if (!folder || !path.isAbsolute(folder)) continue;
      const program = [path.join(folder, 'program', EXE), path.join(folder, EXE)].find(isFile);
      const model = path.join(folder, MODEL);
      if (program && isFile(model)) return { folder, program, model };
    }
    return null;
  }

  function setupFolder() {
    const beside = suggestFolder();
    return beside && path.isAbsolute(beside) ? path.join(beside, 'penny-hearing') : path.join(home, '.pennyos', 'hearing');
  }

  function getStatus() {
    const found = find();
    return {
      ok: true,
      ready: Boolean(found),
      running: Boolean(service?.ready),
      folder: found?.folder || setupFolder(),
      canSetUp: platform === 'win32',
      downloadBytes: downloads.reduce((sum, item) => sum + item.size, 0),
      setup: setup ? { active: !setup.error, received: setup.received, total: setup.total, error: setup.error } : null,
    };
  }

  async function fetchFile(item, file, job) {
    const hash = crypto.createHash('sha256');
    const response = await fetchImpl(item.url, { signal: job.controller.signal });
    if (!response.ok || !response.body) throw hearingError(502, 'download_failed', `The download answered ${response.status}.`);
    const out = await fs.promises.open(file, 'w');
    try {
      let size = 0;
      for await (const chunk of Readable.fromWeb(response.body)) {
        size += chunk.length;
        if (size > item.size) throw hearingError(502, 'download_changed', 'The download was not the expected file, so it was not used.');
        hash.update(chunk);
        job.received += chunk.length;
        await out.writeFile(chunk);
      }
    } finally {
      await out.close();
    }
    if (hash.digest('hex') !== item.sha256) throw hearingError(502, 'download_changed', 'The download was not the expected file, so it was not used.');
  }

  // Downloads both parts, checks them, and only then puts them where she looks.
  function startSetup() {
    if (platform !== 'win32') throw hearingError(501, 'setup_unavailable', 'One-click setup is only made for Windows so far.');
    if (find() || (setup && !setup.error)) return getStatus();
    const job = { received: 0, total: downloads.reduce((sum, item) => sum + item.size, 0), error: '', controller: new AbortController() };
    setup = job;
    const folder = setupFolder();
    const work = path.join(folder, 'download');
    job.done = (async () => {
      fs.mkdirSync(work, { recursive: true });
      const [zip, model] = downloads.map((item) => path.join(work, item.name));
      await fetchFile(downloads[0], zip, job);
      await fetchFile(downloads[1], model, job);
      const opened = path.join(work, 'opened');
      fs.mkdirSync(opened, { recursive: true });
      await unpack(zip, opened);
      const from = [path.join(opened, 'Release'), opened].find((place) => isFile(path.join(place, EXE)));
      if (!from) throw hearingError(502, 'setup_failed', 'The speech program was missing from its download.');
      const program = path.join(folder, 'program');
      fs.mkdirSync(program, { recursive: true });
      for (const name of fs.readdirSync(from)) {
        if (name === EXE || /^(?:whisper|ggml[\w-]*)\.dll$/i.test(name)) fs.copyFileSync(path.join(from, name), path.join(program, name));
      }
      fs.renameSync(model, path.join(folder, MODEL));
      if (configFile) fs.writeFileSync(configFile, `${JSON.stringify({ folder }, null, 2)}\n`);
      setup = null;
      log('[penny:hearing] ready');
    })().catch((error) => {
      job.error = job.controller.signal.aborted ? 'Setup was stopped.' : (error.statusCode ? error.message : `Setup did not finish: ${error.message}`);
      log(`[penny:hearing] ${job.error}`);
    }).finally(() => { fs.rmSync(work, { recursive: true, force: true }); });
    return getStatus();
  }

  async function freePort() {
    for (let candidate = port; candidate < port + 20; candidate += 1) {
      const free = await new Promise((resolve) => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.listen(candidate, '127.0.0.1', () => probe.close(() => resolve(true)));
      });
      if (free) return candidate;
    }
    throw hearingError(503, 'hearing_failed', 'No free port was available for the speech recogniser.');
  }

  function start() {
    if (service) return service.starting;
    const found = find();
    if (!found) return Promise.reject(hearingError(503, 'hearing_missing', 'Penny needs her speech recogniser first. Set it up under Settings, Voice.'));
    const current = { child: null, base: '', ready: false, starting: null };
    service = current;
    current.starting = (async () => {
      const selected = await freePort();
      // Any web page may try a port on this PC. A secret path means it finds nothing there.
      const secret = `/${crypto.randomBytes(18).toString('hex')}`;
      const threads = Math.max(2, Math.min(8, Math.floor((os.availableParallelism?.() || 4) * 0.4)));
      current.base = `http://127.0.0.1:${selected}${secret}`;
      if (service !== current) throw hearingError(499, 'hearing_stopped', 'Listening was stopped.');
      const child = spawnImpl(found.program, [
        '--model', found.model, '--host', '127.0.0.1', '--port', String(selected), '--request-path', secret,
        '--threads', String(threads), '--no-timestamps', '--suppress-nst',
      ], { windowsHide: true, stdio: 'ignore', cwd: path.dirname(found.program) });
      current.child = child;
      let ended = false;
      const gone = () => { ended = true; if (service === current) service = null; };
      child.once('error', gone);
      child.once('exit', gone);
      const deadline = Date.now() + START_TIMEOUT_MS;
      while (!ended && Date.now() < deadline) {
        try {
          const response = await fetchImpl(`${current.base}/health`, { signal: AbortSignal.timeout(1000) });
          await response.arrayBuffer?.();
          if (response.ok) { current.ready = true; restLater(); return current; }
        } catch { /* still starting */ }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (service === current) stop();
      throw hearingError(502, 'hearing_failed', 'The speech recogniser could not start.');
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
    idleTimer = setTimeout(stop, idleMs);
    idleTimer.unref?.();
  }

  async function transcribe(audio, { signal = null } = {}) {
    if (!isWav(audio)) throw hearingError(400, 'invalid_audio', 'That was not a sound recording Penny can use.');
    const active = await start();
    clearTimeout(idleTimer);
    const deadline = AbortSignal.timeout(60000);
    try {
      const form = new FormData();
      form.append('file', new Blob([audio], { type: 'audio/wav' }), 'said.wav');
      form.append('response_format', 'json');
      form.append('temperature', '0');
      const response = await fetchImpl(`${active.base}/inference`, { method: 'POST', body: form, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
      if (!response.ok) throw hearingError(502, 'hearing_failed', `The speech recogniser returned an error (${response.status}).`);
      return cleanTranscript((await response.json()).text);
    } catch (error) {
      if (error.statusCode) throw error;
      if (signal?.aborted) throw hearingError(499, 'hearing_stopped', 'Listening was stopped.');
      stop();
      throw hearingError(502, 'hearing_failed', 'The speech recogniser stopped working. Try again.');
    } finally {
      if (service) restLater();
    }
  }

  return { getStatus, start, startSetup, stop, stopSetup: () => setup?.controller.abort(), transcribe, setupDone: () => setup?.done };
}

function unpackZip(zip, folder) {
  // Windows' own tar opens zip files.
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => {
    cp.execFile(tar, ['-xf', zip, '-C', folder], { windowsHide: true, timeout: 60000 }, (error) => (error ? reject(hearingError(502, 'setup_failed', 'The speech program could not be unpacked.')) : resolve()));
  });
}

function readAudio(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_AUDIO_BYTES) { chunks.length = 0; reject(hearingError(413, 'audio_too_long', 'That was longer than two minutes. Say it in shorter parts.')); } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function createHearingRoutes({ hearing, sendJson, warmVoice = null }) {
  return async function handleHearingRoutes({ req, res, url }) {
    if (!url.pathname.startsWith('/api/penny/hearing')) return false;
    const route = `${req.method} ${url.pathname.slice('/api/penny/hearing'.length)}`;
    try {
      if (route === 'GET ') sendJson(res, 200, hearing.getStatus());
      else if (route === 'POST /setup') sendJson(res, 202, hearing.startSetup());
      else if (route === 'DELETE /setup') { hearing.stopSetup(); sendJson(res, 200, hearing.getStatus()); }
      else if (route === 'POST /warm') { if (url.searchParams?.get('voice') === '1') Promise.resolve(warmVoice?.()).catch(() => {}); await hearing.start(); sendJson(res, 200, hearing.getStatus()); }
      else if (route === 'POST /text') {
        const gone = new AbortController();
        const audio = await readAudio(req);
        res.once?.('close', () => gone.abort());
        const text = await hearing.transcribe(audio, { signal: gone.signal });
        if (!res.destroyed) sendJson(res, 200, { ok: true, text });
      } else sendJson(res, 405, { ok: false, error: 'Unsupported hearing route.' });
    } catch (error) {
      if (!res.destroyed) sendJson(res, error.statusCode || 500, { ok: false, code: error.code || 'hearing_failed', error: error.message });
    }
    return true;
  };
}

module.exports = { HEARING_DOWNLOADS: DOWNLOADS, cleanTranscript, createHearing, createHearingRoutes };
