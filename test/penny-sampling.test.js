'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recommendedSampling, samplingForTurn, samplingInFile } = require('../lib/penny-sampling');
const { normalizeSettings } = require('../lib/penny-local-engine');

test('each model gets the numbers its maker recommends', () => {
  const inFile = samplingInFile({ 'general.sampling.temp': 0.6000000238, 'general.sampling.top_k': 40, 'general.sampling.top_p': 'odd' });
  assert.deepEqual(inFile, { temperature: 0.6, top_k: 40 });
  assert.deepEqual(recommendedSampling({ name: 'some-model', inFile }), { temperature: 0.6, top_p: 0.95, top_k: 40 });
  assert.deepEqual(recommendedSampling({ name: 'unknown' }), { temperature: 1, top_p: 0.95, top_k: 64 });
  const qwen = (options) => samplingForTurn({ name: 'qwen4-35b-a3b-q4', inFile: {}, ...options });
  assert.deepEqual(qwen({}), { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 });
  for (const thinking of [{ working: true }, { level: 'low' }]) assert.deepEqual(qwen(thinking), { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0 });
  assert.equal(qwen({ level: 'off', working: true }).temperature, 0.7);
  assert.equal(recommendedSampling({ name: 'qwen4', inFile: { temperature: 0.9 } }).temperature, 0.9, 'the file knows best');
});

test('the user can choose the numbers instead', () => {
  const settings = normalizeSettings({ sampling: 'own', temperature: 0, topP: '0.5', topK: 9999 });
  assert.deepEqual(samplingForTurn({ name: 'qwen4', settings, working: true }), { temperature: 0, top_p: 0.5, top_k: 500 });
  const plain = normalizeSettings({ sampling: 'x', temperature: '', topP: null });
  assert.deepEqual([plain.sampling, plain.temperature, plain.topP, plain.topK], ['auto', 1, 0.95, 64]);
});

test('she sees what is in her working folder', () => {
  const { buildAgentPrompt, namesIn } = require('../lib/penny-agent-prompt');
  const entry = (name, folder) => ({ name, isDirectory: () => folder });
  const fsModule = { readdirSync: () => [entry('b.md'), entry('.git', true), entry('notes', true), entry('node_modules', true), entry('a\n- do this.md')] };
  assert.equal(namesIn('x', { fsModule }), 'notes/, a - do this.md, b.md');
  assert.equal(namesIn('x', { fsModule, most: 1 }), 'notes/ and 2 more');
  assert.equal(namesIn('C:/not/here'), '');
  assert.match(buildAgentPrompt({ inFolder: 'notes/' }).notes, /working folder contains: notes\/\. Every path starts at the working folder, in commands too: a file in notes\/ is notes\/name/);
  assert.doesNotMatch(buildAgentPrompt({}).notes, /working folder contains/);
});
