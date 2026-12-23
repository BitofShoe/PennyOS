'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const load = () => import(pathToFileURL(path.join(root, 'public/js/penny-engine-panel.mjs')).href);

test('context choices stop at what the model supports and always include its limit', async () => {
  const { contextStops } = await load();
  assert.deepEqual(contextStops(16384), [4096, 8192, 16384]);
  assert.deepEqual(contextStops(40960), [4096, 8192, 16384, 32768, 40960]);
  assert.equal(contextStops(0).at(-1), 131072);
});

test('the memory estimate always accounts for the whole model', async () => {
  const { estimateSplit } = await load();
  const model = { bytes: 20 * 1024 ** 3, layers: 40, experts: 8 };
  const auto = { gpuLayers: 'auto', reserveMiB: 1024, cpuMoeLayers: 0 };
  assert.deepEqual(estimateSplit(model, auto, { freeMiB: 11264 }), { total: 20480, gpu: 10240, ram: 10240 });
  assert.deepEqual(estimateSplit(model, auto, { freeMiB: 500 }), { total: 20480, gpu: 0, ram: 20480 });
  assert.deepEqual(estimateSplit(model, auto, null), { total: 20480, gpu: 0, ram: 20480 });
  const half = estimateSplit(model, { gpuLayers: 20, reserveMiB: 0, cpuMoeLayers: 0 }, { freeMiB: 16000 });
  assert.deepEqual(half, { total: 20480, gpu: 10240, ram: 10240 });
  const experts = estimateSplit(model, { gpuLayers: 40, reserveMiB: 0, cpuMoeLayers: 40 }, { freeMiB: 16000 });
  assert.ok(experts.gpu < half.gpu);
  assert.equal(experts.gpu + experts.ram, 20480);
});

test('the shipped motion file is complete and every clip the director can pick is in it', async () => {
  const file = fs.readFileSync(path.join(root, 'public/stage/penny-motion.bin'));
  const size = file.readUInt32LE(0);
  const info = JSON.parse(file.toString('utf8', 4, 4 + size));
  const names = new Set(info.clips.map((clip) => clip.name));
  assert.ok(names.size >= 40);
  for (const clip of info.clips) {
    assert.ok(clip.frames > 1 && clip.fps > 0, clip.name);
    assert.ok(4 + size + clip.offset + clip.frames * (info.bones.length * 4 + 3) * 2 <= file.length, `${clip.name} runs past the file`);
  }
  // A few hand-animated clips (coffee, for one) travel inside the model itself.
  const glb = fs.readFileSync(path.join(root, 'public/stage/penny-demo.glb'));
  for (const clip of JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))).animations || []) names.add(clip.name);
  const director = await import(pathToFileURL(path.join(root, 'public/stage/penny-stage-director.mjs')).href);
  names.add('console'); // a walk to the other desk, not a clip
  const chosen = [director.IDLE_POOLS, director.HABITS, director.MOOD_CLIPS, director.TALK_POOLS, director.REACTION_POOLS]
    .flatMap((pools) => Object.values(pools).flat());
  for (const name of [...chosen, ...Object.keys(director.CLIP_BEATS)]) assert.ok(names.has(name), `missing clip ${name}`);
  const walk = info.clips.find((clip) => clip.speed > 0);
  assert.ok(walk, 'a walk clip carries its ground speed');
});
