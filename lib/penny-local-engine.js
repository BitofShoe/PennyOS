'use strict';

// Penny's own llama.cpp control: finds engines and GGUF models already on this
// PC, starts llama-server with per-model settings, and reports what is running.
// It never edits or moves model files and only stops processes it started.

const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { describeGguf } = require('./penny-gguf');
const { recommendedSampling } = require('./penny-sampling');
const { THINKING_LEVELS, namedThinkingLevel, normalizeThinkingLevel } = require('./penny-thinking');

const DEFAULT_PORT = 18090;
const LOG_LINES = 400;
const READY_TIMEOUT_MS = 10 * 60 * 1000;
const SPLIT_RE = /-(\d{5})-of-(\d{5})\.gguf$/i;
// Ways to let the engine guess several tokens ahead and check them in one go.
// built-in: the model's own extra layers. companion: a matching small draft file.
// repeat: reuses text already in the conversation, such as code being edited.
// auto: built-in layers when the model has them, else a helper made for exactly this model.
const SPECULATION_MODES = ['auto', 'off', 'built-in', 'companion', 'repeat'];
const CACHE_TYPES = ['f16', 'q8_0', 'q4_0'];
const SETTING_DEFAULTS = Object.freeze({
  contextSize: 32768,
  gpuLayers: 'auto',
  cpuMoeLayers: 0,
  parallel: 1,
  cacheType: 'q8_0',
  flashAttention: true,
  vision: true,
  thinking: 'auto',
  reserveMiB: 1800,
  speculation: 'auto',
  draftModel: '',
  draftTokens: 3,
  threads: 0,
  extraArgs: '',
  // 'auto': what the model's maker recommends. 'own': the three numbers below.
  sampling: 'auto',
  temperature: 1,
  topP: 0.95,
  topK: 64,
});

function httpError(statusCode, message, code = '') {
  return Object.assign(new Error(message), { statusCode, code });
}

function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function clampPart(value, min, max, fallback) {
  const number = value === '' || value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.round(Math.min(max, Math.max(min, number)) * 100) / 100 : fallback;
}

function normalizeSettings(input = {}, base = SETTING_DEFAULTS) {
  const merged = { ...base, ...(input && typeof input === 'object' ? input : {}) };
  const auto = merged.gpuLayers === 'auto' || merged.gpuLayers === '' || merged.gpuLayers == null;
  return {
    contextSize: clampInt(merged.contextSize, 2048, 1048576, SETTING_DEFAULTS.contextSize),
    gpuLayers: auto ? 'auto' : clampInt(merged.gpuLayers, 0, 999, 'auto'),
    cpuMoeLayers: clampInt(merged.cpuMoeLayers, 0, 999, 0),
    parallel: clampInt(merged.parallel, 1, 8, 1),
    cacheType: CACHE_TYPES.includes(merged.cacheType) ? merged.cacheType : SETTING_DEFAULTS.cacheType,
    flashAttention: merged.flashAttention !== false,
    vision: merged.vision !== false,
    thinking: normalizeThinkingLevel(merged.thinking),
    reserveMiB: clampInt(merged.reserveMiB, 0, 16384, SETTING_DEFAULTS.reserveMiB),
    speculation: SPECULATION_MODES.includes(merged.speculation) ? merged.speculation : 'auto',
    draftModel: String(merged.draftModel || '').slice(0, 200),
    draftTokens: clampInt(merged.draftTokens, 1, 16, SETTING_DEFAULTS.draftTokens),
    threads: clampInt(merged.threads, 0, 256, 0),
    extraArgs: String(merged.extraArgs || '').slice(0, 2000),
    sampling: merged.sampling === 'own' ? 'own' : 'auto',
    temperature: clampPart(merged.temperature, 0, 2, SETTING_DEFAULTS.temperature),
    topP: clampPart(merged.topP, 0.05, 1, SETTING_DEFAULTS.topP),
    topK: clampInt(merged.topK, 0, 500, SETTING_DEFAULTS.topK),
  };
}

function splitArguments(text = '') {
  return [...String(text).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

const DESKTOP_MIB = 1000;

// These would break the managed connection (address, identity) or expose the server.
const RESERVED_ARGS = new Set(['--host', '--port', '-m', '--model', '-a', '--alias', '--api-key', '--api-key-file', '--ssl-key-file', '--ssl-cert-file']);

// Newer switches that older engines reject. They are only sent when the engine
// lists them in its own help.
const OPTIONAL_FLAGS = ['--fit-target', '--checkpoint-min-step', '--no-mmproj-offload', '--spec-type', '--reasoning-effort'];

function speculationArguments(model, settings) {
  if (settings.speculation === 'repeat') return ['--spec-type', 'ngram-mod'];
  if (['auto', 'built-in'].includes(settings.speculation) && model.draftLayers > 0) {
    // Guessing one token ahead costs ordinary chat almost nothing and still speeds
    // up edits. Longer guesses only pay off for edits, so those are a choice.
    const ahead = settings.speculation === 'auto' ? 1 : settings.draftTokens;
    return ['--spec-type', 'draft-mtp', '--spec-draft-n-max', String(ahead)];
  }
  const companion = companionInUse(model, settings);
  if (!companion) return [];
  const ahead = settings.speculation === 'auto' ? HELPER_AHEAD : settings.draftTokens;
  return ['--spec-type', companion.draftKind, '--spec-draft-model', companion.path, '--spec-draft-n-max', String(ahead)];
}

// Measured with Gemma 4 12B, 25 December 2026: two ahead was the fastest for chat and
// still far ahead for code. Longer guesses are thrown away too often in ordinary talk.
const HELPER_AHEAD = 2;

function companionInUse(model, settings) {
  const all = model.companions || [];
  if (settings.speculation === 'companion') return all.find((item) => item.id === settings.draftModel) || all[0] || null;
  if (settings.speculation === 'auto' && !(model.draftLayers > 0)) return all.find((item) => item.sameKind && item.draftKind === 'draft-mtp') || null;
  return null;
}

// Whether the whole model has room on the graphics card, picture reader included.
function fitsOnGpu(model, settings, gpuMiB) {
  if (!gpuMiB) return true;
  const conversation = settings.contextSize / 32;
  return (model.bytes + (model.projectorBytes || 0)) / 1048576 + conversation + settings.reserveMiB <= gpuMiB;
}

function buildEngineArguments({ model, settings, port, embedding = false, gpuMiB = 0, hiddenMiB = 0, supports = () => true }) {
  const args = ['--model', model.path, '--host', '127.0.0.1', '--port', String(port), '--alias', model.id];
  if (embedding) {
    return [...args, '--embedding', '--pooling', 'mean', '--ctx-size', '2048', '--n-gpu-layers', '0', '--device', 'none'];
  }
  args.push('--ctx-size', String(settings.contextSize), '--parallel', String(settings.parallel));
  args.push('--cache-type-k', settings.cacheType, '--cache-type-v', settings.cacheType);
  args.push('--flash-attn', settings.flashAttention || settings.cacheType !== 'f16' ? 'on' : 'auto', '--jinja');
  if (settings.gpuLayers !== 'auto') args.push('--n-gpu-layers', String(settings.gpuLayers));
  if (settings.cpuMoeLayers > 0 && model.experts > 0) args.push('--n-cpu-moe', String(settings.cpuMoeLayers));
  if (settings.threads > 0) args.push('--threads', String(settings.threads));
  if (settings.vision && model.projector) {
    args.push('--mmproj', model.projector);
    // A model that is already split between graphics card and processor writes much
    // faster with that room for itself. Looking at a picture then takes some seconds more.
    if (settings.gpuLayers === 'auto' && !fitsOnGpu(model, settings, gpuMiB) && supports('--no-mmproj-offload')) args.push('--no-mmproj-offload');
  }
  // Windows spills video memory into ordinary RAM long before it reports being
  // full, which makes a model several times slower. Leave real headroom.
  if (settings.gpuLayers === 'auto' && supports('--fit-target')) args.push('--fit-target', String(settings.reserveMiB + hiddenMiB));
  // Lets a follow-up message reuse most of the conversation it already read.
  if (supports('--checkpoint-min-step')) args.push('--checkpoint-min-step', '512');
  const level = namedThinkingLevel(settings.thinking, model.thinkingLevels || []);
  if (level && !['off', 'none'].includes(level) && supports('--reasoning-effort')) args.push('--reasoning-effort', level);
  if (supports('--spec-type')) args.push(...speculationArguments(model, settings));
  const extra = splitArguments(settings.extraArgs);
  const reserved = extra.find((arg) => RESERVED_ARGS.has(arg.split('=')[0]));
  if (reserved) throw httpError(400, `${reserved.split('=')[0]} is managed by Penny and can't be set in extra arguments.`);
  return [...args, ...extra];
}

function explainFailure(lines = []) {
  const text = lines.join('\n');
  if (/out of memory|failed to allocate|unable to allocate|cudaMalloc|ErrorOutOfDeviceMemory/i.test(text)) {
    return 'The model ran out of memory. Lower the context length, set GPU layers to Auto, or choose a smaller model.';
  }
  if (/unknown model architecture/i.test(text)) return 'This engine is too old for that model. Pick a newer engine in Engine options.';
  if (/error: (?:invalid|unknown) argument|invalid argument:/i.test(text)) return 'The engine rejected one of the extra arguments.';
  if (/address already in use|couldn't bind|bind.*failed/i.test(text)) return 'The engine port is already in use.';
  if (/failed to load model|error loading model/i.test(text)) return 'The engine could not load this model file. It may be incomplete or damaged.';
  return 'The engine stopped before the model was ready. Open the engine log for the reason.';
}

// "gemma-4-12B-it-assistant-MTP" belongs to any "gemma-4-12b-it" file.
function matchesCompanion(model, draft) {
  const base = draft.label.toLowerCase().replace(/[-_.]?(qat|assistant|mtp|dflash|eagle-?3|draft|gguf|bf16|f16|i?q\d\w*)(?=[-_.]|$)/g, '').replace(/[^a-z0-9]+/g, '');
  return base.length > 5 && model.label.toLowerCase().replace(/[^a-z0-9]+/g, '').startsWith(base);
}

// A model shrunk with Google's QAT needs the helper made for that version, yet both
// helpers can carry the same file name. The folder tells them apart.
const isQat = (file) => /(^|[-_. ])qat([-_. ]|$)/i.test(`${file.folder || ''} ${file.label}`);

function companionsFor(model, drafts) {
  const rank = (draft) => (isQat(draft) === isQat(model) ? 2 : 0) + (path.dirname(draft.path) === path.dirname(model.path) ? 1 : 0);
  return drafts.filter((draft) => matchesCompanion(model, draft))
    .map((draft) => ({ ...draft, sameKind: isQat(draft) === isQat(model) }))
    .sort((a, b) => rank(b) - rank(a) || b.bytes - a.bytes);
}

function createLocalEngineApi({
  configFile,
  env = process.env,
  home = os.homedir(),
  fsModule = fs,
  spawnImpl = cp.spawn,
  execFileImpl = cp.execFile,
  fetchImpl = globalThis.fetch,
  onReady = () => {},
  onStopped = () => {},
  port: preferredPort = DEFAULT_PORT,
  embedPort = 0,
} = {}) {
  if (!configFile) throw new TypeError('createLocalEngineApi requires configFile');
  const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const descriptionCache = new Map();
  const services = { chat: idleService(), embed: idleService() };

  function idleService() {
    return { state: 'stopped', child: null, model: null, settings: null, port: 0, log: [], error: '', startedAt: 0, readyAt: 0, token: 0, props: null };
  }

  function readJson(file) {
    try { return JSON.parse(fsModule.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
  }

  function readConfig() {
    const raw = readJson(configFile) || {};
    return {
      enginePath: String(raw.enginePath || ''),
      modelFolders: Array.isArray(raw.modelFolders) ? raw.modelFolders.map(String).filter(Boolean) : [],
      autoStart: raw.autoStart !== false,
      lastModelId: String(raw.lastModelId || ''),
      memoryModel: raw.memoryModel !== false,
      restAfterMinutes: clampInt(raw.restAfterMinutes, 0, 1440, 0),
      models: raw.models && typeof raw.models === 'object' ? raw.models : {},
    };
  }

  function writeConfig(patch) {
    const next = { ...readConfig(), ...patch };
    fsModule.mkdirSync(path.dirname(configFile), { recursive: true });
    const temp = `${configFile}.${process.pid}.tmp`;
    fsModule.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
    fsModule.renameSync(temp, configFile);
    return next;
  }

  function isFile(target) {
    try { return fsModule.statSync(target).isFile(); } catch { return false; }
  }

  function listEngines() {
    const found = [];
    const add = (file, label) => {
      if (file && isFile(file) && !found.some((item) => item.path.toLowerCase() === file.toLowerCase())) found.push({ path: file, label });
    };
    const config = readConfig();
    add(config.enginePath, 'Your choice');
    add(env.PENNY_LLAMA_SERVER_PATH, 'Configured engine');
    const control = path.join(localAppData, 'Programs', 'Llama Control');
    add(path.join(control, 'runtime', exeName), 'Llama Control engine');
    add(readJson(path.join(localAppData, 'Llama Control', 'profiles.json'))?.runtimePath, 'Llama Control engine');
    add(path.join(home, 'LLama-GUI', 'llama', 'bin', exeName), 'Llama GUI engine');
    const backends = path.join(home, '.lmstudio', 'extensions', 'backends');
    let names = [];
    try { names = fsModule.readdirSync(backends); } catch { /* LM Studio is optional */ }
    const rank = (name) => (/cuda13/.test(name) ? 4 : /cuda12/.test(name) ? 3 : /cuda/.test(name) ? 2 : /vulkan|rocm/.test(name) ? 1 : 0);
    const version = (name) => (name.match(/(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).reduce((sum, part) => sum * 1000 + Number(part), 0);
    names.filter((name) => name.startsWith('llama.cpp-'))
      .sort((a, b) => rank(b) - rank(a) || version(b) - version(a))
      .filter((name, index, all) => all.findIndex((other) => rank(other) === rank(name)) === index)
      .forEach((name) => {
        const kind = { 4: 'CUDA 13', 3: 'CUDA 12', 2: 'CUDA', 1: 'Vulkan', 0: 'CPU only' }[rank(name)];
        add(path.join(backends, name, exeName), `LM Studio engine · ${kind} · ${name.match(/[\d.]+$/)?.[0] || ''}`);
      });
    return found;
  }

  // An engine only opens model families it was built with, and the family names
  // are plain text inside its library. Checking first beats a failed load.
  const libraryCache = new Map();
  function engineSupports(engine, { architecture = '', tokenizer = '' }) {
    const needs = [architecture, tokenizer].filter(Boolean);
    if (!needs.length) return true;
    const library = path.join(path.dirname(engine.path), 'llama.dll');
    try {
      const stat = fsModule.statSync(library);
      if (stat.size > 200 * 1024 * 1024) return true;
      const key = `${library}|${stat.size}|${stat.mtimeMs}|${needs}`;
      if (!libraryCache.has(key)) {
        const bytes = fsModule.readFileSync(library);
        libraryCache.set(key, needs.every((name) => bytes.includes(`${name}\0`)));
      }
      return libraryCache.get(key);
    } catch { return true; }
  }

  function chooseEngine(model, engines = listEngines()) {
    return engines.find((engine) => engineSupports(engine, model)) || null;
  }

  // LM Studio keeps the CUDA libraries its engines need in a shared folder.
  function engineEnvironment(enginePath) {
    const folder = path.dirname(enginePath);
    const kind = path.basename(folder).match(/(cuda\d*|vulkan)/)?.[1];
    const vendorRoot = path.join(path.dirname(folder), 'vendor');
    let extra = [];
    try { extra = kind ? fsModule.readdirSync(vendorRoot).filter((name) => name.includes(`-${kind}-`)).sort().reverse().map((name) => path.join(vendorRoot, name)) : []; } catch { /* not an LM Studio engine */ }
    if (!extra.length) return env;
    const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') || 'PATH';
    return { ...env, [key]: [...extra, env[key] || ''].join(path.delimiter) };
  }

  function modelRoots() {
    const roots = [
      ...readConfig().modelFolders,
      readJson(path.join(home, '.lmstudio', 'settings.json'))?.downloadsFolder || path.join(home, '.lmstudio', 'models'),
      ...(readJson(path.join(localAppData, 'Llama Control', 'profiles.json'))?.modelRoots || []),
      path.join(home, 'LLama-GUI', 'models'),
    ].filter(Boolean).map((root) => path.resolve(String(root)));
    return roots.filter((root, index) => roots.findIndex((other) => other.toLowerCase() === root.toLowerCase()) === index);
  }

  function walkGguf(root, depth = 0) {
    let entries = [];
    try { entries = fsModule.readdirSync(root, { withFileTypes: true }); } catch { return []; }
    return entries.flatMap((entry) => {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) return depth < 5 ? walkGguf(full, depth + 1) : [];
      return /\.gguf$/i.test(entry.name) ? [full] : [];
    });
  }

  function describe(file) {
    const stat = fsModule.statSync(file);
    const key = `${file}|${stat.size}|${stat.mtimeMs}`;
    if (!descriptionCache.has(key)) {
      let info;
      try { info = { ...describeGguf(file, { fsModule }), readable: true }; } catch { info = { readable: false }; }
      descriptionCache.set(key, info);
    }
    return { ...descriptionCache.get(key), bytes: stat.size, modifiedAt: stat.mtimeMs };
  }

  function listModels() {
    const files = [...new Set(modelRoots().flatMap((root) => walkGguf(root)))];
    const projectors = files.filter((file) => /mmproj/i.test(path.basename(file)));
    const usedIds = new Set();
    const config = readConfig();
    const models = files.filter((file) => !projectors.includes(file)).flatMap((file) => {
      const split = file.match(SPLIT_RE);
      if (split && Number(split[1]) !== 1) return [];
      const info = describe(file);
      let bytes = info.bytes;
      let complete = info.readable;
      if (split) {
        const stem = file.replace(SPLIT_RE, '').toLowerCase();
        const parts = files.filter((other) => SPLIT_RE.test(other) && other.replace(SPLIT_RE, '').toLowerCase() === stem);
        bytes = parts.reduce((sum, part) => sum + fsModule.statSync(part).size, 0);
        complete = complete && parts.length === Number(split[2]);
      }
      const label = path.basename(file).replace(SPLIT_RE, '').replace(/\.gguf$/i, '');
      let id = label.toLowerCase().replace(/[^a-z0-9._@-]+/g, '-');
      if (usedIds.has(id)) id = `${id}-${crypto.createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0, 6)}`;
      usedIds.add(id);
      const projector = projectors.find((candidate) => path.dirname(candidate) === path.dirname(file)) || '';
      return [{
        id,
        label,
        path: file,
        folder: path.basename(path.dirname(file)),
        publisher: path.basename(path.dirname(path.dirname(file))),
        bytes,
        complete,
        modifiedAt: info.modifiedAt,
        projector,
        projectorBytes: projector ? fsModule.statSync(projector).size : 0,
        kind: info.isEmbedding ? 'embedding' : info.draftKind ? 'draft' : 'chat',
        draftKind: info.draftKind || '',
        draftLayers: info.draftLayers || 0,
        architecture: info.architecture || '',
        tokenizer: info.tokenizer || '',
        contextLength: info.contextLength || 0,
        layers: info.layers || 0,
        experts: info.experts || 0,
        supportsTools: info.supportsTools === true,
        supportsThinking: info.supportsThinking === true,
        thinkingLevels: info.thinkingLevels || [],
        inFile: info.sampling || {},
        recommended: recommendedSampling({ name: id, inFile: info.sampling }),
        settings: normalizeSettings(config.models[id]),
      }];
    }).sort((a, b) => b.modifiedAt - a.modifiedAt);
    const drafts = models.filter((model) => model.kind === 'draft');
    return models.map((model) => (model.kind !== 'chat' ? model : { ...model, companions: companionsFor(model, drafts) }));
  }

  function findModel(id) {
    const model = listModels().find((item) => item.id === id);
    if (!model) throw httpError(404, 'That model file is no longer on this PC.', 'model_not_found');
    if (!model.complete) throw httpError(409, 'That model download is incomplete or unreadable.', 'model_incomplete');
    return model;
  }

  function saveModelSettings(id, input) {
    const model = findModel(id);
    const settings = normalizeSettings(input, model.settings);
    if (model.contextLength) settings.contextSize = Math.min(settings.contextSize, model.contextLength);
    buildEngineArguments({ model, settings, port: 1 });
    writeConfig({ models: { ...readConfig().models, [id]: settings } });
    return settings;
  }

  function portIsFree(port) {
    return new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
  }

  async function choosePort(first) {
    for (let port = first; port < first + 20; port += 1) if (await portIsFree(port)) return port;
    throw httpError(503, 'No free port was available for the engine.');
  }

  function publicService(service) {
    return {
      state: service.state,
      modelId: service.model?.id || '',
      modelLabel: service.model?.label || '',
      settings: service.settings,
      baseUrl: service.port && service.state !== 'stopped' ? `http://127.0.0.1:${service.port}/v1` : '',
      pid: service.child?.pid || 0,
      error: service.error,
      loadSeconds: service.readyAt ? Math.round((service.readyAt - service.startedAt) / 1000) : 0,
      contextPerTurn: service.props?.default_generation_settings?.n_ctx || 0,
      vision: service.props?.modalities?.vision === true,
      readyAt: service.readyAt || 0,
      thinkingLevels: service.model?.thinkingLevels || [],
      inFile: service.model?.inFile || {},
      // What each choice comes down to for this model, so the page can say so.
      thinkingUses: Object.fromEntries(THINKING_LEVELS.map((level) => [level, namedThinkingLevel(level, service.model?.thinkingLevels || [])])),
      thinks: service.model ? service.model.supportsThinking === true : null,
      enginePath: service.enginePath || '',
      partlyOnCard: service.partlyOnCard === true,
      madeRoom: service.madeRoom === true,
    };
  }

  function appendLog(service, chunk) {
    const lines = String(chunk).split(/\r?\n/).filter(Boolean);
    service.log.push(...lines);
    if (service.log.length > LOG_LINES) service.log.splice(0, service.log.length - LOG_LINES);
  }

  function stopService(role) {
    const service = services[role];
    service.token += 1;
    const { child } = service;
    const wasActive = service.state !== 'stopped' && service.state !== 'failed';
    service.state = 'stopped';
    service.child = null;
    service.error = '';
    if (!child || child.exitCode != null) return Promise.resolve(wasActive);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(true); }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(true); });
      child.kill();
    });
  }

  const flagCache = new Map();
  function readSupportedFlags(enginePath) {
    if (!flagCache.has(enginePath)) {
      flagCache.set(enginePath, new Promise((resolve) => {
        execFileImpl(enginePath, ['--help'], { env: engineEnvironment(enginePath), timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
          const help = `${stdout || ''}${stderr || ''}`;
          resolve(new Set(OPTIONAL_FLAGS.filter((name) => help.includes(name))));
        });
      }));
    }
    return flagCache.get(enginePath);
  }

  // On Windows the engine is not told what other programs use: it would take the room of a
  // running game too, and then both crawl. This is how much it overlooks.
  function usedUnseen(enginePath, gpu) {
    return new Promise((resolve) => {
      execFileImpl(enginePath, ['--list-devices'], { env: engineEnvironment(enginePath), timeout: 8000, windowsHide: true }, (_error, stdout, stderr) => {
        const believed = Number(`${stdout || ''}${stderr || ''}`.match(/\((\d+) MiB, (\d+) MiB free\)/)?.[2]);
        resolve(believed ? Math.max(0, believed - (gpu.totalMiB - gpu.usedMiB)) : 0);
      });
    });
  }

  async function startService(role, model, settings, { makeRoom = false } = {}) {
    const engines = listEngines();
    const engine = chooseEngine(model, engines);
    // A helper this engine cannot open would keep the model itself from starting.
    if (engine && model.companions?.length) model = { ...model, companions: model.companions.filter((item) => engineSupports(engine, item)) };
    if (engines.length && !engine) throw httpError(409, `None of the engines on this PC can open this kind of model yet (${model.architecture}). Updating LM Studio or Llama Control usually fixes that.`, 'engine_too_old');
    if (!engine) throw httpError(409, 'No llama.cpp engine was found. Install Llama Control or LM Studio, or choose a llama-server file.', 'engine_missing');
    await stopService(role);
    const token = services[role].token;
    const port = await choosePort(role === 'embed' ? embedPort || preferredPort + 1 : preferredPort);
    const flags = await readSupportedFlags(engine.path);
    const gpu = role === 'embed' ? null : await gpuStatus();
    const gpuMiB = model.projector ? gpu?.totalMiB || 0 : 0;
    // A desktop with a browser fits in the usual reserve. Only what goes beyond that costs
    // layers, unless something already squeezed her: then she leaves all of it alone.
    const unseen = gpu && settings.gpuLayers === 'auto' ? await usedUnseen(engine.path, gpu) : 0;
    const hiddenMiB = makeRoom ? unseen : Math.max(0, unseen - DESKTOP_MIB);
    const args = buildEngineArguments({ model, settings, port, gpuMiB, hiddenMiB, embedding: role === 'embed', supports: (name) => flags.has(name) });
    if (services[role].token !== token) return publicService(services[role]);
    const child = spawnImpl(engine.path, args, {
      cwd: path.dirname(engine.path),
      env: engineEnvironment(engine.path),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const service = Object.assign(idleService(), { state: 'loading', child, model, settings, port, startedAt: Date.now(), token, enginePath: engine.path, gpuBefore: gpu?.usedMiB, madeRoom: hiddenMiB > 300 });
    services[role] = service;
    child.stdout?.on('data', (chunk) => appendLog(service, chunk));
    child.stderr?.on('data', (chunk) => appendLog(service, chunk));
    const failed = (reason) => {
      if (services[role] !== service || service.token !== token || service.state === 'stopped') return;
      const wasReady = service.state === 'ready';
      // A broken helper file must not cost her the model: once more, without it.
      if (!wasReady && settings.speculation === 'auto' && companionInUse(model, settings)) {
        startService(role, { ...model, companions: [] }, settings, { makeRoom }).catch((error) => {
          Object.assign(services[role], { state: 'failed', error: error.message });
          onStopped(role, publicService(services[role]));
        });
        service.state = 'loading'; // whoever waits for her keeps waiting
        return;
      }
      Object.assign(service, { state: 'failed', error: wasReady ? `The engine closed unexpectedly. ${reason}` : reason });
      onStopped(role, publicService(service));
    };
    child.once('error', () => failed('The engine file could not be started.'));
    child.once('exit', () => failed(explainFailure(service.log)));
    waitUntilReady(role, service, token);
    return publicService(service);
  }

  async function waitUntilReady(role, service, token) {
    const root = `http://127.0.0.1:${service.port}`;
    while (services[role] === service && service.token === token && service.state === 'loading') {
      if (Date.now() - service.startedAt > READY_TIMEOUT_MS) {
        await stopService(role);
        Object.assign(service, { state: 'failed', error: 'The model took longer than 10 minutes to load.' });
        return;
      }
      try {
        const response = await fetchImpl(`${root}/health`, { signal: AbortSignal.timeout(2000) });
        if (response.ok && services[role] === service && service.state === 'loading') {
          service.props = await fetchImpl(`${root}/props`, { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => null);
          // Engines no longer say how much of a model the graphics card holds, so measure it.
          const taken = service.gpuBefore == null ? null : (await gpuStatus())?.usedMiB - service.gpuBefore;
          Object.assign(service, { state: 'ready', readyAt: Date.now(), partlyOnCard: Number.isFinite(taken) && taken < 0.95 * service.model.bytes / 1048576 });
          onReady(role, publicService(service));
          return;
        }
      } catch { /* still loading */ }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  async function start(id, input = null, { makeRoom = false } = {}) {
    const model = findModel(id);
    if (model.kind !== 'chat') throw httpError(400, 'That is a memory-search model. Choose a conversation model.');
    const settings = input ? saveModelSettings(id, input) : model.settings;
    if (model.contextLength) settings.contextSize = Math.min(settings.contextSize, model.contextLength);
    const result = await startService('chat', model, settings, { makeRoom });
    writeConfig({ lastModelId: id });
    return result;
  }

  async function startMemoryModel(alias = '') {
    const model = listModels().filter((item) => item.kind === 'embedding' && item.complete)
      .sort((a, b) => Number(/q8/i.test(b.label)) - Number(/q8/i.test(a.label)) || a.bytes - b.bytes)[0];
    return model ? startService('embed', alias ? { ...model, id: alias } : model, normalizeSettings()) : null;
  }

  async function gpuStatus() {
    return new Promise((resolve) => {
      execFileImpl('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader,nounits'], { timeout: 3000, windowsHide: true }, (error, stdout) => {
        const [name, total, used] = String(stdout || '').split('\n')[0].split(',').map((part) => part.trim());
        resolve(error || !name ? null : { name, totalMiB: Number(total), usedMiB: Number(used) });
      });
    });
  }

  // OpenAI-compatible servers other apps may already be running on this PC.
  async function findOtherServers() {
    const candidates = [[1234, 'LM Studio'], [1235, 'LM Studio'], [18080, 'Llama Control'], [8080, 'llama.cpp'], [11434, 'Ollama'], [5240, 'Llama GUI']];
    const own = new Set(Object.values(services).filter((s) => s.state !== 'stopped').map((s) => s.port));
    const results = await Promise.all(candidates.filter(([port]) => !own.has(port)).map(async ([port, label]) => {
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(900) });
        const body = await response.json();
        const models = (Array.isArray(body?.data) ? body.data : []).map((item) => String(item?.id || '')).filter((id) => id && !/embed/i.test(id));
        return response.ok && models.length ? { label, port, baseUrl: `http://127.0.0.1:${port}/v1`, models: models.slice(0, 60) } : null;
      } catch { return null; }
    }));
    return results.filter(Boolean);
  }

  async function getStatus() {
    const config = readConfig();
    const [gpu, otherServers] = await Promise.all([gpuStatus(), findOtherServers()]);
    const engines = listEngines();
    return {
      ok: true,
      running: publicService(services.chat),
      memory: publicService(services.embed),
      engines,
      enginePath: engines[0]?.path || '',
      models: listModels().map(({ path: file, projector, companions, ...model }) => {
        const engine = chooseEngine(model, engines);
        return {
          ...model,
          location: path.dirname(file),
          hasVision: Boolean(projector),
          companions: (companions || []).map(({ id, label, draftKind, bytes }) => ({ id, label, draftKind, bytes })),
          engineLabel: engine?.label || '',
          openable: Boolean(engine) && model.complete,
        };
      }),
      modelFolders: modelRoots(),
      autoStart: config.autoStart,
      memoryModel: config.memoryModel,
      restAfterMinutes: config.restAfterMinutes,
      lastModelId: config.lastModelId,
      gpu,
      ramMiB: Math.round(os.totalmem() / 1048576),
      otherServers,
    };
  }

  function saveOptions(input = {}) {
    const patch = {};
    if ('autoStart' in input) patch.autoStart = input.autoStart === true;
    if ('memoryModel' in input) patch.memoryModel = input.memoryModel === true;
    if ('restAfterMinutes' in input) patch.restAfterMinutes = clampInt(input.restAfterMinutes, 0, 1440, 0);
    if ('enginePath' in input) {
      const target = String(input.enginePath || '').trim().replace(/^"|"$/g, '');
      if (target && (!isFile(target) || !/^llama-server(\.exe)?$/i.test(path.basename(target)))) {
        throw httpError(400, 'Choose the llama-server file itself, for example C:\\llama.cpp\\llama-server.exe.');
      }
      patch.enginePath = target;
    }
    if ('addFolder' in input) {
      const folder = path.resolve(String(input.addFolder || '').trim().replace(/^"|"$/g, ''));
      let valid = false;
      try { valid = Boolean(String(input.addFolder || '').trim()) && fsModule.statSync(folder).isDirectory(); } catch { /* reported below */ }
      if (!valid) throw httpError(400, 'That folder does not exist.');
      patch.modelFolders = [...new Set([...readConfig().modelFolders, folder])];
    }
    writeConfig(patch);
  }

  async function autoStart() {
    const config = readConfig();
    if (!config.autoStart || !config.lastModelId) return null;
    try { return await start(config.lastModelId); } catch { return null; }
  }

  async function shutdown() {
    await Promise.all(Object.keys(services).map(stopService));
  }

  function killNow() {
    for (const service of Object.values(services)) {
      if (service.child && service.child.exitCode == null) service.child.kill();
    }
  }

  return {
    autoStart,
    getGpu: gpuStatus,
    getLog: () => services.chat.log.slice(-200),
    getMemoryRunning: () => publicService(services.embed),
    // A place for large files the user chose outside the home folder, if there is one.
    ownModelFolders: () => modelRoots().filter((root) => !root.toLowerCase().startsWith(home.toLowerCase()) && fs.existsSync(root)),
    getRunning: () => publicService(services.chat),
    getStatus,
    killNow,
    listEngines,
    listModels,
    readConfig,
    saveModelSettings,
    saveOptions,
    shutdown,
    start,
    startMemoryModel,
    stop: () => stopService('chat'),
    stopMemoryModel: () => stopService('embed'),
  };
}

module.exports = { SETTING_DEFAULTS, buildEngineArguments, companionsFor, createLocalEngineApi, explainFailure, matchesCompanion, normalizeSettings, splitArguments };
