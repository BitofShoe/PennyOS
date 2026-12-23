import * as T from './engine.mjs?v=19';
import { poseAtNativeVisemeAudioTime } from '../js/penny-viseme-timeline.mjs';
import { speechHeadPose, speechPhrases } from './penny-stage-speech.mjs?v=19';
import { finishPennySurface, hairMotion, inkOutline, lightPennyStage } from './penny-stage-lighting.mjs?v=19';
import { createLiveFace, speechMouth } from './penny-stage-face.mjs?v=19';
import { loadMotion } from './penny-stage-motion.mjs?v=19';
import { furnishBay } from './penny-stage-room.mjs?v=19';
import { CLIP_BEATS, REACTION_FACES, actClips, createDirector, requestedAct, settledMood } from './penny-stage-director.mjs?v=19';

const SIGNALS = { working: 0x9a5cf0, verified: 0x35dcae, blocked: 0xf58b42, thinking: 0x6a78e4 };
const REST_SIGNAL = 0x2a93b4;
const HELD_CUP_START = 1.43;
const HELD_CUP_END = 5.27;
const HOME = { x: 0, z: 0, turn: 0 };
const CONSOLE = { x: .56, z: -.20, turn: 1.02 };
const CHEAT = 1.22;
const FAST = .24;
const EASY = .55;
const POKES = ['wave', 'shrug', 'laugh', 'surprised', 'annoyed'];

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const turnBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export async function createPennyStageRenderer({ host, stage, getMotionMode, onCoffeeAvailability }) {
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
    const gltf = await new T.GLTFLoader().loadAsync('/stage/penny-demo.glb?v=19');
    const root = gltf.scene;
    scene.add(root);
    lighting = lightPennyStage(scene, renderer);
    const motion = await loadMotion('/stage/penny-motion.bin?v=19', root);

    let head;
    let patch;
    let rotor;
    let mug;
    let rig;
    let paintedBody = false;
    const signalMaterials = new Set();
    const outlined = [];
    root.traverse(node => {
      const name = node.name.toLowerCase().replaceAll('_', ' ');
      if (node.name === 'CoolingRotor') rotor = node;
      if (name.includes('pickup pivot')) mug = node;
      if (name.includes('mixamo body rig')) rig = node;
      if (node.isBone && /mixamorighead$/i.test(node.name.replace(/[:_]/g, ''))) head = node;
      if (!node.isMesh) return;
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
    const face = createLiveFace(patch);
    const room = furnishBay(root, { keep: [rotor, mug].filter(Boolean) });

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
    let lastDraw = 0;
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
    // view
    let width = 1;
    let height = 1;
    let compact = false;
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

    // ---- loose hair: two damped points that trail her head ----
    const headIndex = outlined[0].skeleton.bones.indexOf(head);
    const headInverse = outlined[0].skeleton.boneInverses[headIndex];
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

    function play(name, fade = EASY) {
      const next = takeAction(name);
      if (!next) return;
      const loops = name === 'walk';
      next.reset().setLoop(loops ? T.LoopRepeat : T.LoopOnce, loops ? Infinity : 1);
      next.clampWhenFinished = true;
      next.setEffectiveTimeScale(1).setEffectiveWeight(layers.length ? 0 : 1).play();
      // Whatever mix of poses is on screen right now is what the new clip grows out of.
      for (const layer of layers) layer.from = layer.weight;
      blendAt = layers.length ? 0 : 1;
      blendFor = Math.max(.01, fade);
      layers.push({ action: next, from: 0, weight: layers.length ? 0 : 1 });
      if (currentName === 'coffee' && name !== 'coffee') cupAction.stop();
      if (name === 'coffee') cupAction.reset().setEffectiveTimeScale(1).play();
      current = next;
      currentName = name;
      if (asked !== name) asked = '';
      beats = (CLIP_BEATS[name] || []).map(([beat, start, length]) => ({ beat, start, length }));
      stage.dataset.clip = name;
      dirty = true;
    }

    function blend(dt) {
      if (blendAt >= 1) return;
      blendAt = Math.min(1, blendAt + dt / blendFor);
      const amount = blendAt * blendAt * (3 - 2 * blendAt);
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

    // Cut to something now, unless she has to put the cup down first.
    function perform(name, fade = FAST) {
      if (!name) return;
      if (holdingCup()) {
        queue = [name];
        current.setEffectiveTimeScale(2.15);
        cupAction.setEffectiveTimeScale(2.15);
        return;
      }
      if (trip) { queue = [name]; return; }
      queue = [];
      play(name, fade);
    }

    const motionMode = () => (reduced.matches ? 'off' : getMotionMode?.() || 'full');
    const atHome = () => !trip && Math.abs(place.x - HOME.x) < .02;
    const listening = () => seconds < typingUntil;

    function choose() {
      if (queue.length) return queue.shift();
      const subtle = motionMode() === 'subtle';
      if (logicalReaction === 'idle' && !talking && !atHome() && seconds > visitUntil) { walkTo(HOME); return null; }
      const name = director.next({ reaction: logicalReaction, mood: settledMood(mood, seconds - moodAt), talking, listening: listening(), subtle, seconds, playedReaction });
      if (logicalReaction !== 'idle') playedReaction = logicalReaction;
      if (name === 'console') { visitUntil = seconds + 11; walkTo(CONSOLE); return null; }
      if (name === 'coffee' && !atHome()) return 'idle-look';
      return name;
    }

    // ---- walking ----
    function walkTo(target) {
      const dx = target.x - place.x;
      const dz = target.z - place.z;
      if (Math.hypot(dx, dz) < .03) return;
      trip = { target, heading: Math.atan2(dx, dz), speed: 0 };
      play('walk', .3);
    }

    function step(dt) {
      if (!trip) {
        const want = place.x > .3 && (logicalReaction === 'working' || (logicalReaction === 'idle' && !talking && seconds < visitUntil)) ? CONSOLE.turn : 0;
        place.turn += turnBetween(place.turn, want) * ease(4.2, dt);
        return;
      }
      const dx = trip.target.x - place.x;
      const dz = trip.target.z - place.z;
      const left = Math.hypot(dx, dz);
      const pace = motion.get('walk').groundSpeed || .48;
      // An actor walking upstage still cheats toward the audience: never turn the
      // whole back of her head to the person watching.
      const facing = clamp(Math.atan2(dx, dz), -CHEAT, CHEAT);
      place.turn += turnBetween(place.turn, facing) * ease(9, dt);
      const aligned = clamp(1.35 - Math.abs(turnBetween(place.turn, facing)) / 1.1, 0, 1);
      trip.speed += (clamp(left / .16, .3, 1) * aligned - trip.speed) * ease(11, dt);
      if (currentName === 'walk') current.setEffectiveTimeScale(clamp(trip.speed, .45, 1));
      const move = Math.min(left, pace * trip.speed * dt);
      place.x += dx / left * move;
      place.z += dz / left * move;
      if (left - move < .006) {
        trip = null;
        play(choose() || 'idle', .32);
      }
    }

    // ---- what the app tells her ----
    function canTakeCoffee() {
      return motionMode() !== 'off' && logicalReaction === 'idle' && !talking && atHome() && currentName !== 'coffee';
    }

    function react(next) {
      const previous = logicalReaction;
      const priorMood = mood;
      const spoke = talking;
      logicalReaction = next.reaction;
      stage.dataset.signal = logicalReaction;
      talking = next.speaking;
      if (next.mood !== mood) { mood = next.mood; moodAt = seconds; }
      if (logicalReaction !== previous) { reactionAt = seconds; playedReaction = ''; }
      if (logicalReaction !== previous || talking !== spoke) director.settle(seconds);
      dirty = true;
      if (logicalReaction !== previous && logicalReaction !== 'idle') {
        const name = director.next({ reaction: logicalReaction, mood });
        playedReaction = logicalReaction;
        perform(name, .32);
      } else if ((priorMood || mood !== 'calm') && mood !== priorMood && logicalReaction === 'idle') {
        perform(director.moodClip(mood));
      } else if (talking && !spoke) {
        if (asked !== currentName && /^(idle|listen|thinking|working|scratch|coffee|verified)/.test(currentName)) perform(director.next({ mood, talking }), .38);
      } else if (!talking && spoke && logicalReaction === 'idle' && /^talk/.test(currentName)) {
        perform(director.next({ mood: settledMood(mood, seconds - moodAt), seconds }), .7);
      } else if (logicalReaction === 'idle' && previous !== 'idle' && /^(thinking|scratch|working|listen)/.test(currentName)) {
        perform(director.next({ mood: settledMood(mood, seconds - moodAt), talking, seconds }), .5);
      }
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
    function animateFace(dt) {
      const audible = voice && !voice.audio.paused && !voice.audio.ended && !voice.audio.muted && voice.audio.volume !== 0;
      const time = audible ? voice.audio.currentTime : 0;
      viseme = !audible ? 'rest' : voice.timeline ? poseAtNativeVisemeAudioTime(voice.timeline, time * 1000 + 27) : voice.energy > .12 ? 'open' : voice.energy > .045 ? 'narrow' : 'rest';
      if (stage.dataset.viseme !== viseme) stage.dataset.viseme = viseme;

      const settled = settledMood(mood, seconds - moodAt);
      const shown = REACTION_FACES[logicalReaction] || (listening() && settled === 'calm' ? 'calm' : settled);
      if (face.current !== shown) { face.mood(shown); face.blink(); }
      if (stage.dataset.face !== shown) stage.dataset.face = shown;
      for (const beat of beats) {
        if (!beat.done && current.time >= beat.start) { beat.done = true; if (!audible) face.beat(beat.beat, beat.length); }
      }

      // Her eyes find the pointer, or the chat while you type.
      const watching = seconds - pointer.at < 3.5 && !talking;
      let lookX = 0;
      let lookY = 0;
      if (watching) { lookX = clamp(pointer.x * .62, -.42, .42); lookY = clamp(pointer.y * .55, -.26, .26); }
      else if (listening()) { lookX = side * .34; lookY = -.10; }
      face.look(lookX, lookY);
      face.update(dt, { mouth: audible ? speechMouth(viseme, settled, voice.timeline ? 1 : clamp(.6 + voice.energy * 2, .6, 1)) : null, listening: listening() || talking });

      const angle = audible ? speechHeadPose(time * 1000, voice.phrases) : [0, 0, 0];
      const freedom = currentName === 'coffee' ? 0 : /^(idle|listen|talk|smug)/.test(currentName) ? 1 : .5;
      // Turned towards the console she still glances back at you.
      const glance = trip ? -clamp(place.turn, -1.1, 1.1) * .34 : -clamp(place.turn, -1.1, 1.1) * (logicalReaction === 'working' ? .18 : .42);
      angles.set(angle[0] * freedom * 1.25 - lookY * .22 * freedom, angle[1] * freedom * 1.25 + lookX * .42 * freedom + glance, angle[2] * freedom * 1.15);
      overlayTurn.slerp(wantedTurn.setFromEuler(angles), ease(audible ? 10 : 5, dt));
      animatedHead.copy(head.quaternion);
      head.quaternion.multiply(overlayTurn);
      headOverlay = true;
    }

    // ---- camera ----
    function aim(dt, instant = false) {
      const roomWidth = 4 * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
      const wantFollow = place.x * .80;
      const wantPush = talking && !compact ? .10 : 0;
      follow = instant ? wantFollow : follow + (wantFollow - follow) * ease(2.6, dt);
      push = instant ? wantPush : push + (wantPush - push) * ease(1.5, dt);
      const drift = motionMode() === 'full' ? 1 : 0;
      const idleX = (Math.sin(seconds * .17) * .016 + parallax.x * .035) * drift;
      const idleY = (Math.sin(seconds * .13 + 1) * .007 + parallax.y * .014) * drift;
      const x = shift * roomWidth + follow;
      const lookY = compact && chatShown ? .435 : .490;
      camera.position.set(x + .03 + idleX, .74 + idleY, 1.98 - push);
      camera.lookAt(x + (chatShown || compact ? 0 : .10), lookY + push * .35, -.02);
    }

    function resize({ chat, focus = .5 }) {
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
      }
    }

    function restoreHead() {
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

    function draw(now) {
      if (now - lastDraw < 12.5) return;
      const dt = lastTime ? Math.min((now - lastTime) / 1000, 1) : 0;
      lastTime = now;
      lastDraw = now;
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
      if (!trip && current && currentName !== 'walk' && current.time >= current.getClip().duration - (currentName === 'coffee' ? .05 : EASY)) {
        const name = choose();
        if (name) play(name);
      }
      if (!trip && logicalReaction === 'working' && seconds - reactionAt > 1.1 && place.x < .3 && !compact && motionMode() === 'full' && !holdingCup()) walkTo(CONSOLE);
      standRig();
      animateFace(dt);
      moveHair(dt);

      if (rotor) rotor.rotation.z -= dt * (.6 + room.pulse.busy.value * 3.6);
      nextSignal.setHex(SIGNALS[logicalReaction] || REST_SIGNAL);
      signalColor.lerp(nextSignal, ease(3.4, dt));
      for (const material of signalMaterials) material.emissive.copy(signalColor);
      lighting.coolBay.color.copy(signalColor).lerp(restSignal, .25).multiplyScalar(1.6);
      room.update(dt, { signal: signalColor, busy: logicalReaction === 'working' ? 1 : logicalReaction === 'thinking' ? .55 : 0 });
      if (mug) {
        mug.getWorldPosition(cupAt);
        room.plume.visible = true;
        room.plume.position.set(cupAt.x, cupAt.y + .115, cupAt.z);
      }
      const grip = holdingCup() ? 'held' : 'free';
      if (stage.dataset.propGrip !== grip) stage.dataset.propGrip = grip;
      const spot = trip ? 'walking' : place.x > .3 ? 'console' : 'home';
      if (stage.dataset.place !== spot) stage.dataset.place = spot;

      parallax.x += (pointer.px - parallax.x) * ease(2, dt);
      parallax.y += (pointer.py - parallax.y) * ease(2, dt);
      aim(dt);
      const available = canTakeCoffee();
      if (available !== coffeeOffered) { coffeeOffered = available; onCoffeeAvailability?.(available); }
      if (dt) pace(dt);
      renderer.render(scene, camera);
    }

    const HELD = { calm: ['idle-hip', 3], happy: ['happy', 1.5], excited: ['excited', 1.4], surprised: ['surprised', 1.3], flirty: ['flirty', 2], smug: ['smug', 2], annoyed: ['annoyed-2', 1.6], thinking: ['thinking', 2.5] };
    function holdPose() {
      restoreHead();
      const [name, time] = logicalReaction === 'idle' ? HELD[mood] || HELD.calm : logicalReaction === 'working' ? ['working', 2] : logicalReaction === 'thinking' ? HELD.thinking : HELD[mood] || HELD.calm;
      mixer.stopAllAction();
      layers = [];
      current = null;
      currentName = '';
      Object.assign(place, HOME);
      trip = null;
      play(name);
      current.time = time;
      mixer.update(0);
      standRig();
      face.mood(REACTION_FACES[logicalReaction] || mood || 'calm');
      face.update(0, { still: true });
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
    }
    function onPoke(event) {
      onPointer(event);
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
      coffee() { if (canTakeCoffee()) perform('coffee', .4); },
      listen() { typingUntil = seconds + 2.6; if (/^idle/.test(currentName) && logicalReaction === 'idle' && !talking && !trip) perform(director.next({ listening: true }), .6); },
      // You asked her to do something she can act out. Says whether she will.
      act(text) {
        const act = requestedAct(text);
        if (!act || motionMode() === 'off') return false;
        if (act === 'console') { visitUntil = seconds + 11; if (!trip && atHome()) walkTo(CONSOLE); return true; }
        const name = director.pick(actClips(act));
        asked = name;
        if (act === 'coffee' && !atHome()) { asked = ''; queue = ['coffee']; if (!trip) walkTo(HOME); return true; }
        perform(name, .4);
        return true;
      },
      wave() { if (logicalReaction === 'idle' && !trip) perform('wave', .4); },
      replayMood(currentMood) {
        if (logicalReaction !== 'idle') return;
        mood = currentMood;
        moodAt = seconds;
        dirty = true;
        perform(director.moodClip(currentMood));
      },
      resume() { lastTime = 0; dirty = true; director.settle(seconds); renderer.setAnimationLoop(draw); },
      pause() { renderer.setAnimationLoop(null); voice = null; coffeeOffered = false; onCoffeeAvailability?.(false); },
      inspect: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, sharpness, clip: currentName, place: { ...place }, THREE: T, scene, camera, renderer, mixer, play, step: draw }),
    };
  } catch (error) {
    lighting?.reflection.dispose();
    renderer.dispose();
    throw error;
  }
}
