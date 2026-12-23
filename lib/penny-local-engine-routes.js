'use strict';

// HTTP surface for the built-in model engine. Everything here is local: it
// starts and stops llama-server on this PC and points Penny at it.

function createLocalEngineRoutes({ engine, controller, sendJson, safeReadBody }) {
  const PREFIX = '/api/penny/engine';

  async function readBody(req) {
    const raw = await safeReadBody(req);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      throw Object.assign(new Error('That request was not valid JSON.'), { statusCode: 400 });
    }
  }

  const describe = async () => ({ ...await engine.getStatus(), connection: controller.describe() });

  return async function handleLocalEngineRoute({ req, res, url }) {
    if (!url.pathname.startsWith(PREFIX)) return false;
    const action = `${req.method} ${url.pathname.slice(PREFIX.length) || '/'}`;
    try {
      if (action === 'GET /status') {
        sendJson(res, 200, await describe());
      } else if (action === 'GET /progress') {
        // Cheap enough to poll while a model loads.
        sendJson(res, 200, { ok: true, running: engine.getRunning(), connection: controller.describe() });
      } else if (action === 'GET /log') {
        sendJson(res, 200, { ok: true, lines: engine.getLog() });
      } else if (action === 'POST /start') {
        const body = await readBody(req);
        sendJson(res, 202, { ok: true, running: await controller.start(String(body.modelId || ''), body.settings || null) });
      } else if (action === 'POST /stop') {
        await controller.stop();
        sendJson(res, 200, { ok: true, running: engine.getRunning(), connection: controller.describe() });
      } else if (action === 'POST /settings') {
        const body = await readBody(req);
        sendJson(res, 200, { ok: true, settings: engine.saveModelSettings(String(body.modelId || ''), body.settings || {}) });
      } else if (action === 'POST /options') {
        const body = await readBody(req);
        engine.saveOptions(body);
        if ('memoryModel' in body) await controller.syncMemoryModel();
        sendJson(res, 200, await describe());
      } else if (action === 'POST /use-server') {
        const body = await readBody(req);
        await controller.useServer(String(body.baseUrl || ''), String(body.model || ''));
        sendJson(res, 200, await describe());
      } else {
        sendJson(res, 404, { ok: false, error: 'Unknown engine action.' });
      }
    } catch (error) {
      sendJson(res, error?.statusCode || 500, { ok: false, code: error?.code || 'engine_error', error: String(error?.message || 'The engine request failed.') });
    }
    return true;
  };
}

// Ties the engine to the rest of Penny: when a model is ready, requests go to
// it; when it stops, they go back to the configured server.
function createEngineController({
  createEngine,
  endpointSwitch,
  resetModelCache = () => {},
  setEmbedModel = () => {},
  configuredEmbedModel = '',
  probeConfigured = async () => false,
  readChoice = () => null,
  saveChoice = () => {},
  warmUp = null,
  now = Date.now,
  log = console.log,
} = {}) {
  let external = null;
  let turnsInProgress = 0;
  let lastUsedAt = now();

  const engine = createEngine({
    onReady(role, service) {
      if (role === 'embed') {
        endpointSwitch.setEmbed(service.baseUrl);
        setEmbedModel(service.modelId);
        return;
      }
      external = null;
      endpointSwitch.setChat(service.baseUrl, { modelId: service.modelId, contextTokens: service.contextPerTurn, source: 'engine' });
      resetModelCache();
      log(`[penny:engine] ${service.modelLabel} is ready (${service.loadSeconds}s)`);
      Promise.resolve(warmUp?.(service)).catch((error) => log(`[penny:engine] warm-up skipped: ${error.message}`));
    },
    onStopped(role, service) {
      if (role === 'embed') { endpointSwitch.setEmbed(null); return; }
      if (endpointSwitch.active()?.source === 'engine') endpointSwitch.setChat(null);
      resetModelCache();
      if (service.error) log(`[penny:engine] stopped: ${service.error}`);
    },
  });

  function describe() {
    const active = endpointSwitch.active();
    if (active) return { source: active.source, modelId: active.modelId || '', baseUrl: active.base };
    return { source: 'configured', modelId: '', baseUrl: '' };
  }

  function connectExternal(baseUrl, model) {
    endpointSwitch.setChat(baseUrl, { modelId: model, source: 'server' });
    external = { baseUrl, model };
    resetModelCache();
  }

  async function start(modelId, settings) {
    if (endpointSwitch.active()?.source === 'engine') { endpointSwitch.setChat(null); resetModelCache(); }
    const running = await engine.start(modelId, settings);
    saveChoice(null);
    return running;
  }

  async function stop() {
    if (endpointSwitch.active()?.source === 'engine') endpointSwitch.setChat(null);
    await engine.stop();
    resetModelCache();
  }

  async function useServer(baseUrl, model) {
    if (!baseUrl) {
      endpointSwitch.setChat(null);
      external = null;
      saveChoice(null);
      resetModelCache();
      return;
    }
    const status = await engine.getStatus();
    const match = status.otherServers.find((server) => server.baseUrl === baseUrl && (!model || server.models.includes(model)));
    if (!match) throw Object.assign(new Error('That server is not running right now.'), { statusCode: 409 });
    connectExternal(baseUrl, model || match.models[0]);
    saveChoice(external);
    await engine.stop();
  }

  async function syncMemoryModel() {
    // Skipped when a memory model is already served by the configured provider.
    if (!engine.readConfig().memoryModel) {
      await engine.stopMemoryModel();
      endpointSwitch.setEmbed(null);
      setEmbedModel('');
      return;
    }
    if (engine.getMemoryRunning().state !== 'stopped') return;
    try { await engine.startMemoryModel(/embeddinggemma/i.test(configuredEmbedModel) ? configuredEmbedModel : ''); } catch (error) { log(`[penny:engine] memory model not started: ${error.message}`); }
  }

  async function boot() {
    const choice = readChoice();
    if (choice?.baseUrl) {
      try { connectExternal(choice.baseUrl, choice.model || ''); } catch { /* unusable saved choice */ }
    } else if (!await probeConfigured()) {
      await engine.autoStart();
    }
    if (!await probeConfigured('embed')) await syncMemoryModel();
  }

  // Called at the start of a turn. If a model is loading, wait for it; if none
  // is up but the user has used one before, bring it back.
  async function ensureReady({ onStatus = () => {}, signal = null } = {}) {
    let running = engine.getRunning();
    if (endpointSwitch.active() && running.state !== 'loading') return;
    if (running.state === 'stopped' || running.state === 'failed') {
      if (await probeConfigured()) return;
      if (running.state === 'failed') throw Object.assign(new Error(running.error), { code: 'engine_failed' });
      const lastModelId = engine.readConfig().lastModelId;
      if (!lastModelId) throw Object.assign(new Error('No model is running yet. Open Settings, then Models, and press Start on one.'), { code: 'engine_no_model' });
      running = await start(lastModelId, null);
    }
    while (running.state === 'loading') {
      if (signal?.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
      onStatus(`waking up ${running.modelLabel}`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      running = engine.getRunning();
    }
    if (running.state === 'failed') throw Object.assign(new Error(running.error), { code: 'engine_failed' });
  }

  // Only when the user asked for it: hand the graphics card back after a quiet
  // spell. The next message starts the same model again on its own.
  async function restIfQuiet() {
    const minutes = engine.readConfig().restAfterMinutes;
    if (!minutes || turnsInProgress > 0 || engine.getRunning().state !== 'ready') return false;
    const { readyAt = 0 } = engine.getRunning();
    if (now() - Math.max(lastUsedAt, readyAt) < minutes * 60_000) return false;
    log(`[penny:engine] resting after ${minutes} quiet minutes`);
    await stop();
    return true;
  }

  function beginTurn() {
    turnsInProgress += 1;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      turnsInProgress -= 1;
      lastUsedAt = now();
    };
  }

  return { beginTurn, boot, describe, engine, ensureReady, restIfQuiet, start, stop, syncMemoryModel, useServer };
}

module.exports = { createEngineController, createLocalEngineRoutes };
