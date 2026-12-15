import * as T from './engine.mjs?v=9';
import { poseAtNativeVisemeAudioTime } from '../js/penny-viseme-timeline.mjs';
import { speechHeadPose, speechPhrases } from './penny-stage-speech.mjs';
import { finishPennySurface, lightPennyStage } from './penny-stage-lighting.mjs?v=9';

const MOODS = { calm: 'calm-return', happy: 'warm', excited: 'cheer', surprised: 'surprise', flirty: 'wink', smug: 'playful', annoyed: 'annoyed', thinking: 'thinking' };
const REACTIONS = { 'attention-nod': 'attention', 'attention-tilt': 'attention', thinking: 'thinking', working: 'working', verified: 'verified', blocked: 'blocked' };
const MOUTH = { closed: 'Viseme_A', narrow: 'Viseme_B', open: 'Viseme_D', round: 'Viseme_F' };
const HELD_CUP_START = 1.43;
const HELD_CUP_END = 5.27;

export async function createPennyStageRenderer({ host, stage, getMotionMode, onCoffeeAvailability }) {
  stage.dataset.ready = 'loading';
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(36, 1, .09, 9);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.3));
  renderer.domElement.setAttribute('aria-hidden', 'true');

  let lighting;
  try {
    const gltf = await new T.GLTFLoader().loadAsync('/stage/penny-demo.glb?v=10');
    scene.add(gltf.scene);
    lighting = lightPennyStage(scene, renderer);
    const mixer = new T.AnimationMixer(gltf.scene);
    const clips = new Map(gltf.animations.map(clip => [clip.name, mixer.clipAction(clip)]));
    const requiredClips = [...Object.values(REACTIONS), ...Object.values(MOODS), 'coffee', 'idle'];
    if (requiredClips.some(name => !clips.has(name))) {
      throw new Error('Missing Penny stage actions');
    }

    let head;
    let paintedBody = false;
    let face;
    let rotor;
    const signalMaterials = new Set();
    const mouthMeshes = [];
    const cheerAccents = [];
    const isAccent = node => node?.name?.replaceAll('_', ' ').toLowerCase().startsWith('penny cheer accent');
    gltf.scene.traverse(node => {
      if (node.name === 'CoolingRotor') rotor = node;
      if (node.isBone && /mixamorighead$/i.test(node.name.replace(/[:_]/g, ''))) head = node;
      if (isAccent(node) && !isAccent(node.parent)) {
        node.visible = false;
        cheerAccents.push(node);
      }
      if (node.isMesh) {
        const name = node.name.toLowerCase().replaceAll('_', ' ');
        const body = name.includes('skinned body');
        const crown = name.includes('skinned crown');
        node.frustumCulled = !node.isSkinnedMesh;
        const mouthMesh = node.morphTargetDictionary?.Viseme_A !== undefined;
        node.castShadow = !mouthMesh && (node.isSkinnedMesh || /tablet|mug|tabletop|^gpu station/.test(name));
        node.receiveShadow = body || crown || /floor|deck|tabletop|^gpu wall/.test(name);
        if (body) {
          paintedBody = !!node.material.map;
          face = node;
        }
        if ((body || crown) && node.geometry.hasAttribute('_penny_finish')) finishPennySurface(node.material, crown);
        if (mouthMesh) mouthMeshes.push(node);
        if (node.material?.name === 'Core Signal') signalMaterials.add(node.material);
      }
    });
    if (!paintedBody || !mouthMeshes.length) throw new Error('Penny’s palette or mouth shapes could not load');

    let action = null;
    let actionKey = '';
    let logicalReaction = 'idle';
    let mood = '';
    let queued = '';
    let voice = null;
    let talking = false;
    let shift = 0;
    let width = 1;
    let height = 1;
    let lastTime = 0;
    let idleSince = 0;
    let habitCount = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const speechBlend = new Map(Object.keys(MOUTH).map(pose => [pose, 0]));
    const signalColor = new T.Color(0x227c94);
    const nextSignal = new T.Color();
    const animatedHead = new T.Quaternion();
    const targetTilt = new T.Quaternion();
    const speechTilt = new T.Quaternion();
    const faceTurn = new T.Euler();
    let headOverlay = false;
    let mouthOverlay = false;
    const baseMouth = mouthMeshes.map(mesh => [...mesh.morphTargetInfluences]);
    let coffeeOffered = false;
    stage.dataset.mouthMeshes = String(mouthMeshes.length);

    function play(name, speed = 1) {
      const next = clips.get(name);
      if (!next || next === action) return;
      const loop = name === 'idle';
      next.reset().setLoop(loop ? T.LoopRepeat : T.LoopOnce, loop ? Infinity : 1);
      next.clampWhenFinished = true;
      next.setEffectiveWeight(1).setEffectiveTimeScale(speed).play();
      if (action) {
        // A held prop must never blend toward an idle track’s resting transform.
        if (actionKey === 'coffee') action.stop();
        else action.crossFadeTo(next, .19, false);
      }
      action = next;
      actionKey = name;
      stage.dataset.clip = name;
      if (loop) idleSince = performance.now();
    }

    mixer.addEventListener('finished', event => {
      if (event.action !== action) return;
      const next = queued;
      queued = '';
      play(next || 'idle');
    });

    function request(name) {
      if (!name) return;
      if (actionKey === 'coffee' && action.time >= HELD_CUP_START && action.time < HELD_CUP_END) {
        queued = name;
        action.setEffectiveTimeScale(2.15);
        return;
      }
      queued = '';
      play(name);
    }

    function canTakeCoffee() {
      return !reduced.matches && getMotionMode?.() !== 'off' && logicalReaction === 'idle' && !talking && actionKey.startsWith('idle');
    }

    function react(next) {
      const previous = logicalReaction;
      const priorMood = mood;
      const previousSpeech = talking;
      logicalReaction = next.reaction;
      stage.dataset.signal = logicalReaction;
      mood = next.mood;
      talking = next.speaking;
      if (next.reaction !== previous && REACTIONS[next.reaction]) request(REACTIONS[next.reaction]);
      else if ((priorMood || mood !== 'calm') && mood !== priorMood && next.reaction === 'idle') request(MOODS[mood]);
      else if (talking && !previousSpeech && actionKey === 'coffee') request('attention');
      if (talking !== previousSpeech || logicalReaction !== previous) idleSince = performance.now();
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

    function renderVoice(dt) {
      const audible = voice && !voice.audio.paused && !voice.audio.ended && !voice.audio.muted && voice.audio.volume !== 0;
      const time = audible ? voice.audio.currentTime : 0;
      const pose = !audible ? 'rest' : voice.timeline ? poseAtNativeVisemeAudioTime(voice.timeline, time * 1000 + 27) : voice.energy > .045 ? 'narrow' : 'rest';
      const rate = 1 - Math.exp(-dt * 25);
      for (const [source, oldWeight] of speechBlend) {
        const target = pose === source ? .86 : 0;
        const weight = oldWeight + (target - oldWeight) * rate;
        speechBlend.set(source, weight);
      }
      const total = [...speechBlend.values()].reduce((sum, weight) => sum + weight, 0);
      if (total > .001) {
        for (const [mouthIndex, mesh] of mouthMeshes.entries()) {
          for (let index = 0; index < mesh.morphTargetInfluences.length; index++) {
            baseMouth[mouthIndex][index] = mesh.morphTargetInfluences[index];
            mesh.morphTargetInfluences[index] *= 1 - total;
          }
          for (const [source, weight] of speechBlend) {
            const index = mesh.morphTargetDictionary[MOUTH[source]];
            if (index !== undefined) mesh.morphTargetInfluences[index] += weight;
          }
        }
        mouthOverlay = true;
      }
      if (stage.dataset.viseme !== pose) stage.dataset.viseme = pose;
      if (head) {
        const angle = audible ? speechHeadPose(time * 1000, voice.phrases) : [0, 0, 0];
        const scale = actionKey === 'coffee' ? 0 : actionKey.startsWith('idle') ? 1 : .55;
        faceTurn.set(angle[0] * scale, angle[1] * scale, angle[2] * scale);
        speechTilt.slerp(targetTilt.setFromEuler(faceTurn), 1 - Math.exp(-dt * 10));
        animatedHead.copy(head.quaternion);
        head.quaternion.multiply(speechTilt);
        headOverlay = true;
      }
    }

    function resize({ chat, side }) {
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      const compact = width < 721;
      camera.aspect = width / height;
      camera.fov = compact ? 38 : 36;
      shift = chat && !compact ? (side - .5) * Math.min(.60, .29 * camera.aspect) : 0;
      camera.position.set(.03 + shift, .75, 1.96);
      camera.lookAt(shift + (chat || compact ? 0 : .15), compact && chat ? .435 : .475, -.02);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      renderer.render(scene, camera);
    }

    function updateCheer() {
      const eyeIndex = face?.morphTargetDictionary?.CheerEyes;
      const weight = eyeIndex === undefined ? 0 : face.morphTargetInfluences[eyeIndex];
      const visible = actionKey === 'cheer' && weight > .12;
      for (const node of cheerAccents) {
        node.visible = visible;
        if (visible) node.scale.setScalar(weight);
      }
      if (stage.dataset.cheer !== String(visible)) stage.dataset.cheer = String(visible);
    }

    function draw(now) {
      // Keep the performance at its authored pace when the browser delivers frames late.
      const dt = lastTime ? (now - lastTime) / 1000 : 0;
      lastTime = now;
      const mode = getMotionMode?.();
      const animated = !reduced.matches && mode !== 'off';
      if (headOverlay) {
        head.quaternion.copy(animatedHead);
        headOverlay = false;
      }
      if (mouthOverlay) {
        for (const [mouthIndex, mesh] of mouthMeshes.entries()) {
          for (let index = 0; index < mesh.morphTargetInfluences.length; index++) mesh.morphTargetInfluences[index] = baseMouth[mouthIndex][index];
        }
        mouthOverlay = false;
      }
      if (animated) {
        mixer.update(dt);
        if (rotor) rotor.rotation.z -= dt * .48;
        nextSignal.setHex(({ working: 0xb664ff, verified: 0x41efc2, blocked: 0xff9f53, thinking: 0x7885ef })[logicalReaction] || 0x227c94);
        signalColor.lerp(nextSignal, 1 - Math.exp(-dt * 5));
        for (const material of signalMaterials) material.emissive.copy(signalColor);
        lighting.coolBay.color.lerp(signalColor, 1 - Math.exp(-dt * 2));
        const holding = actionKey === 'coffee' && action.time >= HELD_CUP_START && action.time < HELD_CUP_END;
        const grip = holding ? 'held' : 'free';
        if (stage.dataset.propGrip !== grip) stage.dataset.propGrip = grip;
        renderVoice(dt);
        if (mode !== 'subtle' && logicalReaction === 'idle' && !talking && actionKey === 'idle' && now - idleSince > 23000) {
          play(++habitCount % 2 ? 'idle-window' : 'coffee');
        }
      } else mixer.update(0);
      updateCheer();
      const available = canTakeCoffee();
      if (available !== coffeeOffered) {
        coffeeOffered = available;
        onCoffeeAvailability?.(available);
      }
      renderer.render(scene, camera);
    }

    host.replaceChildren(renderer.domElement);
    stage.dataset.ready = 'ready';
    play('idle');
    mixer.update(0);
    return { react, voice: onVoice, resize, coffee() { if (canTakeCoffee()) play('coffee'); },
      replayMood(currentMood) {
        if (logicalReaction !== 'idle') return;
        const name = MOODS[currentMood];
        request(name);
        if (name === actionKey && (reduced.matches || getMotionMode?.() === 'off')) action.time = .27 * action.getClip().duration;
      },
      resume() { lastTime = 0; idleSince = performance.now(); renderer.setAnimationLoop(draw); },
      pause() { renderer.setAnimationLoop(null); voice = null; coffeeOffered = false; onCoffeeAvailability?.(false); } };
  } catch (error) {
    lighting?.reflection.dispose();
    renderer.dispose();
    throw error;
  }
}
