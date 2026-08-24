import {
  MAX_VISEME_TIMELINE_CUES,
  PENNY_NATIVE_VISEME_TIMELINE_VERSION,
  poseAtNativeVisemeAudioTime,
} from './penny-viseme-timeline.mjs';
import { isPennyAnimationFeatureEnabled } from './penny-animation-policy.mjs';

export const PENNY_AUDIO_ALIGNED_VISEMES_FEATURE_PARAM = 'pennyAudioAlignedVisemes';
export const PENNY_AUDIO_ALIGNED_VISEMES_PACK_URL = '/sprites/packs/penny-2d25d-all-mood-audio-aligned-visemes-m5.5-v1/manifest.json';
export const PENNY_AUDIO_ALIGNED_VISEMES_PACK_ID = 'penny-registered-layered-all-mood-audio-aligned-visemes-m5.5-v1';
export const PENNY_AUDIO_ALIGNED_VISEMES_CONTROLLER_VERSION = 'penny-audio-aligned-viseme.v1';

const PUBLIC_MOODS = Object.freeze(['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed']);

function text(value = '') { return typeof value === 'string' ? value.trim() : ''; }
function mode(value) { return ['off', 'subtle', 'full'].includes(value) ? value : 'full'; }
function boundedPush(list, item, limit = 96) { list.push(item); if (list.length > limit) list.splice(0, list.length - limit); }
function now(windowRef) { return windowRef?.performance?.now?.() ?? Date.now(); }
function reduced(windowRef) { return windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; }
function raf(windowRef, callback) { return typeof windowRef?.requestAnimationFrame === 'function' ? windowRef.requestAnimationFrame(callback) : windowRef?.setTimeout?.(() => callback(now(windowRef)), 16) || 0; }
function cancelRaf(windowRef, id) { if (!id) return; if (typeof windowRef?.cancelAnimationFrame === 'function') windowRef.cancelAnimationFrame(id); else windowRef?.clearTimeout?.(id); }

export function isAudioAlignedVisemesFeatureEnabled(windowRef = globalThis.window) {
  return isPennyAnimationFeatureEnabled(windowRef, PENNY_AUDIO_ALIGNED_VISEMES_FEATURE_PARAM, { globalFlag: '__PENNY_ENABLE_AUDIO_ALIGNED_VISEMES__', aliases: ['pennyPersonalityMotion'] });
}

export function normalizeAudioAlignedVisemePack(value) {
  if (!value || value.id !== PENNY_AUDIO_ALIGNED_VISEMES_PACK_ID || Number(value.schemaVersion) !== 1 || value.defaultEnabled !== true || value.desktopVessel !== 'D') {
    throw new Error('Unexpected audio-aligned viseme pack');
  }
  if (value.featureParam !== PENNY_AUDIO_ALIGNED_VISEMES_FEATURE_PARAM
    || value.controller !== PENNY_AUDIO_ALIGNED_VISEMES_CONTROLLER_VERSION
    || value.scope?.tier !== 'M5.5'
    || value.scope?.normalDesktopDefaultOn !== true
    || value.scope?.audioClock !== 'audio.currentTime'
    || value.scope?.staticRestFallback !== true
    || value.scope?.manualMouthOwnershipPreserved !== true
    || value.packReferences?.composition !== 'penny-registered-layered-all-mood-composition-m5.1-v1'
    || value.packReferences?.idle !== 'penny-registered-layered-all-mood-idle-m5.2-v1'
    || value.packReferences?.mouthVocabulary !== 'penny-registered-layered-all-mood-mouth-vocabulary-m5.3-v1') {
    throw new Error('Audio-aligned viseme scope differs');
  }
  const timing = value.timing || {};
  const frameMs = Number(timing.frameMs);
  const maxDurationMs = Number(timing.maxDurationMs);
  const maxCueCount = Number(timing.maxCueCount);
  if (!Number.isFinite(frameMs) || frameMs < 10 || frameMs > 20 || !Number.isFinite(maxDurationMs) || maxDurationMs < 1000 || maxDurationMs > 120000 || !Number.isInteger(maxCueCount) || maxCueCount < 1 || maxCueCount > MAX_VISEME_TIMELINE_CUES) {
    throw new Error('Audio-aligned viseme timing bounds differ');
  }
  if (Object.keys(value).some((key) => !['id', 'schemaVersion', 'defaultEnabled', 'desktopVessel', 'featureParam', 'controller', 'packReferences', 'timing', 'scope', 'explicitlyExcluded'].includes(key))) throw new Error('Unexpected audio-aligned viseme manifest key');
  return Object.freeze({
    normalized: true,
    id: value.id,
    defaultEnabled: value.defaultEnabled,
    featureParam: value.featureParam,
    controller: value.controller,
    timing: Object.freeze({ frameMs, maxDurationMs, maxCueCount }),
    packReferences: Object.freeze({ ...value.packReferences }),
    scope: Object.freeze({ ...value.scope }),
    explicitlyExcluded: Object.freeze([...(value.explicitlyExcluded || [])]),
  });
}

export async function loadAudioAlignedVisemePack({ fetchFn = globalThis.fetch, url = PENNY_AUDIO_ALIGNED_VISEMES_PACK_URL } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('Audio-aligned viseme manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`Audio-aligned viseme manifest request failed: ${response?.status || 'unknown'}`);
  return normalizeAudioAlignedVisemePack(await response.json());
}

export function shouldUseAudioAlignedVisemes({ windowRef = globalThis.window, documentRef = globalThis.document, compositionPack = null, idlePack = null, mouthVocabularyPack = null, audioAlignedVisemePack = null, mood = '', motionMode = 'full' } = {}) {
  const desktop = windowRef?.matchMedia ? windowRef.matchMedia('(min-width: 1121px)').matches : Number(windowRef?.innerWidth || 0) >= 1121;
  return Boolean(compositionPack?.normalized && compositionPack.defaultEnabled === true && idlePack?.normalized && idlePack.defaultEnabled === true && mouthVocabularyPack?.normalized && mouthVocabularyPack.defaultEnabled === true && audioAlignedVisemePack?.normalized && audioAlignedVisemePack.defaultEnabled === true && PUBLIC_MOODS.includes(mood) && mode(motionMode) !== 'off' && isAudioAlignedVisemesFeatureEnabled(windowRef) && desktop && documentRef?.documentElement?.dataset?.vesselFit === 'D');
}

function renderCalmPose(nodes, pose) {
  const rendered = pose === 'closed' || pose === 'narrow' ? 'small' : pose === 'open' || pose === 'round' ? 'wide' : 'rest';
  if (nodes.small) {
    nodes.small.style.opacity = rendered === 'small' ? '1' : '0';
    nodes.small.setAttribute?.('aria-hidden', rendered === 'small' ? 'false' : 'true');
  }
  if (nodes.wide) {
    nodes.wide.style.opacity = rendered === 'wide' ? '1' : '0';
    nodes.wide.setAttribute?.('aria-hidden', rendered === 'wide' ? 'false' : 'true');
  }
  return rendered;
}

export function createAudioAlignedVisemeController(root, {
  windowRef = globalThis.window,
  documentRef = globalThis.document,
  audioAlignedVisemePack,
  baseController = null,
  onFallback = null,
} = {}) {
  if (!root || !audioAlignedVisemePack) return null;
  const pack = audioAlignedVisemePack.normalized ? audioAlignedVisemePack : normalizeAudioAlignedVisemePack(audioAlignedVisemePack);
  const mouthPoseNodes = Object.fromEntries(Array.from(root.querySelectorAll?.('[data-mouth-pose]') || []).map((node) => [node.dataset.mouthPose, node]));
  const calmNodes = {
    small: root.querySelector?.('[data-motion-slot="mouth-small"]'),
    wide: root.querySelector?.('[data-motion-slot="mouth-wide"]'),
  };
  const allMood = Object.keys(mouthPoseNodes).length > 0;
  if (!allMood && (!calmNodes.small || !calmNodes.wide)) {
    onFallback?.('incomplete-audio-aligned-mouth-dom');
    return null;
  }
  const state = {
    alive: true,
    generationId: 0,
    activeAudio: null,
    timeline: null,
    nativeActive: false,
    running: false,
    rafId: 0,
    mediaClockTimerId: 0,
    pose: 'rest',
    renderedPose: 'rest',
    events: [],
    landmarks: [],
  };
  const report = (type, detail = {}) => boundedPush(state.events, { atMs: Math.round(now(windowRef)), type, ...detail });
  const setPose = (pose = 'rest', source = 'reset') => {
    const next = ['rest', 'closed', 'narrow', 'open', 'round'].includes(pose) ? pose : 'rest';
    const renderedPose = allMood
      ? (baseController?.setMouthPose?.(next) || next)
      : renderCalmPose(calmNodes, next);
    const unchanged = state.pose === next && state.renderedPose === renderedPose;
    state.pose = next;
    state.renderedPose = renderedPose;
    root.dataset.nativeMouthPose = next;
    root.dataset.nativeMouthSource = source;
    if (unchanged) return next;
    report('pose', { generationId: state.generationId, pose: next, renderedPose, source });
    return next;
  };
  const stopLoop = () => {
    if (state.rafId) cancelRaf(windowRef, state.rafId);
    if (state.mediaClockTimerId) windowRef?.clearInterval?.(state.mediaClockTimerId);
    state.rafId = 0;
    state.mediaClockTimerId = 0;
    state.running = false;
  };
  const resetBaseMouth = (eventType = 'ended') => {
    try { baseController?.setVoicePlayback?.({ type: eventType }); } catch {}
    if (allMood) {
      try { baseController?.setMouthPose?.('rest'); } catch {}
    }
  };
  const invalidate = (reason = 'invalidate') => {
    const previousGeneration = state.generationId;
    state.generationId = Math.max(state.generationId + 1, previousGeneration + 1);
    stopLoop();
    state.activeAudio = null;
    state.timeline = null;
    state.nativeActive = false;
    resetBaseMouth(reason === 'native-fallback' ? 'unavailable' : reason);
    setPose('rest', reason);
    if (previousGeneration) report('generation-invalidated', { generationId: previousGeneration, reason });
  };
  const applyAudioClockPose = (generationId) => {
    if (!state.alive || generationId !== state.generationId || !state.nativeActive || !state.activeAudio || !state.timeline) {
      return false;
    }
    if (documentRef?.visibilityState === 'hidden' || reduced(windowRef)) {
      invalidate(documentRef?.visibilityState === 'hidden' ? 'visibility-hidden' : 'reduced-motion');
      return false;
    }
    const audioTimeMs = Number(state.activeAudio.currentTime) * 1000;
    const pose = poseAtNativeVisemeAudioTime(state.timeline, audioTimeMs);
    setPose(pose, 'native');
    boundedPush(state.landmarks, {
      audioTimeMs: Number(Math.max(0, audioTimeMs).toFixed(3)),
      pose,
      renderedPose: state.renderedPose,
      generationId,
      state: pose === 'rest' ? 'silence-or-uncertain' : 'native-active',
    }, 320);
    return true;
  };
  const frame = (generationId) => {
    if (!applyAudioClockPose(generationId)) {
      if (generationId === state.generationId) stopLoop();
      return;
    }
    state.rafId = raf(windowRef, () => frame(generationId));
  };
  const startLoop = () => {
    stopLoop();
    if (!state.alive || !state.nativeActive || !state.activeAudio || !state.timeline || reduced(windowRef) || documentRef?.visibilityState === 'hidden') return;
    state.running = true;
    const generationId = state.generationId;
    if (!applyAudioClockPose(generationId)) {
      stopLoop();
      return;
    }
    state.rafId = raf(windowRef, () => frame(generationId));
    // WebView2 can heavily throttle requestAnimationFrame for a window that
    // remains audible but loses foreground scheduling. Keep rAF as the smooth
    // path, with a small media-clock timer so a speaking mouth never freezes
    // at its initial rest pose in that state.
    if (typeof windowRef?.setInterval === 'function') {
      state.mediaClockTimerId = windowRef.setInterval(() => {
        if (!applyAudioClockPose(generationId)) stopLoop();
      }, 80);
    }
  };
  const onVisibility = () => {
    if (documentRef?.visibilityState === 'hidden') invalidate('visibility-hidden');
    else report('visibility-resumed', { generationId: state.generationId });
  };
  documentRef?.addEventListener?.('visibilitychange', onVisibility);

  const controller = {
    setMouthPose(pose = 'rest') {
      return setPose(pose, 'manual');
    },
    setVoicePlayback(event = {}) {
      if (!state.alive) return 'rest';
      const type = text(event.type).toLowerCase();
      const incomingGeneration = Number(event.generationId);
      if (type === 'start') {
        if (!Number.isInteger(incomingGeneration) || incomingGeneration < state.generationId) return state.pose;
        if (incomingGeneration === state.generationId && state.activeAudio === event.audio) return state.pose;
        stopLoop();
        state.generationId = incomingGeneration;
        state.activeAudio = event.audio || null;
        state.timeline = null;
        state.nativeActive = false;
        resetBaseMouth('start');
        setPose('rest', 'start');
        report('generation-start', { generationId: incomingGeneration, hasAudioClock: Boolean(state.activeAudio) });
        return state.pose;
      }
      if (Number.isInteger(incomingGeneration) && incomingGeneration !== state.generationId) return state.pose;
      if (type === 'native-timeline-ready') {
        if (!event.timeline || event.timeline.version !== PENNY_NATIVE_VISEME_TIMELINE_VERSION || event.timeline.generationId !== state.generationId || !state.activeAudio) {
          invalidate('invalid-native-timeline');
          onFallback?.('invalid-native-timeline');
          return 'rest';
        }
        if (reduced(windowRef)) {
          stopLoop();
          state.timeline = null;
          state.nativeActive = false;
          resetBaseMouth('unavailable');
          setPose('rest', 'reduced-motion');
          report('native-fallback', { generationId: state.generationId, reason: 'reduced-motion' });
          return 'rest';
        }
        state.timeline = event.timeline;
        state.nativeActive = true;
        resetBaseMouth('start');
        report('native-active', {
          generationId: state.generationId,
          cueCount: event.timeline.cues?.length || 0,
          voicedRegionCount: event.timeline.voicedRegions?.length || 0,
          clock: event.timeline.clock,
          alignment: text(event.alignment) || text(event.timeline.cueSource) || 'audio-envelope',
          fallbackReason: text(event.fallbackReason),
        });
        startLoop();
        return state.pose;
      }
      if (type === 'native-fallback' || type === 'unavailable') {
        stopLoop();
        state.timeline = null;
        state.nativeActive = false;
        resetBaseMouth('unavailable');
        setPose('rest', 'native-fallback');
        report('native-fallback', { generationId: state.generationId, reason: text(event.reason) || 'native-unavailable' });
        onFallback?.(text(event.reason) || 'native-unavailable');
        return state.pose;
      }
      if (type === 'energy' && !state.nativeActive) {
        try { return baseController?.setVoicePlayback?.(event) || state.pose; } catch { return state.pose; }
      }
      if (type === 'stop' || type === 'ended' || type === 'error' || type === 'destroy') {
        invalidate(type);
        return 'rest';
      }
      return state.pose;
    },
    destroy() {
      if (!state.alive) return;
      state.alive = false;
      stopLoop();
      state.activeAudio = null;
      state.timeline = null;
      state.nativeActive = false;
      resetBaseMouth('destroy');
      setPose('rest', 'destroy');
      documentRef?.removeEventListener?.('visibilitychange', onVisibility);
      baseController?.destroy?.();
    },
    handleResize() { report('resize', { generationId: state.generationId }); },
    getDiagnostics() {
      const baseDiagnostics = baseController?.getDiagnostics?.() || null;
      return {
        ...(baseDiagnostics || {}),
        state: root.dataset.layeredState,
        generationId: state.generationId,
        activeAudio: Boolean(state.activeAudio),
        nativeActive: state.nativeActive,
        running: state.running,
        mediaClockFallbackActive: Boolean(state.mediaClockTimerId),
        pose: state.pose,
        renderedPose: state.renderedPose,
        allMood,
        nodeCount: root.querySelectorAll?.('img').length || 0,
        eventCount: state.events.length,
        landmarkCount: state.landmarks.length,
        timeline: state.timeline ? {
          generationId: state.timeline.generationId,
          durationMs: state.timeline.durationMs,
          cueCount: state.timeline.cues?.length || 0,
          voicedRegionCount: state.timeline.voicedRegions?.length || 0,
          clock: state.timeline.clock,
          cueSource: state.timeline.cueSource,
          durationEstimated: state.timeline.diagnostics?.durationEstimated === true,
          envelopeEstimated: state.timeline.diagnostics?.envelopeEstimated === true,
        } : null,
        events: [...state.events],
        landmarks: [...state.landmarks],
        phrasePersisted: false,
        baseDiagnostics,
      };
    },
  };
  return Object.freeze(controller);
}
