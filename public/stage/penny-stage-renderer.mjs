import * as T from './engine.mjs?v=26';
import { poseAtNativeVisemeAudioTime } from '../js/penny-viseme-timeline.mjs';
import { speechHeadPose, speechPhrases } from './penny-stage-speech.mjs?v=27';
import { actingPose, createUpperBody } from './penny-stage-performance.mjs?v=27';
import { cleanSkin, finishPennySurface, hairMotion, inkOutline, lightPennyStage } from './penny-stage-lighting.mjs?v=27';
import { createLiveFace, speechMouth } from './penny-stage-face.mjs?v=27';
import { loadMotion, SEATABLE } from './penny-stage-motion.mjs?v=27';
import { furnishBay } from './penny-stage-room.mjs?v=26';
import { SHELF, createKeepsakes } from './penny-stage-keepsakes.mjs?v=26';
import { createMarks } from './penny-stage-marks.mjs?v=26';
import { createGlasses } from './penny-stage-glasses.mjs?v=26';
import { createHeadphones } from './penny-stage-headphones.mjs?v=26';
import { SPOTS, wayBetween } from './penny-stage-route.mjs?v=26';
import { createHands } from './penny-stage-hands.mjs?v=26';
import { createProps } from './penny-stage-props.mjs?v=27';
import { CHANGES, CLIP_BEATS, REACTION_FACES, actClips, clipNeeds, createDirector, planSteps, requestedAct, settledMood, workKind } from './penny-stage-director.mjs?v=27';

const SIGNALS = { working: 0x9a5cf0, verified: 0x35dcae, blocked: 0xf58b42, thinking: 0x6a78e4 };
const REST_SIGNAL = 0x2a93b4;
const HELD_CUP_START = 1.43;
const HELD_CUP_END = 5.27;
const HOME = SPOTS.home;
const FAR = new Set(['cooler', 'card']);
const CHEAT = 1.22;
const COMPANY = 75;
const FAST = .24;
const EASY = .55;
const POKES = ['wave', 'shrug', 'laugh', 'surprised', 'annoyed'];
const CHANGING = new Set(Object.values(CHANGES).flatMap(change => [change.in, change.out]));
const CAN_SIT = new Set(SEATABLE);
const plain = name => name.replace(/^seat-/, '');

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
// rises to 1 for `long` seconds out of every `every`
const smoothPulse = (time, every, long) => { const t = time % every; return t > long ? 0 : Math.min(1, Math.sin(t / long * Math.PI) * 1.7); };
const turnBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export async function createPennyStageRenderer({ host, stage, getMotionMode, onCoffeeAvailability, onKeepsake = null, onPointAt = null }) {
  stage.dataset.ready = 'loading';
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(36, 1, .09, 14);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const sharpest = Math.min(window.devicePixelRatio || 1, 1.5);
  let sharpness = sharpest;
  renderer.setPixelRatio(sharpness);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  let lighting;
  try {
    const gltf = await new T.GLTFLoader().loadAsync('/stage/penny-demo.glb?v=26');
    const root = gltf.scene;
    scene.add(root);
    lighting = lightPennyStage(scene, renderer);
    const motion = await loadMotion('/stage/penny-motion.bin?v=27', root);
    const upperBody = createUpperBody(root);

    let head;
    let patch;
    let rotor;
    let mug;
    let rig;
    const palm = {};
    let paintedBody = false;
    const signalMaterials = new Set();
    const outlined = [];
    root.traverse(node => {
      const name = node.name.toLowerCase().replaceAll('_', ' ');
      if (node.name === 'CoolingRotor') rotor = node;
      if (name.includes('pickup pivot')) mug = node;
      if (name.includes('mixamo body rig')) rig = node;
      if (node.isBone && /mixamorigrighthand$/i.test(node.name.replace(/[:_]/g, ''))) palm.hand = node;
      if (node.isBone && /mixamorigrighthandmiddle1$/i.test(node.name.replace(/[:_]/g, ''))) palm.knuckle = node;
      if (node.isBone && /mixamorighead$/i.test(node.name.replace(/[:_]/g, ''))) head = node;
      if (!node.isMesh) return;
      // Pick out the raised fittings already modeled on the clip and jacket.
      const finish = node.material?.name || '';
      if (/temple clip ridge/.test(finish)) {
        node.material.color.setHex(0xffb353);
        node.material.metalness = .53;
        node.material.roughness = .26;
      }
      if (/brushed metal|pewter fasteners/.test(finish)) {
        node.material.color.setHex(0xc8d6e9);
        node.material.metalness = .65;
        node.material.roughness = .32;
      }
      node.frustumCulled = !node.isSkinnedMesh;
      if (name.includes('live face')) { patch = node; return; }
      const body = name.includes('skinned body');
      const crown = name.includes('skinned crown');
      node.castShadow = node.isSkinnedMesh || /tablet|mug|tabletop|pedestal|^gpu station|crt|heatsink/.test(name);
      node.receiveShadow = body || crown || /floor|deck|tabletop|^gpu wall|^gpu station/.test(name);
      if (body) paintedBody = !!node.material.map;
      if ((body || crown) && node.geometry.hasAttribute('_penny_finish')) finishPennySurface(node.material, crown);
      if (node.isSkinnedMesh && name.includes('skinned')) outlined.push(node);
      if (node.material?.name === 'Core Signal') signalMaterials.add(node.material);
    });
    if (!paintedBody || !patch || !head || !rig) throw new Error('Penny’s model is missing a part');
    for (const mesh of outlined) inkOutline(mesh);
    cleanSkin(patch);
    const face = createLiveFace(patch);
    const marks = createMarks(scene);
    const room = furnishBay(root, { keep: [rotor, mug].filter(Boolean) });
    const keepsakes = createKeepsakes(root, { pulse: room.pulse });
    const props = createProps(root, { bones: palm, pulse: room.pulse });

    const hands = createHands(outlined.find(mesh => /body/i.test(mesh.name)));

    // The cup keeps its own track, so blending her body never drags it off the desk.
    const mixer = new T.AnimationMixer(root);
    const coffeeClip = gltf.animations.find(clip => clip.name === 'coffee');
    const isCup = track => /pickup_pivot|pickup pivot/i.test(track.name);
    const bodyCoffee = new T.AnimationClip('coffee', coffeeClip.duration, coffeeClip.tracks.filter(track => !isCup(track)));
    const cupAction = mixer.clipAction(new T.AnimationClip('coffee cup', coffeeClip.duration, coffeeClip.tracks.filter(isCup)));
    cupAction.setLoop(T.LoopOnce, 1);
    cupAction.clampWhenFinished = true;
    motion.set('coffee', bodyCoffee);

    const director = createDirector();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const spares = new Map();
    let layers = [];
    let blendAt = 1;
    let blendFor = 1;
    let current = null;
    let currentName = '';
    let beats = [];
    let queue = [];
    let logicalReaction = 'idle';
    let playedReaction = '';
    let reactionAt = 0;
    let mood = '';
    let moodAt = 0;
    let voice = null;
    let talking = false;
    let typingUntil = -1;
    let seconds = 0;
    let lastTime = 0;
    let lastTick = 0;
    let refresh = 16.7;
    let tick = 0;
    let slow = 0;
    let dirty = true;
    let coffeeOffered = false;
    let asked = '';
    let pokes = 0;
    let pokedAt = -9;
    // where she stands and where she is going
    const place = { ...HOME };
    let trip = null;
    let visitUntil = -1;
    let spot = 'home';
    let posture = 'stand';
    let drop = 0;
    // the job in hand, and how long you two have been talking
    let work = null;
    let companyUntil = -1;
    // view
    let width = 1;
    let height = 1;
    let compact = false;
    let near = 0;
    // 1 when the picture is close on the shelf with the things you two have
    let wantShelf = 0;
    let freeWidth = 1;
    let atShelf = 0;
    let pointedAt = '';
    let chatShown = true;
    let shift = 0;
    let push = 0;
    let follow = 0;
    let side = 1;
    const pointer = { x: 0, y: 0, at: -99, px: 0, py: 0 };
    const parallax = { x: 0, y: 0 };
    // light and overlays
    const signalColor = new T.Color(REST_SIGNAL);
    const nextSignal = new T.Color();
    const restSignal = new T.Color(REST_SIGNAL);
    const animatedHead = new T.Quaternion();
    const overlayTurn = new T.Quaternion();
    const wantedTurn = new T.Quaternion();
    const angles = new T.Euler();
    let headOverlay = false;
    let viseme = 'rest';

    // ---- the weight of her head ----
    // Whatever asks it to move (a clip, a look, a beat of speech), the head itself speeds up
    // and slows down like something with mass, steadier than the body under it.
    const steady = { q: new T.Quaternion(), spin: new T.Vector3(), ready: false };
    const frameQ = new T.Quaternion();
    const neckQ = new T.Quaternion();
    const wantQ = new T.Quaternion();
    const gapQ = new T.Quaternion();
    const gapAxis = new T.Vector3();
    function steadyHead(dt) {
      rig.updateWorldMatrix(true, false);
      head.parent.updateWorldMatrix(true, false);
      rig.getWorldQuaternion(frameQ).invert();
      head.parent.getWorldQuaternion(neckQ).premultiply(frameQ);
      wantQ.copy(neckQ).multiply(head.quaternion);
      if (!steady.ready || dt > .25) { steady.q.copy(wantQ); steady.spin.set(0, 0, 0); steady.ready = true; }
      const pull = currentName === 'coffee' ? 30 : 15;
      const steps = Math.max(1, Math.ceil(dt * 160));
      const step = dt / steps;
      for (let i = 0; i < steps; i++) {
        gapQ.copy(steady.q).invert().premultiply(wantQ);
        if (gapQ.w < 0) gapQ.set(-gapQ.x, -gapQ.y, -gapQ.z, -gapQ.w);
        const sine = Math.hypot(gapQ.x, gapQ.y, gapQ.z);
        gapAxis.set(gapQ.x, gapQ.y, gapQ.z).multiplyScalar(sine > 1e-6 ? 2 * Math.atan2(sine, gapQ.w) / sine : 2);
        steady.spin.addScaledVector(gapAxis, pull * pull * step).multiplyScalar(1 / (1 + 1.84 * pull * step));
        const turn = steady.spin.length() * step;
        if (turn > 1e-7) steady.q.premultiply(gapQ.setFromAxisAngle(gapAxis.copy(steady.spin).normalize(), turn)).normalize();
      }
      head.quaternion.copy(neckQ.invert()).multiply(steady.q);
    }

    // ---- loose hair: two damped points that trail her head ----
    const headIndex = outlined[0].skeleton.bones.indexOf(head);
    const headInverse = outlined[0].skeleton.boneInverses[headIndex];
    const glasses = createGlasses(head, headInverse);
    const chest = outlined[0].skeleton.bones.findIndex(bone => bone.name === 'Headset');
    const headphones = createHeadphones(outlined[0].skeleton.bones[chest], outlined[0].skeleton.boneInverses[chest], outlined.find(mesh => /body/i.test(mesh.name)), head, headInverse);
    let thinkingFor = 0;
    let glassesUntil = -1;
    const carried = new T.Matrix4();
    const still = new T.Quaternion();
    const scratchP = new T.Vector3();
    const scratchS = new T.Vector3();
    const springs = [
      { at: new T.Vector3(0, .54, -.09), out: hairMotion.pennyTip.value, stiff: 95, damp: 8.5, limit: .060, gravity: .15 },
      { at: new T.Vector3(0, 1.0, .02), out: hairMotion.pennyCrown.value, stiff: 210, damp: 9, limit: .034, gravity: .015 },
    ].map(spring => ({ ...spring, point: null, velocity: new T.Vector3(), goal: new T.Vector3() }));

    function moveHair(dt) {
      carried.multiplyMatrices(head.matrixWorld, headInverse);
      carried.decompose(scratchP, still, scratchS);
      still.invert();
      for (const spring of springs) {
        spring.goal.copy(spring.at).applyMatrix4(carried);
        if (!spring.point || spring.point.distanceTo(spring.goal) > .6) { spring.point = spring.goal.clone(); spring.velocity.set(0, 0, 0); }
        const steps = Math.min(8, Math.max(1, Math.ceil(dt * 120)));
        const step = Math.min(dt, 1 / 15) / steps;
        for (let i = 0; i < steps; i++) {
          for (const axis of ['x', 'y', 'z']) {
            spring.velocity[axis] += ((spring.goal[axis] - spring.point[axis]) * spring.stiff - spring.velocity[axis] * spring.damp) * step;
            spring.point[axis] += spring.velocity[axis] * step;
          }
        }
        // hang towards the floor when her head tips
        scratchP.set(0, -1, 0).applyQuaternion(still);
        scratchP.y += 1;
        spring.out.subVectors(spring.point, spring.goal).applyQuaternion(still).addScaledVector(scratchP, spring.gravity);
        spring.out.clampLength(0, spring.limit);
      }
      hairMotion.pennyTime.value += dt;
    }

    // ---- playing clips ----
    function takeAction(name) {
      const clip = motion.get(name);
      if (!clip) return null;
      if (!spares.has(name)) spares.set(name, []);
      const pool = spares.get(name);
      let action = pool.find(item => !layers.some(layer => layer.action === item));
      if (!action) {
        action = mixer.clipAction(pool.length ? clip.clone() : clip);
        pool.push(action);
      }
      return action;
    }

    // How far apart the pose on screen and the start of a clip are, in radians: a big change
    // gets more time, so nothing whips round.
    const poseTracks = new Map();
    function distanceTo(clip) {
      if (!poseTracks.has(clip.name)) poseTracks.set(clip.name, clip.tracks.filter(track => /(Head|Neck|Spine2|LeftArm|RightArm|LeftForeArm|RightForeArm)\.quaternion$/.test(track.name)).map(track => ({ bone: root.getObjectByName(track.name.split('.')[0]), start: new T.Quaternion().fromArray(track.values) })));
      return Math.max(0, ...poseTracks.get(clip.name).map(({ bone, start }) => bone ? bone.quaternion.angleTo(start) : 0));
    }

    function play(name, fade = EASY) {
      const next = takeAction(name);
      if (!next) return;
      const loops = name === 'walk';
      for (const [kind, change] of Object.entries(CHANGES)) { if (name === change.in) posture = kind; if (name === change.out) posture = 'stand'; }
      next.reset().setLoop(loops ? T.LoopRepeat : T.LoopOnce, loops ? Infinity : 1);
      next.clampWhenFinished = true;
      next.setEffectiveTimeScale(1).setEffectiveWeight(layers.length ? 0 : 1).play();
      // Whatever mix of poses is on screen right now is what the new clip grows out of.
      for (const layer of layers) layer.from = layer.weight;
      blendAt = layers.length ? 0 : 1;
      const distance = layers.length ? distanceTo(next.getClip()) : 0;
      // A reaction can start in the face immediately. Give raised arms time
      // to travel, without slowing the approach to a prop or a foot plant.
      const quick = fade >= FAST && fade < .34 && !loops && !changing();
      const travel = fade > .36 ? Math.min(.95, .40 + .30 * distance) : quick ? Math.min(.58, .24 + .18 * distance) : 0;
      blendFor = Math.max(.01, fade, layers.length ? travel : 0);
      layers.push({ action: next, from: 0, weight: layers.length ? 0 : 1 });
      if (currentName === 'coffee' && name !== 'coffee') cupAction.stop();
      if (name === 'coffee') cupAction.reset().setEffectiveTimeScale(1).play();
      current = next;
      currentName = name;
      if (asked !== name) asked = '';
      beats = (CLIP_BEATS[plain(name)] || []).map(([beat, start, length]) => ({ beat, start, length }));
      stage.dataset.clip = name;
      dirty = true;
    }

    function blend(dt) {
      if (blendAt >= 1) return;
      blendAt = Math.min(1, blendAt + dt / blendFor);
      const amount = blendAt * blendAt * blendAt * (blendAt * (blendAt * 6 - 15) + 10);
      const newest = layers.at(-1);
      for (const layer of layers) {
        layer.weight = layer === newest ? amount : layer.from * (1 - amount);
        layer.action.setEffectiveWeight(layer.weight);
      }
      layers = layers.filter(layer => {
        if (layer === newest || layer.weight > .001) return true;
        layer.action.stop();
        return false;
      });
    }

    const holdingCup = () => currentName === 'coffee' && current.time >= HELD_CUP_START && current.time < HELD_CUP_END;

    const changing = () => CHANGING.has(currentName);

    // Sitting, she does the seated version of a move rather than jumping up for it.
    const dress = name => (posture === 'sit' && CAN_SIT.has(name) ? `seat-${name}` : name);

    function run(step, fade) {
      if (step.walk) walkTo(step.walk);
      else play(step.clip, CHANGING.has(step.clip) ? .34 : fade);
    }

    // Do something now. If she has to put the cup down, get up, walk there or sit
    // down first, she does that first, and nothing is ever skipped or snapped.
    function perform(name, fade = FAST) {
      if (!name) return;
      name = dress(name);
      if (trip) { queue = planSteps(name, { spot: trip.spot }); return; }
      queue = planSteps(name, { posture, spot });
      if (holdingCup()) {
        current.setEffectiveTimeScale(2.15);
        cupAction.setEffectiveTimeScale(2.15);
        return;
      }
      if (changing()) { current.setEffectiveTimeScale(1.25); return; }
      run(queue.shift(), fade);
    }

    const motionMode = () => (reduced.matches ? 'off' : getMotionMode?.() || 'full');
    const atHome = () => !trip && spot === 'home';
    // In conversation, or with work spread out on her lap.
    const inCompany = () => motionMode() === 'full' && (seconds < companyUntil || talking);
    const working = () => !!work && (logicalReaction === 'working' || logicalReaction === 'thinking');
    const listening = () => seconds < typingUntil;

    function choose() {
      if (queue.length) return queue.shift();
      const subtle = motionMode() === 'subtle';
      const settled = settledMood(mood, seconds - moodAt);
      let name;
      if (working() && !subtle) name = pickWork();
      else if (spot === 'console' && logicalReaction === 'idle' && !talking && seconds < visitUntil) name = director.next({ mood: settled, subtle: true, seconds });
      else name = director.next({ reaction: logicalReaction, mood: settled, talking, listening: listening(), subtle, seconds, playedReaction, compact, seated: inCompany() && logicalReaction === 'idle' && (spot === 'home' || !talking) });
      if (logicalReaction !== 'idle') playedReaction = logicalReaction;
      if (name === 'console') { visitUntil = seconds + 11; queue = [...(posture === 'stand' ? [] : [{ clip: CHANGES[posture].out }]), { walk: 'console' }]; return queue.shift(); }
      // In company she sits; otherwise plain standing about sends her home, on her feet.
      const seated = inCompany() || (working() && posture === 'sit');
      if (CAN_SIT.has(name)) name = seated && (spot === 'home' || (logicalReaction === 'idle' && !talking)) ? `seat-${name}` : name;
      let steps = planSteps(name, { posture, spot });
      if (steps.length === 1 && spot !== 'home' && logicalReaction === 'idle' && !talking && clipNeeds(name).spot !== spot && !(spot === 'console' && seconds < visitUntil)) steps = [{ walk: 'home' }, ...steps];
      queue = steps;
      return queue.shift();
    }

    // ---- work ----
    // Which kind of thing she is doing shows in how she does it: a laptop for code,
    // light screens for the web, the floor hatch for commands.
    function pickWork() {
      const kind = workKind(work.kind, seconds - work.since, { compact: compact || motionMode() !== 'full' });
      if (kind !== work.shown) { work.shown = kind; work.shownAt = seconds; }
      return director.work(kind);
    }
    function setWork(kind) {
      if (!work) work = { kind, since: seconds, shown: '', shownAt: -99 };
      if (work.kind === kind && work.shown) return false;
      work.kind = kind;
      // Steps can follow each other within a second: finish a thought before moving on.
      return !work.shown || seconds - work.shownAt > 8;
    }

    // ---- walking ----
    function walkTo(name) {
      const path = wayBetween(spot, name);
      trip = { spot: name, path, target: path.shift(), speed: 0 };
      spot = name;
      play('walk', .3);
    }

    function step(dt) {
      if (!trip) {
        // She faces her work, and turns to you to talk.
        const busy = clipNeeds(currentName).spot === spot || posture === 'kneel' || (spot === 'console' && logicalReaction === 'idle' && !talking && seconds < visitUntil);
        place.turn += turnBetween(place.turn, busy ? SPOTS[spot].turn : 0) * ease(4.2, dt);
        return;
      }
      const dx = trip.target.x - place.x;
      const dz = trip.target.z - place.z;
      const left = Math.hypot(dx, dz);
      const pace = motion.get('walk').groundSpeed || .48;
      // An actor walking upstage still cheats toward the audience: never turn the
      // whole back of her head to the person watching.
      const upstage = trip.spot === 'sill' || trip.spot === 'window' ? 2.45 : FAR.has(trip.spot) || place.x < -.7 || place.x > 1.1 ? 1.45 : CHEAT;
      const facing = clamp(Math.atan2(dx, dz), -upstage, upstage);
      place.turn += turnBetween(place.turn, facing) * ease(9, dt);
      const aligned = clamp(1.35 - Math.abs(turnBetween(place.turn, facing)) / 1.1, 0, 1);
      const last = !trip.path.length;
      trip.speed += ((last ? clamp(left / .16, .3, 1) : 1) * aligned - trip.speed) * ease(11, dt);
      if (currentName === 'walk') current.setEffectiveTimeScale(clamp(trip.speed, .45, 1));
      const move = Math.min(left, pace * trip.speed * dt);
      place.x += dx / left * move;
      place.z += dz / left * move;
      if (!last && left - move < .05) trip.target = trip.path.shift();
      else if (last && left - move < .006) {
        trip = null;
        place.x = SPOTS[spot].x;
        place.z = SPOTS[spot].z;
        run(choose(), .32);
      }
    }

    // ---- what the app tells her ----
    function canTakeCoffee() {
      return motionMode() !== 'off' && logicalReaction === 'idle' && !talking && !trip && currentName !== 'coffee' && !queue.some(step => step.clip === 'coffee');
    }

    function react(next) {
      const previous = logicalReaction;
      const priorMood = mood;
      const spoke = talking;
      logicalReaction = next.reaction;
      stage.dataset.signal = logicalReaction;
      talking = next.speaking;
      if (talking && !spoke) speechAt = seconds;
      if (next.mood !== mood) { mood = next.mood; moodAt = seconds; }
      if (logicalReaction !== previous) { reactionAt = seconds; playedReaction = ''; }
      if (logicalReaction !== previous || talking !== spoke) director.settle(seconds);
      dirty = true;
      const subtle = motionMode() !== 'full';
      if (logicalReaction === 'working' && !subtle) {
        // Many small steps make one job: she only changes what she is doing when the
        // work itself changes.
        if (setWork(next.work || 'tool')) perform(pickWork(), .4);
        companyUntil = Math.max(companyUntil, seconds + 20);
        return;
      }
      if (logicalReaction === 'thinking' && working()) return;
      if (logicalReaction !== 'thinking') work = null;
      if (logicalReaction !== 'idle' || talking) companyUntil = seconds + COMPANY;
      if (logicalReaction !== previous && logicalReaction !== 'idle') {
        const name = director.next({ reaction: logicalReaction, mood });
        playedReaction = logicalReaction;
        perform(name, .32);
      } else if (logicalReaction === 'idle' && queue.some(step => step.clip && /verified|blocked/.test(step.clip))) {
        // Let her finish getting up and showing how it went.
        if (talking && !spoke) queue.pop();
      } else if ((priorMood || mood !== 'calm') && mood !== priorMood && logicalReaction === 'idle') {
        perform(director.moodClip(mood));
      } else if (talking && !spoke) {
        if (asked !== currentName && /^(idle|listen|thinking|working|scratch|coffee|verified|sit-|type|game|holo|hack|walk)/.test(plain(currentName))) perform(converse(), .38);
      } else if (!talking && spoke && logicalReaction === 'idle' && /^(talk|sit-chat)/.test(plain(currentName))) {
        perform(converse(), .7);
      } else if (logicalReaction === 'idle' && previous !== 'idle' && /^(thinking|scratch|working|listen|type|holo|hack)/.test(plain(currentName))) {
        perform(converse(), .5);
      }
    }

    // What she does while the two of you talk: on her seat, turned to you.
    function converse() {
      // Called over from across the room she answers from where she is.
      if (talking && spot !== 'home') return director.next({ mood: settledMood(mood, seconds - moodAt), talking, seconds });
      const name = director.next({ mood: settledMood(mood, seconds - moodAt), talking, listening: listening(), seconds, subtle: motionMode() === 'subtle', compact, seated: inCompany() });
      return inCompany() && CAN_SIT.has(name) ? `seat-${name}` : name;
    }

    function onVoice(event) {
      if (event.type === 'start' && event.audio && !event.audio.paused && !event.audio.muted) {
        if (voice?.audio !== event.audio) voice = { audio: event.audio, generation: event.generationId, timeline: null, phrases: [], energy: 0 };
      }
      if (!voice || voice.generation !== event.generationId) return;
      if (event.type === 'native-timeline-ready') {
        voice.timeline = event.timeline;
        voice.phrases = speechPhrases(event.timeline);
      }
      if (event.type === 'energy') voice.energy = event.energy;
      if (['stop', 'ended', 'error', 'request-error'].includes(event.type)) voice = null;
    }

    // ---- face, head and eyes ----
    const gestures = { surprised: 'surprised', excited: 'delight', happy: 'delight', flirty: 'shy',
      annoyed: 'no', stuck: 'no', proud: 'yes', thinking: 'consider', smug: 'question' };
    let gesture = '';
    let gestureAt = -10;
    let listenCount = 0;
    let speechAt = 0;
    function gestureNow(kind) {
      gesture = kind;
      gestureAt = seconds;
    }
    function animateFace(dt) {
      const audible = voice && !voice.audio.paused && !voice.audio.ended && !voice.audio.muted && voice.audio.volume !== 0;
      const time = audible ? voice.audio.currentTime : 0;
      viseme = !audible ? 'rest' : voice.timeline ? poseAtNativeVisemeAudioTime(voice.timeline, time * 1000 + 27) : voice.energy > .12 ? 'open' : voice.energy > .045 ? 'narrow' : 'rest';
      if (stage.dataset.viseme !== viseme) stage.dataset.viseme = viseme;

      const settled = settledMood(mood, seconds - moodAt);
      const shown = REACTION_FACES[logicalReaction] || settled;
      const full = motionMode() === 'full';
      if (face.current !== shown) {
        face.mood(shown);
        if (full && gestures[shown]) gestureNow(gestures[shown]);
        marks.pop(logicalReaction === 'idle' ? settled : logicalReaction);
      }
      if (stage.dataset.face !== shown) stage.dataset.face = shown;
      for (const beat of beats) {
        if (!beat.done && current.time >= beat.start) {
          beat.done = true;
          // The voice owns the mouth. The eyes can still react mid-sentence.
          if (!audible || (full && !['sip', 'yawn', 'shut', 'laugh', 'content', 'hmph'].includes(beat.beat))) {
            face.beat(beat.beat, beat.length);
            marks.pop(beat.beat);
          }
        }
      }

      // Her eyes find the pointer, or the chat while you type.
      const watching = seconds - pointer.at < 3.5 && !talking;
      let lookX = 0;
      let lookY = 0;
      if (watching) { lookX = clamp(pointer.x * .62, -.42, .42); lookY = clamp(pointer.y * .55, -.26, .26); }
      else if (listening()) { lookX = side * .34; lookY = -.10; }
      face.look(lookX, lookY);
      face.update(dt, { mouth: audible ? speechMouth(viseme, settled, voice.timeline ? 1 : clamp(.6 + voice.energy * 2, .6, 1)) : null, listening: listening() || talking, energy: audible ? voice.energy : 0 });

      const angle = audible ? speechHeadPose(time * 1000, voice.phrases) : talking && full ? speechHeadPose((seconds - speechAt) * 1000, []) : [0, 0, 0];
      const free = !trip && /^(idle|listen|talk|sit-(chat|lean|chin|swing)|thinking|happy|excited|surprised|annoyed|smug|flirty|wave|laugh|shrug|verified|blocked|steeple|guns|scratch|clap)/.test(plain(currentName));
      const pose = actingPose(full && free ? gesture : '', seconds - gestureAt, side);
      const breath = .013 * Math.sin(seconds * 1.58) + .005 * Math.sin(seconds * 2.7);
      upperBody.apply(dt, free && full, breath + pose[3] + angle[0] * .4,
        pose[1] * .30 + angle[1] * .43, pose[2] * .20 + angle[2] * .26);
      const freedom = currentName === 'coffee' ? 0 : /^(idle|listen|talk|smug|sit-)/.test(plain(currentName)) ? 1 : .5;
      // Deep in it, she still looks up at you now and then.
      const peek = /^(type|game)/.test(currentName) && !audible ? smoothPulse(seconds, 7.5, 1.9) : 0;
      // Turned towards the console she still glances back at you.
      const glance = trip ? -clamp(place.turn, -1.1, 1.1) * .34 : -clamp(place.turn, -1.1, 1.1) * (logicalReaction === 'working' ? .18 : .42);
      // The face and the head act together, and she is never perfectly still.
      const bearing = face.bearing;
      const share = freedom * (audible ? .45 : 1);
      const sway = freedom * .016;
      angles.set(
        pose[0] + angle[0] * freedom - lookY * .22 * freedom - peek * .24 + bearing[0] * share + sway * Math.sin(seconds * .83 + .4),
        pose[1] + angle[1] * freedom + lookX * .42 * freedom + glance + bearing[1] * share * (watching ? .35 : 1) + sway * 1.4 * Math.sin(seconds * .57),
        pose[2] + angle[2] * freedom + bearing[2] * share + sway * Math.sin(seconds * .71 + 2));
      overlayTurn.slerp(wantedTurn.setFromEuler(angles), ease(audible || seconds - gestureAt < 2.7 ? 12 : 6, dt));
      animatedHead.copy(head.quaternion);
      head.quaternion.multiply(overlayTurn);
      steadyHead(dt);
      headphones.update(dt);
      headOverlay = true;
      // Thinking for more than a moment, she puts her glasses on.
      thinkingFor = shown === 'thinking' ? thinkingFor + dt : 0;
      if (thinkingFor > .5) glassesUntil = seconds + 1.6;
      glasses.update(dt, seconds < glassesUntil && !/^(facepalm|coffee)/.test(currentName));
    }

    // ---- camera ----
    function aim(dt, instant = false) {
      const roomWidth = 4 * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
      // Near home she moves within the picture; further out the camera goes with her.
      const wantFollow = place.x - clamp(place.x * .20, -.12, .12);
      const wantPush = talking && !compact ? .10 : 0;
      follow = instant ? wantFollow : follow + (wantFollow - follow) * ease(2.6, dt);
      push = instant ? wantPush : push + (wantPush - push) * ease(1.5, dt);
      lighting.follow(follow);
      const drift = motionMode() === 'full' ? 1 : 0;
      const idleX = (Math.sin(seconds * .17) * .016 + parallax.x * .035) * drift;
      const idleY = (Math.sin(seconds * .13 + 1) * .007 + parallax.y * .014) * drift;
      const x = shift * roomWidth + follow;
      const low = posture === 'sit' ? 1 : posture === 'kneel' ? 1.25 : 0;
      drop = instant ? low : drop + (low - drop) * ease(1.7, dt);
      const lookY = (compact && chatShown && camera.aspect < .8 ? .378 : .490) - drop * .052;
      camera.position.set(x + .03 + idleX, .74 + idleY - drop * .045, (compact ? 1.98 : 2.05) - push - drop * (near ? .02 : .13) - near * .50);
      atShelf = instant ? wantShelf : atShelf + (wantShelf - atShelf) * ease(3.2, dt);
      if (atShelf < .002) { camera.lookAt(x + (chatShown || compact ? 0 : .10), lookY + push * .35 + near * .115, -.02); return; }
      // Straight on to the shelf, with the shelf in the part of the picture the page leaves free.
      const t = atShelf * atShelf * (3 - 2 * atShelf);
      const away = .11 + Math.max(.56, .52 / (camera.aspect * freeWidth)) / (2 * Math.tan(camera.fov * Math.PI / 360));
      const over = shift * 2 * away * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
      const middle = x + (chatShown || compact ? 0 : .10);
      camera.position.lerp(shelfFrom.set(SHELF.x + over + idleX, SHELF.y + .10 + idleY, SHELF.z + away), t);
      camera.lookAt(middle + (SHELF.x + over - middle) * t, (lookY + push * .35 + near * .115) * (1 - t) + SHELF.y * t, -.02 + (SHELF.z + .02) * t);
    }

    // `close` is for a small window, where she should fill the view.
    function resize({ chat, focus = .5, free = 1, close = false }) {
      freeWidth = clamp(free, .15, 1);
      near = close ? 1 : 0;
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      compact = width < 721;
      chatShown = chat;
      side = focus <= .5 ? 1 : -1;
      camera.aspect = width / height;
      camera.fov = compact ? 38 : 36;
      shift = compact ? 0 : .5 - focus;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      room.resize(height * sharpness, camera.fov);
      props.resize(room.pulse.pixels.value);
      aim(0, true);
      dirty = true;
      renderer.render(scene, camera);
    }

    // Gives the graphics card back to the language model when it is busy.
    function pace(dt) {
      slow = dt > .030 ? slow + dt : Math.max(0, slow - dt * .5);
      if (slow > 2.5 && sharpness > .85) {
        sharpness = Math.max(.85, sharpness - .25);
        slow = 0;
        renderer.setPixelRatio(sharpness);
        room.resize(height * sharpness, camera.fov);
        props.resize(room.pulse.pixels.value);
      }
    }

    function restoreHead() {
      hands.restore();
      upperBody.restore();
      if (!headOverlay) return;
      head.quaternion.copy(animatedHead);
      headOverlay = false;
    }

    function standRig() {
      rig.position.x = rigRest.x + place.x;
      rig.position.z = rigRest.z + place.z;
      rig.quaternion.setFromAxisAngle(UP, place.turn).multiply(rigTurn);
    }
    const UP = new T.Vector3(0, 1, 0);
    const rigRest = rig.position.clone();
    const rigTurn = rig.quaternion.clone();
    const cupAt = new T.Vector3();
    const shelfFrom = new T.Vector3();

    function draw(now) {
      // Every second, third, fourth refresh of the screen, whichever comes to about 80 to 90
      // pictures a second: always the same number, because an uneven rhythm looks like a stutter.
      const gap = now - lastTick;
      lastTick = now;
      if (gap > 1 && gap < 40) refresh += (gap - refresh) * .05;
      if (++tick % Math.max(1, Math.ceil(10.5 / refresh - .25))) return;
      const dt = lastTime ? Math.min((now - lastTime) / 1000, 1) : 0;
      lastTime = now;
      if (motionMode() === 'off') {
        // One held pose per mood; nothing moves and nothing is redrawn needlessly.
        const available = false;
        if (coffeeOffered !== available) { coffeeOffered = available; onCoffeeAvailability?.(available); }
        if (!dirty) return;
        dirty = false;
        holdPose();
        renderer.render(scene, camera);
        return;
      }
      seconds += dt;
      restoreHead();
      blend(dt);
      mixer.update(dt);
      step(dt);
      if (!trip && current && currentName !== 'walk' && current.time >= current.getClip().duration - (currentName === 'coffee' ? .05 : changing() ? .36 : EASY)) {
        run(choose(), EASY);
      }
      standRig();
      animateFace(dt);
      moveHair(dt);
      marks.update(dt, head);

      if (rotor) rotor.rotation.z -= dt * (.6 + room.pulse.busy.value * 3.6);
      nextSignal.setHex(SIGNALS[logicalReaction] || REST_SIGNAL);
      signalColor.lerp(nextSignal, ease(3.4, dt));
      for (const material of signalMaterials) material.emissive.copy(signalColor);
      lighting.coolBay.color.copy(signalColor).lerp(restSignal, .25).multiplyScalar(1.6);
      // The laptop goes back on its crate before she gets up.
      if (currentName === 'sit-up') current.setEffectiveTimeScale(props.away('laptop') && props.away('handheld') ? 1.1 : .55);
      const lap = posture === 'sit' && (/^type/.test(currentName) || (working() && !props.away('laptop') && currentName !== 'sit-up'));
      props.want({ laptop: lap ? 1 : 0, handheld: currentName === 'game' ? 1 : 0, holo: /^holo/.test(currentName) ? 1 : 0, hatch: posture === 'kneel' && (currentName === 'hack' || current.time > .9) ? 1 : 0 });
      rig.updateMatrixWorld(true);
      props.update(dt, { clip: currentName, time: current?.time || 0, place, typing: /^type/.test(currentName) });
      hands.update(seconds, props.inHands(/^type/.test(currentName)));
      room.update(dt, { signal: signalColor, busy: logicalReaction === 'working' ? 1 : logicalReaction === 'thinking' ? .55 : 0 });
      if (mug) {
        mug.getWorldPosition(cupAt);
        room.plume.visible = true;
        room.plume.position.set(cupAt.x, cupAt.y + .115, cupAt.z);
      }
      const grip = holdingCup() ? 'held' : 'free';
      if (stage.dataset.propGrip !== grip) stage.dataset.propGrip = grip;
      const where = trip ? 'walking' : posture === 'sit' ? 'seat' : spot;
      if (stage.dataset.place !== where) stage.dataset.place = where;

      parallax.x += (pointer.px - parallax.x) * ease(2, dt);
      parallax.y += (pointer.py - parallax.y) * ease(2, dt);
      aim(dt);
      keepsakes.update(seconds, motionMode() !== 'full');
      const available = canTakeCoffee();
      if (available !== coffeeOffered) { coffeeOffered = available; onCoffeeAvailability?.(available); }
      if (dt) pace(dt);
      renderer.render(scene, camera);
    }

    const HELD = { calm: ['idle-hip', 3], happy: ['happy', 1.5], excited: ['excited', 1.4], surprised: ['surprised', 1.3], flirty: ['flirty', 2], smug: ['smug', 2], annoyed: ['annoyed-2', 1.6], thinking: ['thinking', 2.5] };
    function holdPose() {
      marks.clear();
      restoreHead();
      const [name, time] = logicalReaction === 'idle' ? HELD[mood] || HELD.calm : logicalReaction === 'working' ? ['working', 2] : logicalReaction === 'thinking' ? HELD.thinking : HELD[mood] || HELD.calm;
      mixer.stopAllAction();
      layers = [];
      current = null;
      currentName = '';
      Object.assign(place, HOME);
      trip = null;
      spot = 'home';
      posture = 'stand';
      queue = [];
      work = null;
      play(name);
      props.want({ laptop: 0, handheld: 0, holo: 0, hatch: 0 });
      props.snap();
      props.update(0, { clip: '', time: 0, place, typing: false });
      current.time = time;
      mixer.update(0);
      standRig();
      face.mood(REACTION_FACES[logicalReaction] || mood || 'calm');
      follow = 0;
      face.update(0, { still: true });
      steady.ready = false;
      upperBody.reset();
      overlayTurn.identity();
      headphones.update(0);
      glasses.put(face.current === 'thinking');
      aim(0, true);
    }

    // ---- you ----
    const headAt = new T.Vector3();
    function onPointer(event) {
      const box = host.getBoundingClientRect();
      if (!box.width) return;
      head.getWorldPosition(headAt).project(camera);
      const x = (event.clientX - box.left) / box.width * 2 - 1;
      const y = 1 - (event.clientY - box.top) / box.height * 2;
      pointer.x = (x - headAt.x) * camera.aspect;
      pointer.y = y - headAt.y;
      pointer.px = clamp(x, -1, 1);
      pointer.py = clamp(y, -1, 1);
      pointer.at = seconds;
      if (!onKeepsake) return;
      const thing = event.target === renderer.domElement ? keepsakes.find(x, y, camera) : null;
      const key = thing ? `${thing.kind} ${thing.id || ''}` : '';
      if (key === pointedAt) return;
      pointedAt = key;
      host.style.cursor = thing ? 'pointer' : '';
      onPointAt?.(thing && { ...thing, left: (thing.at.x + 1) / 2 * box.width, top: (1 - thing.at.y) / 2 * box.height });
    }
    function onPoke(event) {
      onPointer(event);
      if (onKeepsake) {
        const box = host.getBoundingClientRect();
        const thing = keepsakes.find((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2, camera);
        if (thing) { onKeepsake(thing); return; }
      }
      const onHer = Math.abs(pointer.x) < .34 && pointer.y < .42 && pointer.y > -1.15;
      if (!onHer || logicalReaction !== 'idle' || talking || trip || motionMode() === 'off') return;
      pokes = seconds - pokedAt < 7 ? pokes + 1 : 0;
      pokedAt = seconds;
      const name = POKES[Math.min(pokes, POKES.length - 1)];
      if (name === 'annoyed' || name === 'surprised') { mood = name; moodAt = seconds; }
      perform(name);
    }
    window.addEventListener('pointermove', onPointer, { passive: true });
    host.addEventListener('click', onPoke);

    host.replaceChildren(renderer.domElement);
    play('idle');
    mixer.update(0);
    standRig();
    renderer.compile(scene, camera);
    stage.dataset.ready = 'ready';
    return {
      react, voice: onVoice, resize,
      keepsakes(state) { if (keepsakes.show(state)) dirty = true; },
      // Close on the shelf with your things, or back to her.
      visitShelf(on) { wantShelf = on ? 1 : 0; if (motionMode() === 'off') { aim(0, true); dirty = true; } },
      coffee() { if (canTakeCoffee()) perform('coffee', .4); },
      listen() {
        const fresh = !inCompany();
        if (!listening() && motionMode() === 'full' && !talking && logicalReaction === 'idle' && !trip && !holdingCup()) {
          const question = ++listenCount % 2 === 0;
          gestureNow(question ? 'question' : 'listen');
          if (face.current === 'calm') face.beat(question ? 'curious' : 'soften', 1.48);
        }
        typingUntil = seconds + 2.6;
        companyUntil = Math.max(companyUntil, seconds + 40);
        // She comes over and sits down with you when you start to write.
        if ((fresh || /^(idle|seat-idle)/.test(currentName)) && logicalReaction === 'idle' && !talking && !trip && !changing() && /^(idle|sit-|seat-|game|type|toss)/.test(currentName)) perform(converse(), .6);
      },
      // You asked her to do something she can act out. Says whether she will.
      act(text) {
        const act = requestedAct(text);
        if (!act || motionMode() === 'off') return false;
        if (act === 'console') { visitUntil = seconds + 11; companyUntil = -1; perform('working', .4); return true; }
        const name = director.pick(actClips(act));
        if (act === 'game' || act === 'laptop') { companyUntil = -1; director.linger([name], seconds + 24); }
        if (act === 'stand') { companyUntil = -1; director.linger(['idle-shift', 'idle-hip', 'idle-look'], seconds + 20); if (posture === 'sit' && !changing()) { queue = [{ clip: name }]; run({ clip: 'sit-up' }); } else perform(name, .4); return true; }
        asked = dress(name);
        perform(name, .4);
        if (act === 'yes' || act === 'no') gestureNow(act);
        if (act === 'laugh') gestureNow('delight');
        return true;
      },
      wave() { if (logicalReaction === 'idle' && !trip) perform(director.pick(['wave', 'wave-small']), .4); },
      replayMood(currentMood) {
        if (logicalReaction !== 'idle') return;
        if (mood === currentMood && seconds - moodAt < .12 && currentMood !== 'calm') return;
        mood = currentMood;
        moodAt = seconds;
        if (gestures[mood]) gestureNow(gestures[mood]);
        companyUntil = seconds + COMPANY;
        dirty = true;
        perform(director.moodClip(currentMood));
      },
      resume() { lastTime = 0; dirty = true; director.settle(seconds); renderer.setAnimationLoop(draw); },
      pause() { renderer.setAnimationLoop(null); voice = null; coffeeOffered = false; onCoffeeAvailability?.(false); },
      inspect: () => ({ hands, face, glasses, headphones, posture, spot, queue, props, work, company: companyUntil - seconds, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, sharpness, clip: currentName, place: { ...place }, THREE: T, scene, camera, renderer, mixer, play, walkTo, step: draw }),
    };
  } catch (error) {
    lighting?.reflection.dispose();
    renderer.dispose();
    throw error;
  }
}
