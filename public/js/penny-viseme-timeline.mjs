/**
 * Slice 11: a local, deterministic spelling heuristic. This module produces
 * normalized pose units only; it never knows about audio, storage, or Penny's
 * reply history. F/V deliberately degrades to `narrow` until art proves a
 * dedicated pose is worth shipping.
 */
export const PENNY_NATIVE_VISEME_CUE_VERSION = 'penny-native-viseme-cues.v1';
export const NATIVE_VISEME_POSES = Object.freeze(['rest', 'closed', 'narrow', 'open', 'round']);
export const MAX_VISEME_INPUT_CHARS = 900;
export const MAX_VISEME_CUES = 160;

function bound(value, fallback = 0) { const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : fallback; }
function append(cues, pose, units = 1) { if (cues.length >= MAX_VISEME_CUES) return; cues.push({ pose, units: Math.max(1, Math.min(4, bound(units, 1))) }); }
function normalize(text = '') { return String(text || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, MAX_VISEME_INPUT_CHARS).toLowerCase(); }
function mapWord(word, cues) {
  let index = 0;
  while (index < word.length && cues.length < MAX_VISEME_CUES) {
    const rest = word.slice(index);
    if (/^(tion|sion|sh|ch|th|ck|qu|x)/.test(rest)) { append(cues, 'narrow'); index += rest.startsWith('tion') || rest.startsWith('sion') ? 4 : 2; continue; }
    if (/^(oo|ou|ow|oa|ue|ui)/.test(rest)) { append(cues, 'round', 2); index += 2; continue; }
    if (/^(ee|ea|ie|ei|y$)/.test(rest)) { append(cues, 'narrow', 2); index += rest.startsWith('y') ? 1 : 2; continue; }
    const char = rest[0];
    if ('mbp'.includes(char)) append(cues, 'closed');
    else if ('fvcstzjklrnhdgqx'.includes(char)) append(cues, 'narrow');
    else if ('wou'.includes(char)) append(cues, 'round');
    else if ('aeiy'.includes(char)) append(cues, 'open');
    else if (/[0-9]/.test(char)) append(cues, char === '0' ? 'round' : 'narrow');
    index += 1;
  }
}

export function buildNativeVisemeCueSequence(input = '', { generationId = 0 } = {}) {
  const normalized = normalize(input); const cues = []; let tokenCount = 0; let punctuationCount = 0;
  for (const token of normalized.match(/[a-z]+(?:'[a-z]+)?|\d+|[.,!?;:]/g) || []) {
    if (cues.length >= MAX_VISEME_CUES) break;
    if (/^[.,!?;:]$/.test(token)) { append(cues, 'rest', /[!?]/.test(token) ? 3 : 2); punctuationCount += 1; continue; }
    tokenCount += 1; mapWord(token.replaceAll("'", ''), cues);
  }
  const compact = cues.reduce((result, cue) => { const previous = result[result.length - 1]; if (previous?.pose === cue.pose && previous.units + cue.units <= 4) previous.units += cue.units; else result.push({ ...cue }); return result; }, []);
  return Object.freeze({ version: PENNY_NATIVE_VISEME_CUE_VERSION, generationId: bound(generationId), cueSource: 'native-heuristic', normalized: true, cues: Object.freeze(compact.slice(0, MAX_VISEME_CUES).map((cue) => Object.freeze(cue))), diagnostics: Object.freeze({ inputChars: normalized.length, tokenCount, punctuationCount, cueCount: Math.min(compact.length, MAX_VISEME_CUES), inputTruncated: String(input || '').normalize('NFKC').length > MAX_VISEME_INPUT_CHARS, phrasePersisted: false }) });
}
