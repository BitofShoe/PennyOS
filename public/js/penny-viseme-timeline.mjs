/**
 * Slice 11: a local, deterministic spelling heuristic. This module produces
 * normalized pose units only; it never knows about audio, storage, or Penny's
 * reply history. F/V deliberately degrades to `narrow` until art proves a
 * dedicated pose is worth shipping.
 */
export const PENNY_NATIVE_VISEME_CUE_VERSION = 'penny-native-viseme-cues.v1';
export const PENNY_NATIVE_VISEME_TIMELINE_VERSION = 'penny-native-viseme-timeline.v1';
export const NATIVE_VISEME_POSES = Object.freeze(['rest', 'closed', 'narrow', 'open', 'round']);
export const MAX_VISEME_INPUT_CHARS = 900;
// Text-derived mouth units remain deliberately compact. Envelope alignment can
// split those units across real voiced islands, though, so it needs a separate
// larger bound or a long, naturally segmented clip loses its tail.
export const MAX_VISEME_CUES = 160;
export const MAX_VISEME_TIMELINE_CUES = 1024;
export const MIN_AUDIO_ENVELOPE_FRAME_MS = 10;
export const MAX_AUDIO_ENVELOPE_FRAME_MS = 20;
export const DEFAULT_AUDIO_ENVELOPE_FRAME_MS = 20;
export const MAX_AUDIO_DURATION_MS = 120000;
export const MAX_AUDIO_ENVELOPE_FRAMES = 6000;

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

function finite(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function clamp(value, min, max, fallback) {
  const number = finite(value, fallback);
  return Math.max(min, Math.min(max, number));
}

function freezeEntries(entries = []) {
  return Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
}

function cueEntries(sequence) {
  const source = Array.isArray(sequence) ? sequence : sequence?.cues;
  return (Array.isArray(source) ? source : [])
    .filter((cue) => NATIVE_VISEME_POSES.includes(cue?.pose))
    .slice(0, MAX_VISEME_CUES)
    .map((cue) => ({ pose: cue.pose, units: Math.max(1, Math.min(4, finite(cue.units, 1))) }));
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
}

function deriveVoicedRegions(frames, threshold, durationMs) {
  const regions = [];
  for (const frame of frames) {
    const voiced = frame.rms >= threshold && frame.rms > 0;
    const previous = regions[regions.length - 1];
    if (voiced && previous && frame.startMs - previous.endMs <= 40) previous.endMs = frame.endMs;
    else if (voiced) regions.push({ startMs: frame.startMs, endMs: frame.endMs });
  }
  return regions
    .map((region) => ({ startMs: Math.max(0, Math.min(durationMs, region.startMs)), endMs: Math.max(0, Math.min(durationMs, region.endMs)) }))
    .filter((region) => region.endMs > region.startMs);
}

/**
 * Convert decoded PCM to a bounded native envelope. This function never
 * retains the AudioBuffer; callers can close/discard the decoding context
 * immediately after the returned regions/tiny fixture evidence are made.
 */
export function deriveAudioRmsEnvelope(audioBuffer, { frameMs = DEFAULT_AUDIO_ENVELOPE_FRAME_MS } = {}) {
  const sampleRate = Math.max(1, Math.floor(finite(audioBuffer?.sampleRate, 0)));
  const length = Math.max(0, Math.floor(finite(audioBuffer?.length, 0)));
  const channelCount = Math.max(1, Math.min(8, Math.floor(finite(audioBuffer?.numberOfChannels, 0))));
  if (!sampleRate || !length || typeof audioBuffer?.getChannelData !== 'function') throw new Error('Decoded audio PCM is unavailable');
  const durationMs = Math.max(0, Math.round((length / sampleRate) * 1000));
  if (!durationMs || durationMs > MAX_AUDIO_DURATION_MS) throw new Error('Decoded audio duration is outside the bounded native lane');
  const requestedFrameMs = clamp(frameMs, MIN_AUDIO_ENVELOPE_FRAME_MS, MAX_AUDIO_ENVELOPE_FRAME_MS, DEFAULT_AUDIO_ENVELOPE_FRAME_MS);
  const frameSamples = Math.max(1, Math.round((sampleRate * requestedFrameMs) / 1000));
  const frameCount = Math.ceil(length / frameSamples);
  if (frameCount > MAX_AUDIO_ENVELOPE_FRAMES) throw new Error('Decoded audio envelope exceeds the bounded frame limit');
  const channels = [];
  for (let channel = 0; channel < channelCount; channel += 1) channels.push(audioBuffer.getChannelData(channel));
  const frames = [];
  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const start = frameIndex * frameSamples;
    const end = Math.min(length, start + frameSamples);
    let sum = 0;
    let count = 0;
    for (let index = start; index < end; index += 1) {
      let sampleSum = 0;
      for (const channel of channels) sampleSum += finite(channel[index], 0);
      const sample = sampleSum / channels.length;
      sum += sample * sample;
      count += 1;
    }
    frames.push({
      startMs: Math.round((start / sampleRate) * 1000),
      endMs: Math.min(durationMs, Math.max(Math.round((end / sampleRate) * 1000), Math.round(((start + 1) / sampleRate) * 1000))),
      rms: Number(Math.sqrt(sum / Math.max(1, count)).toFixed(6)),
    });
  }
  const values = frames.map((frame) => frame.rms);
  const peak = Math.max(...values, 0);
  const noiseFloor = percentile(values, 0.2);
  const threshold = peak > 0
    ? Math.min(peak * 0.5, Math.max(0.003, noiseFloor * 2.2, peak * 0.12))
    : 1;
  const voicedRegions = deriveVoicedRegions(frames, threshold, durationMs);
  const voicedFrameCount = frames.filter((frame) => frame.rms >= threshold && frame.rms > 0).length;
  return Object.freeze({
    version: `${PENNY_NATIVE_VISEME_TIMELINE_VERSION}.envelope`,
    sampleRate,
    durationMs,
    frameMs: requestedFrameMs,
    threshold: Number(threshold.toFixed(6)),
    frames: freezeEntries(frames),
    voicedRegions: freezeEntries(voicedRegions),
    diagnostics: Object.freeze({
      frameCount: frames.length,
      voicedFrameCount,
      voicedRegionCount: voicedRegions.length,
      peakRms: Number(peak.toFixed(6)),
      noiseFloor: Number(noiseFloor.toFixed(6)),
      phrasePersisted: false,
    }),
  });
}

function rangeDuration(regions, regionIndex, offsetMs) {
  let total = 0;
  for (let index = regionIndex; index < regions.length; index += 1) {
    const start = index === regionIndex ? regions[index].startMs + offsetMs : regions[index].startMs;
    total += Math.max(0, regions[index].endMs - start);
  }
  return total;
}

function addAllocatedCue(result, pose, startMs, endMs) {
  if (endMs <= startMs + 1) return;
  const previous = result[result.length - 1];
  if (previous?.pose === pose && Math.abs(previous.endMs - startMs) <= 1) previous.endMs = endMs;
  else result.push({ startMs: Math.round(startMs), endMs: Math.round(endMs), pose });
}

/**
 * Align M5.4 relative cues to voiced regions. Punctuation cues consume a
 * bounded number of voiced-region boundaries, so real audio silence remains
 * a rest pause instead of being painted with a guessed pose.
 */
export function alignNativeVisemeCuesToEnvelope(sequence, envelope, { generationId = sequence?.generationId || 0, durationMs = envelope?.durationMs || 0 } = {}) {
  const cues = cueEntries(sequence);
  const regions = Array.isArray(envelope?.voicedRegions) ? envelope.voicedRegions.slice(0, MAX_AUDIO_ENVELOPE_FRAMES) : [];
  const boundedDurationMs = Math.max(0, Math.min(MAX_AUDIO_DURATION_MS, Math.round(finite(durationMs, envelope?.durationMs || 0))));
  const soundCues = cues.filter((cue) => cue.pose !== 'rest');
  const totalUnits = soundCues.reduce((total, cue) => total + cue.units, 0);
  if (!regions.length || !soundCues.length || !totalUnits) return null;

  const aligned = [];
  let regionIndex = 0;
  let offsetMs = 0;
  let remainingUnits = totalUnits;
  let punctuationPauseWeight = 0;
  let punctuationSkips = 0;
  for (const cue of cues) {
    if (cue.pose === 'rest') {
      punctuationPauseWeight += cue.units;
      const skip = Math.min(2, Math.max(1, Math.ceil(cue.units / 2)));
      if (regionIndex < regions.length - 1) {
        regionIndex = Math.min(regions.length - 1, regionIndex + skip);
        offsetMs = 0;
        punctuationSkips += 1;
      }
      continue;
    }
    const available = rangeDuration(regions, regionIndex, offsetMs);
    const targetDuration = available * (cue.units / Math.max(1, remainingUnits));
    let left = targetDuration;
    while (left > 0.5 && regionIndex < regions.length) {
      const region = regions[regionIndex];
      const startMs = region.startMs + offsetMs;
      const availableInRegion = Math.max(0, region.endMs - startMs);
      const take = Math.min(availableInRegion, left);
      addAllocatedCue(aligned, cue.pose, startMs, startMs + take);
      left -= take;
      offsetMs += take;
      if (offsetMs >= region.endMs - region.startMs - 0.5) { regionIndex += 1; offsetMs = 0; }
    }
    remainingUnits -= cue.units;
  }
  const normalizedCues = aligned
    .map((cue) => ({ startMs: Math.max(0, Math.min(boundedDurationMs, cue.startMs)), endMs: Math.max(0, Math.min(boundedDurationMs, cue.endMs)), pose: cue.pose }))
    .filter((cue) => cue.endMs > cue.startMs);
  if (!normalizedCues.length) return null;
  return Object.freeze({
    version: PENNY_NATIVE_VISEME_TIMELINE_VERSION,
    generationId: bound(generationId),
    durationMs: boundedDurationMs,
    cueSource: sequence?.cueSource || 'native-heuristic',
    clock: 'audio.currentTime',
    frameMs: clamp(envelope?.frameMs, MIN_AUDIO_ENVELOPE_FRAME_MS, MAX_AUDIO_ENVELOPE_FRAME_MS, DEFAULT_AUDIO_ENVELOPE_FRAME_MS),
    voicedRegions: freezeEntries(regions),
    cues: freezeEntries(normalizedCues.slice(0, MAX_VISEME_TIMELINE_CUES)),
    diagnostics: Object.freeze({
      cueCount: normalizedCues.length,
      voicedRegionCount: regions.length,
      punctuationPauseWeight,
      punctuationSkips,
      phrasePersisted: false,
    }),
  });
}

/**
 * Build a bounded text-timed timeline when WebView audio decoding cannot
 * expose PCM. Playback still owns the clock through audio.currentTime; this
 * fallback only replaces the unavailable amplitude envelope with the known
 * audio duration and keeps punctuation as rest gaps.
 */
export function buildDurationNativeVisemeTimeline(sequence, {
  generationId = sequence?.generationId || 0,
  durationMs = 0,
  frameMs = DEFAULT_AUDIO_ENVELOPE_FRAME_MS,
  durationEstimated = false,
} = {}) {
  const cues = cueEntries(sequence);
  const rawDurationMs = finite(durationMs, 0);
  if (rawDurationMs <= 0 || !cues.length) return null;
  const boundedDurationMs = Math.max(1, Math.min(MAX_AUDIO_DURATION_MS, Math.round(rawDurationMs)));
  const totalUnits = cues.reduce((total, cue) => total + Math.max(1, finite(cue.units, 1)), 0);
  const soundCues = cues.filter((cue) => cue.pose !== 'rest');
  if (!soundCues.length || !totalUnits) return null;

  const timed = [];
  let cursorMs = 0;
  for (const cue of cues) {
    const nextMs = Math.min(boundedDurationMs, cursorMs + (boundedDurationMs * Math.max(1, finite(cue.units, 1)) / totalUnits));
    if (cue.pose !== 'rest') addAllocatedCue(timed, cue.pose, cursorMs, nextMs);
    cursorMs = nextMs;
  }
  const normalizedCues = timed
    .map((cue) => ({ startMs: Math.max(0, Math.min(boundedDurationMs, cue.startMs)), endMs: Math.max(0, Math.min(boundedDurationMs, cue.endMs)), pose: cue.pose }))
    .filter((cue) => cue.endMs > cue.startMs);
  if (!normalizedCues.length) return null;
  return Object.freeze({
    version: PENNY_NATIVE_VISEME_TIMELINE_VERSION,
    generationId: bound(generationId),
    durationMs: boundedDurationMs,
    cueSource: 'native-duration-timed-fallback',
    clock: 'audio.currentTime',
    frameMs: clamp(frameMs, MIN_AUDIO_ENVELOPE_FRAME_MS, MAX_AUDIO_ENVELOPE_FRAME_MS, DEFAULT_AUDIO_ENVELOPE_FRAME_MS),
    voicedRegions: freezeEntries([{ startMs: 0, endMs: boundedDurationMs }]),
    cues: freezeEntries(normalizedCues.slice(0, MAX_VISEME_TIMELINE_CUES)),
    diagnostics: Object.freeze({
      cueCount: normalizedCues.length,
      voicedRegionCount: 1,
      durationEstimated: durationEstimated === true,
      envelopeEstimated: true,
      punctuationPauseWeight: cues.filter((cue) => cue.pose === 'rest').reduce((total, cue) => total + cue.units, 0),
      punctuationSkips: 0,
      phrasePersisted: false,
    }),
  });
}

export function estimateNativeVisemeDurationMs(sequence, { minimumMs = 700, maximumMs = MAX_AUDIO_DURATION_MS, msPerUnit = 58 } = {}) {
  const cues = cueEntries(sequence);
  const totalUnits = cues.reduce((total, cue) => total + Math.max(1, finite(cue.units, 1)), 0);
  const minimum = Math.max(1, finite(minimumMs, 700));
  const maximum = Math.max(minimum, Math.min(MAX_AUDIO_DURATION_MS, finite(maximumMs, MAX_AUDIO_DURATION_MS)));
  const perUnit = Math.max(1, finite(msPerUnit, 58));
  if (!totalUnits) return 0;
  return Math.max(minimum, Math.min(maximum, Math.round(totalUnits * perUnit)));
}

export function buildAudioAlignedNativeVisemeTimeline(sequence, audioBuffer, options = {}) {
  const envelope = deriveAudioRmsEnvelope(audioBuffer, options);
  const timeline = alignNativeVisemeCuesToEnvelope(sequence, envelope, options);
  if (!timeline) throw new Error('Native viseme timeline has no usable voiced cue range');
  return Object.freeze({ ...timeline, envelopeDiagnostics: envelope.diagnostics });
}

export function rebindNativeVisemeTimelineGeneration(timeline, generationId) {
  if (!timeline || timeline.version !== PENNY_NATIVE_VISEME_TIMELINE_VERSION) return null;
  return Object.freeze({ ...timeline, generationId: bound(generationId), cues: freezeEntries(timeline.cues || []), voicedRegions: freezeEntries(timeline.voicedRegions || []), diagnostics: Object.freeze({ ...(timeline.diagnostics || {}), phrasePersisted: false }) });
}

export function poseAtNativeVisemeAudioTime(timeline, audioTimeMs) {
  if (!timeline || timeline.version !== PENNY_NATIVE_VISEME_TIMELINE_VERSION) return 'rest';
  const timeMs = finite(audioTimeMs, -1);
  if (timeMs < 0 || timeMs >= timeline.durationMs) return 'rest';
  const voiced = (timeline.voicedRegions || []).some((region) => timeMs >= region.startMs && timeMs < region.endMs);
  if (!voiced) return 'rest';
  return timeline.cues?.find((cue) => timeMs >= cue.startMs && timeMs < cue.endMs)?.pose || 'rest';
}
