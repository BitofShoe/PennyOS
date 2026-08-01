/*
 * Slice 13 browser proof. Static public/ server plus one deterministic WAV/API
 * fixture only. It never starts Penny's server or operates a provider/model.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const PLAYWRIGHT_PATH = path.join(ROOT, '.qa-pw', 'node_modules', 'playwright');
function parseArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const OUT = path.resolve(parseArg('--out', path.join(ROOT, 'output', 'agent-runs', '2026-08-01-penny-animation-dependency-free-slices-8-14', 'slice-13', 'evidence')));
const FIXTURE_ROOT = path.join(OUT, 'fixtures');
const RAW_ROOT = path.join(OUT, 'raw');
const VIDEO_ROOT = path.join(OUT, 'video');
const REPORT_ROOT = path.join(OUT, 'reports');
const LANDMARK_ROOT = path.join(OUT, 'landmarks');
const AUDIT_ROOT = path.join(OUT, 'audits');
for (const dir of [FIXTURE_ROOT, RAW_ROOT, VIDEO_ROOT, REPORT_ROOT, LANDMARK_ROOT, AUDIT_ROOT]) fs.mkdirSync(dir, { recursive: true });

const MOODS = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
const FIXTURE = { id: 'dialogue', text: 'Penny, stay with me. Wow!', segments: [[120, 0], [220, 0.32], [100, 0], [170, 0.42], [110, 0]], expected: ['silence', 'voiced', 'silence', 'voiced', 'silence'] };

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
    for (let index = 0; index < count; index += 1) { wav.writeInt16LE(Math.round(Math.sin(phase) * amplitude * 32767), offset); offset += 2; phase += (2 * Math.PI * frequency) / sampleRate; }
  }
  return wav;
}

function writeFixture() {
  const wav = createWav(FIXTURE.segments);
  const file = path.join(FIXTURE_ROOT, `${FIXTURE.id}.wav`);
  fs.writeFileSync(file, wav);
  const receipt = { schema: 'penny-slice-13-fixed-dialogue-wav.v1', sampleRate: 16000, phraseUsedOnlyForTransientFixtureRequest: true, cases: [{ id: FIXTURE.id, file: `fixtures/${FIXTURE.id}.wav`, sha256: crypto.createHash('sha256').update(wav).digest('hex'), bytes: wav.length, durationMs: FIXTURE.segments.reduce((sum, [duration]) => sum + duration, 0), expected: FIXTURE.expected }] };
  fs.writeFileSync(path.join(FIXTURE_ROOT, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  return file;
}

function mimeType(filePath) { return ({ '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav' })[path.extname(filePath).toLowerCase()] || 'application/octet-stream'; }
function writeJson(res, value, status = 200) { const body = Buffer.from(`${JSON.stringify(value)}\n`); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' }); res.end(body); }
function writeBinary(res, body, contentType = 'application/octet-stream') { res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-store' }); res.end(body); }
function readBody(req) { return new Promise((resolve) => { const chunks = []; req.on('data', (chunk) => chunks.push(chunk)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); }); }

async function createServer(wavPath) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/penny/voice/speech' && req.method === 'POST') { await readBody(req); return writeBinary(res, fs.readFileSync(wavPath), 'audio/wav'); }
    if (url.pathname.startsWith('/api/penny/')) {
      const memory = { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-slice-13-qa' };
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
    const filePath = path.resolve(PUBLIC_ROOT, relative); const prefix = `${path.resolve(PUBLIC_ROOT)}${path.sep}`;
    if (!filePath.startsWith(prefix)) return res.writeHead(403).end('Forbidden');
    try { const stat = fs.statSync(filePath); if (!stat.isFile()) throw new Error('not file'); res.writeHead(200, { 'Content-Type': mimeType(filePath), 'Content-Length': stat.size, 'Cache-Control': 'no-store' }); fs.createReadStream(filePath).pipe(res); } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

function storageSnapshot() { return { memory: { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-slice-13-qa' }, messages: [{ id: 'slice-13', role: 'assistant', content: 'Deterministic personality fixture.' }], mood: 'calm', lastAutoMood: 'calm', expressionOverrideMood: '', expressionDecision: null, turns: 0 }; }

async function createContext(chromium, { reducedMotion = 'no-preference', recordVideo = false } = {}) {
  const context = await chromium.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion, colorScheme: 'dark', recordVideo: recordVideo ? { dir: VIDEO_ROOT, size: { width: 1280, height: 860 } } : undefined });
  await context.addInitScript((snapshot) => localStorage.setItem('penny:v3', JSON.stringify(snapshot)), storageSnapshot());
  await context.addInitScript(() => localStorage.setItem('penny:avatar-motion-mode', 'full'));
  const page = await context.newPage(); const consoleEvents = []; const failedRequests = [];
  page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') consoleEvents.push({ type: message.type(), text: message.text() }); });
  page.on('requestfailed', (request) => failedRequests.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' }));
  return { context, page, consoleEvents, failedRequests, video: page.video() };
}

async function openApp(page, baseUrl, { personality = true } = {}) {
  const params = new URLSearchParams({ debug: '1', vesselFit: 'D', pennyLayeredMotion: '1' });
  if (personality) params.set('pennyPersonalityMotion', '1');
  await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForFunction(() => !document.documentElement.classList.contains('expression-loading') && !!document.documentElement.dataset.expressionReady, null, { timeout: 7000 });
  await page.waitForSelector('#bootOverlay', { state: 'detached', timeout: 4500 });
  await page.waitForFunction((enabled) => { const root = document.querySelector('#coreFace .penny-registered-layered'); return root?.dataset.layeredReady === '1' && (!enabled || (root.dataset.personalityReady === '1' && root.dataset.personalityState !== 'fallback')); }, personality, { timeout: 10000 });
}

async function state(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#coreFace .penny-registered-layered'); const controller = root?.__pennyLayeredMotionController; const diagnostics = controller?.getDiagnostics?.() || null; const playback = window.__pennyDebug.voicePlaybackDiagnostics;
    const serial = { root: root?.dataset || {}, diagnostics, playback };
    return { mood: root?.dataset.compositionMood || '', personalityState: root?.dataset.personalityState || '', personalityReady: root?.dataset.personalityReady || '', compositionMode: root?.dataset.compositionMode || '', nodeCount: root?.querySelectorAll('img').length || 0, diagnostics, playback, phrasePersisted: JSON.stringify(serial).includes('Penny'), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.documentElement.scrollHeight > document.documentElement.clientHeight + 1 };
  });
}

async function capture(page, name) { const file = path.join(RAW_ROOT, name); await page.locator('.core').screenshot({ path: file, animations: 'disabled' }); return file; }
async function waitNative(page) { await page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'native-timeline-ready'), null, { timeout: 5000 }); }
async function play(page) { return page.evaluate((text) => window.__pennyDebug.playVoiceFixture(text), FIXTURE.text); }
async function finishVideo(run) { await run.context.close(); return run.video ? await run.video.path() : null; }

async function runDialogue(chromium, baseUrl) {
  const run = await createContext(chromium, { recordVideo: true }); const landmarks = {};
  try {
    await openApp(run.page, baseUrl, { personality: true });
    for (const mood of MOODS) {
      await run.page.evaluate((value) => window.__pennyDebug(value, 0), mood);
      await run.page.waitForFunction((value) => document.querySelector('#coreFace .penny-registered-layered')?.dataset.compositionMood === value && document.querySelector('#coreFace .penny-registered-layered')?.dataset.personalityReady === '1', mood, { timeout: 5000 });
      await play(run.page); await waitNative(run.page); await run.page.waitForTimeout(420);
      await capture(run.page, `${mood}-personality-active.png`);
      const active = await state(run.page);
      landmarks[mood] = { policy: active.diagnostics?.policy || null, events: active.diagnostics?.events || [], samples: (active.diagnostics?.samples || []).map((sample) => ({ atMs: sample.atMs, accent: sample.accent, wink: sample.wink, glance: sample.glance, speechBeatCount: sample.speechBeatCount })) };
      await run.page.waitForTimeout(1000); await capture(run.page, `${mood}-personality-rest.png`);
    }
    return { kind: 'dialogue', landmarks, final: await state(run.page), consoleEvents: run.consoleEvents, failedRequests: run.failedRequests, videoSource: await finishVideo(run) };
  } catch (error) { await run.context.close(); throw error; }
}

async function runTransitions(chromium, baseUrl) {
  const run = await createContext(chromium, { recordVideo: true });
  try {
    await openApp(run.page, baseUrl, { personality: true });
    await play(run.page); await waitNative(run.page); await run.page.waitForTimeout(260);
    await run.page.evaluate(() => window.__pennyDebug('thinking', 1));
    await run.page.waitForTimeout(260);
    await run.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
    const stopped = await state(run.page);
    await play(run.page); await waitNative(run.page); const replay = await run.page.evaluate(() => window.__pennyDebug.replayVoiceFixture());
    await run.page.waitForTimeout(180);
    await run.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    const hidden = await state(run.page);
    await run.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
    await run.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
    const final = await state(run.page);
    return { stopped, replay, hidden, final, consoleEvents: run.consoleEvents, failedRequests: run.failedRequests, videoSource: await finishVideo(run) };
  } catch (error) { await run.context.close(); throw error; }
}

async function runSettings(chromium, baseUrl) {
  const full = await createContext(chromium); const result = { consoleEvents: [], failedRequests: [] };
  try {
    await openApp(full.page, baseUrl, { personality: true });
    result.full = await state(full.page); await capture(full.page, 'settings-full.png');
    await full.page.evaluate(() => window.__pennyDebug.setAvatarMotionMode('subtle')); await full.page.waitForTimeout(420); result.subtle = await state(full.page); await capture(full.page, 'settings-subtle.png');
    await full.page.evaluate(() => window.__pennyDebug.setAvatarMotionMode('off')); await full.page.waitForTimeout(420); result.off = await state(full.page); await capture(full.page, 'settings-off.png');
    result.consoleEvents.push(...full.consoleEvents); result.failedRequests.push(...full.failedRequests);
  } finally { await full.context.close(); }
  const reducedRun = await createContext(chromium, { reducedMotion: 'reduce' });
  try { await openApp(reducedRun.page, baseUrl, { personality: true }); result.reduced = await state(reducedRun.page); await capture(reducedRun.page, 'settings-reduced-motion.png'); result.consoleEvents.push(...reducedRun.consoleEvents); result.failedRequests.push(...reducedRun.failedRequests); } finally { await reducedRun.context.close(); }
  return result;
}

async function runCadence(chromium, baseUrl) {
  const run = await createContext(chromium, { recordVideo: true });
  const result = { cases: [], consoleEvents: [], failedRequests: [] };
  try {
    await openApp(run.page, baseUrl, { personality: true });
    const waits = [
      { mood: 'happy', event: 'accent-start', capture: 'cadence-happy-accent.png' },
      { mood: 'thinking', event: 'glance-start', capture: 'cadence-thinking-glance.png' },
      { mood: 'flirty', event: 'wink-start', capture: 'cadence-flirty-wink.png' },
    ];
    for (const item of waits) {
      await run.page.evaluate((value) => window.__pennyDebug(value, 0), item.mood);
      await run.page.waitForFunction((value) => document.querySelector('#coreFace .penny-registered-layered')?.dataset.compositionMood === value && document.querySelector('#coreFace .penny-registered-layered')?.dataset.personalityReady === '1', item.mood, { timeout: 5000 });
      await run.page.waitForFunction((expected) => document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController?.getDiagnostics?.().events?.some((event) => event.type === expected), item.event, { timeout: 9000 });
      const frame = await capture(run.page, item.capture); const current = await state(run.page);
      result.cases.push({ mood: item.mood, expectedEvent: item.event, observed: current.diagnostics?.events?.some((event) => event.type === item.event) === true, frame, diagnostics: current.diagnostics });
    }
    result.consoleEvents.push(...run.consoleEvents); result.failedRequests.push(...run.failedRequests); result.final = await state(run.page); result.videoSource = await finishVideo(run); return result;
  } catch (error) { await run.context.close(); throw error; }
}

async function runStaticComparison(chromium, baseUrl) {
  const run = await createContext(chromium, { recordVideo: true }); const captures = {};
  try {
    await openApp(run.page, baseUrl, { personality: false });
    for (const mood of MOODS) { await run.page.evaluate((value) => window.__pennyDebug(value, 0), mood); await run.page.waitForTimeout(160); captures[mood] = await capture(run.page, `${mood}-static-v1.4.png`); }
    return { captures, final: await state(run.page), consoleEvents: run.consoleEvents, failedRequests: run.failedRequests, videoSource: await finishVideo(run) };
  } catch (error) { await run.context.close(); throw error; }
}

function writeReports(report, results) {
  const failures = [];
  for (const value of results) { if ((value.consoleEvents || []).length || (value.failedRequests || []).length || value.final?.overflow || value.final?.phrasePersisted) failures.push({ kind: value.kind || 'settings', consoleEvents: value.consoleEvents || [], failedRequests: value.failedRequests || [], overflow: value.final?.overflow || false, phrasePersisted: value.final?.phrasePersisted || false }); }
  report.summary = { moodCount: MOODS.length, dialogueMoodCount: Object.keys(report.dialogue.landmarks).length, failures, allMoodsCaptured: Object.keys(report.dialogue.landmarks).length === MOODS.length, cadenceEventsObserved: report.cadence.cases.every((item) => item.observed), phrasePersisted: failures.some((failure) => failure.phrasePersisted) };
  const moodReceipts = Object.values(report.dialogue.landmarks);
  const maxPersonalityEvents = Math.max(0, ...moodReceipts.map((receipt) => receipt.events?.length || 0));
  const maxPersonalitySamples = Math.max(0, ...moodReceipts.map((receipt) => receipt.samples?.length || 0));
  report.boundedness = { schema: 'penny-slice-13-boundedness.v1', maxPersonalityEvents, maxPersonalitySamples, maxDomImageNodes: report.dialogue.final.nodeCount, declaredEventLimit: 128, declaredSampleLimit: 320, phrasePersisted: report.summary.phrasePersisted, allWithinLimits: maxPersonalityEvents <= 128 && maxPersonalitySamples <= 320 };
  fs.writeFileSync(path.join(REPORT_ROOT, 'browser-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(REPORT_ROOT, 'settings-report.json'), `${JSON.stringify(report.settings, null, 2)}\n`);
  fs.writeFileSync(path.join(REPORT_ROOT, 'cadence-report.json'), `${JSON.stringify(report.cadence, null, 2)}\n`);
  fs.writeFileSync(path.join(REPORT_ROOT, 'static-comparison.json'), `${JSON.stringify(report.staticComparison, null, 2)}\n`);
  fs.writeFileSync(path.join(REPORT_ROOT, 'lifecycle-report.json'), `${JSON.stringify(report.transitions, null, 2)}\n`);
  fs.writeFileSync(path.join(REPORT_ROOT, 'policy-receipt.json'), `${JSON.stringify({ schema: 'penny-slice-13-policy-receipt.v1', moods: MOODS, source: 'manifest-and-normalized-controller', noNewArt: true }, null, 2)}\n`);
  for (const [mood, landmarks] of Object.entries(report.dialogue.landmarks)) fs.writeFileSync(path.join(LANDMARK_ROOT, `${mood}.json`), `${JSON.stringify({ mood, lane: 'personality', ...landmarks, phrasePersisted: false }, null, 2)}\n`);
  fs.writeFileSync(path.join(LANDMARK_ROOT, 'summary.json'), `${JSON.stringify({ schema: 'penny-slice-13-personality-landmarks.v1', moods: MOODS.map((mood) => ({ mood, path: `landmarks/${mood}.json` })), phrasePersisted: false }, null, 2)}\n`);
  fs.writeFileSync(path.join(AUDIT_ROOT, 'repetition-twitch-audit.md'), '# Slice 13 repetition/twitch audit\n\nPending normal-speed inspection. This generated receipt records the current bounded event/sample limits; it is not a visual pass claim.\n');
}

async function main() {
  const wavPath = writeFixture();
  if (!fs.existsSync(path.join(PLAYWRIGHT_PATH, 'package.json'))) throw new Error(`Playwright is unavailable at ${PLAYWRIGHT_PATH}`);
  const { chromium } = require(PLAYWRIGHT_PATH); const { server, baseUrl } = await createServer(wavPath); const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const report = { schema: 'penny-slice-13-personality-motion.browser.v1', generatedAt: new Date().toISOString(), modelUsage: 'not-used', modelStateBoundary: { PENNY_SKIP_LMSTUDIO_PREP: process.env.PENNY_SKIP_LMSTUDIO_PREP || '', PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: process.env.PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY || '', server: 'static public/ server plus one deterministic WAV/API fixture only; no Penny server, model endpoint, provider, or lifecycle operation' }, fixtureReceipt: path.join(FIXTURE_ROOT, 'receipt.json') };
  try { report.dialogue = await runDialogue(browser, baseUrl); report.transitions = await runTransitions(browser, baseUrl); report.settings = await runSettings(browser, baseUrl); report.cadence = await runCadence(browser, baseUrl); report.staticComparison = await runStaticComparison(browser, baseUrl); } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
  writeReports(report, [report.dialogue, report.transitions, report.settings, report.cadence, report.staticComparison]);
  console.log(`Slice 13 browser QA generated ${report.summary.moodCount} mood captures and lifecycle/settings/static comparison evidence. Report: ${path.join(REPORT_ROOT, 'browser-report.json')}`);
  if (report.summary.failures.length || !report.summary.allMoodsCaptured || !report.summary.cadenceEventsObserved) process.exitCode = 1;
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
