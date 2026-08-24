import { ALL_MOOD_PUBLIC, ALL_MOOD_COMPOSITION_PACK_ID, normalizeAllMoodCompositionPack } from './penny-all-mood-composition.mjs';
import { isPennyAnimationFeatureEnabled } from './penny-animation-policy.mjs';

export const PERSONALITY_MOTION_PACK_URL = '/sprites/packs/penny-2d25d-personality-motion-m5.6-v1/manifest.json';
export const PERSONALITY_MOTION_PACK_ID = 'penny-registered-layered-personality-motion-m5.6-v1';
export const PERSONALITY_MOTION_FEATURE_PARAM = 'pennyPersonalityMotion';
const CONTROL_ROOT = '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/';
const VALID_GLANCES = Object.freeze(['none', 'left', 'right']);
const VALID_SPEECH_ACCENTS = Object.freeze(['none', 'brows', 'blush', 'sparkle']);
const SOURCE_RECEIPTS = Object.freeze({
  gateA11: '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217',
  eightMoodV14: 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7',
});

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function integer(value, min, max, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function text(value = '') { return String(value || '').trim(); }
function now(windowRef) { return windowRef?.performance?.now?.() ?? Date.now(); }
function reduced(windowRef) { return windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; }
function raf(windowRef, callback) { return typeof windowRef?.requestAnimationFrame === 'function' ? windowRef.requestAnimationFrame(callback) : windowRef?.setTimeout?.(() => callback(now(windowRef)), 16) || 0; }
function cancelRaf(windowRef, id) { if (!id) return; if (typeof windowRef?.cancelAnimationFrame === 'function') windowRef.cancelAnimationFrame(id); else windowRef?.clearTimeout?.(id); }
function boundedPush(list, item, limit) { list.push(item); if (list.length > limit) list.splice(0, list.length - limit); }

export function isPersonalityMotionFeatureEnabled(windowRef = globalThis.window) {
  return isPennyAnimationFeatureEnabled(windowRef, PERSONALITY_MOTION_FEATURE_PARAM, { globalFlag: '__PENNY_ENABLE_PERSONALITY_MOTION__' });
}

function controlId(value, composition, label) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !composition.controls?.[value]) throw new Error(`Unsafe personality ${label} control`);
  return value;
}

export function normalizePersonalityMotionPack(value, compositionPack) {
  const composition = compositionPack?.normalized ? compositionPack : normalizeAllMoodCompositionPack(compositionPack);
  if (!value || value.id !== PERSONALITY_MOTION_PACK_ID || Number(value.schemaVersion) !== 1 || value.defaultEnabled !== true || value.desktopVessel !== 'D') throw new Error('Unexpected personality motion pack');
  if (value.compositionPack?.id !== ALL_MOOD_COMPOSITION_PACK_ID || value.compositionPack?.assetRoot !== CONTROL_ROOT || value.sources?.gateA11?.sha256 !== SOURCE_RECEIPTS.gateA11 || value.sources?.eightMoodV14?.sha256 !== SOURCE_RECEIPTS.eightMoodV14) throw new Error('Personality motion source receipt differs');
  const motion = value.motion || {};
  const normalizedMotion = Object.freeze({
    accentMinMs: clamp(motion.accentMinMs, 2200, 7000, 3200),
    accentMaxMs: clamp(motion.accentMaxMs, 2200, 7000, 5200),
    accentHoldMs: clamp(motion.accentHoldMs, 180, 900, 420),
    winkMinMs: clamp(motion.winkMinMs, 3800, 9000, 4800),
    winkMaxMs: clamp(motion.winkMaxMs, 3800, 9000, 7200),
    winkHoldMs: clamp(motion.winkHoldMs, 100, 280, 180),
    glanceMinMs: clamp(motion.glanceMinMs, 2800, 9000, 4200),
    glanceMaxMs: clamp(motion.glanceMaxMs, 2800, 9000, 6800),
    glanceHoldMs: clamp(motion.glanceHoldMs, 450, 1200, 760),
    speechBeatMinGapMs: clamp(motion.speechBeatMinGapMs, 280, 1000, 360),
    speechBeatHoldMs: clamp(motion.speechBeatHoldMs, 80, 260, 130),
    maxSpeechBeatsPerGeneration: integer(motion.maxSpeechBeatsPerGeneration, 2, 16, 10),
    eventLimit: integer(motion.eventLimit, 64, 160, 128),
    sampleLimit: integer(motion.sampleLimit, 160, 400, 320),
  });
  if (normalizedMotion.accentMinMs > normalizedMotion.accentMaxMs || normalizedMotion.winkMinMs > normalizedMotion.winkMaxMs || normalizedMotion.glanceMinMs > normalizedMotion.glanceMaxMs) throw new Error('Personality timing bounds are inverted');
  const moodPolicy = {};
  for (const mood of ALL_MOOD_PUBLIC) {
    const entry = value.moodPolicy?.[mood];
    if (!entry || !VALID_GLANCES.includes(entry.glance) || !VALID_SPEECH_ACCENTS.includes(entry.speechAccent)) throw new Error(`Unsafe personality mood policy: ${mood}`);
    moodPolicy[mood] = Object.freeze({
      brows: controlId(entry.brows, composition, `${mood} brows`),
      blush: controlId(entry.blush, composition, `${mood} blush`),
      sparkle: controlId(entry.sparkle, composition, `${mood} sparkle`),
      wink: controlId(entry.wink, composition, `${mood} wink`),
      glance: entry.glance,
      speechAccent: entry.speechAccent,
    });
  }
  if (Object.keys(value.moodPolicy || {}).some((mood) => !ALL_MOOD_PUBLIC.includes(mood)) || value.scope?.tier !== 'M5.6' || value.scope?.defaultOn !== true || value.scope?.existingControlsOnly !== true || value.scope?.speakingMouthPriority !== true || !Array.isArray(value.scope?.explicitlyExcluded)) throw new Error('Personality motion scope differs');
  return Object.freeze({ normalized: true, id: value.id, defaultEnabled: value.defaultEnabled, composition, motion: normalizedMotion, moodPolicy: Object.freeze(moodPolicy), scope: Object.freeze({ ...value.scope }) });
}

export async function loadPersonalityMotionPack({ fetchFn = globalThis.fetch, url = PERSONALITY_MOTION_PACK_URL, compositionPack } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('Personality motion manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`Personality motion manifest request failed: ${response?.status || 'unknown'}`);
  return normalizePersonalityMotionPack(await response.json(), compositionPack);
}

export function shouldUsePersonalityMotion({ windowRef = globalThis.window, documentRef = globalThis.document, compositionPack = null, personalityPack = null, mood = '', motionMode = 'full' } = {}) {
  const desktop = windowRef?.matchMedia ? windowRef.matchMedia('(min-width: 1121px)').matches : Number(windowRef?.innerWidth || 0) >= 1121;
  return Boolean(compositionPack?.normalized && compositionPack.defaultEnabled === true && personalityPack?.normalized && personalityPack.defaultEnabled === true && ALL_MOOD_PUBLIC.includes(mood) && motionMode !== 'off' && isPersonalityMotionFeatureEnabled(windowRef) && desktop && documentRef?.documentElement?.dataset?.vesselFit === 'D');
}

export function createPersonalityMotionController(root, { windowRef = globalThis.window, documentRef = globalThis.document, compositionPack, personalityPack, baseController, motionMode = 'full', randomFn = Math.random, onFallback = null } = {}) {
  if (!root || !compositionPack || !personalityPack || !baseController) return null;
  const composition = compositionPack.normalized ? compositionPack : normalizeAllMoodCompositionPack(compositionPack);
  const pack = personalityPack.normalized ? personalityPack : normalizePersonalityMotionPack(personalityPack, composition);
  const mood = root.dataset?.compositionMood;
  const policy = pack.moodPolicy[mood];
  const doc = root.ownerDocument || documentRef;
  const stack = root.querySelector?.('.penny-layered-stack');
  const frontHair = root.querySelector?.('[data-composition-asset="front-hair"]');
  if (!policy || !stack || !frontHair || typeof doc?.createElement !== 'function') { root.dataset.personalityState = 'fallback'; onFallback?.('incomplete-personality-dom'); return null; }

  const controls = {};
  const createdControls = [];
  const findExisting = (id) => root.querySelector?.(`[data-personality-control="${id}"], [data-idle-control="${id}"]`) || null;
  const createControl = (id, kind) => {
    if (!id) return null;
    const existing = findExisting(id);
    if (existing) return existing;
    const image = doc.createElement('img');
    image.className = `penny-layer penny-personality-control penny-personality-${kind}`;
    image.dataset.personalityControl = id;
    image.dataset.personalityKind = kind;
    image.src = composition.controls[id];
    image.alt = '';
    image.decoding = 'async';
    image.draggable = false;
    image.setAttribute?.('aria-hidden', 'true');
    image.style.opacity = '0';
    image.style.transition = 'opacity 120ms ease-in-out';
    // Composition overlays are the final rest layer, so expressive controls
    // must be appended above them to remain visible in the consumer renderer.
    stack.insertBefore(image, null);
    createdControls.push(image);
    return image;
  };
  controls.brows = createControl(policy.brows, 'brows');
  controls.blush = createControl(policy.blush, 'blush');
  controls.sparkle = createControl(policy.sparkle, 'sparkle');
  controls.wink = createControl(policy.wink, 'wink');
  controls.gazeLeft = policy.glance === 'left' ? createControl('gaze_left', 'gaze-left') : null;
  controls.gazeRight = policy.glance === 'right' ? createControl('gaze_right', 'gaze-right') : null;
  const allNodes = [...new Set(Object.values(controls).filter(Boolean))];
  const staticOpacity = { brows: controls.brows ? 0.92 : 0, blush: controls.blush ? 0.72 : 0, sparkle: 0, wink: 0, gazeLeft: 0, gazeRight: 0 };
  const state = { alive: true, ready: false, running: false, failed: false, rafId: 0, nextAccentAt: null, accentUntil: null, winkAt: null, winkUntil: null, glanceAt: null, glanceUntil: null, glanceState: 'rest', accentState: 'rest', speechGeneration: 0, speechBeatCount: 0, lastSpeechBeatAt: -Infinity, events: [], samples: [] };
  root.dataset.personalityState = 'loading';
  root.dataset.personalityReady = '0';
  root.dataset.personalityPolicy = `${mood}:${policy.glance}:${policy.speechAccent}`;
  const report = (type, detail = {}) => boundedPush(state.events, { atMs: Math.round(now(windowRef)), type, ...detail }, pack.motion.eventLimit);
  const randomBetween = (min, max) => min + ((typeof randomFn === 'function' ? randomFn() : Math.random()) * (max - min));
  const show = (node, opacity) => { if (!node) return; node.style.opacity = String(opacity); node.setAttribute?.('aria-hidden', opacity > 0 ? 'false' : 'true'); };
  const setStaticAccents = () => { show(controls.brows, staticOpacity.brows); show(controls.blush, staticOpacity.blush); if (!root.querySelector?.(`[data-idle-control="${policy.sparkle || ''}"]`)) show(controls.sparkle, staticOpacity.sparkle); };
  const resetTransient = (reason = 'reset') => {
    show(controls.wink, 0); show(controls.gazeLeft, 0); show(controls.gazeRight, 0);
    state.accentUntil = null; state.winkUntil = null; state.glanceUntil = null; state.glanceState = 'rest'; state.accentState = 'rest'; state.speechBeatCount = 0; state.lastSpeechBeatAt = -Infinity;
    setStaticAccents();
    report('accent-reset', { reason });
  };
  const schedule = (time) => {
    state.nextAccentAt = time + randomBetween(pack.motion.accentMinMs, pack.motion.accentMaxMs);
    state.winkAt = policy.wink ? time + randomBetween(pack.motion.winkMinMs, pack.motion.winkMaxMs) : null;
    state.glanceAt = policy.glance !== 'none' ? time + randomBetween(pack.motion.glanceMinMs, pack.motion.glanceMaxMs) : null;
  };
  const startAccent = (time) => {
    if (state.accentUntil !== null || (!controls.blush && !controls.brows)) return;
    state.accentUntil = time + pack.motion.accentHoldMs; state.accentState = 'accent';
    show(controls.blush, controls.blush ? 0.94 : 0); show(controls.brows, controls.brows ? 1 : 0);
    report('accent-start', { mood });
  };
  const startWink = (time) => {
    if (!controls.wink || state.winkUntil !== null) return;
    state.winkUntil = time + pack.motion.winkHoldMs; show(controls.wink, 1); report('wink-start', { mood });
  };
  const startGlance = (time) => {
    const node = policy.glance === 'left' ? controls.gazeLeft : controls.gazeRight;
    if (!node || state.glanceUntil !== null) return;
    state.glanceUntil = time + pack.motion.glanceHoldMs; state.glanceState = policy.glance; show(node, 1); report('glance-start', { state: policy.glance });
  };
  const speechAccentNode = () => policy.speechAccent === 'brows' ? controls.brows : policy.speechAccent === 'blush' ? controls.blush : policy.speechAccent === 'sparkle' ? controls.sparkle : null;
  const startSpeechBeat = (time) => {
    const node = speechAccentNode();
    if (!node || state.speechBeatCount >= pack.motion.maxSpeechBeatsPerGeneration || time - state.lastSpeechBeatAt < pack.motion.speechBeatMinGapMs) return;
    const beatGeneration = state.speechGeneration;
    state.speechBeatCount += 1; state.lastSpeechBeatAt = time; show(node, policy.speechAccent === 'blush' ? 0.98 : 1); report('speech-beat', { generationId: beatGeneration, beat: state.speechBeatCount, accent: policy.speechAccent });
    windowRef?.setTimeout?.(() => { if (state.alive && state.speechGeneration === beatGeneration) setStaticAccents(); }, pack.motion.speechBeatHoldMs);
  };
  const sample = (time) => { const previous = state.samples[state.samples.length - 1]; if (!previous || time - previous.atMs >= 100) boundedPush(state.samples, { atMs: Math.round(time), accent: state.accentState, wink: state.winkUntil !== null, glance: state.glanceState, speechBeatCount: state.speechBeatCount }, pack.motion.sampleLimit); };
  const frame = (time) => {
    if (!state.alive || state.failed || reduced(windowRef) || doc?.visibilityState === 'hidden') { stop(); resetTransient('frame-gate'); return; }
    if (state.nextAccentAt === null) schedule(time);
    if (state.accentUntil !== null && time >= state.accentUntil) { state.accentUntil = null; state.accentState = 'rest'; setStaticAccents(); report('accent-end'); }
    else if (state.accentUntil === null && time >= state.nextAccentAt) { startAccent(time); state.nextAccentAt = time + randomBetween(pack.motion.accentMinMs, pack.motion.accentMaxMs); }
    if (state.winkUntil !== null && time >= state.winkUntil) { state.winkUntil = null; show(controls.wink, 0); state.winkAt = time + randomBetween(pack.motion.winkMinMs, pack.motion.winkMaxMs); report('wink-end'); }
    else if (state.winkAt !== null && time >= state.winkAt) startWink(time);
    if (state.glanceUntil !== null && time >= state.glanceUntil) { state.glanceUntil = null; state.glanceState = 'rest'; show(controls.gazeLeft, 0); show(controls.gazeRight, 0); state.glanceAt = time + randomBetween(pack.motion.glanceMinMs, pack.motion.glanceMaxMs); report('glance-end'); }
    else if (state.glanceAt !== null && time >= state.glanceAt) startGlance(time);
    sample(time); state.rafId = raf(windowRef, frame);
  };
  const stop = () => { if (state.rafId) cancelRaf(windowRef, state.rafId); state.rafId = 0; state.running = false; };
  const reset = (reason = 'reset') => { stop(); state.nextAccentAt = null; state.winkAt = null; state.glanceAt = null; resetTransient(reason); };
  const fallback = (reason) => { if (state.failed) return; state.failed = true; reset(reason); root.dataset.personalityState = 'fallback'; root.dataset.personalityReady = '0'; for (const node of createdControls) show(node, 0); report('fallback', { reason }); onFallback?.(reason); };
  const onVisibility = () => { if (doc?.visibilityState === 'hidden') { reset('visibility-hidden'); report('visibility-hidden'); } else { report('visibility-resumed'); if (!reduced(windowRef)) start(); } };
  let remaining = allNodes.length;
  for (const node of allNodes) {
    node.addEventListener?.('error', () => fallback(`asset-error:${node.dataset?.personalityControl || node.dataset?.idleControl || 'unknown'}`), { once: true });
    if (node.complete) { if (!node.naturalWidth) fallback(`asset-error:${node.dataset?.personalityControl || node.dataset?.idleControl || 'unknown'}`); else remaining -= 1; }
    else node.addEventListener?.('load', () => { remaining -= 1; if (remaining === 0 && !state.failed) ready(); }, { once: true });
  }
  function ready() { if (!state.alive || state.failed || state.ready) return; state.ready = true; root.dataset.personalityReady = '1'; root.dataset.personalityState = reduced(windowRef) ? 'reduced-static' : 'running'; setStaticAccents(); report('ready', { mood, controlCount: allNodes.length }); start(); }
  function start() { if (!state.alive || state.failed || !state.ready || state.running || reduced(windowRef) || doc?.visibilityState === 'hidden') return false; state.running = true; schedule(now(windowRef)); state.rafId = raf(windowRef, frame); report('start', { mood }); return true; }
  if (remaining === 0) ready();
  doc?.addEventListener?.('visibilitychange', onVisibility);

  return Object.freeze({
    destroy() { if (!state.alive) return; state.alive = false; reset('destroy'); for (const node of createdControls) show(node, 0); doc?.removeEventListener?.('visibilitychange', onVisibility); baseController.destroy?.(); root.dataset.personalityState = 'destroyed'; root.dataset.personalityReady = '0'; },
    setMouthPose(pose = 'rest') { return baseController.setMouthPose?.(pose) || 'rest'; },
    setVoicePlayback(event = {}) {
      const baseResult = baseController.setVoicePlayback?.(event);
      if (!state.alive || state.failed || reduced(windowRef)) return baseResult;
      const type = text(event.type).toLowerCase();
      const generation = Number(event.generationId);
      if (type === 'start' && Number.isInteger(generation)) { if (generation < state.speechGeneration) return baseResult; state.speechGeneration = generation; state.speechBeatCount = 0; state.lastSpeechBeatAt = -Infinity; }
      if (Number.isInteger(generation) && generation < state.speechGeneration) return baseResult;
      if (['stop', 'ended', 'error', 'unavailable', 'native-fallback'].includes(type)) { reset(`voice-${type}`); return baseResult; }
      if (type === 'energy' && Number(event.energy) >= 0.08 && baseResult && baseResult !== 'rest') startSpeechBeat(now(windowRef));
      return baseResult;
    },
    handleResize() { baseController.handleResize?.(); report('resize'); },
    getDiagnostics() { const baseDiagnostics = baseController.getDiagnostics?.() || null; return { ...(baseDiagnostics || {}), state: root.dataset.personalityState, ready: state.ready, running: state.running, failed: state.failed, mood, policy, nodeCount: allNodes.length, eventCount: state.events.length, sampleCount: state.samples.length, voiceOwnership: 'decorative-only', mouthPriority: 'base-controller-first', events: [...state.events], samples: [...state.samples], baseDiagnostics }; },
  });
}
