'use strict';

const { normalizeThinkingLevel } = require('./penny-thinking');

// How freely a model picks its next word. Makers test their models with one set of
// numbers, and another maker's numbers flatten a model or make it ramble. So "auto" uses
// what the maker recommends: from the model file where it says so, else from this list.
const APP_DEFAULTS = Object.freeze({ temperature: 1, top_p: 0.95, top_k: 64 });

// From the makers' model cards, for files that leave it out.
const FAMILIES = [
  {
    names: /qwen-?4/i,
    quick: { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 },
    thinking: { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0 },
  },
];

// What a model file says about itself.
function samplingInFile(metadata = {}) {
  const found = {};
  for (const [field, key] of [['temperature', 'temp'], ['top_p', 'top_p'], ['top_k', 'top_k'], ['min_p', 'min_p']]) {
    const value = metadata[`general.sampling.${key}`];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) found[field] = Math.round(value * 1000) / 1000;
  }
  return found;
}

function recommendedSampling({ name = '', inFile = {} } = {}, thinking = false) {
  const family = Object.keys(inFile).length ? null : FAMILIES.find((item) => item.names.test(name));
  return { ...APP_DEFAULTS, ...inFile, ...(family ? family[thinking ? 'thinking' : 'quick'] : {}) };
}

// The fields for one request. `working` means she has started on a job with her tools.
function samplingForTurn({ name, inFile, settings = {}, level = 'auto', working = false } = {}) {
  if (settings.sampling === 'own') return { temperature: settings.temperature, top_p: settings.topP, top_k: settings.topK };
  const chosen = normalizeThinkingLevel(level);
  return recommendedSampling({ name, inFile }, chosen === 'auto' ? working : chosen !== 'off');
}

module.exports = { APP_DEFAULTS, recommendedSampling, samplingForTurn, samplingInFile };
