const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const stage = path.join(__dirname, '../public/stage');
const load = () => import('../public/stage/penny-stage-director.mjs');

function motionClips() {
  const file = fs.readFileSync(path.join(stage, 'penny-motion.bin'));
  const size = file.readUInt32LE(0);
  return { size, file, info: JSON.parse(file.subarray(4, 4 + size).toString()) };
}

test('every performance the director can choose exists in the motion file', async () => {
  const director = await load();
  const available = new Set([...motionClips().info.clips.map(clip => clip.name), 'coffee', 'console']);
  for (const name of [...available]) available.add(`seat-${name}`);
  const pools = [director.IDLE_POOLS, director.HABITS, director.MOOD_CLIPS, director.TALK_POOLS, director.REACTION_POOLS, director.WORK_POOLS,
    { seated: [...director.SEATED_IDLE, ...director.SEATED_LISTEN], changes: Object.values(director.CHANGES).flatMap(change => [change.in, change.out]) }];
  for (const pool of pools) for (const [key, names] of Object.entries(pool)) for (const name of names) assert.ok(available.has(name), `${key}: ${name}`);
  for (const name of Object.keys(director.CLIP_BEATS)) assert.ok(available.has(name), name);
  for (const act of ['dance', 'stretch', 'jump', 'bow', 'wave', 'shrug', 'sit', 'stand', 'game', 'water', 'window', 'toss', 'laptop', 'hack', 'salute', 'clap', 'cooler', 'dust']) for (const name of director.actClips(act)) assert.ok(available.has(name), name);
});

test('the motion file is complete and every clip stays in range', () => {
  const { size, file, info } = motionClips();
  assert.ok(info.clips.length >= 40);
  const record = (info.bones.length * 4 + 3) * 2;
  for (const clip of info.clips) {
    assert.ok(clip.frames > 20 && clip.fps > 0, clip.name);
    assert.ok(4 + size + clip.offset + clip.frames * record <= file.length, clip.name);
  }
  assert.ok(info.clips.find(clip => clip.name === 'walk').speed > .2);
});

test('each mood has its own idle, talk and mood performances, and repeats are avoided', async () => {
  const { createDirector, IDLE_POOLS, MOOD_CLIPS, TALK_POOLS } = await load();
  const moods = ['calm', 'happy', 'excited', 'surprised', 'flirty', 'smug', 'annoyed', 'thinking'];
  for (const pool of [IDLE_POOLS, MOOD_CLIPS, TALK_POOLS]) assert.deepEqual(Object.keys(pool).sort(), [...moods].sort());
  const director = createDirector();
  let last = '';
  for (let i = 0; i < 400; i++) {
    const next = director.next({ mood: moods[i % 8], seconds: 0 });
    assert.notEqual(next, last);
    last = next;
  }
});

test('a result is acted out once, while thinking and working carry on', async () => {
  const { createDirector } = await load();
  const director = createDirector();
  assert.equal(director.next({ reaction: 'verified' }), 'verified');
  assert.match(director.next({ reaction: 'verified', playedReaction: 'verified' }), /^idle/);
  for (let i = 0; i < 5; i++) assert.match(director.next({ reaction: 'thinking', playedReaction: 'thinking' }), /^(thinking|scratch)/);
  assert.equal(director.next({ reaction: 'working', playedReaction: 'working' }), 'working');
});

test('subtle motion never dances, walks off or takes a coffee break', async () => {
  const { createDirector } = await load();
  const director = createDirector();
  for (let i = 0; i < 100; i++) assert.match(director.next({ subtle: true, seconds: i * 100 }), /^idle(-look|-shift)?$/);
});

test('strong expressions settle and calm stays calm', async () => {
  const { settledMood } = await load();
  assert.equal(settledMood('excited', 3), 'excited');
  assert.equal(settledMood('excited', 12), 'happy');
  assert.equal(settledMood('excited', 90), 'calm');
  assert.equal(settledMood('smug', 900), 'smug');
  assert.equal(settledMood('', 5), 'calm');
});

test('plain requests are acted out and ordinary sentences are left alone', async () => {
  const { requestedAct } = await load();
  for (const [text, act] of [['Take a sip of your coffee', 'coffee'], ['go on, have a drink', 'coffee'], ['can you dance?', 'dance'], ['do a little dance', 'dance'],
    ['wave to me!', 'wave'], ['Hey Penny', 'wave'], ['have a stretch', 'stretch'], ['jump for joy', 'jump'], ['take a bow', 'bow'], ['walk over to your console', 'console']]) assert.equal(requestedAct(text), act, text);
  for (const text of ['Search the web for the best coffee grinder', 'write a function called dance', 'the wave function collapses', "don't take a sip", 'hey what is in README.md?',
    'explain shock waves', 'stretch the image to 400px', 'how do I jump to a line in vim?', '', 'read the coffee.txt file', 'dance music recommendations', 'jump to line 40', 'jump for loops explained']) assert.equal(requestedAct(text), '', text);
});

test('she gets up, walks over and settles before starting something else', async () => {
  const { planSteps } = await load();
  assert.deepEqual(planSteps('type', { posture: 'stand', spot: 'home' }), [{ clip: 'sit-down' }, { clip: 'type' }]);
  assert.deepEqual(planSteps('hack', { posture: 'sit', spot: 'home' }), [{ clip: 'sit-up' }, { walk: 'hatch' }, { clip: 'hack-down' }, { clip: 'hack' }]);
  assert.deepEqual(planSteps('seat-talk-1', { posture: 'kneel', spot: 'hatch' }), [{ clip: 'hack-up' }, { walk: 'home' }, { clip: 'sit-down' }, { clip: 'seat-talk-1' }]);
  assert.deepEqual(planSteps('coffee', { posture: 'sit', spot: 'home' }), [{ clip: 'sit-up' }, { clip: 'coffee' }]);
  assert.deepEqual(planSteps('sit-chat', { posture: 'sit', spot: 'home' }), [{ clip: 'sit-chat' }]);
  assert.deepEqual(planSteps('holo', { posture: 'stand', spot: 'hatch' }), [{ clip: 'holo' }]);
});

test('in conversation she sits with you; on her own she does not sit forever', async () => {
  const { createDirector, clipNeeds, SEATED_IDLE } = await load();
  const director = createDirector();
  for (let i = 0; i < 40; i++) {
    assert.ok(SEATED_IDLE.includes(director.next({ seated: true, seconds: i * 200 })));
    assert.match(director.next({ seated: true, talking: true, seconds: i * 200 }), /^(sit-chat|talk|idle|shrug|smug)/);
  }
  const postures = new Set();
  for (let i = 0; i < 300; i++) postures.add(clipNeeds(director.next({ seconds: 9000 + i * 7 })).posture);
  assert.deepEqual([...postures].sort(), ['sit', 'stand']);
});

test('the kind of work decides how it looks, and long jobs do not freeze into one pose', async () => {
  const { workKind, WORK_POOLS } = await load();
  assert.equal(workKind('code', 3), 'code');
  assert.equal(workKind('web', 3), 'web');
  assert.equal(workKind('something new', 3), 'tool');
  assert.equal(workKind('command', 3, { compact: true }), 'code');
  const seen = new Set();
  for (let spent = 0; spent < 200; spent += 5) { const kind = workKind('code', spent); assert.ok(WORK_POOLS[kind]); seen.add(kind); }
  assert.ok(seen.size >= 3);
});

test('the new things you can ask for are understood, and ordinary questions are left alone', async () => {
  const { requestedAct } = await load();
  for (const [text, act] of [['sit down with me', 'sit'], ['stand up', 'stand'], ['play your handheld', 'game'], ['water your plant please', 'water'], ['look out the window', 'window'], ['flip a coin', 'toss'], ['grab your laptop', 'laptop'], ['hack into the GPU', 'hack'], ['give me a salute', 'salute'], ['clap', 'clap']]) assert.equal(requestedAct(text), act, text);
  for (const text of ['why does my laptop overheat?', 'how do I water a cactus?', 'which gpu should I buy', 'write a sit-up tracker', 'explain window functions in SQL', 'what is a console application']) assert.equal(requestedAct(text), '', text);
});

test('she can be sent to the far ends of the room, and stays put in a narrow window', async () => {
  const { requestedAct, planSteps, createDirector } = await load();
  for (const [text, act] of [['say hi to the cooler', 'cooler'], ['wave at your pump', 'cooler'], ['wave to me!', 'wave'], ['dust the graphics card', 'dust']]) assert.equal(requestedAct(text), act, text);
  for (const text of ['which cooler should I buy?', 'how do I clean my gpu fans?', 'check the cooler specs in README.md']) assert.equal(requestedAct(text), '', text);
  assert.deepEqual(planSteps('dust', { posture: 'stand', spot: 'home' }), [{ walk: 'card' }, { clip: 'dust' }]);
  assert.deepEqual(planSteps('cooler', { posture: 'sit', spot: 'home' }), [{ clip: 'sit-up' }, { walk: 'cooler' }, { clip: 'cooler' }]);
  const director = createDirector();
  for (let i = 0; i < 300; i++) assert.doesNotMatch(director.next({ mood: 'happy', compact: true, seconds: i * 60 }), /^(cooler|dust|water|window|console)$/);
});

test('typing presses keys down onto the board and never through it', async () => {
  const { keyLift } = await import('../public/stage/penny-stage-hands.mjs');
  let low = 1; let high = 0;
  for (const side of [0, 1]) for (let finger = 0; finger < 4; finger++) for (let t = 0; t < 12; t += .02) { const lift = keyLift(t, finger, side); assert.ok(Number.isFinite(lift)); low = Math.min(low, lift); high = Math.max(high, lift); }
  assert.ok(low >= 0 && low < .002, `lowest ${low}`);
  assert.ok(high > .003 && high < .05, `highest ${high}`);
});

test('the face drawing never hides one of its controls behind a local of the same name', () => {
  const source = fs.readFileSync(path.join(stage, 'penny-stage-face.mjs'), 'utf8');
  const controls = [...source.matchAll(/uniform \w+ ([^;]+);/g)].flatMap(match => match[1].split(',').map(name => name.trim()));
  assert.ok(controls.includes('tongue'));
  for (const name of controls) assert.doesNotMatch(source, new RegExp(`^\\s*(?:float|vec[234])\\s[^;(]*\\b${name}\\s*=`, 'm'), name);
});

test('every mood has small looks of its own, and each one exists', async () => {
  const { FACE_BEATS, FIDGETS, MOOD_FACES } = await import('../public/stage/penny-stage-face.mjs');
  const { CLIP_BEATS } = await load();
  for (const mood of Object.keys(MOOD_FACES)) assert.ok(FIDGETS[mood]?.length >= 2, mood);
  for (const [look, seconds] of Object.values(FIDGETS).flat()) assert.ok(FACE_BEATS[look] && seconds > 0, look);
  for (const [look] of Object.values(CLIP_BEATS).flat()) assert.ok(FACE_BEATS[look], look);
});

test('her fang and her sulk stay hers: open mouths are never bare, and annoyed is puffed cheeks', async () => {
  const { MOOD_FACES, FACE_BEATS, speechMouth } = await import('../public/stage/penny-stage-face.mjs');
  assert.ok(MOOD_FACES.annoyed.puff >= 1 && MOOD_FACES.annoyed.wave >= 1 && MOOD_FACES.annoyed.curve === 0);
  for (const mood of ['happy', 'excited', 'surprised', 'smug']) assert.ok(MOOD_FACES[mood].open > .2 && MOOD_FACES[mood].teeth === 1, mood);
  for (const mood of ['flirty', 'smug']) assert.equal(MOOD_FACES[mood].fang, 1, mood);
  // a look that draws a mouth says everything about it, so nothing of the mood under it shows through
  for (const [name, look] of Object.entries(FACE_BEATS)) if ('wide' in look.all) for (const key of ['open', 'grit', 'tongue', 'puff', 'wave', 'round', 'teeth']) assert.equal(typeof look.all[key], 'number', `${name}.${key}`);
  for (const mood of Object.keys(MOOD_FACES)) for (const shape of ['closed', 'narrow', 'open', 'round', 'rest']) { const mouth = speechMouth(shape, mood); assert.equal(mouth.puff, 0); assert.equal(mouth.wave, 0); }
});

test('the face can always be held still, whatever look she had just started, and settles from every look', async () => {
  const { createLiveFace, MOOD_FACES, FACE_BEATS } = await import('../public/stage/penny-stage-face.mjs');
  const patch = { parent: { add() {} }, clone: () => ({}) };
  const face = createLiveFace(patch);
  const finite = label => { for (const [key, { value }] of Object.entries(patch.material.uniforms)) for (const part of ArrayBuffer.isView(value) ? value : [value]) if (typeof part === 'number') assert.ok(Number.isFinite(part), `${label}: ${key}`); };
  for (const mood of Object.keys(MOOD_FACES)) { face.mood(mood); face.update(0, { still: true }); finite(`${mood} still`); assert.equal(face.bearing.length, 3); }
  for (const beat of Object.keys(FACE_BEATS)) { face.beat(beat, .5); for (let i = 0; i < 60; i++) face.update(1 / 60); finite(beat); }
});

test('nothing is fused to her jaw: it moves with her head alone and the headphones are their own object', async () => {
  const file = fs.readFileSync(path.join(stage, 'penny-demo.glb'));
  const size = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + size).toString());
  const data = file.subarray(28 + size);
  const read = index => {
    const a = gltf.accessors[index], v = gltf.bufferViews[a.bufferView], width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
    const [bytes, get] = { 5121: [1, 'readUInt8'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
    const from = (v.byteOffset || 0) + (a.byteOffset || 0);
    return (i, k = 0) => data[get](from + (i * width + k) * bytes);
  };
  const body = gltf.meshes[gltf.nodes.find(node => /skinned body/.test(node.name) && node.mesh !== undefined).mesh].primitives[0];
  const at = read(body.attributes.POSITION), bones = read(body.attributes.JOINTS_0), weights = read(body.attributes.WEIGHTS_0), finish = read(body.attributes._PENNY_FINISH), index = read(body.indices);
  const head = gltf.skins[0].joints.findIndex(joint => /:?Head$/.test(gltf.nodes[joint].name));
  let jaw = 0;
  for (const i of new Set(Array.from({ length: gltf.accessors[body.indices].count }, (_, n) => index(n)))) {
    const x = Math.abs(at(i, 0)), y = at(i, 1), z = at(i, 2);
    if (x < .035 || x > .090 || y < .655 || y > .695 || z < .045 || z > .115 || finish(i) > .4) continue;
    jaw++;
    let own = 0;
    for (let k = 0; k < 4; k++) if (bones(i, k) === head) own += weights(i, k);
    assert.ok(own > .98, `jaw point ${i} follows something else (${own.toFixed(2)})`);
  }
  assert.ok(jaw > 200, `only ${jaw} jaw points found`);
  // The hair hanging behind her neck is one painted sheet: a part marked as dyed hair shows as a cracked orange patch.
  const triangles = gltf.accessors[body.indices].count / 3;
  let sheet = 0;
  for (let t = 0; t < triangles; t++) {
    const corner = [0, 1, 2].map(n => index(t * 3 + n));
    const [x, y, z] = [0, 1, 2].map(k => corner.reduce((sum, i) => sum + at(i, k), 0) / 3);
    if (Math.abs(x) > .09 || y < .655 || y > .685 || z < -.06 || z > -.045 + (y - .66) * .5 + 4.3 * x * x) continue;
    sheet++;
    assert.ok(corner.every(i => finish(i) < .02), `curtain triangle ${t} is marked as dyed hair`);
  }
  assert.ok(sheet > 60, `only ${sheet} curtain triangles found`);
  const { cupDistance } = await import('../public/stage/penny-stage-headphones.mjs');
  assert.ok(cupDistance(0, 0, 0) < 0 && cupDistance(.05, 0, 0) > 0 && cupDistance(0, .03, 0) > 0);
});

test('she walks around her furniture between any two marks', async () => {
  const { SPOTS, SOLID, wayBetween } = await import('../public/stage/penny-stage-route.mjs');
  const room = { desk: .12, seat: .09, boxes: .12, station: .10 };
  for (const from of Object.keys(SPOTS)) for (const to of Object.keys(SPOTS)) {
    const way = wayBetween(from, to);
    assert.deepEqual(way.at(-1), SPOTS[to]);
    let last = SPOTS[from];
    for (const point of way) {
      for (let i = 0; i <= 50; i++) {
        const x = last.x + (point.x - last.x) * i / 50, z = last.z + (point.z - last.z) * i / 50;
        if (Math.hypot(x, z) < .08) continue; // her own place at the desk, beside her seat
        for (const [name, [left, right, back, front]] of Object.entries(SOLID)) {
          const away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(back - z, 0, z - front));
          assert.ok(away >= room[name] - 1e-9 || Math.min(...Object.values(SPOTS).map(s => Math.hypot(s.x - x, s.z - z))) < .06, `${from} > ${to} passes ${away.toFixed(3)} from the ${name} at ${x.toFixed(2)}, ${z.toFixed(2)}`);
        }
      }
      last = point;
    }
  }
});
