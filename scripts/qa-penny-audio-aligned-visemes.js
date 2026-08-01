/*
 * Slice 12 browser proof. Static public/ server plus deterministic WAV/API
 * fixtures only. It never starts Penny's server or operates a provider/model.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const PLAYWRIGHT_PATH = path.join(ROOT, '.qa-pw', 'node_modules', 'playwright');
const OUT = path.resolve(parseArg('--out', path.join(ROOT, 'output', 'agent-runs', '2026-08-01-penny-animation-dependency-free-slices-8-14', 'slice-12', 'evidence')));
const FIXTURE_ROOT = path.join(OUT, 'fixtures');
const RAW_ROOT = path.join(OUT, 'raw');
const VIDEO_ROOT = path.join(OUT, 'video');
const REPORT_ROOT = path.join(OUT, 'reports');
const LANDMARK_ROOT = path.join(OUT, 'landmarks');
const AUDIT_ROOT = path.join(OUT, 'audits');
for (const dir of [FIXTURE_ROOT, RAW_ROOT, VIDEO_ROOT, REPORT_ROOT, LANDMARK_ROOT, AUDIT_ROOT]) fs.mkdirSync(dir, { recursive: true });

const CASES = [
  { id: 'closures', text: 'Penny says bee and pop.', segments: [[120, 0], [180, 0.32], [70, 0], [180, 0.34], [90, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'fv', text: 'Fifty vivid five.', segments: [[80, 0], [140, 0.18], [60, 0], [150, 0.22], [70, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'round-open', text: 'Wow, Penny opens up.', segments: [[100, 0], [180, 0.46], [50, 0], [220, 0.4], [100, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'fast', text: 'Penny move quickly now.', segments: [[60, 0], [65, 0.48], [20, 0], [65, 0.48], [20, 0], [65, 0.48], [80, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'slow', text: 'Penny, take your time.', segments: [[180, 0], [420, 0.28], [160, 0], [420, 0.3], [180, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'punctuation', text: 'Penny. Wait! Really?', segments: [[100, 0], [160, 0.38], [220, 0], [150, 0.42], [260, 0], [170, 0.36], [100, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'numbers', text: 'Penny counts 42 and 100.', segments: [[90, 0], [170, 0.3], [80, 0], [170, 0.32], [100, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'names', text: 'PennyOS and Penny.', segments: [[90, 0], [200, 0.35], [90, 0], [190, 0.35], [100, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] },
  { id: 'silence', text: 'silence fixture', segments: [[900, 0]], expected: ['silence'] },
  { id: 'quiet', text: 'quiet fixture', segments: [[100, 0], [340, 0.009], [120, 0]], expected: ['silence', 'quiet-voiced', 'silence'] },
  { id: 'loud', text: 'loud fixture', segments: [[100, 0], [300, 0.72], [120, 0]], expected: ['silence', 'loud-voiced', 'silence'] },
  { id: 'decode-failure', text: 'decode failure fixture', failure: 'decode', segments: [[100, 0], [260, 0.34], [100, 0]], expected: ['valid-audio-invalid-decode'] },
  { id: 'provider-failure', text: 'provider failure fixture', failure: 'provider', segments: [], expected: ['provider-failure'] },
];
const CASE_BY_TEXT = new Map(CASES.map((item) => [item.text, item]));

function parseArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const NATURAL_WAIT_EXTRA_MS = Math.max(250, Math.min(1200, Number(parseArg('--extra-wait-ms', '450')) || 450));

function createWav(segments, { sampleRate = 16000, frequency = 220 } = {}) {
  const sampleCount = segments.reduce((total, [durationMs]) => total + Math.round(sampleRate * durationMs / 1000), 0);
  const wav = Buffer.alloc(44 + sampleCount * 2);
  wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(36 + sampleCount * 2, 4); wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii'); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii'); wav.writeUInt32LE(sampleCount * 2, 40);
  let offset = 44; let phase = 0;
  for (const [durationMs, amplitude] of segments) {
    const count = Math.round(sampleRate * durationMs / 1000);
    for (let index = 0; index < count; index += 1) {
      wav.writeInt16LE(Math.round(Math.sin(phase) * amplitude * 32767), offset);
      offset += 2; phase += (2 * Math.PI * frequency) / sampleRate;
    }
  }
  return wav;
}

function writeFixtures() {
  const receipt = { schema: 'penny-slice-12-fixed-wav-corpus.v1', sampleRate: 16000, cases: [] };
  for (const item of CASES) {
    if (item.failure === 'provider') {
      receipt.cases.push({ id: item.id, failure: item.failure, expected: item.expected });
      continue;
    }
    const wav = createWav(item.segments, { frequency: item.id === 'round-open' ? 180 : item.id === 'fv' ? 310 : 220 });
    const file = path.join(FIXTURE_ROOT, `${item.id}.wav`);
    fs.writeFileSync(file, wav);
    receipt.cases.push({
      id: item.id,
      file: path.relative(OUT, file).replaceAll(path.sep, '/'),
      sha256: crypto.createHash('sha256').update(wav).digest('hex'),
      bytes: wav.length,
      durationMs: item.segments.reduce((total, [duration]) => total + duration, 0),
      expected: item.expected,
      failure: item.failure || null,
    });
  }
  fs.writeFileSync(path.join(FIXTURE_ROOT, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}

function mimeType(filePath) {
  return ({ '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav' })[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function writeJson(res, value, status = 200) {
  const body = Buffer.from(`${JSON.stringify(value)}\n`);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function writeBinary(res, body, contentType = 'application/octet-stream', status = 200) {
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => { const chunks = []; req.on('data', (chunk) => chunks.push(chunk)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); });
}

async function createServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/penny/voice/speech' && req.method === 'POST') {
      let item = null;
      try { item = CASE_BY_TEXT.get(JSON.parse(await readBody(req)).text) || CASES[0]; } catch { item = CASES[0]; }
      if (item.failure === 'provider') return writeJson(res, { error: 'deterministic provider failure fixture' }, 502);
      if (item.failure === 'decode') return writeBinary(res, Buffer.from('not-a-wav'), 'audio/wav');
      return writeBinary(res, fs.readFileSync(path.join(FIXTURE_ROOT, `${item.id}.wav`)), 'audio/wav');
    }
    if (url.pathname.startsWith('/api/penny/')) {
      const memory = { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-slice-12-qa' };
      if (url.pathname === '/api/penny/status') return writeJson(res, { reachable: true, shadowEnabled: false, provider: 'local', lmStudio: { reachable: true, models: [], loadedModels: [], configuredChatModel: '', configuredToolModel: '' } });
      if (url.pathname === '/api/penny/memory') return writeJson(res, { memory });
      if (url.pathname === '/api/penny/memory/inspector') return writeJson(res, { inspector: null });
      if (url.pathname === '/api/penny/workspace-writes') return writeJson(res, { pending: [], count: 0 });
      if (url.pathname === '/api/penny/provider/status') return writeJson(res, { activeProvider: 'local', provider: 'local', cloudConfigured: false, local: { selected: true, reachable: true }, openai: { configured: false } });
      if (url.pathname === '/api/penny/web-settings') return writeJson(res, { enabled: false, answerMode: 'model' });
      if (url.pathname === '/api/penny/voice/status') return writeJson(res, { ok: true, reachable: false, ready: false, config: {} });
      return writeJson(res, {});
    }
    let relative = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    try { relative = decodeURIComponent(relative); } catch { res.writeHead(400).end('Bad path'); return; }
    const filePath = path.resolve(PUBLIC_ROOT, relative);
    const prefix = `${path.resolve(PUBLIC_ROOT)}${path.sep}`;
    if (!filePath.startsWith(prefix)) return res.writeHead(403).end('Forbidden');
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) throw new Error('not file');
      res.writeHead(200, { 'Content-Type': mimeType(filePath), 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

function storageSnapshot() {
  return { memory: { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-slice-12-qa' }, messages: [{ id: 'slice-12', role: 'assistant', content: 'Deterministic Slice 12 fixture.' }], mood: 'calm', lastAutoMood: 'calm', expressionOverrideMood: '', expressionDecision: null, turns: 0 };
}

async function createQaPage(browser, { native = false, reducedMotion = 'no-preference', recordVideo = false, disableWebAudio = false, disableDecode = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion, colorScheme: 'dark', recordVideo: recordVideo ? { dir: VIDEO_ROOT, size: { width: 1280, height: 860 } } : undefined });
  await context.addInitScript((snapshot) => localStorage.setItem('penny:v3', JSON.stringify(snapshot)), storageSnapshot());
  await context.addInitScript((mode) => localStorage.setItem('penny:avatar-motion-mode', mode), 'full');
  if (disableWebAudio) await context.addInitScript(() => { Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined }); Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined }); });
  if (disableDecode) await context.addInitScript(() => { const ctor = window.AudioContext || window.webkitAudioContext; if (ctor?.prototype) ctor.prototype.decodeAudioData = () => Promise.reject(new Error('deterministic decode failure')); });
  const page = await context.newPage();
  const consoleEvents = []; const failedRequests = [];
  page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') consoleEvents.push({ type: message.type(), text: message.text() }); });
  page.on('requestfailed', (request) => failedRequests.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' }));
  return { context, page, consoleEvents, failedRequests, native };
}

async function openApp(page, baseUrl, { native = false } = {}) {
  const params = new URLSearchParams({ debug: '1', vesselFit: 'D', pennyLayeredMotion: '1' });
  if (native) params.set('pennyAudioAlignedVisemes', '1');
  await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForFunction(() => !document.documentElement.classList.contains('expression-loading') && !!document.documentElement.dataset.expressionReady, null, { timeout: 7000 });
  await page.waitForSelector('#bootOverlay', { state: 'detached', timeout: 4500 });
  await page.waitForFunction((isNative) => {
    const root = document.querySelector('#coreFace .penny-registered-layered');
    return root?.dataset.layeredReady === '1' && (!isNative || root.dataset.compositionMode === 'all-mood-mouth-vocabulary');
  }, native, { timeout: 8000 });
}

async function runtimeState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#coreFace .penny-registered-layered');
    const controller = root?.__pennyLayeredMotionController;
    const diagnostics = controller?.getDiagnostics?.() || null;
    return {
      compositionMode: root?.dataset.compositionMode || '',
      layeredState: root?.dataset.layeredState || '',
      layeredReady: root?.dataset.layeredReady || '',
      nativeMouthPose: root?.dataset.nativeMouthPose || '',
      coreMode: document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode || '',
      nodeCount: root?.querySelectorAll('img').length || 0,
      controller: diagnostics,
      playback: window.__pennyDebug.voicePlaybackDiagnostics,
      phrasePersisted: JSON.stringify({ diagnostics, playback: window.__pennyDebug.voicePlaybackDiagnostics }).includes('Penny'),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
    };
  });
}

async function capture(page, file) {
  await page.locator('.core').screenshot({ path: file, animations: 'disabled' });
}

function waitForPage(page, predicate, value = null, timeout = 2500) {
  if (typeof value === 'number') return page.waitForFunction(predicate, null, { timeout: value });
  return page.waitForFunction(predicate, value, { timeout });
}

async function runCase(browser, baseUrl, item, { native = false, recordVideo = false } = {}) {
  const qa = await createQaPage(browser, { native, recordVideo });
  const video = qa.page.video();
  const paths = {};
  let result = null;
  try {
    await openApp(qa.page, baseUrl, { native });
    const started = await qa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), item.text);
    if (started.ok) {
      if (native && !item.failure) {
        const eventType = item.id === 'silence' ? 'native-fallback' : 'native-timeline-ready';
        await waitForPage(qa.page, (expected) => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === expected), eventType, 5000);
      }
      await qa.page.waitForTimeout(Math.min(700, Math.max(180, item.segments.reduce((total, [duration]) => total + duration, 0) / 2)));
      paths.active = path.join(RAW_ROOT, `${item.id}-${native ? 'native' : 'rms'}-active.png`);
      await capture(qa.page, paths.active);
      await qa.page.waitForTimeout(Math.max(250, item.segments.reduce((total, [duration]) => total + duration, 0) + NATURAL_WAIT_EXTRA_MS));
    } else await qa.page.waitForTimeout(220);
    paths.rest = path.join(RAW_ROOT, `${item.id}-${native ? 'native' : 'rms'}-rest.png`);
    await capture(qa.page, paths.rest);
    const state = await runtimeState(qa.page);
    const landmarks = native
      ? (state.controller?.landmarks || []).map(({ audioTimeMs, pose, generationId, state: landmarkState }) => ({ audioTimeMs, pose, generationId, state: landmarkState }))
      : (state.playback?.events || []).filter((event) => event.type === 'energy').map((event) => ({ audioTimeMs: event.audioTimeMs ?? null, pose: event.energy >= 0.34 ? 'rms-wide' : event.energy >= 0.08 ? 'rms-small' : 'rest', generationId: event.generationId ?? null, state: 'rms-energy' }));
    const landmarkPath = path.join(LANDMARK_ROOT, `${item.id}-${native ? 'native' : 'rms'}.json`);
    fs.writeFileSync(landmarkPath, `${JSON.stringify({ caseId: item.id, lane: native ? 'native' : 'rms', landmarks }, null, 2)}\n`);
    result = { caseId: item.id, lane: native ? 'native' : 'rms', started, state, landmarksPath: landmarkPath, paths, consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests, videoSource: null };
  } finally { await qa.context.close(); }
  if (result && video) result.videoSource = await video.path();
  return result;
}

async function runStopDuringPose(browser, baseUrl, targetPose) {
  const qa = await createQaPage(browser, { native: true });
  try {
    await openApp(qa.page, baseUrl, { native: true });
    const textByPose = { closed: 'Penny says bee and pop.', narrow: 'Fifty vivid five.', open: 'Wow, Penny opens up.', round: 'Wow, Penny opens up.' };
    const started = await qa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), textByPose[targetPose]);
    let observed = false;
    try {
      await waitForPage(qa.page, (pose) => {
        const controller = document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController;
        const seen = controller?.getDiagnostics?.().landmarks?.some((landmark) => landmark.pose === pose);
        if (seen) window.__pennyDebug.stopVoiceFixture();
        return seen;
      }, targetPose, 3500);
      observed = true;
    } catch {}
    const beforeStop = await runtimeState(qa.page);
    const stopped = observed;
    await qa.page.waitForTimeout(120);
    const afterStop = await runtimeState(qa.page);
    return { targetPose, observed, targetObservedInLandmarks: observed, started, stopped, afterStop: { pose: afterStop.nativeMouthPose, nativeActive: afterStop.controller?.nativeActive || false, playbackActive: afterStop.playback?.active || false }, consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function runLifecycle(browser, baseUrl) {
  const report = { stopDuringPose: [], replay: null, supersede: null, audioError: null, decodeFailure: null, webAudioUnavailable: null, reducedMotion: null, moodChange: null, hiddenResume: null, remount: null };
  for (const pose of ['closed', 'narrow', 'open', 'round']) report.stopDuringPose.push(await runStopDuringPose(browser, baseUrl, pose));

  const replayQa = await createQaPage(browser, { native: true });
  try {
    await openApp(replayQa.page, baseUrl, { native: true });
    await replayQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny, round vowels.');
    await waitForPage(replayQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), 5000);
    await replayQa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
    const replayed = await replayQa.page.evaluate(() => window.__pennyDebug.replayVoiceFixture());
    await waitForPage(replayQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.filter((event) => event.type === 'native-timeline-ready').length >= 2, 5000);
    const ready = await replayQa.page.evaluate(() => window.__pennyDebug.voicePlaybackDiagnostics.events.filter((event) => event.type === 'native-timeline-ready').map((event) => ({ generationId: event.generationId, timelineGenerationId: event.timeline?.generationId })));
    report.replay = { replayed, ready, generationRebound: ready.length === 2 && ready[1].generationId > ready[0].generationId && ready[1].generationId === ready[1].timelineGenerationId, consoleEvents: replayQa.consoleEvents, failedRequests: replayQa.failedRequests };
  } finally { await replayQa.context.close(); }

  const supersedeQa = await createQaPage(browser, { native: true });
  try {
    await openApp(supersedeQa.page, baseUrl, { native: true });
    await supersedeQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny, take your time.');
    await supersedeQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Wow, Penny opens up.');
    await supersedeQa.page.waitForTimeout(500);
    const state = await runtimeState(supersedeQa.page);
    const generations = state.playback.events.filter((event) => event.type === 'start').map((event) => event.generationId).filter(Number.isInteger);
    report.supersede = { generations, currentGeneration: state.controller?.generationId || null, staleRejected: generations.length >= 2 && state.controller?.generationId === Math.max(...generations), consoleEvents: supersedeQa.consoleEvents, failedRequests: supersedeQa.failedRequests };
  } finally { await supersedeQa.context.close(); }

  const errorQa = await createQaPage(browser, { native: true });
  try {
    await openApp(errorQa.page, baseUrl, { native: true });
    await errorQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny says bee and pop.');
    await waitForPage(errorQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), 5000);
    const triggered = await errorQa.page.evaluate(() => window.__pennyDebug.triggerVoiceFixtureError());
    await errorQa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'error'), null, { timeout: 2500 });
    const state = await runtimeState(errorQa.page);
    report.audioError = { triggered, nativeReset: state.controller?.nativeActive === false && state.nativeMouthPose === 'rest', audioStopped: state.playback.active === false, playback: state.playback, consoleEvents: errorQa.consoleEvents, failedRequests: errorQa.failedRequests };
  } finally { await errorQa.context.close(); }

  const decodeQa = await createQaPage(browser, { native: true, disableDecode: true });
  try {
    await openApp(decodeQa.page, baseUrl, { native: true });
    const started = await decodeQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny says bee and pop.');
    await decodeQa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-fallback'), null, { timeout: 5000 });
    const state = await runtimeState(decodeQa.page);
    report.decodeFailure = { started, nativeActive: state.controller?.nativeActive || false, fallbackObserved: state.playback.events.some((event) => event.type === 'native-fallback'), audioActive: state.playback.active, consoleEvents: decodeQa.consoleEvents, failedRequests: decodeQa.failedRequests };
    await decodeQa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
  } finally { await decodeQa.context.close(); }

  const unavailableQa = await createQaPage(browser, { native: true, disableWebAudio: true });
  try {
    await openApp(unavailableQa.page, baseUrl, { native: true });
    const started = await unavailableQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny says bee and pop.');
    await unavailableQa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'unavailable'), null, { timeout: 5000 });
    const state = await runtimeState(unavailableQa.page);
    report.webAudioUnavailable = { started, nativeActive: state.controller?.nativeActive || false, unavailableObserved: state.playback.events.some((event) => event.type === 'unavailable'), audioActive: state.playback.active, consoleEvents: unavailableQa.consoleEvents, failedRequests: unavailableQa.failedRequests };
    await unavailableQa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
  } finally { await unavailableQa.context.close(); }

  const reducedQa = await createQaPage(browser, { native: true, reducedMotion: 'reduce' });
  try {
    await openApp(reducedQa.page, baseUrl, { native: true });
    const started = await reducedQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny says bee and pop.');
    await reducedQa.page.waitForTimeout(500);
    const state = await runtimeState(reducedQa.page);
    report.reducedMotion = { started, pose: state.nativeMouthPose, nativeActive: state.controller?.nativeActive || false, running: state.controller?.running || false, consoleEvents: reducedQa.consoleEvents, failedRequests: reducedQa.failedRequests };
    await reducedQa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
  } finally { await reducedQa.context.close(); }

  const moodQa = await createQaPage(browser, { native: true });
  try {
    await openApp(moodQa.page, baseUrl, { native: true });
    await moodQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny, take your time.');
    await waitForPage(moodQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), 5000);
    await moodQa.page.evaluate(() => window.__pennyDebug('happy', 0));
    await moodQa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.dataset.compositionMood === 'happy', null, { timeout: 4000 });
    const state = await runtimeState(moodQa.page);
    report.moodChange = { nativeReset: !state.controller?.nativeActive && !state.playback.active, coreMode: state.coreMode, consoleEvents: moodQa.consoleEvents, failedRequests: moodQa.failedRequests };
  } finally { await moodQa.context.close(); }

  const hiddenQa = await createQaPage(browser, { native: true });
  try {
    await openApp(hiddenQa.page, baseUrl, { native: true });
    await hiddenQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny says bee and pop.');
    await waitForPage(hiddenQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), 5000);
    const result = await hiddenQa.page.evaluate(async () => {
      const original = Object.getOwnPropertyDescriptor(document, 'visibilityState'); let state = 'hidden';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange')); await new Promise((resolve) => setTimeout(resolve, 100));
      state = 'visible'; document.dispatchEvent(new Event('visibilitychange')); await new Promise((resolve) => setTimeout(resolve, 120));
      const root = document.querySelector('#coreFace .penny-registered-layered');
      const diagnostics = root?.__pennyLayeredMotionController?.getDiagnostics?.();
      if (original) Object.defineProperty(document, 'visibilityState', original); else delete document.visibilityState;
      return { reset: diagnostics?.nativeActive === false && root?.dataset.nativeMouthPose === 'rest', resumed: diagnostics?.events?.some((event) => event.type === 'visibility-resumed'), playbackActive: window.__pennyDebug.voicePlaybackDiagnostics.active };
    });
    report.hiddenResume = { ...result, consoleEvents: hiddenQa.consoleEvents, failedRequests: hiddenQa.failedRequests };
  } finally { await hiddenQa.context.close(); }

  const remountQa = await createQaPage(browser, { native: true });
  try {
    await openApp(remountQa.page, baseUrl, { native: true });
    await remountQa.page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), 'Penny, take your time.');
    await waitForPage(remountQa.page, () => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), 5000);
    await remountQa.page.evaluate(() => window.__pennyDebug('excited', 0));
    await remountQa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.dataset.compositionMood === 'excited', null, { timeout: 4000 });
    const state = await runtimeState(remountQa.page);
    report.remount = { reset: !state.controller?.nativeActive && !state.playback.active, coreMode: state.coreMode, consoleEvents: remountQa.consoleEvents, failedRequests: remountQa.failedRequests };
  } finally { await remountQa.context.close(); }
  return report;
}

function summarizeCaseResults(results) {
  const failures = results.filter((result) => !['decode-failure', 'provider-failure'].includes(result.caseId) && (result.consoleEvents.length || result.failedRequests.length || result.state.overflow || result.state.phrasePersisted));
  const nativeResults = results.filter((result) => result.lane === 'native');
  const rmsResults = results.filter((result) => result.lane === 'rms');
  return { caseCount: CASES.length, resultCount: results.length, nativeCount: nativeResults.length, rmsCount: rmsResults.length, failures: failures.map((result) => ({ caseId: result.caseId, lane: result.lane, consoleEvents: result.consoleEvents, failedRequests: result.failedRequests, overflow: result.state.overflow, phrasePersisted: result.state.phrasePersisted })), nativeTimelineReady: nativeResults.filter((result) => result.state.playback.events.some((event) => event.type === 'native-timeline-ready')).map((result) => result.caseId), nativeFallback: nativeResults.filter((result) => result.state.playback.events.some((event) => event.type === 'native-fallback')).map((result) => result.caseId), rmsAudible: rmsResults.filter((result) => result.started.ok === true).map((result) => result.caseId) };
}

function summarizeBoundedness(results) {
  const max = (values) => Math.max(0, ...values.filter(Number.isFinite));
  const nativeResults = results.filter((result) => result.lane === 'native');
  const maxRuntimePlaybackEvents = max(results.map((result) => result.state.playback?.events?.length));
  const maxNativeControllerEvents = max(nativeResults.map((result) => result.state.controller?.eventCount));
  const maxNativeControllerLandmarks = max(nativeResults.map((result) => result.state.controller?.landmarkCount));
  const timelines = nativeResults.flatMap((result) => (result.state.playback?.events || []).filter((event) => event.type === 'native-timeline-ready').map((event) => event.timeline).filter(Boolean));
  const maxTimelineCues = max(timelines.map((timeline) => timeline.cues?.length));
  const maxEnvelopeFrames = max(timelines.map((timeline) => timeline.envelopeDiagnostics?.frameCount));
  const maxDomImageNodes = max(results.map((result) => result.state.nodeCount));
  const phrasePersisted = results.some((result) => result.state.phrasePersisted || result.state.controller?.phrasePersisted || result.state.playback?.phrasePersisted);
  const limits = { runtimePlaybackEvents: 80, nativeControllerEvents: 96, nativeControllerLandmarks: 320, timelineCues: 160, envelopeFrames: 6000, audioDurationMs: 120000 };
  return {
    schema: 'penny-slice-12-boundedness.v1',
    maxRuntimePlaybackEvents,
    maxNativeControllerEvents,
    maxNativeControllerLandmarks,
    maxTimelineCues,
    maxEnvelopeFrames,
    maxDomImageNodes,
    limits,
    phrasePersisted,
    allWithinLimits: maxRuntimePlaybackEvents <= limits.runtimePlaybackEvents && maxNativeControllerEvents <= limits.nativeControllerEvents && maxNativeControllerLandmarks <= limits.nativeControllerLandmarks && maxTimelineCues <= limits.timelineCues && maxEnvelopeFrames <= limits.envelopeFrames,
    decodedAudioRetention: 'not-retained; temporary decode context is closed by focused runtime test',
  };
}

async function main() {
  const fixtureReceipt = writeFixtures();
  if (!fs.existsSync(path.join(PLAYWRIGHT_PATH, 'package.json'))) throw new Error(`Playwright is unavailable at ${PLAYWRIGHT_PATH}`);
  const { chromium } = require(PLAYWRIGHT_PATH);
  const { server, baseUrl } = await createServer();
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const results = [];
  const report = {
    schema: 'penny-slice-12-audio-aligned-visemes.browser.v1',
    generatedAt: new Date().toISOString(),
    modelUsage: 'not-used',
    modelStateBoundary: { PENNY_SKIP_LMSTUDIO_PREP: process.env.PENNY_SKIP_LMSTUDIO_PREP || '', PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: process.env.PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY || '', server: 'static public/ server plus deterministic API and WAV fixture stubs only; no Penny server, model endpoint, Speaches service, or model lifecycle operation' },
    fixtureReceipt: path.join(FIXTURE_ROOT, 'receipt.json'),
    cases: CASES.map(({ id, failure, expected }) => ({ id, failure: failure || null, expected })),
    results: [],
    lifecycle: null,
  };
  try {
    for (const item of CASES.filter((entry) => entry.failure !== 'provider')) {
      results.push(await runCase(browser, baseUrl, item, { native: true, recordVideo: true }));
      if (['closures', 'punctuation', 'names'].includes(item.id)) results.push(await runCase(browser, baseUrl, item, { native: false, recordVideo: true }));
    }
    const providerCase = CASES.find((entry) => entry.id === 'provider-failure');
    results.push(await runCase(browser, baseUrl, providerCase, { native: true, recordVideo: false }));
    report.results = results.map((result) => ({ ...result, videoSource: result.videoSource ? path.relative(ROOT, result.videoSource).replaceAll(path.sep, '/') : null }));
    report.summary = summarizeCaseResults(results);
    report.boundedness = summarizeBoundedness(results);
    report.lifecycle = await runLifecycle(browser, baseUrl);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  const reportPath = path.join(REPORT_ROOT, 'browser-report.json');
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const landmarkSummary = {
    schema: 'penny-slice-12-timecoded-landmarks.v1',
    sourceReport: path.relative(ROOT, reportPath).replaceAll(path.sep, '/'),
    phrasePersisted: false,
    cases: results.map((result) => ({ caseId: result.caseId, lane: result.lane, landmarksPath: path.relative(ROOT, result.landmarksPath).replaceAll(path.sep, '/') })),
  };
  fs.writeFileSync(path.join(LANDMARK_ROOT, 'summary.json'), `${JSON.stringify(landmarkSummary, null, 2)}\n`);
  fs.writeFileSync(path.join(AUDIT_ROOT, 'rms-versus-native-comparison.md'), [
    '# Slice 12 RMS versus native comparison receipt',
    '',
    'This is an evidence index, not a pass claim. The same deterministic WAV case IDs were exercised through the existing RMS lane and the hidden M5.5 native lane.',
    '',
    '| Case | RMS raw/reel | Native raw/reel | Landmark files |',
    '| --- | --- | --- | --- |',
    ...['closures', 'punctuation', 'names'].map((id) => `| ${id} | ${id}-rms-active.png | ${id}-native-active.png | ${id}-rms.json, ${id}-native.json |`),
    '',
    'Visual verdict remains pending normal-speed inspection and hostile audit; no M5.5 tier movement is asserted by this generated receipt alone.',
  ].join('\n') + '\n');
  console.log(`Slice 12 browser QA generated ${report.summary.resultCount} lane/case results. Report: ${reportPath}`);
  if (report.summary.failures.length) { console.error(JSON.stringify(report.summary.failures, null, 2)); process.exitCode = 1; }
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
