'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { buildEngineArguments, companionsFor, createLocalEngineApi, explainFailure, matchesCompanion, normalizeSettings } = require('../lib/penny-local-engine');
const { createEndpointSwitch } = require('../lib/penny-endpoint-switch');
const { createEngineController } = require('../lib/penny-local-engine-routes');

function gguf(fields) {
  const u32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
  const u64 = (value) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
  const str = (value) => Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);
  const entries = Object.entries(fields);
  return Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(entries.length),
    ...entries.map(([key, value]) => (typeof value === 'number' ? Buffer.concat([str(key), u32(4), u32(value)]) : Buffer.concat([str(key), u32(8), str(value)])))]);
}

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-engine-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const put = (relative, content) => {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  put(`local/Programs/Llama Control/runtime/${exe}`, 'x');
  put('local/Programs/Llama Control/runtime/llama.dll', 'gemma4\0');
  const backend = '.lmstudio/extensions/backends/llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.89.0';
  put(`${backend}/${exe}`, 'x');
  put(`${backend}/llama.dll`, 'gemma4\0newarch\0');
  put('.lmstudio/extensions/backends/vendor/win-llama-cuda12-vendor-v2/cudart64_12.dll', 'x');
  const models = '.lmstudio/models';
  put(`${models}/a/one/one-8b-it-Q4.gguf`, gguf({ 'general.architecture': 'gemma4', 'gemma4.context_length': 8192, 'gemma4.block_count': 12, 'tokenizer.chat_template': '{{ tools }}' }));
  put(`${models}/a/one/mmproj-F16.gguf`, gguf({ 'general.architecture': 'clip' }));
  put(`${models}/a/one-draft/one-8b-it-assistant-MTP-Q8_0.gguf`, gguf({ 'general.architecture': 'gemma4' }));
  put(`${models}/b/two/two-00001-of-00002.gguf`, gguf({ 'general.architecture': 'newarch', 'newarch.nextn_predict_layers': 1 }));
  put(`${models}/b/two/two-00002-of-00002.gguf`, 'rest');
  put(`${models}/b/three/three-00001-of-00002.gguf`, gguf({ 'general.architecture': 'gemma4' }));
  put(`${models}/c/four/four.gguf`, gguf({ 'general.architecture': 'futurearch' }));
  put(`${models}/c/mem/some-embedding-Q8_0.gguf`, gguf({ 'general.architecture': 'gemma-embedding' }));
  const spawned = [];
  const healthy = new Set();
  const api = (extra = {}) => createLocalEngineApi({
    configFile: path.join(home, 'engine.json'), home, env: { LOCALAPPDATA: path.join(home, 'local'), PATH: 'base' },
    execFileImpl: (_file, args, _options, done) => done(null, args[0] === '--help' ? '--fit-target --checkpoint-min-step --spec-type' : '', ''),
    spawnImpl: (file, args, options) => {
      const child = Object.assign(new EventEmitter(), { pid: 4000 + spawned.length, stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null });
      child.kill = () => { child.exitCode = 0; healthy.clear(); setImmediate(() => child.emit('exit', 0)); return true; };
      spawned.push({ file, args, options, child });
      return child;
    },
    fetchImpl: async (url) => {
      if (!healthy.size || !/:(\d+)\/(health|props)/.test(url)) throw new Error('refused');
      return { ok: true, json: async () => ({ default_generation_settings: { n_ctx: 4096 } }) };
    },
    ...extra,
  });
  return { home, put, api, spawned, healthy };
}

test('models are found from their folders, with nothing to register by hand', { skip: process.platform !== 'win32' }, async (t) => {
  const box = sandbox(t);
  const engine = box.api();
  const status = await engine.getStatus();
  const by = (id) => status.models.find((model) => model.id === id);
  assert.equal(by('one-8b-it-q4').hasVision, true);
  assert.equal(by('one-8b-it-q4').contextLength, 8192);
  assert.equal(by('one-8b-it-q4').supportsTools, true);
  assert.equal(by('one-8b-it-assistant-mtp-q8_0').kind, 'draft');
  assert.deepEqual(by('one-8b-it-q4').companions.map((item) => item.draftKind), ['draft-mtp']);
  assert.equal(by('some-embedding-q8_0').kind, 'embedding');
  assert.equal(by('two').complete, true);
  assert.equal(by('two').draftLayers, 1);
  assert.equal(by('three').complete, false);
  assert.equal(JSON.stringify(status.models).includes('.gguf"'), false, 'file paths stay on the server');
  box.put('.lmstudio/models/d/five/five.gguf', gguf({ 'general.architecture': 'gemma4' }));
  assert.ok((await engine.getStatus()).models.some((model) => model.id === 'five'), 'a new download shows up right away');
});

test('each model gets an engine that can open it', { skip: process.platform !== 'win32' }, async (t) => {
  const box = sandbox(t);
  const engine = box.api();
  const { models } = await engine.getStatus();
  assert.match(models.find((model) => model.id === 'one-8b-it-q4').engineLabel, /Llama Control/);
  assert.match(models.find((model) => model.id === 'two').engineLabel, /LM Studio/);
  assert.equal(models.find((model) => model.id === 'four').openable, false);
  await assert.rejects(engine.start('four'), (error) => error.code === 'engine_too_old');
  await assert.rejects(engine.start('three'), (error) => error.code === 'model_incomplete');
  await engine.start('two');
  assert.match(box.spawned[0].file, /cuda12/);
  assert.match(box.spawned[0].options.env.PATH, /win-llama-cuda12-vendor-v2/);
  await engine.stop();
});

test('starting, becoming ready, crashing and stopping are all reported', { skip: process.platform !== 'win32' }, async (t) => {
  const box = sandbox(t);
  const seen = [];
  const engine = box.api({ onReady: (role, service) => seen.push(['ready', role, service.contextPerTurn]), onStopped: (role, service) => seen.push(['stopped', role, service.state]) });
  const loading = await engine.start('one-8b-it-q4', { contextSize: 999999 });
  assert.equal(loading.state, 'loading');
  assert.equal(loading.settings.contextSize, 8192, 'capped at what the model was trained for');
  box.healthy.add(1);
  for (let wait = 0; wait < 60 && engine.getRunning().state !== 'ready'; wait += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(engine.getRunning().state, 'ready');
  assert.deepEqual(seen[0], ['ready', 'chat', 4096]);
  box.spawned[0].child.stderr.emit('data', 'CUDA error: out of memory\n');
  box.spawned[0].child.emit('exit', 1);
  assert.equal(engine.getRunning().state, 'failed');
  assert.match(engine.getRunning().error, /ran out of memory/);
  assert.equal(engine.readConfig().lastModelId, 'one-8b-it-q4');
  await engine.stop();
});

test('settings turn into engine arguments', () => {
  const model = { path: 'm.gguf', id: 'm', experts: 8, draftLayers: 1, projector: 'p.gguf', companions: [{ id: 'd', path: 'd.gguf', draftKind: 'draft-dflash' }] };
  const args = (settings, supports) => buildEngineArguments({ model, settings: normalizeSettings(settings), port: 9, supports }).join(' ');
  assert.match(args({}), /--host 127\.0\.0\.1 --port 9 .*--mmproj p\.gguf --fit-target 1800/);
  assert.match(args({}), /--spec-type draft-mtp --spec-draft-n-max 1( |$)/, 'used by itself, one token ahead, when the model has the layers');
  assert.doesNotMatch(args({ speculation: 'off' }), /--spec-type/);
  const sized = (gigabytes, gpuMiB, settings) => buildEngineArguments({ model: { ...model, bytes: gigabytes * 1e9, projectorBytes: 1.6e9 }, settings: normalizeSettings(settings), port: 9, gpuMiB }).join(' ');
  assert.match(sized(15.7, 16303), /--mmproj p\.gguf --no-mmproj-offload/, 'a model that is split keeps the card for its words');
  assert.doesNotMatch(sized(8, 16303), /--no-mmproj-offload/);
  assert.doesNotMatch(sized(15.7, 0), /--no-mmproj-offload/, 'unknown card: leave the engine to it');
  assert.match(args({ gpuLayers: 20, cpuMoeLayers: 12, contextSize: 65536 }), /--ctx-size 65536 .*--n-gpu-layers 20 --n-cpu-moe 12/);
  assert.doesNotMatch(args({ gpuLayers: 20 }), /--fit-target/);
  assert.match(buildEngineArguments({ model, settings: normalizeSettings(), port: 9, hiddenMiB: 700 }).join(' '), /--fit-target 2500/, 'room other programs use is left alone');
  assert.match(args({ speculation: 'built-in', draftTokens: 2 }), /--spec-type draft-mtp --spec-draft-n-max 2/);
  assert.match(args({ speculation: 'companion' }), /--spec-type draft-dflash --spec-draft-model d\.gguf/);
  assert.match(args({ speculation: 'repeat' }), /--spec-type ngram-mod/);
  assert.doesNotMatch(args({ speculation: 'built-in' }, () => false), /--spec-type|--fit-target/, 'older engines never see new switches');
  assert.throws(() => args({ extraArgs: '--host 0.0.0.0' }), /managed by Penny/);
  assert.throws(() => args({ extraArgs: '--api-key=x' }), /managed by Penny/);
});

test('companion files match their own model only', () => {
  const draft = { label: 'gemma-4-12B-it-assistant-MTP-Q8_0' };
  assert.equal(matchesCompanion({ label: 'gemma-4-12b-it-UD-Q8_K_XL' }, draft), true);
  assert.equal(matchesCompanion({ label: 'gemma-4-31b-it-Q4' }, draft), false);
});

test('two helpers with the same file name each go to the version they were made for', () => {
  const file = (folder, label, bytes) => ({ folder, label, bytes, path: `m/${folder}/${label}.gguf` });
  const plainHelper = file('gemma-4-12b-it-GGUF', 'mtp-gemma-4-12b-it', 465);
  const qatHelper = file('gemma-4-12B-it-qat-GGUF', 'mtp-gemma-4-12B-it', 254);
  const plain = file('gemma-4-12b-it-GGUF', 'gemma-4-12b-it-UD-Q8_K_XL', 13637);
  const qat = file('gemma-4-12B-it-qat-GGUF', 'gemma-4-12B-it-qat-UD-Q4_K_XL', 6716);
  for (const drafts of [[plainHelper, qatHelper], [qatHelper, plainHelper]]) {
    assert.deepEqual(companionsFor(plain, drafts).map((item) => [item.folder, item.sameKind]), [['gemma-4-12b-it-GGUF', true], ['gemma-4-12B-it-qat-GGUF', false]]);
    assert.deepEqual(companionsFor(qat, drafts).map((item) => [item.folder, item.sameKind]), [['gemma-4-12B-it-qat-GGUF', true], ['gemma-4-12b-it-GGUF', false]]);
  }
});

test('a helper made for the model is used by itself, a doubtful one is not', () => {
  const helper = (extra) => ({ id: 'h', path: 'h.gguf', draftKind: 'draft-mtp', sameKind: true, ...extra });
  const args = (companions, settings, model = {}) => buildEngineArguments({ model: { path: 'm.gguf', id: 'm', companions, ...model }, settings: normalizeSettings(settings), port: 9 }).join(' ');
  assert.match(args([helper()]), /--spec-type draft-mtp --spec-draft-model h\.gguf --spec-draft-n-max 2/);
  assert.doesNotMatch(args([helper({ sameKind: false })]), /--spec-type/, 'made for the other version');
  assert.doesNotMatch(args([helper({ draftKind: 'draft-dflash' })]), /--spec-type/, 'a kind that was never measured');
  assert.doesNotMatch(args([helper()], { speculation: 'off' }), /--spec-type/);
  assert.match(args([helper()], {}, { draftLayers: 1 }), /--spec-type draft-mtp --spec-draft-n-max 1( |$)/, 'its own layers come first');
});

test('a broken helper file does not cost her the model', { skip: process.platform !== 'win32' }, async (t) => {
  const box = sandbox(t);
  const stopped = [];
  const engine = box.api({ onStopped: (role, service) => stopped.push(service.state) });
  await engine.start('one-8b-it-q4');
  assert.match(box.spawned[0].args.join(' '), /--spec-draft-model/);
  box.spawned[0].child.exitCode = 1;
  box.spawned[0].child.emit('exit', 1);
  assert.equal(engine.getRunning().state, 'loading');
  for (let wait = 0; wait < 60 && box.spawned.length < 2; wait += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.doesNotMatch(box.spawned[1].args.join(' '), /--spec-type/);
  assert.deepEqual(stopped, []);
  box.spawned[1].child.exitCode = 1;
  box.spawned[1].child.emit('exit', 1);
  assert.deepEqual(stopped, ['failed'], 'the second failure is a real one');
  assert.equal(box.spawned.length, 2);
});

test('thinking modes and failure messages are plain', () => {
  assert.deepEqual(['off', 'short', 'full', 'deep', 'nonsense'].map((thinking) => normalizeSettings({ thinking }).thinking), ['off', 'medium', 'high', 'high', 'auto']);
  const start = (thinkingLevels, thinking) => buildEngineArguments({ model: { path: 'm.gguf', id: 'm', thinkingLevels }, settings: normalizeSettings({ thinking }), port: 9 }).join(' ');
  assert.match(start(['low', 'medium', 'high'], 'auto'), /--reasoning-effort low/, 'never left at the model\'s own highest level');
  assert.match(start(['low', 'medium', 'high'], 'full'), /--reasoning-effort high/);
  assert.doesNotMatch(start([], 'auto'), /--reasoning-effort/);
  assert.match(explainFailure(["unknown model architecture: 'x'"]), /too old/);
});

test('requests follow the active server and keys stay with the configured one', () => {
  const seen = [];
  const endpoint = createEndpointSwitch({ chatBase: 'http://127.0.0.1:1235/v1', nativeBase: 'http://127.0.0.1:1235/api/v1', embedBase: 'http://127.0.0.1:1235/v1' });
  const send = endpoint.wrap((url, options) => seen.push([url, options.headers]));
  const headers = { Authorization: 'Bearer k', 'Content-Type': 'application/json' };
  send('http://127.0.0.1:1235/v1/chat/completions', { headers });
  endpoint.setChat('http://127.0.0.1:18090/v1');
  endpoint.setEmbed('http://127.0.0.1:18091/v1');
  send('http://127.0.0.1:1235/v1/chat/completions', { headers });
  send('http://127.0.0.1:1235/v1/embeddings', { headers });
  send('https://example.com/v1/chat', { headers });
  assert.deepEqual(seen.map(([url]) => url), ['http://127.0.0.1:1235/v1/chat/completions', 'http://127.0.0.1:18090/v1/chat/completions', 'http://127.0.0.1:18091/v1/embeddings', 'https://example.com/v1/chat']);
  assert.deepEqual(seen.map(([, sent]) => Boolean(sent.Authorization)), [true, false, false, true]);
  assert.throws(() => endpoint.setChat('http://10.0.0.5/v1'), /on this PC/);
});

test('a turn with no model explains itself, and wakes the last one when there is one', async () => {
  let running = { state: 'stopped', error: '' };
  let last = '';
  const endpointSwitch = createEndpointSwitch({ chatBase: 'http://127.0.0.1:1/v1' });
  let hooks;
  const controller = createEngineController({
    endpointSwitch, log: () => {},
    createEngine: (given) => { hooks = given; return {
      getRunning: () => running,
      readConfig: () => ({ lastModelId: last }),
      start: async (id) => { running = { state: 'loading', modelLabel: id }; setTimeout(() => { running = { state: 'ready', modelLabel: id }; hooks.onReady('chat', { baseUrl: 'http://127.0.0.1:18090/v1', modelId: id, contextPerTurn: 1 }); }, 20); return running; },
    }; },
  });
  await assert.rejects(controller.ensureReady(), (error) => error.code === 'engine_no_model');
  last = 'gemma';
  const notes = [];
  await controller.ensureReady({ onStatus: (text) => notes.push(text) });
  assert.deepEqual(notes, ['waking up gemma']);
  assert.equal(controller.describe().source, 'engine');
  hooks.onStopped('chat', { error: 'x' });
  assert.equal(controller.describe().source, 'configured');
});

test('the model is loaded again when a game takes its graphics memory, and when that is over', async () => {
  let clock = 1_000_000;
  let used = 14_500;
  let hooks;
  let running = { state: 'stopped' };
  const starts = [];
  const room = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const ready = async (partlyOnCard, usedNow) => {
    used = usedNow;
    running = { state: 'ready', modelId: 'gemma', modelLabel: 'gemma', readyAt: clock, settings: { gpuLayers: 'auto' }, partlyOnCard };
    hooks.onReady('chat', { ...running, baseUrl: 'http://127.0.0.1:1/v1' });
    await settle();
  };
  const controller = createEngineController({
    now: () => clock, log: () => {}, endpointSwitch: createEndpointSwitch(),
    createEngine: (given) => { hooks = given; return {
      getRunning: () => running, getGpu: async () => ({ totalMiB: 16_303, usedMiB: used }), readConfig: () => ({}),
      start: async (id, _settings, options) => { starts.push(id); room.push(options.makeRoom); await ready(starts.length === 1, 14_500); return running; },
    }; },
  });
  const look = () => { clock += 30_000; return controller.refitIfQuiet(); };
  await ready(false, 14_500);
  assert.deepEqual([await look(), await look()], [false, false], 'nothing changed');
  used = 15_800;
  const over = controller.beginTurn();
  assert.deepEqual([await look(), await look()], [false, false], 'never under an answer');
  over();
  await controller.ensureReady();
  assert.equal(starts.length, 1, 'before the next message, so it does not take minutes');
  used = 15_800;
  await controller.ensureReady();
  assert.equal(starts.length, 1, 'not over and over');
  clock += 4 * 60_000;
  used = 9_000;
  assert.deepEqual([await look(), await look(), starts.length], [false, true, 2], 'the game is closed');
  assert.deepEqual(room, [true, false], 'smaller while squeezed, full size again afterwards');
  clock += 4 * 60_000;
  used = 9_000;
  assert.deepEqual([await look(), await look()], [false, false], 'everything is on the card already');
});

test('the model rests only when asked to, only when quiet, and never mid-answer', async () => {
  let clock = 1_000_000;
  let minutes = 0;
  let stopped = 0;
  let state = 'ready';
  const controller = createEngineController({
    now: () => clock, log: () => {},
    endpointSwitch: { active: () => null, setChat() {}, setEmbed() {} },
    createEngine: () => ({ getRunning: () => ({ state, readyAt: 0 }), readConfig: () => ({ restAfterMinutes: minutes }), stop: async () => { stopped += 1; state = 'stopped'; } }),
  });
  clock += 86_400_000;
  assert.equal(await controller.restIfQuiet(), false, 'off unless the user turns it on');
  minutes = 15;
  const over = controller.beginTurn();
  clock += 3_600_000;
  assert.equal(await controller.restIfQuiet(), false, 'a long answer is not a quiet spell');
  over();
  assert.equal(await controller.restIfQuiet(), false);
  clock += 15 * 60_000;
  assert.equal(await controller.restIfQuiet(), true);
  assert.equal(stopped, 1);
});
