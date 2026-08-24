/** M5.3 mouth vocabulary. It owns manually selected mouth poses only, never voice, text, or timing. */
import { ALL_MOOD_PUBLIC, ALL_MOOD_COMPOSITION_PACK_ID, normalizeAllMoodCompositionPack } from './penny-all-mood-composition.mjs';
import { ALL_MOOD_IDLE_PACK_ID, normalizeAllMoodIdlePack, createAllMoodIdleController } from './penny-all-mood-idle.mjs';
import { isPennyAnimationFeatureEnabled } from './penny-animation-policy.mjs';

export const ALL_MOOD_MOUTH_VOCABULARY_PACK_URL = '/sprites/packs/penny-2d25d-all-mood-mouth-vocabulary-m5.3-v1/manifest.json';
export const ALL_MOOD_MOUTH_VOCABULARY_PACK_ID = 'penny-registered-layered-all-mood-mouth-vocabulary-m5.3-v1';
export const ALL_MOOD_MOUTH_VOCABULARY_FEATURE_PARAM = 'pennyAllMoodMouth';
const CONTROL_ROOT = '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/';
const POSES = Object.freeze(['closed', 'narrow', 'open', 'round']);

function safePath(value = '') { return typeof value === 'string' && value.startsWith(CONTROL_ROOT) && !value.includes('\\') && !/[?#]/.test(value) && !decodeURIComponent(value).split('/').some((part) => part === '.' || part === '..'); }
function validHash(value) { return /^[a-f0-9]{64}$/i.test(value || ''); }
function desktop(windowRef) { return windowRef?.matchMedia ? windowRef.matchMedia('(min-width: 1121px)').matches : Number(windowRef?.innerWidth || 0) >= 1121; }

export function isAllMoodMouthVocabularyFeatureEnabled(windowRef = globalThis.window) {
  return isPennyAnimationFeatureEnabled(windowRef, ALL_MOOD_MOUTH_VOCABULARY_FEATURE_PARAM, { globalFlag: '__PENNY_ENABLE_ALL_MOOD_MOUTH_VOCABULARY__', aliases: ['pennyPersonalityMotion'] });
}

export function normalizeAllMoodMouthVocabularyPack(value, compositionPack, idlePack) {
  const composition = compositionPack?.normalized ? compositionPack : normalizeAllMoodCompositionPack(compositionPack);
  const idle = idlePack?.normalized ? idlePack : normalizeAllMoodIdlePack(idlePack, composition);
  if (!value || value.id !== ALL_MOOD_MOUTH_VOCABULARY_PACK_ID || Number(value.schemaVersion) !== 1 || value.defaultEnabled !== true || value.desktopVessel !== 'D') throw new Error('Unexpected all-mood mouth vocabulary pack');
  if (value.compositionPack?.id !== ALL_MOOD_COMPOSITION_PACK_ID || value.compositionPack?.assetRoot !== CONTROL_ROOT || value.idlePack?.id !== ALL_MOOD_IDLE_PACK_ID || value.sources?.gateA11?.sha256 !== '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217' || value.sources?.eightMoodV14?.sha256 !== 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7' || value.sources?.expressionSheet3dPreproductionV11?.sha256 !== 'b7aa79c032eb911b1074c4faa2766d2aae2405eebc2c6d20a271e115282f7fb9') throw new Error('All-mood mouth vocabulary source receipt differs');
  const poses = {};
  for (const entry of value.poses || []) {
    if (!entry || !POSES.includes(entry.id) || poses[entry.id] || !safePath(`${CONTROL_ROOT}${entry.src || ''}`) || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || !validHash(entry.sha256) || typeof entry.sourceControl !== 'string' || !['closure', 'narrow', 'open', 'round'].includes(entry.role)) throw new Error(`Unsafe mouth vocabulary pose: ${entry?.id || 'unknown'}`);
    poses[entry.id] = Object.freeze({ ...entry, src: `${CONTROL_ROOT}${entry.src}`, sha256: entry.sha256.toLowerCase() });
  }
  if (Object.keys(poses).length !== POSES.length) throw new Error('All-mood mouth vocabulary pose count differs');
  const moodPolicy = {};
  for (const mood of ALL_MOOD_PUBLIC) {
    const policy = value.moodPolicy?.[mood];
    if (!policy || policy.restSource !== composition.moods[mood]?.restMouth || JSON.stringify(policy.poses) !== JSON.stringify(POSES)) throw new Error(`Unsafe mouth vocabulary policy: ${mood}`);
    moodPolicy[mood] = Object.freeze({ restSource: policy.restSource, poses: Object.freeze([...policy.poses]) });
  }
  if (Object.keys(value.moodPolicy || {}).some((mood) => !ALL_MOOD_PUBLIC.includes(mood)) || value.scope?.tier !== 'M5.3' || value.scope?.normalDesktopDefaultOn !== true || value.scope?.staticRestFallback !== true || value.scope?.exactRestRestoration !== true || !Array.isArray(value.scope?.explicitlyExcluded)) throw new Error('All-mood mouth vocabulary scope differs');
  return Object.freeze({ normalized: true, id: value.id, defaultEnabled: value.defaultEnabled, poses: Object.freeze(poses), moodPolicy: Object.freeze(moodPolicy), composition, idle, scope: Object.freeze({ ...value.scope }) });
}

export async function loadAllMoodMouthVocabularyPack({ fetchFn = globalThis.fetch, url = ALL_MOOD_MOUTH_VOCABULARY_PACK_URL, compositionPack, idlePack } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('All-mood mouth vocabulary manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`All-mood mouth vocabulary manifest request failed: ${response?.status || 'unknown'}`);
  return normalizeAllMoodMouthVocabularyPack(await response.json(), compositionPack, idlePack);
}

export function shouldUseAllMoodMouthVocabulary({ windowRef = globalThis.window, documentRef = globalThis.document, compositionPack = null, idlePack = null, mouthVocabularyPack = null, mood = '', motionMode = 'full' } = {}) {
  return Boolean(compositionPack?.normalized && compositionPack.defaultEnabled === true && idlePack?.normalized && idlePack.defaultEnabled === true && mouthVocabularyPack?.normalized && mouthVocabularyPack.defaultEnabled === true && ALL_MOOD_PUBLIC.includes(mood) && motionMode !== 'off' && isAllMoodMouthVocabularyFeatureEnabled(windowRef) && desktop(windowRef) && documentRef?.documentElement?.dataset?.vesselFit === 'D');
}

export function createAllMoodMouthVocabularyController(root, { windowRef = globalThis.window, documentRef = globalThis.document, compositionPack, idlePack, mouthVocabularyPack, motionMode = 'full', onFallback = null } = {}) {
  if (!root || !compositionPack || !idlePack || !mouthVocabularyPack) return null;
  const pack = mouthVocabularyPack.normalized ? mouthVocabularyPack : normalizeAllMoodMouthVocabularyPack(mouthVocabularyPack, compositionPack, idlePack);
  const mood = root.dataset?.compositionMood;
  const policy = pack.moodPolicy[mood];
  const doc = root.ownerDocument || documentRef;
  const stack = root.querySelector?.('.penny-layered-stack');
  const frontHair = root.querySelector?.('[data-composition-asset="front-hair"]');
  if (!policy || !stack || !frontHair || typeof doc?.createElement !== 'function') { root.dataset.layeredState = 'fallback'; onFallback?.('incomplete-mouth-vocabulary-dom'); return null; }
  let failed = false;
  let idleController = null;
  const fail = (reason) => {
    if (failed) return;
    failed = true;
    idleController?.destroy?.();
    for (const node of Object.values(nodes)) { node.style.opacity = '0'; node.setAttribute?.('aria-hidden', 'true'); }
    root.dataset.layeredState = 'fallback'; root.dataset.layeredReady = '0'; root.dataset.mouthPose = 'rest'; onFallback?.(reason);
  };
  idleController = createAllMoodIdleController(root, { windowRef, documentRef: doc, compositionPack, idlePack, motionMode, onFallback: fail });
  if (!idleController || failed) return null;
  const nodes = {};
  for (const pose of POSES) {
    const image = doc.createElement('img');
    image.className = `penny-layer penny-mouth-vocabulary-control penny-mouth-pose-${pose}`;
    image.dataset.mouthPose = pose;
    image.src = pack.poses[pose].src;
    image.alt = ''; image.decoding = 'async'; image.draggable = false;
    image.setAttribute?.('aria-hidden', 'true'); image.style.opacity = '0';
    // The final mood overlay contains the static rest mouth. Append dynamic
    // viseme images above it; inserting before front hair leaves the overlay
    // to paint a permanently still mouth over every pose.
    stack.insertBefore(image, null); nodes[pose] = image;
  }
  let activePose = 'rest';
  const setMouthPose = (next = 'rest') => {
    const pose = POSES.includes(next) ? next : 'rest';
    if (failed) return 'rest';
    for (const [id, node] of Object.entries(nodes)) { const active = id === pose; node.style.opacity = active ? '1' : '0'; node.setAttribute?.('aria-hidden', active ? 'false' : 'true'); }
    activePose = pose; root.dataset.mouthPose = pose; return pose;
  };
  let remaining = Object.keys(nodes).length;
  for (const [pose, image] of Object.entries(nodes)) {
    image.addEventListener?.('error', () => fail(`asset-error:mouth-${pose}`), { once: true });
    if (image.complete) { if (!image.naturalWidth) fail(`asset-error:mouth-${pose}`); else remaining -= 1; }
    else image.addEventListener?.('load', () => { remaining -= 1; if (remaining === 0 && !failed) { root.dataset.layeredState = 'mouth-vocabulary-ready'; root.dataset.layeredReady = '1'; } }, { once: true });
  }
  if (!failed && remaining === 0) { root.dataset.layeredState = 'mouth-vocabulary-ready'; root.dataset.layeredReady = '1'; }
  setMouthPose('rest');
  return Object.freeze({ destroy() { setMouthPose('rest'); idleController.destroy?.(); }, setMouthPose, setVoicePlayback() { return 'rest'; }, handleResize() { idleController.handleResize?.(); }, getDiagnostics() { return { ...idleController.getDiagnostics?.(), state: root.dataset.layeredState, ready: root.dataset.layeredReady === '1', failed, mood, mouth: { pose: activePose, controls: Object.keys(nodes).length, voiceOwnership: 'not-owned' } }; } });
}
