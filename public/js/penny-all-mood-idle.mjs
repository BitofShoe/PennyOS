import {
  ALL_MOOD_PUBLIC,
  ALL_MOOD_COMPOSITION_PACK_ID,
  normalizeAllMoodCompositionPack,
} from './penny-all-mood-composition.mjs';
import { isPennyAnimationFeatureEnabled } from './penny-animation-policy.mjs';

export const ALL_MOOD_IDLE_PACK_URL = '/sprites/packs/penny-2d25d-all-mood-idle-m5.2-v1/manifest.json';
export const ALL_MOOD_IDLE_PACK_ID = 'penny-registered-layered-all-mood-idle-m5.2-v1';
export const ALL_MOOD_IDLE_FEATURE_PARAM = 'pennyAllMoodIdle';
const CONTROL_ROOT = '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/';
const CONTROL_IDS = Object.freeze(['eyes_closed', 'eyes_half', 'gaze_left', 'gaze_right', 'eye_sparkle_excited', 'eye_sparkle_surprised']);

function safeControlPath(value = '') {
  return typeof value === 'string' && value.startsWith(CONTROL_ROOT) && !value.includes('\\') && !/[?#]/.test(value) && !decodeURIComponent(value).split('/').some((part) => part === '.' || part === '..');
}
function clamp(value, min, max, fallback) { const number = Number(value); return Number.isFinite(number) && number >= min && number <= max ? number : fallback; }
function now(windowRef) { return windowRef?.performance?.now?.() ?? Date.now(); }
function raf(windowRef, callback) { return typeof windowRef?.requestAnimationFrame === 'function' ? windowRef.requestAnimationFrame(callback) : windowRef?.setTimeout?.(() => callback(now(windowRef)), 16) || 0; }
function cancelRaf(windowRef, id) { if (!id) return; if (typeof windowRef?.cancelAnimationFrame === 'function') windowRef.cancelAnimationFrame(id); else windowRef?.clearTimeout?.(id); }
function reduced(windowRef) { return windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; }
function bounded(list, value, limit) { list.push(value); if (list.length > limit) list.splice(0, list.length - limit); }
function mode(value) { return ['off', 'subtle', 'full'].includes(value) ? value : 'full'; }

export function isAllMoodIdleFeatureEnabled(windowRef = globalThis.window) {
  return isPennyAnimationFeatureEnabled(windowRef, ALL_MOOD_IDLE_FEATURE_PARAM, { globalFlag: '__PENNY_ENABLE_ALL_MOOD_IDLE__', aliases: ['pennyAllMoodMouth', 'pennyAudioAlignedVisemes', 'pennyPersonalityMotion'] });
}

export function normalizeAllMoodIdlePack(value, compositionPack) {
  const composition = compositionPack?.normalized ? compositionPack : normalizeAllMoodCompositionPack(compositionPack);
  if (!value || value.id !== ALL_MOOD_IDLE_PACK_ID || Number(value.schemaVersion) !== 1 || value.defaultEnabled !== true || value.desktopVessel !== 'D') throw new Error('Unexpected all-mood idle pack');
  if (value.compositionPack?.id !== ALL_MOOD_COMPOSITION_PACK_ID || value.compositionPack?.assetRoot !== CONTROL_ROOT || value.sources?.gateA11?.sha256 !== '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217' || value.sources?.eightMoodV14?.sha256 !== 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7') throw new Error('All-mood idle source receipt differs');
  const controls = {};
  for (const entry of value.controls || []) {
    if (!entry || !CONTROL_IDS.includes(entry.id) || controls[entry.id] || !safeControlPath(`${CONTROL_ROOT}${entry.src || ''}`) || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || !/^[a-f0-9]{64}$/i.test(entry.sha256 || '')) throw new Error(`Unsafe all-mood idle control: ${entry?.id || 'unknown'}`);
    controls[entry.id] = Object.freeze({ ...entry, src: `${CONTROL_ROOT}${entry.src}`, sha256: entry.sha256.toLowerCase() });
  }
  if (Object.keys(controls).length !== CONTROL_IDS.length) throw new Error('All-mood idle controls differ');
  const motion = value.motion || {};
  const normalizedMotion = Object.freeze({
    breath: Object.freeze({ periodMs: clamp(motion.breath?.periodMs, 3600, 4400, 4000), amplitudeYCssPx: clamp(motion.breath?.amplitudeYCssPx, 0, 2, 2) }),
    rearHair: Object.freeze({ amplitudeXCssPx: clamp(motion.rearHair?.amplitudeXCssPx, 0, 2, 2), amplitudeYCssPx: clamp(motion.rearHair?.amplitudeYCssPx, 0, 1, 1), lagMs: clamp(motion.rearHair?.lagMs, 80, 130, 100) }),
    blink: Object.freeze({ intervalMinMs: clamp(motion.blink?.intervalMinMs, 2200, 4200, 2500), intervalMaxMs: clamp(motion.blink?.intervalMaxMs, 2200, 4200, 3200), halfCloseMs: clamp(motion.blink?.halfCloseMs, 55, 85, 65), closedMs: clamp(motion.blink?.closedMs, 55, 95, 75), halfOpenMs: clamp(motion.blink?.halfOpenMs, 55, 95, 75), openSettleMs: clamp(motion.blink?.openSettleMs, 55, 85, 65) }),
    gaze: Object.freeze({ holdMinMs: clamp(motion.gaze?.holdMinMs, 700, 1800, 800), holdMaxMs: clamp(motion.gaze?.holdMaxMs, 700, 1800, 1500), intervalMinMs: clamp(motion.gaze?.intervalMinMs, 3800, 7200, 4200), intervalMaxMs: clamp(motion.gaze?.intervalMaxMs, 3800, 7200, 6800) }),
    accent: Object.freeze({ periodMs: clamp(motion.accent?.periodMs, 4000, 7000, 5200), minOpacity: clamp(motion.accent?.minOpacity, 0, 0.2, 0.08), maxOpacity: clamp(motion.accent?.maxOpacity, 0.2, 0.45, 0.32) }),
  });
  if (normalizedMotion.blink.intervalMinMs > normalizedMotion.blink.intervalMaxMs || normalizedMotion.gaze.holdMinMs > normalizedMotion.gaze.holdMaxMs || normalizedMotion.gaze.intervalMinMs > normalizedMotion.gaze.intervalMaxMs || normalizedMotion.accent.minOpacity > normalizedMotion.accent.maxOpacity) throw new Error('All-mood idle timing bounds are inverted');
  const policy = {};
  for (const mood of ALL_MOOD_PUBLIC) {
    const entry = value.moodPolicy?.[mood];
    const accent = entry?.accent;
    if (!entry || entry.physical !== true || typeof entry.blink !== 'boolean' || !['wander', 'rest-locked'].includes(entry.gaze) || !['none', 'sparkle', 'wink-rest-locked'].includes(accent)) throw new Error(`Unsafe all-mood idle policy: ${mood}`);
    if ((accent === 'sparkle' && !['excited', 'surprised'].includes(mood)) || (accent === 'wink-rest-locked' && mood !== 'flirty')) throw new Error(`Unexpected all-mood idle accent: ${mood}`);
    policy[mood] = Object.freeze({ physical: true, blink: entry.blink, gaze: entry.gaze, accent });
  }
  if (Object.keys(value.moodPolicy || {}).some((mood) => !ALL_MOOD_PUBLIC.includes(mood)) || value.scope?.tier !== 'M5.2' || value.scope?.autonomousIdleOnly !== true || value.scope?.staticRestFallback !== true || value.scope?.normalDesktopDefaultOn !== true || !Array.isArray(value.scope?.explicitlyExcluded)) throw new Error('All-mood idle scope differs');
  return Object.freeze({ normalized: true, id: value.id, defaultEnabled: value.defaultEnabled, controls: Object.freeze(controls), motion: normalizedMotion, moodPolicy: Object.freeze(policy), scope: Object.freeze({ ...value.scope }) });
}

export async function loadAllMoodIdlePack({ fetchFn = globalThis.fetch, url = ALL_MOOD_IDLE_PACK_URL, compositionPack } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('All-mood idle manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`All-mood idle manifest request failed: ${response?.status || 'unknown'}`);
  return normalizeAllMoodIdlePack(await response.json(), compositionPack);
}

export function shouldUseAllMoodIdle({ windowRef = globalThis.window, documentRef = globalThis.document, compositionPack = null, idlePack = null, mood = '', motionMode = 'full' } = {}) {
  const desktop = windowRef?.matchMedia ? windowRef.matchMedia('(min-width: 1121px)').matches : Number(windowRef?.innerWidth || 0) >= 1121;
  return Boolean(compositionPack?.normalized && compositionPack.defaultEnabled === true && idlePack?.normalized && idlePack.defaultEnabled === true && ALL_MOOD_PUBLIC.includes(mood) && mode(motionMode) !== 'off' && isAllMoodIdleFeatureEnabled(windowRef) && desktop && documentRef?.documentElement?.dataset?.vesselFit === 'D');
}

export function createAllMoodIdleController(root, { windowRef = globalThis.window, documentRef = globalThis.document, compositionPack, idlePack, motionMode = 'full', randomFn = Math.random, onFallback = null } = {}) {
  if (!root || !compositionPack || !idlePack) return null;
  const composition = compositionPack.normalized ? compositionPack : normalizeAllMoodCompositionPack(compositionPack);
  const pack = idlePack.normalized ? idlePack : normalizeAllMoodIdlePack(idlePack, composition);
  const mood = root.dataset?.compositionMood;
  const policy = pack.moodPolicy[mood];
  const documentForRoot = root.ownerDocument || documentRef;
  const stack = root.querySelector?.('.penny-layered-stack');
  const nodes = { backHair: root.querySelector?.('[data-composition-asset="back-hair"]'), torso: root.querySelector?.('[data-composition-asset="torso"]'), frontHair: root.querySelector?.('[data-composition-asset="front-hair"]') };
  if (!policy || !stack || !nodes.backHair || !nodes.torso || !nodes.frontHair || typeof documentForRoot?.createElement !== 'function') { root.dataset.layeredState = 'fallback'; onFallback?.('incomplete-idle-dom'); return null; }
  const slot = (id) => {
    const image = documentForRoot.createElement('img');
    image.className = `penny-layer penny-idle-control penny-idle-${id.replaceAll('_', '-')}`;
    image.dataset.idleControl = id;
    image.src = pack.controls[id].src;
    image.alt = '';
    image.decoding = 'async';
    image.draggable = false;
    image.setAttribute?.('aria-hidden', 'true');
    image.style.opacity = '0';
    // Mood overlays are the final rest layer. Dynamic eye/gaze controls must
    // sit above that painted rest face or they remain present-but-invisible.
    stack.insertBefore(image, null);
    return image;
  };
  const controls = {};
  if (policy.blink) controls.eyes = slot('eyes_closed');
  if (policy.gaze === 'wander') controls.gaze = slot('gaze_left');
  if (policy.accent === 'sparkle') controls.sparkle = slot(`eye_sparkle_${mood}`);
  const imageNodes = [...root.querySelectorAll('img[data-composition-asset]'), ...Object.values(controls)];
  const normalizedMode = mode(motionMode);
  const scale = normalizedMode === 'subtle' ? 0.5 : 1;
  const state = { alive: true, ready: false, running: false, failed: false, rafId: 0, startedAt: now(windowRef), pausedAt: null, nextBlinkAt: null, blinkStartedAt: null, nextGazeAt: null, gazeUntil: null, gaze: 'rest', events: [], samples: [] };
  root.dataset.layeredState = 'loading'; root.dataset.layeredReady = '0'; root.dataset.motionMode = normalizedMode; root.dataset.motionPolicy = `${mood}:${policy.blink ? 'blink' : 'rest-eyes'}:${policy.gaze}:${policy.accent}`;
  const report = (type, detail = {}) => bounded(state.events, { atMs: Math.round(now(windowRef)), type, ...detail }, 96);
  const randomBetween = (min, max) => min + ((typeof randomFn === 'function' ? randomFn() : Math.random()) * (max - min));
  const hide = (node) => { if (node) { node.style.opacity = '0'; node.setAttribute?.('aria-hidden', 'true'); } };
  const show = (node, opacity = 1) => { if (node) { node.style.opacity = String(opacity); node.setAttribute?.('aria-hidden', 'false'); } };
  const resetFace = () => { state.blinkStartedAt = null; state.gazeUntil = null; state.gaze = 'rest'; hide(controls.eyes); hide(controls.gaze); hide(controls.sparkle); };
  const stop = () => { if (state.rafId) cancelRaf(windowRef, state.rafId); state.rafId = 0; state.running = false; };
  const fallback = (reason) => { if (state.failed) return; state.failed = true; stop(); resetFace(); nodes.torso.style.transform = ''; nodes.backHair.style.transform = ''; root.dataset.layeredState = 'fallback'; root.dataset.layeredReady = '0'; report('fallback', { reason }); onFallback?.(reason); };
  const scheduleBlink = (time) => { if (policy.blink) state.nextBlinkAt = time + randomBetween(pack.motion.blink.intervalMinMs, pack.motion.blink.intervalMaxMs); };
  const scheduleGaze = (time) => { if (policy.gaze === 'wander' && normalizedMode === 'full') state.nextGazeAt = time + randomBetween(pack.motion.gaze.intervalMinMs, pack.motion.gaze.intervalMaxMs); };
  const updateFace = (time) => {
    if (policy.blink && state.blinkStartedAt !== null) {
      const elapsed = time - state.blinkStartedAt; const blink = pack.motion.blink; const first = blink.halfCloseMs; const second = first + blink.closedMs; const third = second + blink.halfOpenMs; const fourth = third + blink.openSettleMs;
      if (elapsed < first) { controls.eyes.src = pack.controls.eyes_half.src; show(controls.eyes); }
      else if (elapsed < second) { controls.eyes.src = pack.controls.eyes_closed.src; show(controls.eyes); }
      else if (elapsed < third) { controls.eyes.src = pack.controls.eyes_half.src; show(controls.eyes); }
      else if (elapsed < fourth) { hide(controls.eyes); }
      else { hide(controls.eyes); state.blinkStartedAt = null; scheduleBlink(time); report('blink-complete', { nextBlinkAt: Math.round(state.nextBlinkAt) }); }
    } else if (policy.blink && time >= state.nextBlinkAt) { hide(controls.gaze); state.gazeUntil = null; state.blinkStartedAt = time; report('blink-start'); }
    if (policy.gaze !== 'wander' || normalizedMode !== 'full' || state.blinkStartedAt !== null) return;
    if (state.gazeUntil !== null && time >= state.gazeUntil) { hide(controls.gaze); state.gaze = 'rest'; state.gazeUntil = null; scheduleGaze(time); report('gaze-rest'); }
    else if (state.gazeUntil === null && time >= state.nextGazeAt) { const left = (typeof randomFn === 'function' ? randomFn() : Math.random()) < 0.5; controls.gaze.src = left ? pack.controls.gaze_left.src : pack.controls.gaze_right.src; show(controls.gaze); state.gaze = left ? 'left' : 'right'; state.gazeUntil = time + randomBetween(pack.motion.gaze.holdMinMs, pack.motion.gaze.holdMaxMs); report('gaze-start', { state: state.gaze }); }
  };
  const sample = (time, torsoY, hairX, hairY) => { const previous = state.samples[state.samples.length - 1]; if (!previous || time - previous.atMs >= 100) bounded(state.samples, { atMs: Math.round(time), torsoY: Number(torsoY.toFixed(3)), hairX: Number(hairX.toFixed(3)), hairY: Number(hairY.toFixed(3)), gaze: state.gaze, blink: state.blinkStartedAt !== null }, 240); };
  const frame = (time) => { if (!state.alive || state.failed || documentRef?.visibilityState === 'hidden') { stop(); return; } if (reduced(windowRef)) { stop(); resetFace(); nodes.torso.style.transform = ''; nodes.backHair.style.transform = ''; root.dataset.layeredState = 'reduced-static'; report('reduced-motion'); return; } const elapsed = time - state.startedAt; const phase = (elapsed / pack.motion.breath.periodMs) * Math.PI * 2; const hairPhase = ((elapsed - pack.motion.rearHair.lagMs) / pack.motion.breath.periodMs) * Math.PI * 2; const torsoY = Math.sin(phase) * pack.motion.breath.amplitudeYCssPx * scale; const hairX = Math.sin(hairPhase) * pack.motion.rearHair.amplitudeXCssPx * scale; const hairY = Math.sin(hairPhase) * pack.motion.rearHair.amplitudeYCssPx * scale; nodes.torso.style.transform = `translate3d(0, ${torsoY.toFixed(3)}px, 0)`; nodes.backHair.style.transform = `translate3d(${hairX.toFixed(3)}px, ${hairY.toFixed(3)}px, 0)`; if (controls.sparkle) { const pulse = (Math.sin((elapsed / pack.motion.accent.periodMs) * Math.PI * 2) + 1) / 2; show(controls.sparkle, pack.motion.accent.minOpacity + ((pack.motion.accent.maxOpacity - pack.motion.accent.minOpacity) * pulse)); } updateFace(time); sample(time, torsoY, hairX, hairY); state.rafId = raf(windowRef, frame); };
  const start = () => { if (!state.alive || state.failed || !state.ready || state.running || reduced(windowRef) || documentRef?.visibilityState === 'hidden') return false; state.running = true; const time = now(windowRef); if (state.nextBlinkAt === null) scheduleBlink(time); if (state.nextGazeAt === null) scheduleGaze(time); state.rafId = raf(windowRef, frame); report('start'); return true; };
  const visibility = () => { if (documentRef?.visibilityState === 'hidden') { state.pausedAt = now(windowRef); stop(); resetFace(); report('visibility-hidden'); } else if (state.pausedAt !== null) { const time = now(windowRef); state.startedAt += time - state.pausedAt; state.pausedAt = null; scheduleBlink(time); scheduleGaze(time); report('visibility-resumed'); start(); } };
  const ready = () => { if (!state.alive || state.failed || state.ready) return; state.ready = true; root.dataset.layeredReady = '1'; root.dataset.layeredState = reduced(windowRef) ? 'reduced-static' : 'idle-running'; report('assets-ready', { assetCount: imageNodes.length, mood }); start(); };
  let remaining = imageNodes.length;
  for (const image of imageNodes) { image.addEventListener?.('error', (event) => fallback(`asset-error:${event.currentTarget?.dataset?.idleControl || event.currentTarget?.dataset?.compositionAsset || 'unknown'}`), { once: true }); if (image.complete) { if (!image.naturalWidth) fallback(`asset-error:${image.dataset?.idleControl || image.dataset?.compositionAsset || 'unknown'}`); else remaining -= 1; } else image.addEventListener?.('load', () => { remaining -= 1; if (remaining === 0) ready(); }, { once: true }); }
  if (remaining === 0) ready();
  documentRef?.addEventListener?.('visibilitychange', visibility);
  return Object.freeze({ destroy() { if (!state.alive) return; state.alive = false; stop(); resetFace(); nodes.torso.style.transform = ''; nodes.backHair.style.transform = ''; documentRef?.removeEventListener?.('visibilitychange', visibility); }, setVoicePlayback() { return 'rest'; }, handleResize() { report('resize'); }, getDiagnostics() { return { state: root.dataset.layeredState, ready: state.ready, running: state.running, failed: state.failed, mood, policy, nodeCount: imageNodes.length, eventCount: state.events.length, sampleCount: state.samples.length, events: [...state.events], samples: [...state.samples] }; } });
}
