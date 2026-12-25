const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const load = () => import('../public/js/penny-stickers.mjs');
const FOLDER = path.join(__dirname, '..', 'public', 'sprites', 'stickers');
const tool = (name, state) => ({ kind: 'tool', name, state });

test('every sticker and every notification picture is there', async () => {
  const { STICKERS, toastSticker } = await load();
  for (const { pictures } of Object.values(STICKERS)) {
    assert.ok(pictures.length <= 3);
    for (const picture of [...pictures, 'peek']) assert.ok(fs.existsSync(path.join(FOLDER, `${picture}.webp`)), picture);
  }
  const names = ['ask', 'broke', 'gift', 'job', 'missed', 'remind', 'unfinished', 'reply'].map((kind) => toastSticker(kind))
    .concat(['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'].map((mood) => toastSticker('reply', mood)));
  for (const name of names) {
    // The Windows shell takes plain lowercase names only.
    assert.match(name, /^[a-z]+$/);
    assert.ok(fs.existsSync(path.join(FOLDER, 'toast', `${name}.png`)), name);
  }
  assert.equal(toastSticker('reply', 'annoyed'), 'puff');
  assert.equal(toastSticker('ask', 'annoyed'), 'sign');
});

test('the live sticker shows what she is doing', async () => {
  const { liveSticker } = await load();
  assert.equal(liveSticker({ waiting: { stage: 'accepted' } }), 'think');
  assert.equal(liveSticker({ waiting: { stage: 'model-loading' } }), 'wake');
  assert.equal(liveSticker({ waiting: { stage: 'tool-followup' } }), 'found');
  for (const [name, sticker] of [['web_search', 'web'], ['read_file', 'read'], ['list_project_files', 'read'], ['write_file', 'work'], ['run_command', 'work'], ['recall_memory', 'read'], ['something', 'work']]) {
    assert.equal(liveSticker({ waiting: { stage: 'thinking' }, steps: [tool('read_file', 'done'), tool(name, 'running')] }), sticker, name);
  }
});

test('a finished answer gets a sticker only when something happened', async () => {
  const { restSticker, restStickers } = await load();
  const said = (extra = {}) => ({ role: 'assistant', content: 'x', mood: 'calm', ...extra });
  assert.equal(restSticker(said()), '');
  assert.equal(restSticker(said({ mood: 'happy' })), '');
  assert.equal(restSticker({ role: 'user', mood: 'smug' }), '');
  assert.equal(restSticker(said({ mood: 'smug', streaming: true })), '');
  assert.equal(restSticker(said({ mood: 'annoyed' })), 'annoyed');
  assert.equal(restSticker(said({ changes: { files: [{}] } })), 'done');
  assert.equal(restSticker(said({ changes: { files: [{}], undone: true } })), 'undone');
  assert.equal(restSticker(said({ broke: true, mood: 'smug' })), 'broke');
  assert.equal(restSticker(said({ steps: [1, 2, 3].map(() => tool('a', 'done')) })), 'done');
  assert.equal(restSticker(said({ steps: [tool('a', 'done'), tool('a', 'done'), tool('a', 'failed')] })), '');
  const smug = said({ mood: 'smug' });
  assert.deepEqual(restStickers([smug, { role: 'user' }, smug, said({ mood: 'flirty' }), smug]), ['smug', '', '', 'flirty', 'smug']);
});

test('the live sticker does not flicker through short steps', async () => {
  const { createLiveSticker } = await load();
  let now = 0;
  const live = createLiveSticker({ hold: 1000, now: () => now });
  assert.deepEqual(live.pick('think'), { name: 'think', fresh: true });
  assert.deepEqual(live.pick('think'), { name: 'think', fresh: false });
  now = 500;
  assert.deepEqual(live.pick('read'), { name: 'think', fresh: false });
  now = 1000;
  assert.deepEqual(live.pick('read'), { name: 'read', fresh: true });
  live.clear();
  assert.deepEqual(live.pick('think'), { name: 'think', fresh: true });
});

test('stickers can be switched off, and stay off', async () => {
  const { createStickerPreference } = await load();
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  assert.equal(createStickerPreference(storage).on(), true);
  createStickerPreference(storage).set(false);
  assert.equal(createStickerPreference(storage).on(), false);
});
