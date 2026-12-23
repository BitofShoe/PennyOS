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
  const pools = [director.IDLE_POOLS, director.HABITS, director.MOOD_CLIPS, director.TALK_POOLS, director.REACTION_POOLS];
  for (const pool of pools) for (const [key, names] of Object.entries(pool)) for (const name of names) assert.ok(available.has(name), `${key}: ${name}`);
  for (const name of Object.keys(director.CLIP_BEATS)) assert.ok(available.has(name), name);
  for (const act of ['dance', 'stretch', 'jump', 'bow', 'wave', 'shrug']) for (const name of director.actClips(act)) assert.ok(available.has(name), name);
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
