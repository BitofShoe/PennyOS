/**
 * Narrow, opt-in registered-layer motion for the approved calm Penny asset.
 * This module never creates art or expands the face-control policy beyond the
 * Gate A.1.1 blink and gaze controls declared in its typed motion manifest.
 */

export const REGISTERED_LAYERED_MOTION_PACK_URL = '/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/manifest.json';
export const REGISTERED_LAYERED_MOTION_PACK_ID = 'penny-registered-layered-motion-gate-a1.1-v1';
export const REGISTERED_LAYERED_FEATURE_PARAM = 'pennyLayeredMotion';
export const REGISTERED_LAYERED_DIAGNOSTICS_PARAM = 'pennyMotionDiagnostics';
export const REGISTERED_LAYERED_RENDER_MODE = 'registered-layered';

const REQUIRED_ASSET_IDS = Object.freeze([
  'back-hair',
  'torso',
  'head-face',
  'calm-overlay',
  'eyes-open',
  'eyes-half',
  'eyes-closed',
  'gaze-center',
  'gaze-left',
  'gaze-right',
  'neck-headphones-choker',
  'front-hair',
]);
const REQUIRED_LAYER_ORDER = Object.freeze([
  'back-hair',
  'torso',
  'head-face',
  'calm-overlay',
  'eyes',
  'gaze',
  'neck-headphones-choker',
  'front-hair',
]);

function normalizeString(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const text = value.trim();
  return text || fallback;
}

function isSafeSpritePath(value = '') {
  const text = normalizeString(value);
  if (!text.startsWith('/sprites/') || text.includes('\\') || /[?#]/.test(text)) return false;
  try {
    return !decodeURIComponent(text).split('/').some((part) => part === '.' || part === '..');
  } catch {
    return false;
  }
}

function finiteWithin(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function queryParams(windowRef) {
  try {
    return new URLSearchParams(windowRef?.location?.search || '');
  } catch {
    return new URLSearchParams();
  }
}

export function isRegisteredLayeredFeatureEnabled(windowRef = globalThis.window) {
  if (windowRef?.__PENNY_ENABLE_REGISTERED_LAYERED_MOTION__ === true) return true;
  return queryParams(windowRef).get(REGISTERED_LAYERED_FEATURE_PARAM) === '1';
}

export function isRegisteredLayeredDesktopVessel({ windowRef = globalThis.window, documentRef = globalThis.document } = {}) {
  const vessel = documentRef?.documentElement?.dataset?.vesselFit;
  const desktop = windowRef?.matchMedia
    ? windowRef.matchMedia('(min-width: 1121px)').matches
    : Number(windowRef?.innerWidth || 0) >= 1121;
  return vessel === 'D' && desktop;
}

export function shouldUseRegisteredLayeredMotion({ windowRef = globalThis.window, documentRef = globalThis.document, motionPack = null, mood = '' } = {}) {
  return Boolean(
    motionPack
      && mood === 'calm'
      && isRegisteredLayeredFeatureEnabled(windowRef)
      && isRegisteredLayeredDesktopVessel({ windowRef, documentRef }),
  );
}

export function normalizeRegisteredLayeredMotionPack(value) {
  if (!value || typeof value !== 'object') throw new Error('Motion pack must be an object');
  if (value.id !== REGISTERED_LAYERED_MOTION_PACK_ID) throw new Error(`Unexpected motion pack id: ${value.id}`);
  if (Number(value.schemaVersion) !== 1) throw new Error(`Unexpected motion pack schema: ${value.schemaVersion}`);
  if (value.renderMode !== REGISTERED_LAYERED_RENDER_MODE) throw new Error(`Unexpected motion render mode: ${value.renderMode}`);
  if (value.defaultEnabled !== false || value.desktopVessel !== 'D') throw new Error('Motion pack must remain default-off and Vessel-D-only');
  if (value.canvas?.width !== 1024 || value.canvas?.height !== 1024 || JSON.stringify(value.canvas?.origin) !== '[0,0]' || value.canvas?.color !== 'RGBA') {
    throw new Error('Motion pack canvas registration differs');
  }
  if (value.sources?.gateA11?.sha256 !== '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217') {
    throw new Error('Motion pack Gate A.1.1 source receipt differs');
  }
  if (value.sources?.eightMoodV14?.sha256 !== 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7') {
    throw new Error('Motion pack v1.4 source receipt differs');
  }
  if (value.fallback?.composite !== '/sprites/packs/penny-2d25d-v1.4/composites/calm.png' || !isSafeSpritePath(value.fallback?.legacy)) {
    throw new Error('Motion pack fallback differs');
  }
  if (JSON.stringify(value.layerOrder) !== JSON.stringify(REQUIRED_LAYER_ORDER)) throw new Error('Motion layer order differs');
  if (!Array.isArray(value.assets) || value.assets.length !== REQUIRED_ASSET_IDS.length) throw new Error('Motion asset set differs');

  const assets = {};
  for (const asset of value.assets) {
    const id = normalizeString(asset?.id);
    if (!REQUIRED_ASSET_IDS.includes(id) || assets[id]) throw new Error(`Unexpected or duplicate motion asset: ${id || '(missing)'}`);
    if (!isSafeSpritePath(asset.src) || !asset.src.startsWith('/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/')) {
      throw new Error(`Unsafe motion asset URL: ${asset.src || '(missing)'}`);
    }
    if (!/^[a-f0-9]{64}$/i.test(normalizeString(asset.sha256)) || !Number.isInteger(asset.bytes) || asset.bytes <= 0) {
      throw new Error(`Invalid motion receipt for ${id}`);
    }
    assets[id] = Object.freeze({
      id,
      role: normalizeString(asset.role),
      src: asset.src,
      bytes: asset.bytes,
      sha256: asset.sha256.toLowerCase(),
    });
  }
  for (const id of REQUIRED_ASSET_IDS) if (!assets[id]) throw new Error(`Missing required motion asset: ${id}`);

  const motion = value.motion || {};
  const normalizedMotion = Object.freeze({
    breath: Object.freeze({
      periodMs: finiteWithin(motion.breath?.periodMs, 3600, 4400, 4000),
      amplitudeYCssPx: finiteWithin(motion.breath?.amplitudeYCssPx, 0, 2, 2),
    }),
    rearHair: Object.freeze({
      amplitudeXCssPx: finiteWithin(motion.rearHair?.amplitudeXCssPx, 0, 2, 2),
      amplitudeYCssPx: finiteWithin(motion.rearHair?.amplitudeYCssPx, 0, 1, 1),
      lagMs: finiteWithin(motion.rearHair?.lagMs, 80, 130, 100),
    }),
    blink: Object.freeze({
      intervalMinMs: finiteWithin(motion.blink?.intervalMinMs, 3800, 7200, 3800),
      intervalMaxMs: finiteWithin(motion.blink?.intervalMaxMs, 3800, 7200, 7200),
      halfCloseMs: finiteWithin(motion.blink?.halfCloseMs, 55, 75, 65),
      closedMs: finiteWithin(motion.blink?.closedMs, 55, 85, 75),
      halfOpenMs: finiteWithin(motion.blink?.halfOpenMs, 55, 85, 75),
      openSettleMs: finiteWithin(motion.blink?.openSettleMs, 55, 75, 65),
    }),
    gaze: Object.freeze({
      offsetXCssPx: finiteWithin(motion.gaze?.offsetXCssPx, 0, 4, 4),
      offsetYCssPx: finiteWithin(motion.gaze?.offsetYCssPx, 0, 1, 1),
      transitionMs: finiteWithin(motion.gaze?.transitionMs, 160, 240, 200),
      holdMinMs: finiteWithin(motion.gaze?.holdMinMs, 700, 1800, 700),
      holdMaxMs: finiteWithin(motion.gaze?.holdMaxMs, 700, 1800, 1800),
    }),
  });
  if (normalizedMotion.blink.intervalMinMs > normalizedMotion.blink.intervalMaxMs || normalizedMotion.gaze.holdMinMs > normalizedMotion.gaze.holdMaxMs) {
    throw new Error('Motion timing bounds are inverted');
  }
  if (value.scope?.approvedMood !== 'calm' || !Array.isArray(value.scope?.explicitlyExcluded)) throw new Error('Motion scope receipt differs');

  return Object.freeze({
    normalized: true,
    id: value.id,
    renderMode: value.renderMode,
    fallback: Object.freeze({ composite: value.fallback.composite, legacy: value.fallback.legacy }),
    assets: Object.freeze(assets),
    layerOrder: Object.freeze([...value.layerOrder]),
    motion: normalizedMotion,
  });
}

export async function loadRegisteredLayeredMotionPack({ fetchFn = globalThis.fetch, url = REGISTERED_LAYERED_MOTION_PACK_URL } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('Motion manifest fetch is unavailable');
  const response = await fetchFn(url, { cache: 'no-store' });
  if (!response?.ok) throw new Error(`Motion manifest request failed: ${response?.status || 'unknown'}`);
  return normalizeRegisteredLayeredMotionPack(await response.json());
}

function isReducedMotion(windowRef) {
  return windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function nowMs(windowRef) {
  return windowRef?.performance?.now?.() ?? Date.now();
}

function raf(windowRef, callback) {
  if (typeof windowRef?.requestAnimationFrame === 'function') return windowRef.requestAnimationFrame(callback);
  return windowRef?.setTimeout?.(() => callback(nowMs(windowRef)), 16) || 0;
}

function cancelRaf(windowRef, id) {
  if (!id) return;
  if (typeof windowRef?.cancelAnimationFrame === 'function') windowRef.cancelAnimationFrame(id);
  else windowRef?.clearTimeout?.(id);
}

function boundedPush(list, item, limit = 96) {
  list.push(item);
  if (list.length > limit) list.splice(0, list.length - limit);
}

export function createRegisteredLayeredMotionController(root, {
  windowRef = globalThis.window,
  documentRef = globalThis.document,
  motionPack,
  randomFn = Math.random,
  onFallback = null,
} = {}) {
  if (!root || !motionPack) return null;
  const pack = motionPack?.normalized === true
    ? motionPack
    : normalizeRegisteredLayeredMotionPack(motionPack);
  const nodes = {
    backHair: root.querySelector('[data-motion-asset="back-hair"]'),
    torso: root.querySelector('[data-motion-asset="torso"]'),
    eyes: root.querySelector('[data-motion-slot="eyes"]'),
    gaze: root.querySelector('[data-motion-slot="gaze"]'),
  };
  const imageNodes = Array.from(root.querySelectorAll('img[data-motion-asset]'));
  if (imageNodes.length !== pack.layerOrder.length || Object.values(nodes).some((node) => !node)) {
    root.dataset.layeredState = 'fallback';
    onFallback?.('incomplete-layer-dom');
    return null;
  }

  const state = {
    alive: true,
    ready: false,
    running: false,
    rafId: 0,
    startedAt: nowMs(windowRef),
    pausedAt: null,
    nextBlinkAt: null,
    blinkStartedAt: null,
    blinkPhase: 'open',
    nextGazeAt: null,
    gazeUntil: null,
    gazeState: 'center',
    failed: false,
    events: [],
    samples: [],
  };
  root.dataset.layeredState = 'loading';
  root.dataset.layeredReady = '0';

  const report = (type, detail = {}) => boundedPush(state.events, { atMs: Math.round(nowMs(windowRef)), type, ...detail });
  const randomBetween = (min, max) => min + ((typeof randomFn === 'function' ? randomFn() : Math.random()) * (max - min));
  const setEyeState = (next) => {
    if (!nodes.eyes || state.blinkPhase === next) return;
    const assetId = next === 'half' ? 'eyes-half' : next === 'closed' ? 'eyes-closed' : 'eyes-open';
    nodes.eyes.src = pack.assets[assetId].src;
    state.blinkPhase = next;
    report('blink-state', { state: next });
  };
  const setGaze = (next, x = 0, y = 0) => {
    if (!nodes.gaze) return;
    const assetId = next === 'left' ? 'gaze-left' : next === 'right' ? 'gaze-right' : 'gaze-center';
    nodes.gaze.src = pack.assets[assetId].src;
    nodes.gaze.style.transition = `transform ${pack.motion.gaze.transitionMs}ms ease-in-out`;
    nodes.gaze.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    state.gazeState = next;
    report('gaze-state', { state: next, x, y });
  };
  const resetFace = () => {
    state.blinkStartedAt = null;
    setEyeState('open');
    setGaze('center', 0, 0);
  };
  const scheduleBlink = (time) => {
    state.nextBlinkAt = time + randomBetween(pack.motion.blink.intervalMinMs, pack.motion.blink.intervalMaxMs);
  };
  const scheduleGaze = (time) => {
    state.nextGazeAt = time + randomBetween(4200, 7200);
  };
  const stop = () => {
    if (state.rafId) cancelRaf(windowRef, state.rafId);
    state.rafId = 0;
    state.running = false;
  };
  const fallback = (reason) => {
    if (state.failed) return;
    state.failed = true;
    stop();
    root.dataset.layeredState = 'fallback';
    root.dataset.layeredReady = '0';
    report('fallback', { reason });
    onFallback?.(reason);
  };
  const sample = (time, torsoY, hairX, hairY) => {
    const previous = state.samples[state.samples.length - 1];
    if (!previous || time - previous.atMs >= 100) {
      boundedPush(state.samples, {
        atMs: Math.round(time),
        torsoY: Number(torsoY.toFixed(3)),
        hairX: Number(hairX.toFixed(3)),
        hairY: Number(hairY.toFixed(3)),
        eye: state.blinkPhase,
        gaze: state.gazeState,
      }, 240);
    }
  };
  const updateFace = (time) => {
    if (state.blinkStartedAt !== null) {
      const elapsed = time - state.blinkStartedAt;
      const blink = pack.motion.blink;
      const first = blink.halfCloseMs;
      const second = first + blink.closedMs;
      const third = second + blink.halfOpenMs;
      const fourth = third + blink.openSettleMs;
      if (elapsed < first) setEyeState('half');
      else if (elapsed < second) setEyeState('closed');
      else if (elapsed < third) setEyeState('half');
      else if (elapsed < fourth) setEyeState('open');
      else {
        state.blinkStartedAt = null;
        scheduleBlink(time);
        report('blink-complete', { nextBlinkAt: Math.round(state.nextBlinkAt) });
      }
      return;
    }
    if (time >= state.nextBlinkAt) {
      setGaze('center', 0, 0);
      state.gazeUntil = null;
      state.blinkStartedAt = time;
      report('blink-start');
      return;
    }
    if (state.gazeUntil !== null && time >= state.gazeUntil) {
      state.gazeUntil = null;
      setGaze('center', 0, 0);
      scheduleGaze(time);
      return;
    }
    if (state.gazeUntil === null && time >= state.nextGazeAt) {
      const left = (typeof randomFn === 'function' ? randomFn() : Math.random()) < 0.5;
      const x = left ? -pack.motion.gaze.offsetXCssPx : pack.motion.gaze.offsetXCssPx;
      const y = (typeof randomFn === 'function' ? randomFn() : Math.random()) < 0.5 ? -pack.motion.gaze.offsetYCssPx : pack.motion.gaze.offsetYCssPx;
      setGaze(left ? 'left' : 'right', x, y);
      state.gazeUntil = time + randomBetween(pack.motion.gaze.holdMinMs, pack.motion.gaze.holdMaxMs);
    }
  };
  const frame = (time) => {
    if (!state.alive || state.failed || isReducedMotion(windowRef) || documentRef?.visibilityState === 'hidden') {
      stop();
      return;
    }
    const elapsed = time - state.startedAt;
    const phase = (elapsed / pack.motion.breath.periodMs) * (Math.PI * 2);
    const hairPhase = ((elapsed - pack.motion.rearHair.lagMs) / pack.motion.breath.periodMs) * (Math.PI * 2);
    const torsoY = Math.sin(phase) * pack.motion.breath.amplitudeYCssPx;
    const hairX = Math.sin(hairPhase) * pack.motion.rearHair.amplitudeXCssPx;
    const hairY = Math.sin(hairPhase) * pack.motion.rearHair.amplitudeYCssPx;
    nodes.torso.style.transform = `translate3d(0, ${torsoY.toFixed(3)}px, 0)`;
    nodes.backHair.style.transform = `translate3d(${hairX.toFixed(3)}px, ${hairY.toFixed(3)}px, 0)`;
    updateFace(time);
    sample(time, torsoY, hairX, hairY);
    state.rafId = raf(windowRef, frame);
  };
  const start = () => {
    if (!state.alive || state.failed || !state.ready || state.running || isReducedMotion(windowRef) || documentRef?.visibilityState === 'hidden') return false;
    state.running = true;
    if (state.nextBlinkAt === null) scheduleBlink(nowMs(windowRef));
    if (state.nextGazeAt === null) scheduleGaze(nowMs(windowRef));
    state.rafId = raf(windowRef, frame);
    report('start');
    return true;
  };
  const onVisibilityChange = () => {
    if (documentRef?.visibilityState === 'hidden') {
      state.pausedAt = nowMs(windowRef);
      stop();
      report('visibility-hidden');
      return;
    }
    if (state.pausedAt !== null) {
      const time = nowMs(windowRef);
      state.startedAt += time - state.pausedAt;
      state.pausedAt = null;
      resetFace();
      scheduleBlink(time);
      scheduleGaze(time);
      report('visibility-resumed');
      start();
    }
  };
  const onImageError = (event) => fallback(`asset-error:${event.currentTarget?.dataset?.motionAsset || 'unknown'}`);
  const finishReady = () => {
    if (!state.alive || state.failed || state.ready) return;
    state.ready = true;
    root.dataset.layeredReady = '1';
    root.dataset.layeredState = isReducedMotion(windowRef) ? 'reduced-static' : 'running';
    report('assets-ready', { assetCount: imageNodes.length });
    start();
  };
  let remaining = imageNodes.length;
  for (const image of imageNodes) {
    image.addEventListener('error', onImageError, { once: true });
    if (image.complete) {
      if (!image.naturalWidth) fallback(`asset-error:${image.dataset.motionAsset || 'unknown'}`);
      else remaining -= 1;
    } else {
      image.addEventListener('load', () => {
        remaining -= 1;
        if (remaining === 0) finishReady();
      }, { once: true });
    }
  }
  if (remaining === 0) finishReady();
  documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);

  return Object.freeze({
    destroy() {
      if (!state.alive) return;
      state.alive = false;
      stop();
      documentRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
    },
    getDiagnostics() {
      return {
        state: root.dataset.layeredState,
        ready: state.ready,
        running: state.running,
        failed: state.failed,
        events: [...state.events],
        samples: [...state.samples],
        nodeCount: imageNodes.length,
      };
    },
  });
}
