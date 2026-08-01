/** Exact, opt-in all-mood rest composition. Slice 8 deliberately has no animation or voice ownership. */
export const ALL_MOOD_COMPOSITION_PACK_URL = '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/manifest.json';
export const ALL_MOOD_COMPOSITION_FEATURE_PARAM = 'pennyAllMoodComposition';
export const ALL_MOOD_IDLE_FEATURE_PARAM = 'pennyAllMoodIdle';
export const ALL_MOOD_MOUTH_VOCABULARY_FEATURE_PARAM = 'pennyAllMoodMouth';
export const ALL_MOOD_COMPOSITION_PACK_ID = 'penny-registered-layered-all-mood-composition-m5.1-v1';
export const ALL_MOOD_PUBLIC = Object.freeze(['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed']);
const ROOT = '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/';
const REST = Object.freeze(['back-hair', 'torso', 'head-face', 'neck-headphones-choker', 'front-hair', 'overlay-{mood}']);

function safePath(value = '') {
  return typeof value === 'string' && value.startsWith(ROOT) && !value.includes('\\') && !/[?#]/.test(value) && !decodeURIComponent(value).split('/').some((part) => part === '.' || part === '..');
}
function feature(windowRef) {
  if (windowRef?.__PENNY_ENABLE_ALL_MOOD_COMPOSITION__ === true || windowRef?.__PENNY_ENABLE_AUDIO_ALIGNED_VISEMES__ === true) return true;
  try {
    const query = new URLSearchParams(windowRef?.location?.search || '');
    return query.get(ALL_MOOD_COMPOSITION_FEATURE_PARAM) === '1' || query.get(ALL_MOOD_IDLE_FEATURE_PARAM) === '1' || query.get(ALL_MOOD_MOUTH_VOCABULARY_FEATURE_PARAM) === '1' || query.get('pennyAudioAlignedVisemes') === '1' || query.get('pennyPersonalityMotion') === '1';
  } catch { return false; }
}
export function isAllMoodCompositionFeatureEnabled(windowRef = globalThis.window) { return feature(windowRef); }
export function shouldUseAllMoodComposition({ windowRef = globalThis.window, documentRef = globalThis.document, compositionPack = null, mood = '' } = {}) {
  const desktop = windowRef?.matchMedia ? windowRef.matchMedia('(min-width: 1121px)').matches : Number(windowRef?.innerWidth || 0) >= 1121;
  return Boolean(compositionPack?.normalized && ALL_MOOD_PUBLIC.includes(mood) && feature(windowRef) && desktop && documentRef?.documentElement?.dataset?.vesselFit === 'D');
}
export function normalizeAllMoodCompositionPack(value) {
  if (!value || value.id !== ALL_MOOD_COMPOSITION_PACK_ID || Number(value.schemaVersion) !== 1 || value.renderMode !== 'registered-layered') throw new Error('Unexpected all-mood composition pack');
  if (value.defaultEnabled !== false || value.desktopVessel !== 'D' || value.canvas?.width !== 1024 || value.canvas?.height !== 1024 || JSON.stringify(value.canvas?.origin) !== '[0,0]' || value.canvas?.color !== 'RGBA') throw new Error('All-mood composition registration differs');
  if (value.sources?.gateA11?.sha256 !== '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217' || value.sources?.eightMoodV14?.sha256 !== 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7') throw new Error('All-mood source receipt differs');
  if (value.assetRoot !== ROOT || !Array.isArray(value.assets) || value.assets.length !== 13) throw new Error('All-mood asset receipt count differs');
  const assets = {};
  for (const asset of value.assets) {
    if (!asset || typeof asset.id !== 'string' || assets[asset.id] || !safePath(`${ROOT}${asset.src || ''}`) || !Number.isInteger(asset.bytes) || asset.bytes <= 0 || !/^[a-f0-9]{64}$/i.test(asset.sha256 || '')) throw new Error(`Unsafe all-mood asset: ${asset?.id || 'unknown'}`);
    assets[asset.id] = Object.freeze({ ...asset, src: `${ROOT}${asset.src}` });
  }
  const controls = value.registeredControls;
  if (!controls || typeof controls !== 'object') throw new Error('Missing registered control map');
  const normalizedControls = {};
  for (const [id, src] of Object.entries(controls)) {
    if (!/^[a-z0-9_]+$/i.test(id) || !safePath(`${ROOT}${src || ''}`)) throw new Error(`Unsafe all-mood control: ${id || 'unknown'}`);
    normalizedControls[id] = `${ROOT}${src}`;
  }
  const moods = {};
  for (const mood of ALL_MOOD_PUBLIC) {
    const entry = value.moods?.[mood];
    const expected = REST.map((id) => id.replace('{mood}', mood));
    if (!entry || JSON.stringify(entry.restLayerOrder) !== JSON.stringify(expected) || !assets[`overlay-${mood}`] || !Array.isArray(entry.controlsBackToFront) || !entry.controlsBackToFront.length || !entry.controlsBackToFront.every((id) => normalizedControls[id]) || !entry.controlsBackToFront.includes(entry.restMouth) || entry.fallback !== `/sprites/packs/penny-2d25d-v1.4/composites/${mood}.png`) throw new Error(`Unsafe all-mood composition: ${mood}`);
    moods[mood] = Object.freeze({ ...entry, restLayerOrder: Object.freeze([...entry.restLayerOrder]), controlsBackToFront: Object.freeze([...entry.controlsBackToFront]) });
  }
  if (Object.keys(value.moods || {}).some((mood) => !ALL_MOOD_PUBLIC.includes(mood)) || value.scope?.staticRestOnly !== true) throw new Error('Unexpected all-mood composition policy');
  return Object.freeze({ normalized: true, id: value.id, renderMode: value.renderMode, assets: Object.freeze(assets), controls: Object.freeze(normalizedControls), moods: Object.freeze(moods) });
}
export async function loadAllMoodCompositionPack({ fetchFn = globalThis.fetch, url = ALL_MOOD_COMPOSITION_PACK_URL } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('Composition manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`Composition manifest request failed: ${response?.status || 'unknown'}`);
  return normalizeAllMoodCompositionPack(await response.json());
}
export function createAllMoodCompositionController(root, { onFallback = null } = {}) {
  if (!root) return null;
  const images = [...root.querySelectorAll('img[data-composition-asset]')];
  if (images.length !== 6) { root.dataset.layeredState = 'fallback'; onFallback?.('incomplete-composition-dom'); return null; }
  let alive = true; let remaining = images.length;
  const fallback = (reason) => { if (!alive) return; root.dataset.layeredState = 'fallback'; root.dataset.layeredReady = '0'; onFallback?.(reason); };
  const ready = () => { if (alive && remaining === 0) { root.dataset.layeredState = 'rest-static'; root.dataset.layeredReady = '1'; } };
  for (const image of images) { image.addEventListener('error', () => fallback(`asset-error:${image.dataset.compositionAsset || 'unknown'}`), { once: true }); if (image.complete) { if (!image.naturalWidth) fallback(`asset-error:${image.dataset.compositionAsset || 'unknown'}`); else remaining -= 1; } else image.addEventListener('load', () => { remaining -= 1; ready(); }, { once: true }); }
  ready();
  return Object.freeze({ destroy() { alive = false; }, setVoicePlayback() { return 'rest'; }, getDiagnostics() { return { state: root.dataset.layeredState, ready: root.dataset.layeredReady === '1', nodeCount: images.length, motion: 'not-enabled' }; } });
}
