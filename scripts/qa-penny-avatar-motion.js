/*
 * Browser-only proof for Animation Roadmap Slices 1-3.
 * Serves public/ with deterministic API stubs, never starts Penny's server,
 * and never performs model discovery or lifecycle operations.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const PLAYWRIGHT_PATH = path.join(ROOT, '.qa-pw', 'node_modules', 'playwright');
const DEFAULT_OUT = path.join(ROOT, 'output', 'agent-runs', '2026-07-31-penny-animation-slices-1-3', 'motion-browser');

function parseArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const OUTPUT_ROOT = path.resolve(parseArg('--out', DEFAULT_OUT));
const RAW_ROOT = path.join(OUTPUT_ROOT, 'raw');
const VIDEO_ROOT = path.join(OUTPUT_ROOT, 'video');
const REPORT_PATH = path.join(OUTPUT_ROOT, 'report.json');
const NATURAL_DURATION_MS = Math.max(10000, Math.min(20000, Number(parseArg('--duration-ms', '20000')) || 20000));

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function mimeType(filePath) {
  return ({
    '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  })[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function writeJson(res, value, status = 200) {
  const body = Buffer.from(`${JSON.stringify(value)}\n`);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function apiPayload(pathname) {
  const memory = { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-avatar-motion-qa' };
  if (pathname === '/api/penny/status') return { reachable: true, shadowEnabled: false, provider: 'local', lmStudio: { reachable: true, models: [], loadedModels: [], configuredChatModel: '', configuredToolModel: '' } };
  if (pathname === '/api/penny/memory') return { memory };
  if (pathname === '/api/penny/memory/inspector') return { inspector: null };
  if (pathname === '/api/penny/workspace-writes') return { pending: [], count: 0 };
  if (pathname === '/api/penny/provider/status') return { activeProvider: 'local', provider: 'local', cloudConfigured: false, local: { selected: true, reachable: true }, openai: { configured: false } };
  if (pathname === '/api/penny/web-settings') return { enabled: false, answerMode: 'model' };
  if (pathname === '/api/penny/voice/status') return { ok: true, reachable: false, ready: false, config: {} };
  return {};
}

async function createStaticQaServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/penny/')) return writeJson(res, apiPayload(url.pathname));
    let relative = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    try { relative = decodeURIComponent(relative); } catch { res.writeHead(400).end('Bad path'); return; }
    const filePath = path.resolve(PUBLIC_ROOT, relative);
    const prefix = `${path.resolve(PUBLIC_ROOT)}${path.sep}`;
    if (!filePath.startsWith(prefix)) { res.writeHead(403).end('Forbidden'); return; }
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) throw new Error('not file');
      res.writeHead(200, { 'Content-Type': mimeType(filePath), 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function closeServer(server) { if (server) await new Promise((resolve) => server.close(resolve)); }

function storageSnapshot() {
  return {
    memory: { memories: [], userName: '', voiceOn: false, brainMode: 'local', lmStudioThread: null, sessionId: 'penny-avatar-motion-qa' },
    messages: [{ id: 'motion-proof', role: 'assistant', content: 'Calm registered-layer proof is running without a model request.' }],
    mood: 'calm', lastAutoMood: 'calm', expressionOverrideMood: '', expressionDecision: null, turns: 0,
  };
}

async function createQaPage(browser, {
  viewport = { width: 1280, height: 860 }, reducedMotion = 'no-preference', colorScheme = 'dark', recordVideo = false, randomValue = null,
} = {}) {
  const context = await browser.newContext({
    viewport,
    reducedMotion,
    colorScheme,
    recordVideo: recordVideo ? { dir: VIDEO_ROOT, size: viewport } : undefined,
  });
  await context.addInitScript((snapshot) => window.localStorage.setItem('penny:v3', JSON.stringify(snapshot)), storageSnapshot());
  if (Number.isFinite(randomValue)) {
    await context.addInitScript((value) => { Math.random = () => value; }, randomValue);
  }
  const page = await context.newPage();
  const consoleEvents = [];
  const failedRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') consoleEvents.push({ type: message.type(), text: message.text() });
  });
  page.on('requestfailed', (request) => failedRequests.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' }));
  return { context, page, consoleEvents, failedRequests };
}

async function openApp(page, baseUrl, { layered = false, vesselFit = 'D' } = {}) {
  const params = new URLSearchParams({ debug: '1', vesselFit });
  if (layered) params.set('pennyLayeredMotion', '1');
  await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForFunction(() => !document.documentElement.classList.contains('expression-loading') && !!document.documentElement.dataset.expressionReady, null, { timeout: 5000 });
  await page.waitForSelector('#bootOverlay', { state: 'detached', timeout: 4500 });
}

async function waitForLayeredReady(page, expected = '1') {
  try {
    await page.waitForFunction((ready) => {
      const root = document.querySelector('#coreFace .penny-registered-layered');
      return root?.dataset.layeredReady === ready;
    }, expected, { timeout: 5000 });
  } catch (error) {
    const state = await runtimeState(page).catch(() => null);
    error.message = `${error.message}\nLayered runtime state: ${JSON.stringify(state)}`;
    error.stack = `${error.stack || error.message}\nLayered runtime state: ${JSON.stringify(state)}`;
    throw error;
  }
}

async function runtimeState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#coreFace .penny-display');
    const layered = document.querySelector('#coreFace .penny-registered-layered');
    const fallback = layered?.querySelector('.penny-layered-fallback');
    const mobile = document.querySelector('#mobileCoreFace .penny-display');
    const controller = layered?.__pennyLayeredMotionController;
    return {
      vesselFit: document.documentElement.dataset.vesselFit || '',
      expressionReady: document.documentElement.dataset.expressionReady || '',
      coreMode: root?.dataset.expressionRenderMode || '',
      coreSrc: root?.querySelector('.penny-art')?.getAttribute('src') || '',
      coreArtCount: root?.querySelectorAll('.penny-art').length || 0,
      coreLayered: !!layered,
      layeredReady: layered?.dataset.layeredReady || '',
      layeredState: layered?.dataset.layeredState || '',
      layeredFallbackReason: layered?.dataset.layeredFallbackReason || '',
      fallbackVisible: fallback ? Number(getComputedStyle(fallback).opacity) > 0.99 : false,
      layerNodeCount: layered?.querySelectorAll('img[data-motion-asset]').length || 0,
      layerSources: Array.from(layered?.querySelectorAll('img[data-motion-asset]') || []).map((img) => img.getAttribute('src') || ''),
      mobileMode: mobile?.dataset.expressionRenderMode || '',
      mobileLayered: !!document.querySelector('#mobileCoreFace .penny-registered-layered'),
      motion: controller?.getDiagnostics?.() || null,
      pageOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      pageOverflowY: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
    };
  });
}

async function recompositionReceipt(page) {
  return page.evaluate(async () => {
    const root = document.querySelector('#coreFace .penny-registered-layered');
    const fallback = root?.querySelector('.penny-layered-fallback');
    const layers = Array.from(root?.querySelectorAll('img[data-motion-asset]') || []);
    if (!fallback || layers.length !== 8) return { ok: false, reason: 'missing-layered-dom' };
    await Promise.all([...layers, fallback].map((img) => img.decode()));
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 1024;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (const image of layers) ctx.drawImage(image, 0, 0, 1024, 1024);
    const layered = ctx.getImageData(0, 0, 1024, 1024).data;
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.drawImage(fallback, 0, 0, 1024, 1024);
    const composite = ctx.getImageData(0, 0, 1024, 1024).data;
    let changedPixels = 0;
    let maxChannelDelta = 0;
    let totalChannelDelta = 0;
    for (let index = 0; index < layered.length; index += 4) {
      let changed = false;
      for (let channel = 0; channel < 4; channel += 1) {
        const delta = Math.abs(layered[index + channel] - composite[index + channel]);
        maxChannelDelta = Math.max(maxChannelDelta, delta);
        totalChannelDelta += delta;
        changed ||= delta !== 0;
      }
      if (changed) changedPixels += 1;
    }
    return {
      exact: changedPixels === 0,
      browserCompositorEquivalent: changedPixels <= 3500 && maxChannelDelta <= 2,
      changedPixels,
      maxChannelDelta,
      meanAbsoluteChannelDelta: Number((totalChannelDelta / layered.length).toFixed(6)),
      layerCount: layers.length,
    };
  });
}

async function captureCoreDelta(page, cdp) {
  const bounds = await page.locator('.core').boundingBox();
  if (!bounds) throw new Error('Could not resolve core bounds for frame delta');
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, scale: 1 }, captureBeyondViewport: false });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const previous = window.__pennyMotionQaPreviousFrame;
    let changedPixels = 0; let deltaSum = 0; let maxChannelDelta = 0;
    if (previous?.length === data.length) {
      for (let index = 0; index < data.length; index += 4) {
        let changed = false;
        for (let channel = 0; channel < 4; channel += 1) {
          const delta = Math.abs(data[index + channel] - previous[index + channel]);
          deltaSum += delta; maxChannelDelta = Math.max(maxChannelDelta, delta); changed ||= delta !== 0;
        }
        if (changed) changedPixels += 1;
      }
    }
    window.__pennyMotionQaPreviousFrame = new Uint8ClampedArray(data);
    return { width: image.width, height: image.height, changedPixels, meanAbsoluteChannelDelta: Number((deltaSum / data.length).toFixed(4)), maxChannelDelta };
  }, shot.data);
}

async function captureCore(page, outputPath) {
  const bounds = await page.locator('.core').boundingBox();
  if (!bounds) throw new Error('Could not resolve core bounds for capture');
  await page.screenshot({
    path: outputPath,
    clip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
  });
}

function checkFactory(report) {
  return (name, pass, details = null) => report.checks.push({ name, pass: pass === true, details });
}

async function verifyIntentionalLayerFailure(browser, baseUrl, kind, capturePath = '') {
  const qa = await createQaPage(browser);
  const target = kind === 'corrupt'
    ? '**/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/controls/eyes_open.png'
    : '**/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/layers/01_back_hair_mass.png';
  await qa.page.route(target, (route) => {
    if (kind === 'corrupt') return route.fulfill({ status: 200, contentType: 'image/png', body: 'not-a-png' });
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'intentional motion asset failure' });
  });
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.dataset.layeredState === 'fallback', null, { timeout: 5000 });
    const state = await runtimeState(qa.page);
    if (capturePath) await captureCore(qa.page, capturePath);
    return state;
  } finally { await qa.context.close(); }
}

async function verifyVisibilityResume(page) {
  return page.evaluate(async () => {
    const root = document.querySelector('#coreFace .penny-registered-layered');
    const controller = root?.__pennyLayeredMotionController;
    if (!root || !controller) return { ok: false, reason: 'controller-unavailable' };
    const original = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 60));
      state = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 160));
      const diagnostics = controller.getDiagnostics();
      return {
        ok: diagnostics.events.some((event) => event.type === 'visibility-hidden')
          && diagnostics.events.some((event) => event.type === 'visibility-resumed')
          && diagnostics.running
          && root.querySelector('[data-motion-slot="eyes"]')?.getAttribute('src')?.endsWith('/eyes_open.png'),
        diagnostics,
      };
    } finally {
      if (original) Object.defineProperty(document, 'visibilityState', original);
      else delete document.visibilityState;
    }
  });
}

async function verifyBlinkPhaseMoodInterrupt(browser, baseUrl, phase, occurrence = 1, targetMood = 'happy') {
  const qa = await createQaPage(browser, { randomValue: 0 });
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    if (phase !== 'open') {
      await qa.page.waitForFunction(({ expectedPhase, expectedOccurrence }) => {
        const root = document.querySelector('#coreFace .penny-registered-layered');
        const controller = root?.__pennyLayeredMotionController;
        const events = controller?.getDiagnostics?.().events || [];
        const seen = events.filter((event) => event.type === 'blink-state' && event.state === expectedPhase).length;
        const eye = root?.querySelector('[data-motion-slot="eyes"]')?.getAttribute('src') || '';
        return seen >= expectedOccurrence && eye.endsWith(`/eyes_${expectedPhase}.png`);
      }, { expectedPhase: phase, expectedOccurrence: occurrence }, { timeout: 5500 });
    }
    await qa.page.evaluate((mood) => { window.__pennyDebug(mood, 0); }, targetMood);
    await qa.page.waitForFunction((mood) => {
      const root = document.querySelector('#coreFace .penny-display');
      const art = root?.querySelector('.penny-art');
      return root?.dataset.expressionRenderMode === 'registered-composite'
        && !document.querySelector('#coreFace .penny-registered-layered')
        && art?.getAttribute('src')?.endsWith(`/composites/${mood}.png`)
        && root.querySelectorAll('.penny-art').length === 1;
    }, targetMood, { timeout: 3500 });
    return { phase, occurrence, targetMood, state: await runtimeState(qa.page) };
  } finally { await qa.context.close(); }
}

async function main() {
  ensureDir(OUTPUT_ROOT); ensureDir(RAW_ROOT); ensureDir(VIDEO_ROOT);
  if (!fs.existsSync(path.join(PLAYWRIGHT_PATH, 'package.json'))) throw new Error(`Playwright 1.60.0 is unavailable at ${PLAYWRIGHT_PATH}`);
  const { chromium } = require(PLAYWRIGHT_PATH);
  const { server, baseUrl } = await createStaticQaServer();
  const browser = await chromium.launch({ headless: true });
  const report = {
    schema: 'penny-avatar-motion-slices-1-3.browser.v1', generatedAt: new Date().toISOString(), baseUrl,
    modelUsage: 'not-used',
    modelStateBoundary: {
      PENNY_SKIP_LMSTUDIO_PREP: process.env.PENNY_SKIP_LMSTUDIO_PREP || '',
      PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: process.env.PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY || '',
      server: 'static public/ server plus deterministic API stubs only; no Penny server, model endpoint, or model lifecycle operation',
    },
    checks: [], artifacts: {}, normalConsoleEvents: [], normalFailedRequests: [], frameDeltas: [],
  };
  const check = checkFactory(report);
  let naturalQa = null;
  let scenarioQa = null;
  let video = null;
  try {
    const defaultQa = await createQaPage(browser);
    await openApp(defaultQa.page, baseUrl, { layered: false });
    const defaultState = await runtimeState(defaultQa.page);
    check('feature flag is default-off and keeps desktop calm on registered composite', !defaultState.coreLayered && defaultState.coreMode === 'registered-composite', defaultState);
    await defaultQa.context.close();

    naturalQa = await createQaPage(browser, { recordVideo: true });
    video = naturalQa.page.video();
    await openApp(naturalQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(naturalQa.page);
    const initialState = await runtimeState(naturalQa.page);
    const recomposition = await recompositionReceipt(naturalQa.page);
    report.initialState = initialState;
    report.recomposition = recomposition;
    check('desktop Vessel D opt-in activates exactly one registered layered calm stack', initialState.coreLayered && initialState.coreMode === 'registered-layered' && initialState.layerNodeCount === 8 && !initialState.mobileLayered, initialState);
    check('registered layers visually recompose to the v1.4 calm fallback within browser premultiplied-alpha rounding', recomposition.browserCompositorEquivalent, recomposition);

    await captureCore(naturalQa.page, path.join(RAW_ROOT, 'layered-calm-initial.png'));
    const cdp = await naturalQa.context.newCDPSession(naturalQa.page);
    const started = Date.now();
    let nextDeltaAt = started;
    let hairCapture = false; let torsoCapture = false; let halfCapture = false; let closedCapture = false;
    while (Date.now() - started < NATURAL_DURATION_MS) {
      const elapsed = Date.now() - started;
      const state = await runtimeState(naturalQa.page);
      if (!hairCapture && elapsed >= 950) {
        await captureCore(naturalQa.page, path.join(RAW_ROOT, 'natural-rear-hair-follow-through.png'));
        hairCapture = true;
      }
      if (!torsoCapture && elapsed >= 1950) {
        await captureCore(naturalQa.page, path.join(RAW_ROOT, 'natural-torso-breath-extent.png'));
        torsoCapture = true;
      }
      if (!halfCapture && state.motion?.events?.some((event) => event.type === 'blink-state' && event.state === 'half')) {
        await captureCore(naturalQa.page, path.join(RAW_ROOT, 'natural-blink-half.png'));
        halfCapture = true;
      }
      if (!closedCapture && state.motion?.events?.some((event) => event.type === 'blink-state' && event.state === 'closed')) {
        await captureCore(naturalQa.page, path.join(RAW_ROOT, 'natural-blink-closed.png'));
        closedCapture = true;
      }
      if (Date.now() >= nextDeltaAt) {
        report.frameDeltas.push({ atMs: elapsed, ...(await captureCoreDelta(naturalQa.page, cdp)) });
        nextDeltaAt += 1000;
      }
      await naturalQa.page.waitForTimeout(20);
    }
    await cdp.detach();
    const naturalState = await runtimeState(naturalQa.page);
    report.naturalState = naturalState;
    report.naturalDurationMs = Date.now() - started;
    const samples = naturalState.motion?.samples || [];
    const events = naturalState.motion?.events || [];
    const torsoValues = samples.map((sample) => sample.torsoY);
    const hairXValues = samples.map((sample) => sample.hairX);
    const hairYValues = samples.map((sample) => sample.hairY);
    const min = (values) => Math.min(...values);
    const max = (values) => Math.max(...values);
    const uniqueSources = [...new Set(naturalState.layerSources)];
    report.motionEnvelope = {
      sampleCount: samples.length,
      torsoY: { min: min(torsoValues), max: max(torsoValues) },
      hairX: { min: min(hairXValues), max: max(hairXValues) },
      hairY: { min: min(hairYValues), max: max(hairYValues) },
      nodeCount: naturalState.layerNodeCount,
      sourceCount: uniqueSources.length,
      events,
    };
    check('natural-speed capture covers 10-20 seconds with stable layer-node count', report.naturalDurationMs >= 10000 && report.naturalDurationMs <= 21000 && naturalState.layerNodeCount === 8, { durationMs: report.naturalDurationMs, nodeCount: naturalState.layerNodeCount });
    check('torso and rear hair stay inside the approved transform envelope', min(torsoValues) >= -2.001 && max(torsoValues) <= 2.001 && min(hairXValues) >= -2.001 && max(hairXValues) <= 2.001 && min(hairYValues) >= -1.001 && max(hairYValues) <= 1.001, report.motionEnvelope);
    check('calm blink sequence and sparse gaze occur without adding layer nodes', events.some((event) => event.type === 'blink-start') && events.some((event) => event.type === 'blink-complete') && events.some((event) => event.type === 'gaze-state' && event.state !== 'center') && naturalState.layerNodeCount === 8, report.motionEnvelope);
    check('layered natural run has no viewport overflow', !naturalState.pageOverflowX && !naturalState.pageOverflowY, naturalState);
    check('normal layered run has no console warnings/errors or failed requests', naturalQa.consoleEvents.length === 0 && naturalQa.failedRequests.length === 0, { console: naturalQa.consoleEvents, failedRequests: naturalQa.failedRequests });

    report.normalConsoleEvents = naturalQa.consoleEvents;
    report.normalFailedRequests = naturalQa.failedRequests;
    await naturalQa.context.close();
    const naturalVideoSource = await video.path();
    const naturalVideoTarget = path.join(VIDEO_ROOT, `penny-layered-calm-natural-${Math.round(NATURAL_DURATION_MS / 1000)}s-${Date.now()}.webm`);
    if (naturalVideoSource && fs.existsSync(naturalVideoSource)) fs.renameSync(naturalVideoSource, naturalVideoTarget);
    if (fs.existsSync(naturalVideoTarget)) report.artifacts.naturalSpeedVideo = naturalVideoTarget;
    naturalQa = null;
    video = null;

    scenarioQa = await createQaPage(browser);
    await openApp(scenarioQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(scenarioQa.page);
    await scenarioQa.page.evaluate(() => { window.__pennyDebug('happy', 0); });
    await scenarioQa.page.waitForFunction(() => document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode === 'registered-composite', null, { timeout: 3500 });
    const happyState = await runtimeState(scenarioQa.page);
    check('non-calm mood remains on the existing registered composite path', !happyState.coreLayered && happyState.coreMode === 'registered-composite' && !happyState.mobileLayered, happyState);
    await scenarioQa.page.evaluate(() => { document.documentElement.dataset.vesselFit = 'B'; window.__pennyDebug('calm', 0); });
    await scenarioQa.page.waitForFunction(() => document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode === 'registered-composite', null, { timeout: 3500 });
    const vesselBState = await runtimeState(scenarioQa.page);
    check('feature flag cannot activate the layered path outside Vessel D', !vesselBState.coreLayered && vesselBState.vesselFit === 'B', vesselBState);
    await scenarioQa.page.evaluate(() => { document.documentElement.dataset.vesselFit = 'D'; window.__pennyDebug('calm', 0); });
    await waitForLayeredReady(scenarioQa.page);
    const visibilityResume = await verifyVisibilityResume(scenarioQa.page);
    report.visibilityResume = visibilityResume;
    check('visibility hide/resume restarts the calm controller at open eyes without a stuck phase', visibilityResume.ok, visibilityResume);
    await scenarioQa.context.close();
    scenarioQa = null;

    const blinkInterrupts = [
      await verifyBlinkPhaseMoodInterrupt(browser, baseUrl, 'open', 1, 'happy'),
      await verifyBlinkPhaseMoodInterrupt(browser, baseUrl, 'half', 1, 'happy'),
      await verifyBlinkPhaseMoodInterrupt(browser, baseUrl, 'closed', 1, 'flirty'),
      await verifyBlinkPhaseMoodInterrupt(browser, baseUrl, 'half', 2, 'happy'),
    ];
    report.blinkPhaseMoodInterrupts = blinkInterrupts;
    check('mood changes during open, closing-half, closed, and reopening-half states atomically return to one static composite', blinkInterrupts.every((entry) => (
      !entry.state.coreLayered
      && entry.state.coreMode === 'registered-composite'
      && entry.state.coreArtCount === 1
      && entry.state.coreSrc.endsWith(`/composites/${entry.targetMood}.png`)
    )), blinkInterrupts);

    const reducedQa = await createQaPage(browser, { reducedMotion: 'reduce' });
    await openApp(reducedQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(reducedQa.page);
    await reducedQa.page.waitForTimeout(450);
    const reducedState = await runtimeState(reducedQa.page);
    check('reduced motion preserves the layered calm still without autonomous transforms', reducedState.layeredState === 'reduced-static' && reducedState.motion?.running === false && reducedState.motion?.samples?.length === 0, reducedState);
    await captureCore(reducedQa.page, path.join(RAW_ROOT, 'reduced-motion-layered-calm.png'));
    await reducedQa.context.close();

    const mobileQa = await createQaPage(browser, { viewport: { width: 420, height: 780 } });
    await openApp(mobileQa.page, baseUrl, { layered: true });
    const mobileState = await runtimeState(mobileQa.page);
    check('mobile remains static even when the desktop feature flag is present', !mobileState.coreLayered && !mobileState.mobileLayered && mobileState.mobileMode === 'registered-composite', mobileState);
    await mobileQa.context.close();

    const delayedQa = await createQaPage(browser);
    await delayedQa.page.route('**/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/controls/eyes_open.png', async (route) => { await new Promise((resolve) => setTimeout(resolve, 3500)); await route.continue(); });
    await openApp(delayedQa.page, baseUrl, { layered: true });
    const delayedLoading = await runtimeState(delayedQa.page);
    await waitForLayeredReady(delayedQa.page);
    const delayedReady = await runtimeState(delayedQa.page);
    check('delayed layer keeps the known static composite visible until the complete stack is ready', delayedLoading.layeredReady === '0' && delayedLoading.fallbackVisible && delayedReady.layeredReady === '1', { loading: delayedLoading, ready: delayedReady });
    await delayedQa.context.close();

    const missingFrame = path.join(RAW_ROOT, 'fallback-missing-layer.png');
    const corruptFrame = path.join(RAW_ROOT, 'fallback-corrupt-layer.png');
    const missingState = await verifyIntentionalLayerFailure(browser, baseUrl, 'missing', missingFrame);
    const corruptState = await verifyIntentionalLayerFailure(browser, baseUrl, 'corrupt', corruptFrame);
    report.intentionalFailures = { missingState, corruptState };
    check('missing layer fails closed to the v1.4 calm composite fallback', missingState.layeredState === 'fallback' && missingState.fallbackVisible && missingState.layeredReady === '0', missingState);
    check('corrupt layer fails closed to the v1.4 calm composite fallback', corruptState.layeredState === 'fallback' && corruptState.fallbackVisible && corruptState.layeredReady === '0', corruptState);

    for (const colorScheme of ['dark', 'light']) {
      const qa = await createQaPage(browser, { colorScheme });
      await openApp(qa.page, baseUrl, { layered: true });
      await waitForLayeredReady(qa.page);
      const state = await runtimeState(qa.page);
      const target = path.join(RAW_ROOT, `layered-calm-${colorScheme}-context.png`);
      await captureCore(qa.page, target);
      report.artifacts[`layered${colorScheme[0].toUpperCase()}${colorScheme.slice(1)}`] = target;
      check(`${colorScheme} color-scheme context keeps the registered layered renderer safe`, state.coreLayered && !state.pageOverflowX && !state.pageOverflowY, state);
      await qa.context.close();
    }
  } finally {
    if (naturalQa) {
      report.normalConsoleEvents = naturalQa.consoleEvents;
      report.normalFailedRequests = naturalQa.failedRequests;
      await naturalQa.context.close();
    }
    if (scenarioQa) await scenarioQa.context.close();
    if (video) {
      try {
        const source = await video.path();
        const target = path.join(VIDEO_ROOT, `penny-layered-calm-natural-${Math.round(NATURAL_DURATION_MS / 1000)}s-${Date.now()}.webm`);
        if (source && fs.existsSync(source)) fs.renameSync(source, target);
        if (fs.existsSync(target)) report.artifacts.naturalSpeedVideo = target;
      } catch (error) { report.videoError = error.message; }
    }
    await browser.close();
    await closeServer(server);
  }
  report.artifacts.report = REPORT_PATH;
  report.artifacts.initial = path.join(RAW_ROOT, 'layered-calm-initial.png');
  report.artifacts.hair = path.join(RAW_ROOT, 'natural-rear-hair-follow-through.png');
  report.artifacts.torso = path.join(RAW_ROOT, 'natural-torso-breath-extent.png');
  report.artifacts.reduced = path.join(RAW_ROOT, 'reduced-motion-layered-calm.png');
  report.artifacts.missingLayerFallback = path.join(RAW_ROOT, 'fallback-missing-layer.png');
  report.artifacts.corruptLayerFallback = path.join(RAW_ROOT, 'fallback-corrupt-layer.png');
  report.pass = report.checks.every((entry) => entry.pass);
  report.checkSummary = { passed: report.checks.filter((entry) => entry.pass).length, failed: report.checks.filter((entry) => !entry.pass).length };
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  if (!report.pass) throw new Error(`Motion browser QA failed (${report.checkSummary.failed}/${report.checks.length} checks). See ${REPORT_PATH}`);
  console.log(`Penny avatar motion browser QA passed (${report.checkSummary.passed}/${report.checks.length} checks). Report: ${REPORT_PATH}`);
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
