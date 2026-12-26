const test = require('node:test');
const assert = require('node:assert/strict');

test('the laptop and handheld rise and land without a wrist snap', async () => {
  const { carryArc } = await import('../public/stage/penny-stage-props.mjs');
  assert.equal(carryArc(.5), 1);
  for (const t of [0, 1]) {
    assert.ok(Math.abs(carryArc(t)) < 1e-9);
    assert.ok(Math.abs(carryArc(t + .001) - carryArc(t - .001)) < .000011);
  }
});

test('every conversational take can play on the chair without getting up', async () => {
  const { TALK_POOLS, SEATED_LISTEN, clipNeeds } = await import('../public/stage/penny-stage-director.mjs');
  const { SEATABLE } = await import('../public/stage/penny-stage-motion.mjs');
  for (const name of Object.values(TALK_POOLS).flat()) assert.ok(SEATABLE.includes(name), name);
  for (const name of SEATED_LISTEN) {
    assert.equal(clipNeeds(name).posture, 'sit');
    if (name.startsWith('seat-')) assert.ok(SEATABLE.includes(name.slice(5)), name);
  }
});

test('short gesture requests work without acting out unrelated sentences', async () => {
  const { requestedAct, actClips } = await import('../public/stage/penny-stage-director.mjs');
  const { SEATABLE } = await import('../public/stage/penny-stage-motion.mjs');
  for (const [text, action] of [['nod', 'yes'], ['can you shake your head?', 'no'], ['wink at me', 'wink'], ['giggle', 'laugh'], ['please facepalm', 'facepalm']]) {
    assert.equal(requestedAct(text), action);
    for (const clip of actClips(action)) assert.ok(SEATABLE.includes(clip), clip);
  }
  for (const text of ['do not nod', 'make me laugh', 'wink is a function', 'explain the facepalm emoji']) assert.equal(requestedAct(text), '');
});

test('gestures ease back to rest and listening changes direction with the chat', async () => {
  const { actingPose } = await import('../public/stage/penny-stage-performance.mjs');
  for (const name of ['listen', 'question', 'surprised', 'delight', 'no', 'yes', 'shy', 'consider']) {
    let peak = 0;
    let last = actingPose(name, 0);
    assert.equal(Math.hypot(...last), 0);
    for (let i = 1; i <= 360; i++) {
      const pose = actingPose(name, i / 120);
      assert.ok(pose.every((value, j) => Math.abs(value - last[j]) < .016), name);
      peak = Math.max(peak, Math.hypot(...pose));
      last = pose;
    }
    assert.ok(peak > .08 && peak < .4, name);
    assert.equal(Math.hypot(...last), 0);
  }
  assert.equal(actingPose('listen', .9, 1)[2], -actingPose('listen', .9, -1)[2]);
});

test('voiced and untimed long replies keep moving, then timed silence settles', async () => {
  const { speechHeadPose } = await import('../public/stage/penny-stage-speech.mjs');
  for (const phrases of [[], [{ startMs: 30, endMs: 12000 }]]) {
    const angles = Array.from({ length: 90 }, (_, i) => speechHeadPose(1800 + i * 100, phrases)[1]);
    assert.ok(Math.min(...angles) < -.05 && Math.max(...angles) > .05);
    if (phrases.length) assert.deepEqual(speechHeadPose(12500, phrases), [0, 0, 0]);
  }
});

test('arm smoothing restores the original rotation and releases the rig for props', async () => {
  const { createUpperBody } = await import('../public/stage/penny-stage-performance.mjs');
  const T = await import('../public/stage/engine.mjs');
  const bone = { name: 'mixamorig:LeftArm', isBone: true, quaternion: new T.Quaternion() };
  const upper = createUpperBody({ traverse: fn => fn(bone) });
  for (let i = 0; i < 60; i++) { upper.apply(1/60, true, 0, 0, 0); upper.restore(); }
  const goal = new T.Quaternion().setFromEuler(new T.Euler(.9, 0, 0));
  bone.quaternion.copy(goal);
  upper.apply(1/60, true, 0, 0, 0);
  assert.ok(bone.quaternion.angleTo(goal) > .5);
  upper.restore();
  assert.ok(bone.quaternion.equals(goal));
  for (let i = 0; i < 60; i++) { upper.apply(1/60, false, .1, 0, 0); upper.restore(); }
  upper.apply(1/60, false, 0, 0, 0);
  assert.ok(bone.quaternion.angleTo(goal) < .0001);
});

test('a mid-sentence reaction keeps the viseme while changing the eyes', async () => {
  const { createLiveFace, speechMouth } = await import('../public/stage/penny-stage-face.mjs');
  const patch = { parent: { add() {} }, clone: () => ({}) };
  const face = createLiveFace(patch);
  face.beat('gasp', .9);
  const mouth = speechMouth('closed', 'surprised');
  for (let i = 0; i < 30; i++) face.update(1/60, { mouth });
  const u = patch.material.uniforms;
  assert.ok(u.eyeL.value[0] > .8 && u.pupil.value < .8);
  assert.ok(Math.abs(u.open.value - mouth.open) < .001);
});
