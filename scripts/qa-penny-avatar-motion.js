/*
 * Browser-only proof for Animation Roadmap Slices 1-7.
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
const DEFAULT_OUT = path.join(ROOT, 'output', 'agent-runs', '2026-08-01-2026-08-01-penny-animation-slices-4-6', 'motion-browser');

function parseArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const OUTPUT_ROOT = path.resolve(parseArg('--out', DEFAULT_OUT));
const RAW_ROOT = path.join(OUTPUT_ROOT, 'raw');
const VIDEO_ROOT = path.join(OUTPUT_ROOT, 'video');
const REPORT_PATH = path.join(OUTPUT_ROOT, 'report.json');
const NATURAL_DURATION_MS = Math.max(10000, Math.min(20000, Number(parseArg('--duration-ms', '20000')) || 20000));
const LONG_PROFILE_DURATION_MS = (() => {
  const raw = parseArg('--long-profile-duration-ms');
  if (!raw) return 0;
  const duration = Number(raw);
  if (!Number.isFinite(duration) || duration < 600000 || duration > 900000) {
    throw new Error('--long-profile-duration-ms must be between 600000 and 900000 milliseconds.');
  }
  return Math.round(duration);
})();
const PUBLIC_MOODS = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];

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

function writeBinary(res, body, contentType = 'application/octet-stream', status = 200) {
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function createSyntheticVoiceWav() {
  const sampleRate = 16000;
  const segments = [
    [180, 0], [260, 0.18], [280, 0.62], [180, 0],
  ];
  const sampleCount = segments.reduce((total, [durationMs]) => total + Math.round(sampleRate * durationMs / 1000), 0);
  const wav = Buffer.alloc(44 + sampleCount * 2);
  wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(36 + sampleCount * 2, 4); wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii'); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii'); wav.writeUInt32LE(sampleCount * 2, 40);
  let offset = 44;
  let phase = 0;
  for (const [durationMs, amplitude] of segments) {
    const count = Math.round(sampleRate * durationMs / 1000);
    for (let index = 0; index < count; index += 1) {
      const sample = Math.round(Math.sin(phase) * amplitude * 32767);
      wav.writeInt16LE(sample, offset); offset += 2; phase += (2 * Math.PI * 220) / sampleRate;
    }
  }
  return wav;
}

const SYNTHETIC_VOICE_WAV = createSyntheticVoiceWav();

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
    if (url.pathname === '/api/penny/voice/speech' && req.method === 'POST') return writeBinary(res, SYNTHETIC_VOICE_WAV, 'audio/wav');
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

function isExpectedMotionRequestCancellation(request) {
  return request.failure()?.errorText === 'net::ERR_ABORTED'
    && /penny-2d25d-motion-gate-a1\.1-v1\/controls\/eyes_(?:open|half|closed)\.png$/.test(request.url());
}

async function createQaPage(browser, {
  viewport = { width: 1280, height: 860 }, reducedMotion = 'no-preference', colorScheme = 'dark', recordVideo = false, randomValue = null, motionMode = 'full', disableWebAudio = false,
} = {}) {
  const context = await browser.newContext({
    viewport,
    reducedMotion,
    colorScheme,
    recordVideo: recordVideo ? { dir: VIDEO_ROOT, size: viewport } : undefined,
  });
  await context.addInitScript((snapshot) => window.localStorage.setItem('penny:v3', JSON.stringify(snapshot)), storageSnapshot());
  await context.addInitScript((mode) => window.localStorage.setItem('penny:avatar-motion-mode', mode), motionMode);
  if (disableWebAudio) {
    await context.addInitScript(() => {
      Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
      Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined });
    });
  }
  if (Number.isFinite(randomValue)) {
    await context.addInitScript((value) => { Math.random = () => value; }, randomValue);
  }
  const page = await context.newPage();
  const consoleEvents = [];
  const failedRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') consoleEvents.push({ type: message.type(), text: message.text() });
  });
  page.on('requestfailed', (request) => {
    if (!isExpectedMotionRequestCancellation(request)) failedRequests.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' });
  });
  return { context, page, consoleEvents, failedRequests };
}

async function openApp(page, baseUrl, { layered = false, fullStack = false, vesselFit = 'D' } = {}) {
  const params = new URLSearchParams({ debug: '1', vesselFit });
  if (!fullStack) {
    for (const feature of ['pennyLayeredMotion', 'pennyAllMoodComposition', 'pennyAllMoodIdle', 'pennyAllMoodMouth', 'pennyAudioAlignedVisemes', 'pennyPersonalityMotion']) params.set(feature, '0');
    if (layered) params.set('pennyLayeredMotion', '1');
  }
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
      avatarMotionMode: document.documentElement.dataset.avatarMotionMode || '',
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
    const restLayers = layers.filter((image) => !image.dataset.motionSlot?.startsWith('mouth-'));
    if (!fallback || layers.length !== 10 || restLayers.length !== 8) return { ok: false, reason: 'missing-layered-dom' };
    await Promise.all([...layers, fallback].map((img) => img.decode()));
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 1024;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (const image of restLayers) ctx.drawImage(image, 0, 0, 1024, 1024);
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
      layerCount: restLayers.length,
      latentControlNodeCount: layers.length - restLayers.length,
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

async function runLongMotionProfile(page, durationMs) {
  const sampleIntervalMs = 5000;
  await page.evaluate(() => {
    const prior = window.__pennyLongMotionProfile;
    prior?.stop?.();
    const samples = [];
    let active = true;
    let previous = performance.now();
    const tick = (now) => {
      const delta = now - previous;
      previous = now;
      if (delta > 0 && delta < 1000) samples.push(delta);
      if (active) requestAnimationFrame(tick);
    };
    window.__pennyLongMotionProfile = {
      samples,
      stop() { active = false; },
    };
    requestAnimationFrame(tick);
  });

  const started = Date.now();
  const samples = [];
  while (Date.now() - started < durationMs) {
    const sample = await page.evaluate((atMs) => {
      const root = document.querySelector('#coreFace .penny-registered-layered');
      const controller = root?.__pennyLayeredMotionController;
      const images = Array.from(root?.querySelectorAll('img[data-motion-asset]') || []);
      const heapUsedBytes = Number.isFinite(performance.memory?.usedJSHeapSize)
        ? performance.memory.usedJSHeapSize
        : null;
      return {
        atMs,
        layeredState: root?.dataset.layeredState || '',
        controllerRunning: controller?.getDiagnostics?.().running === true,
        nodeCount: images.length,
        sourceCount: new Set(images.map((image) => image.getAttribute('src') || '')).size,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        overflowY: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
        heapUsedBytes,
      };
    }, Date.now() - started);
    samples.push(sample);
    const remaining = durationMs - (Date.now() - started);
    if (remaining > 0) await page.waitForTimeout(Math.min(sampleIntervalMs, remaining));
  }

  const frameDistribution = await page.evaluate(() => {
    const profile = window.__pennyLongMotionProfile;
    profile?.stop?.();
    const values = [...(profile?.samples || [])].sort((left, right) => left - right);
    const percentile = (ratio) => values.length ? values[Math.min(values.length - 1, Math.floor((values.length - 1) * ratio))] : null;
    const sum = values.reduce((total, value) => total + value, 0);
    return {
      frameCount: values.length,
      meanMs: values.length ? Number((sum / values.length).toFixed(3)) : null,
      minMs: values.length ? Number(values[0].toFixed(3)) : null,
      p50Ms: values.length ? Number(percentile(0.5).toFixed(3)) : null,
      p95Ms: values.length ? Number(percentile(0.95).toFixed(3)) : null,
      p99Ms: values.length ? Number(percentile(0.99).toFixed(3)) : null,
      maxMs: values.length ? Number(values[values.length - 1].toFixed(3)) : null,
      over50Ms: values.filter((value) => value > 50).length,
    };
  });
  const heapSamples = samples.map((sample) => sample.heapUsedBytes).filter((value) => Number.isFinite(value));
  const heap = heapSamples.length
    ? {
      available: true,
      startBytes: heapSamples[0],
      endBytes: heapSamples[heapSamples.length - 1],
      maxBytes: Math.max(...heapSamples),
      endGrowthBytes: heapSamples[heapSamples.length - 1] - heapSamples[0],
      peakGrowthBytes: Math.max(...heapSamples) - heapSamples[0],
    }
    : { available: false };
  return {
    durationMs: Date.now() - started,
    sampleIntervalMs,
    samples,
    frameDistribution,
    heap,
    nodeStable: samples.every((sample) => sample.nodeCount === 10 && sample.sourceCount === 10),
    rendererStable: samples.every((sample) => sample.layeredState === 'running' && sample.controllerRunning),
    noOverflow: samples.every((sample) => !sample.overflowX && !sample.overflowY),
    heapBounded: heap.available && heap.endGrowthBytes <= 64 * 1024 * 1024 && heap.peakGrowthBytes <= 96 * 1024 * 1024,
  };
}

async function runLongDefaultOnProfile(browser, baseUrl, durationMs) {
  const qa = await createQaPage(browser);
  try {
    await openApp(qa.page, baseUrl, { fullStack: true });
    await qa.page.waitForFunction(() => {
      const root = document.querySelector('#coreFace .penny-registered-layered');
      return root?.dataset.layeredReady === '1' && root.dataset.personalityReady === '1' && root.dataset.personalityState !== 'fallback';
    }, null, { timeout: 10000 });
    await qa.page.evaluate(() => {
      const prior = window.__pennyLongDefaultOnProfile;
      prior?.stop?.();
      const samples = [];
      let active = true;
      let previous = performance.now();
      const tick = (now) => {
        const delta = now - previous;
        previous = now;
        if (delta > 0 && delta < 1000) samples.push(delta);
        if (active) requestAnimationFrame(tick);
      };
      window.__pennyLongDefaultOnProfile = { samples, stop() { active = false; } };
      requestAnimationFrame(tick);
    });
    const started = Date.now();
    const samples = [];
    let previousMood = '';
    while (Date.now() - started < durationMs) {
      const elapsed = Date.now() - started;
      const mood = PUBLIC_MOODS[Math.floor(elapsed / 30000) % PUBLIC_MOODS.length];
      if (mood !== previousMood) {
        await qa.page.evaluate((next) => window.__pennyDebug(next, 0), mood);
        previousMood = mood;
      }
      samples.push(await qa.page.evaluate((atMs) => {
        const root = document.querySelector('#coreFace .penny-registered-layered');
        const controller = root?.__pennyLayeredMotionController;
        const diagnostics = controller?.getDiagnostics?.() || null;
        const images = Array.from(root?.querySelectorAll('img') || []);
        const heapUsedBytes = Number.isFinite(performance.memory?.usedJSHeapSize) ? performance.memory.usedJSHeapSize : null;
        return {
          atMs,
          mood: root?.dataset.compositionMood || '',
          layeredReady: root?.dataset.layeredReady || '',
          personalityState: root?.dataset.personalityState || '',
          controllerRunning: diagnostics?.running === true,
          nodeCount: images.length,
          sourceCount: new Set(images.map((image) => image.getAttribute('src') || '')).size,
          eventCount: diagnostics?.eventCount || 0,
          sampleCount: diagnostics?.sampleCount || 0,
          baseEventCount: diagnostics?.baseDiagnostics?.eventCount || 0,
          baseLandmarkCount: diagnostics?.baseDiagnostics?.landmarkCount || 0,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          overflowY: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
          heapUsedBytes,
        };
      }, elapsed));
      const remaining = durationMs - (Date.now() - started);
      if (remaining > 0) await qa.page.waitForTimeout(Math.min(5000, remaining));
    }
    const frameDistribution = await qa.page.evaluate(() => {
      const profile = window.__pennyLongDefaultOnProfile;
      profile?.stop?.();
      const values = [...(profile?.samples || [])].sort((left, right) => left - right);
      const percentile = (ratio) => values.length ? values[Math.min(values.length - 1, Math.floor((values.length - 1) * ratio))] : null;
      const sum = values.reduce((total, value) => total + value, 0);
      return {
        frameCount: values.length,
        meanMs: values.length ? Number((sum / values.length).toFixed(3)) : null,
        minMs: values.length ? Number(values[0].toFixed(3)) : null,
        p50Ms: values.length ? Number(percentile(0.5).toFixed(3)) : null,
        p95Ms: values.length ? Number(percentile(0.95).toFixed(3)) : null,
        p99Ms: values.length ? Number(percentile(0.99).toFixed(3)) : null,
        maxMs: values.length ? Number(values[values.length - 1].toFixed(3)) : null,
        over50Ms: values.filter((value) => value > 50).length,
      };
    });
    const heapSamples = samples.map((sample) => sample.heapUsedBytes).filter((value) => Number.isFinite(value));
    const heap = heapSamples.length
      ? { available: true, startBytes: heapSamples[0], endBytes: heapSamples[heapSamples.length - 1], maxBytes: Math.max(...heapSamples), endGrowthBytes: heapSamples[heapSamples.length - 1] - heapSamples[0], peakGrowthBytes: Math.max(...heapSamples) - heapSamples[0] }
      : { available: false };
    const first = samples[0];
    const nodeStability = Object.fromEntries(PUBLIC_MOODS.map((mood) => {
      const moodSamples = samples.filter((sample) => sample.mood === mood);
      return [mood, { nodeCounts: [...new Set(moodSamples.map((sample) => sample.nodeCount))], sourceCounts: [...new Set(moodSamples.map((sample) => sample.sourceCount))] }];
    }));
    const nodeStable = PUBLIC_MOODS.every((mood) => nodeStability[mood].nodeCounts.length === 1 && nodeStability[mood].sourceCounts.length === 1);
    return {
      path: 'fresh no-query Full desktop default',
      durationMs: Date.now() - started,
      sampleIntervalMs: 5000,
      moodCount: new Set(samples.map((sample) => sample.mood)).size,
      moods: [...new Set(samples.map((sample) => sample.mood))],
      samples,
      frameDistribution,
      heap,
      nodeStable: Boolean(first) && nodeStable,
      nodeStability,
      rendererStable: samples.every((sample) => sample.layeredReady === '1' && sample.personalityState === 'running' && sample.controllerRunning),
      diagnosticsBounded: samples.every((sample) => sample.eventCount <= 128 && sample.sampleCount <= 320 && sample.baseEventCount <= 128 && sample.baseLandmarkCount <= 320),
      noOverflow: samples.every((sample) => !sample.overflowX && !sample.overflowY),
      heapBounded: !heap.available || (heap.endGrowthBytes <= 64 * 1024 * 1024 && heap.peakGrowthBytes <= 96 * 1024 * 1024),
      consoleEvents: qa.consoleEvents,
      failedRequests: qa.failedRequests,
    };
  } finally {
    await qa.context.close();
  }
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
    const started = Date.now();
    await openApp(qa.page, baseUrl, { layered: true });
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.dataset.layeredState === 'fallback', null, { timeout: 5000 });
    const state = await runtimeState(qa.page);
    if (capturePath) await captureCore(qa.page, capturePath);
    return { ...state, fallbackMs: Date.now() - started };
  } finally { await qa.context.close(); }
}

async function verifyViewportResizeAndZoom(browser, baseUrl) {
  const qa = await createQaPage(browser);
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    await qa.page.setViewportSize({ width: 1280, height: 720 });
    await qa.page.waitForTimeout(150);
    const resized = await runtimeState(qa.page);
    const cdp = await qa.context.newCDPSession(qa.page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.25 });
    await qa.page.waitForTimeout(150);
    const zoomed = await runtimeState(qa.page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await cdp.detach();
    return { resized, zoomed, consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function verifyVoiceProviderFailure(browser, baseUrl) {
  const qa = await createQaPage(browser);
  await qa.page.route('**/api/penny/voice/speech', (route) => route.fulfill({
    status: 502,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'intentional voice fixture failure' }),
  }));
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    const started = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForTimeout(150);
    return {
      started,
      state: await runtimeState(qa.page),
      playback: await qa.page.evaluate(() => window.__pennyDebug.voicePlaybackDiagnostics),
      consoleEvents: qa.consoleEvents,
      failedRequests: qa.failedRequests,
    };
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

async function verifySyntheticVoiceMouth(browser, baseUrl) {
  const qa = await createQaPage(browser);
  const paths = {
    small: path.join(RAW_ROOT, 'voice-mouth-small.png'),
    wide: path.join(RAW_ROOT, 'voice-mouth-wide.png'),
    rest: path.join(RAW_ROOT, 'voice-mouth-rest.png'),
  };
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    const started = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController?.getDiagnostics?.().mouth?.state === 'small', null, { timeout: 4000 });
    await captureCore(qa.page, paths.small);
    await qa.page.evaluate(() => window.__pennyDebug('flirty', 0));
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode === 'registered-composite' && !document.querySelector('#coreFace .penny-registered-layered'), null, { timeout: 3500 });
    const flirtyDuringSmall = await runtimeState(qa.page);
    await qa.page.evaluate(() => { window.__pennyDebug.stopVoiceFixture(); window.__pennyDebug('calm', 0); });
    await waitForLayeredReady(qa.page);

    const wideRun = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController?.getDiagnostics?.().mouth?.state === 'wide', null, { timeout: 4000 });
    await captureCore(qa.page, paths.wide);
    await qa.page.evaluate(() => window.__pennyDebug('flirty', 0));
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode === 'registered-composite' && !document.querySelector('#coreFace .penny-registered-layered'), null, { timeout: 3500 });
    const flirtyDuringWide = await runtimeState(qa.page);
    await qa.page.evaluate(() => { window.__pennyDebug.stopVoiceFixture(); window.__pennyDebug('calm', 0); });
    await waitForLayeredReady(qa.page);

    const completedRun = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'ended'), null, { timeout: 5000 });
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController?.getDiagnostics?.().mouth?.state === 'rest', null, { timeout: 2000 });
    await captureCore(qa.page, paths.rest);
    const replayed = await qa.page.evaluate(() => window.__pennyDebug.replayVoiceFixture());
    await qa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'energy'), null, { timeout: 4000 });
    await qa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
    await qa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'stop'), null, { timeout: 2000 });
    const state = await runtimeState(qa.page);
    return { started, wideRun, completedRun, replayed, flirtyDuringSmall, flirtyDuringWide, state, playback: await qa.page.evaluate(() => window.__pennyDebug.voicePlaybackDiagnostics), paths, consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function verifyOrderedMoodPairs(browser, baseUrl) {
  const qa = await createQaPage(browser);
  const moods = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
  const pairs = [];
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    for (const from of moods) {
      await qa.page.evaluate((mood) => window.__pennyDebug(mood, 0), from);
      await qa.page.waitForFunction((mood) => {
        const root = document.querySelector('#coreFace .penny-display');
        return mood === 'calm'
          ? root?.dataset.expressionRenderMode === 'registered-layered'
          : root?.dataset.expressionRenderMode === 'registered-composite' && root?.querySelector('.penny-art')?.getAttribute('src')?.endsWith(`/composites/${mood}.png`);
      }, from, { timeout: 3500 });
      for (const to of moods) {
        await qa.page.evaluate((mood) => window.__pennyDebug(mood, 0), to);
        await qa.page.waitForFunction((mood) => {
          const root = document.querySelector('#coreFace .penny-display');
          return mood === 'calm'
            ? root?.dataset.expressionRenderMode === 'registered-layered' && !!document.querySelector('#coreFace .penny-registered-layered')
            : root?.dataset.expressionRenderMode === 'registered-composite'
              && !document.querySelector('#coreFace .penny-registered-layered')
              && root?.querySelectorAll('.penny-art').length === 1
              && root?.querySelector('.penny-art')?.getAttribute('src')?.endsWith(`/composites/${mood}.png`);
        }, to, { timeout: 3500 });
        const state = await runtimeState(qa.page);
        pairs.push({ from, to, coreMode: state.coreMode, coreLayered: state.coreLayered, coreArtCount: state.coreArtCount, coreSrc: state.coreSrc });
      }
    }
    return { pairs, consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function verifyMotionModeToggleDuringPlayback(browser, baseUrl) {
  const qa = await createQaPage(browser);
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    const started = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForFunction(() => document.querySelector('#coreFace .penny-registered-layered')?.__pennyLayeredMotionController?.getDiagnostics?.().mouth?.state === 'small', null, { timeout: 4000 });
    await qa.page.evaluate(() => window.__pennyDebug.setAvatarMotionMode('off'));
    await qa.page.waitForFunction(() => document.documentElement.dataset.avatarMotionMode === 'off' && !document.querySelector('#coreFace .penny-registered-layered') && document.querySelector('#coreFace .penny-display')?.dataset.expressionRenderMode === 'registered-composite', null, { timeout: 3500 });
    const offState = await runtimeState(qa.page);
    await qa.page.evaluate(() => window.__pennyDebug.stopVoiceFixture());
    await qa.page.evaluate(() => window.__pennyDebug.setAvatarMotionMode('subtle'));
    await qa.page.waitForFunction(() => document.documentElement.dataset.avatarMotionMode === 'subtle' && !!document.querySelector('#coreFace .penny-registered-layered'), null, { timeout: 3500 });
    const subtleState = await runtimeState(qa.page);
    await qa.page.evaluate(() => window.__pennyDebug.setAvatarMotionMode('full'));
    await qa.page.waitForFunction(() => document.documentElement.dataset.avatarMotionMode === 'full' && !!document.querySelector('#coreFace .penny-registered-layered'), null, { timeout: 3500 });
    const fullState = await runtimeState(qa.page);
    return { started, offState, subtleState, fullState, playback: await qa.page.evaluate(() => window.__pennyDebug.voicePlaybackDiagnostics), consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function verifyWebAudioUnavailable(browser, baseUrl) {
  const qa = await createQaPage(browser, { disableWebAudio: true });
  try {
    await openApp(qa.page, baseUrl, { layered: true });
    await waitForLayeredReady(qa.page);
    const started = await qa.page.evaluate(() => window.__pennyDebug.playVoiceFixture());
    await qa.page.waitForFunction(() => window.__pennyDebug.voicePlaybackDiagnostics.events.some((event) => event.type === 'unavailable'), null, { timeout: 4000 });
    return { started, state: await runtimeState(qa.page), playback: await qa.page.evaluate(() => window.__pennyDebug.voicePlaybackDiagnostics), consoleEvents: qa.consoleEvents, failedRequests: qa.failedRequests };
  } finally { await qa.context.close(); }
}

async function main() {
  ensureDir(OUTPUT_ROOT); ensureDir(RAW_ROOT); ensureDir(VIDEO_ROOT);
  if (!fs.existsSync(path.join(PLAYWRIGHT_PATH, 'package.json'))) throw new Error(`Playwright 1.60.0 is unavailable at ${PLAYWRIGHT_PATH}`);
  const { chromium } = require(PLAYWRIGHT_PATH);
  const { server, baseUrl } = await createStaticQaServer();
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const report = {
    schema: 'penny-avatar-motion-slices-1-7.browser.v1', generatedAt: new Date().toISOString(), baseUrl,
    modelUsage: 'not-used',
    modelStateBoundary: {
      PENNY_SKIP_LMSTUDIO_PREP: process.env.PENNY_SKIP_LMSTUDIO_PREP || '',
      PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: process.env.PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY || '',
      server: 'static public/ server plus deterministic API and WAV fixture stubs only; no Penny server, model endpoint, Speaches service, or model lifecycle operation',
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
    check('explicit animation opt-outs keep the base desktop registered composite calm', !defaultState.coreLayered && defaultState.coreMode === 'registered-composite', defaultState);
    await defaultQa.context.close();

    naturalQa = await createQaPage(browser, { recordVideo: true });
    video = naturalQa.page.video();
    await openApp(naturalQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(naturalQa.page);
    const initialState = await runtimeState(naturalQa.page);
    const recomposition = await recompositionReceipt(naturalQa.page);
    report.initialState = initialState;
    report.recomposition = recomposition;
    report.decodePreloadMs = initialState.motion?.events?.find((event) => event.type === 'assets-ready')?.atMs ?? null;
    check('desktop Vessel D opt-in activates exactly one registered layered calm stack with latent mouth controls', initialState.coreLayered && initialState.coreMode === 'registered-layered' && initialState.layerNodeCount === 10 && initialState.motion?.mouth?.state === 'rest' && !initialState.mobileLayered, initialState);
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
    check('natural-speed capture covers 10-20 seconds with stable layer-node count', report.naturalDurationMs >= 10000 && report.naturalDurationMs <= 21000 && naturalState.layerNodeCount === 10, { durationMs: report.naturalDurationMs, nodeCount: naturalState.layerNodeCount });
    check('torso and rear hair stay inside the approved transform envelope', min(torsoValues) >= -2.001 && max(torsoValues) <= 2.001 && min(hairXValues) >= -2.001 && max(hairXValues) <= 2.001 && min(hairYValues) >= -1.001 && max(hairYValues) <= 1.001, report.motionEnvelope);
    check('calm blink sequence and sparse gaze occur without adding layer nodes', events.some((event) => event.type === 'blink-start') && events.some((event) => event.type === 'blink-complete') && events.some((event) => event.type === 'gaze-state' && event.state !== 'center') && naturalState.layerNodeCount === 10, report.motionEnvelope);
    check('layered natural run has no viewport overflow', !naturalState.pageOverflowX && !naturalState.pageOverflowY, naturalState);
    if (LONG_PROFILE_DURATION_MS) {
      const longRunProfile = await runLongDefaultOnProfile(browser, baseUrl, LONG_PROFILE_DURATION_MS);
      report.longRunProfile = longRunProfile;
      check('10-15 minute unflagged Full profile keeps rAF active, all moods, nodes and sources stable, diagnostics and heap bounded, and layout clear', longRunProfile.durationMs >= LONG_PROFILE_DURATION_MS
        && longRunProfile.moodCount === 8
        && longRunProfile.frameDistribution.frameCount >= Math.floor(LONG_PROFILE_DURATION_MS / 1000) * 10
        && longRunProfile.nodeStable
        && longRunProfile.rendererStable
        && longRunProfile.diagnosticsBounded
        && longRunProfile.noOverflow
        && longRunProfile.heapBounded
        && longRunProfile.consoleEvents.length === 0
        && longRunProfile.failedRequests.length === 0, longRunProfile);
    }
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
    const moodMatrix = [];
    for (const mood of ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed']) {
      await scenarioQa.page.evaluate((nextMood) => window.__pennyDebug(nextMood, 0), mood);
      await scenarioQa.page.waitForFunction((nextMood) => {
        const root = document.querySelector('#coreFace .penny-display');
        const shouldLayer = nextMood === 'calm';
        return shouldLayer
          ? root?.dataset.expressionRenderMode === 'registered-layered' && !!document.querySelector('#coreFace .penny-registered-layered')
          : root?.dataset.expressionRenderMode === 'registered-composite'
            && !document.querySelector('#coreFace .penny-registered-layered')
            && root?.querySelector('.penny-art')?.getAttribute('src')?.endsWith(`/composites/${nextMood}.png`);
      }, mood, { timeout: 3500 });
      moodMatrix.push({ mood, state: await runtimeState(scenarioQa.page) });
    }
    report.moodPolicyMatrix = moodMatrix;
    check('all eight public moods obey the explicit calm-only face-control policy', moodMatrix.every(({ mood, state }) => (
      mood === 'calm'
        ? state.coreLayered && state.layerNodeCount === 10 && state.motion?.mouth?.state === 'rest'
        : !state.coreLayered && state.coreMode === 'registered-composite' && state.coreSrc.endsWith(`/composites/${mood}.png`)
    )), moodMatrix);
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

    const viewportResizeAndZoom = await verifyViewportResizeAndZoom(browser, baseUrl);
    report.viewportResizeAndZoom = viewportResizeAndZoom;
    check('resize and browser zoom retain the bounded layered renderer without overflow or failed requests', [viewportResizeAndZoom.resized, viewportResizeAndZoom.zoomed].every((state) => state.coreLayered
      && state.layeredState === 'running'
      && state.layerNodeCount === 10
      && !state.pageOverflowX
      && !state.pageOverflowY)
      && viewportResizeAndZoom.consoleEvents.length === 0
      && viewportResizeAndZoom.failedRequests.length === 0, viewportResizeAndZoom);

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

    const orderedMoodPairs = await verifyOrderedMoodPairs(browser, baseUrl);
    report.orderedMoodPairs = orderedMoodPairs;
    check('all 64 ordered public mood transitions preserve the explicit policy and one static target composite', orderedMoodPairs.pairs.length === 64
      && orderedMoodPairs.pairs.every((pair) => pair.to === 'calm'
        ? pair.coreLayered && pair.coreMode === 'registered-layered'
        : !pair.coreLayered && pair.coreMode === 'registered-composite' && pair.coreArtCount === 1 && pair.coreSrc.endsWith(`/composites/${pair.to}.png`))
      && orderedMoodPairs.consoleEvents.length === 0
      && orderedMoodPairs.failedRequests.length === 0, orderedMoodPairs);

    const voiceMouth = await verifySyntheticVoiceMouth(browser, baseUrl);
    report.voiceMouth = voiceMouth;
    check('synthetic completed Audio playback drives debounced small and wide mouth states, then resets on end and stop', voiceMouth.started?.ok === true
      && voiceMouth.wideRun?.ok === true
      && voiceMouth.completedRun?.ok === true
      && voiceMouth.replayed?.ok === true
      && voiceMouth.playback.events.some((event) => event.type === 'energy' && event.energy >= 0.08)
      && voiceMouth.playback.events.some((event) => event.type === 'ended')
      && voiceMouth.playback.events.some((event) => event.type === 'stop')
      && !voiceMouth.flirtyDuringSmall.coreLayered
      && voiceMouth.flirtyDuringSmall.coreSrc.endsWith('/composites/flirty.png')
      && !voiceMouth.flirtyDuringWide.coreLayered
      && voiceMouth.flirtyDuringWide.coreSrc.endsWith('/composites/flirty.png')
      && voiceMouth.state.motion?.mouth?.state === 'rest'
      && voiceMouth.consoleEvents.length === 0
      && voiceMouth.failedRequests.length === 0, voiceMouth);
    const unavailableVoice = await verifyWebAudioUnavailable(browser, baseUrl);
    report.unavailableVoice = unavailableVoice;
    check('unavailable Web Audio preserves completed voice playback while the mouth remains at rest', unavailableVoice.started?.ok === true
      && unavailableVoice.playback.events.some((event) => event.type === 'unavailable')
      && unavailableVoice.state.motion?.mouth?.state === 'rest'
      && unavailableVoice.consoleEvents.length === 0
      && unavailableVoice.failedRequests.length === 0, unavailableVoice);
    const voiceProviderFailure = await verifyVoiceProviderFailure(browser, baseUrl);
    report.voiceProviderFailure = voiceProviderFailure;
    check('voice provider failure preserves the calm rest mouth without leaving active motion state', voiceProviderFailure.started?.ok === false
      && voiceProviderFailure.state.motion?.mouth?.state === 'rest'
      && !voiceProviderFailure.playback.active
      && !voiceProviderFailure.playback.meterActive, voiceProviderFailure);

    const reducedQa = await createQaPage(browser, { reducedMotion: 'reduce' });
    await openApp(reducedQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(reducedQa.page);
    await reducedQa.page.waitForTimeout(450);
    const reducedState = await runtimeState(reducedQa.page);
    check('reduced motion preserves the layered calm still without autonomous transforms or mouth states', reducedState.layeredState === 'reduced-static' && reducedState.motion?.running === false && reducedState.motion?.samples?.length === 0 && reducedState.motion?.mouth?.state === 'rest', reducedState);
    await captureCore(reducedQa.page, path.join(RAW_ROOT, 'reduced-motion-layered-calm.png'));
    await reducedQa.context.close();

    const subtleQa = await createQaPage(browser, { motionMode: 'subtle', randomValue: 0 });
    await openApp(subtleQa.page, baseUrl, { layered: true });
    await waitForLayeredReady(subtleQa.page);
    await subtleQa.page.waitForTimeout(4500);
    const subtleState = await runtimeState(subtleQa.page);
    report.subtleMotion = subtleState;
    const subtleSamples = subtleState.motion?.samples || [];
    check('subtle setting persists calm-only layered rendering with half envelope and no autonomous gaze', subtleState.avatarMotionMode === 'subtle'
      && subtleState.coreLayered
      && subtleState.motion?.mouth?.mode === 'subtle'
      && subtleSamples.length > 0
      && subtleSamples.every((sample) => Math.abs(sample.torsoY) <= 1.001 && Math.abs(sample.hairX) <= 1.001 && Math.abs(sample.hairY) <= 0.501)
      && !(subtleState.motion?.events || []).some((event) => event.type === 'gaze-state' && event.state !== 'center'), subtleState);
    await subtleQa.context.close();

    const offQa = await createQaPage(browser, { motionMode: 'off' });
    await openApp(offQa.page, baseUrl, { layered: true });
    const offState = await runtimeState(offQa.page);
    await offQa.page.reload({ waitUntil: 'domcontentloaded' });
    await offQa.page.waitForFunction(() => !document.documentElement.classList.contains('expression-loading') && !!document.documentElement.dataset.expressionReady, null, { timeout: 5000 });
    const offReloadState = await runtimeState(offQa.page);
    report.offMotion = { initial: offState, reload: offReloadState };
    check('off setting survives reload and restores the approved static composite even with the feature flag', offState.avatarMotionMode === 'off'
      && !offState.coreLayered
      && offState.coreMode === 'registered-composite'
      && offReloadState.avatarMotionMode === 'off'
      && !offReloadState.coreLayered
      && offReloadState.coreMode === 'registered-composite', report.offMotion);
    await offQa.context.close();

    const toggleDuringPlayback = await verifyMotionModeToggleDuringPlayback(browser, baseUrl);
    report.toggleDuringPlayback = toggleDuringPlayback;
    check('repeated off, subtle, and full toggles during playback remain atomic and leave no active mouth state', toggleDuringPlayback.started?.ok === true
      && toggleDuringPlayback.offState.avatarMotionMode === 'off'
      && !toggleDuringPlayback.offState.coreLayered
      && toggleDuringPlayback.subtleState.avatarMotionMode === 'subtle'
      && toggleDuringPlayback.subtleState.coreLayered
      && toggleDuringPlayback.fullState.avatarMotionMode === 'full'
      && toggleDuringPlayback.fullState.coreLayered
      && toggleDuringPlayback.fullState.motion?.mouth?.state === 'rest'
      && toggleDuringPlayback.playback.events.some((event) => event.type === 'stop')
      && toggleDuringPlayback.consoleEvents.length === 0
      && toggleDuringPlayback.failedRequests.length === 0, toggleDuringPlayback);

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
    check('missing layer fails closed to the v1.4 calm composite fallback within the five-second startup budget', missingState.layeredState === 'fallback' && missingState.fallbackVisible && missingState.layeredReady === '0' && missingState.fallbackMs <= 5000, missingState);
    check('corrupt layer fails closed to the v1.4 calm composite fallback within the five-second startup budget', corruptState.layeredState === 'fallback' && corruptState.fallbackVisible && corruptState.layeredReady === '0' && corruptState.fallbackMs <= 5000, corruptState);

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
  report.artifacts.voiceMouthSmall = path.join(RAW_ROOT, 'voice-mouth-small.png');
  report.artifacts.voiceMouthWide = path.join(RAW_ROOT, 'voice-mouth-wide.png');
  report.artifacts.voiceMouthRest = path.join(RAW_ROOT, 'voice-mouth-rest.png');
  report.pass = report.checks.every((entry) => entry.pass);
  report.checkSummary = { passed: report.checks.filter((entry) => entry.pass).length, failed: report.checks.filter((entry) => !entry.pass).length };
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  if (!report.pass) throw new Error(`Motion browser QA failed (${report.checkSummary.failed}/${report.checks.length} checks). See ${REPORT_PATH}`);
  console.log(`Penny avatar motion browser QA passed (${report.checkSummary.passed}/${report.checks.length} checks). Report: ${REPORT_PATH}`);
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
