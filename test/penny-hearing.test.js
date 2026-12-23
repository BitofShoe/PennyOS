'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { cleanTranscript, createHearing } = require('../lib/penny-hearing');
const page = (name) => import(`../public/js/${name}`);

const temp = (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-hearing-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};
const EXE = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server';
const MODEL = 'ggml-small.en.bin';
const piece = (loud) => Float32Array.from({ length: 320 }, (_, index) => Math.sin(index * 0.3) * loud);
const until = async (check) => { for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(check()); };

test('sounds and stock lines are not words', () => {
  assert.equal(cleanTranscript(' [BLANK_AUDIO]\n'), '');
  assert.equal(cleanTranscript('(sighs) you.'), '');
  assert.equal(cleanTranscript('Thanks for watching!'), '');
  assert.equal(cleanTranscript(' Hey Penny,\n are you there? [coughs]'), 'Hey Penny, are you there?');
  assert.equal(cleanTranscript('Thank you.'), 'Thank you.');
});

test('talking is found with its first sound, a pause gets a head start, and room noise is ignored', async () => {
  const { createSpeechDetector, toWav } = await page('penny-listening.mjs');
  const detector = createSpeechDetector();
  const say = (loud, count, options) => Array.from({ length: count }, () => detector.push(piece(loud), options).events).flat();
  assert.deepEqual(say(0.003, 300), []);
  assert.deepEqual(say(0.2, 2).concat(say(0.003, 100)), [], 'a click is not talking');
  const events = [...say(0.2, 40), ...say(0.003, 30), ...say(0.2, 20), ...say(0.003, 70)];
  assert.deepEqual(events.map((event) => event.type), ['start', 'pause', 'resume', 'pause', 'end']);
  const { sound } = events.at(-1);
  assert.ok(sound.length >= 320 * (40 + 30 + 20 + 50), 'nothing is cut off');
  const wav = Buffer.from(toWav(sound));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(40), sound.length * 2);

  const kinds = (events) => events.map((event) => event.type);
  assert.deepEqual(say(0.008, 100, { guarded: true }), [], 'the rest of her own voice does not interrupt her');
  assert.deepEqual(kinds(say(0.05, 8, { guarded: true }).concat(say(0.003, 90, { guarded: true }))), ['maybe', 'nobody'], 'a cough only makes her lower her voice');
  assert.deepEqual(kinds(say(0.2, 40, { guarded: true })), ['maybe', 'start']);
  assert.ok(detector.finish().length > 0);
  assert.equal(detector.finish(), null);
});

function micHarness(createHearing, { ready = true, handsFree = false, answers = ['hello there'], speaking = () => false } = {}) {
  const seen = { said: [], notes: [], states: [], starts: 0, missing: 0, closed: 0, asked: 0 };
  let feed = null;
  let clock = 0;
  const api = createHearing({
    now: () => clock,
    askingFirst: async () => false,
    isSpeaking: speaking,
    preferences: () => ({ handsFree, sendAtOnce: true }),
    apiFetch: async (url) => {
      if (url.endsWith('/text')) { seen.asked += 1; const text = answers[Math.min(seen.asked, answers.length) - 1]; return { ok: true, json: async () => ({ text }) }; }
      return { ok: true, json: async () => ({ ready }) };
    },
    open: async (onPiece) => { feed = onPiece; return { close: () => { seen.closed += 1; } }; },
    onSaid: (text) => seen.said.push(text), onStart: () => { seen.starts += 1; }, onMissing: () => { seen.missing += 1; },
    notify: (text) => seen.notes.push(text), onState: ({ state }) => { if (seen.states.at(-1) !== state) seen.states.push(state); },
  });
  const say = (loud, count) => { for (let i = 0; i < count; i += 1) { clock += 20; feed(piece(loud)); } };
  return { api, seen, say };
}

test('a reply is cut the same way while it is written and when it is finished', async () => {
  const { closedParts, settledText, speechParts } = await page('penny-speech-parts.mjs');
  const reply = 'Sure. The light turned all night over the black water. Nobody came. Then a small boat did, with one lamp and no name on the side of it at all.\n\n```js\nlet a. = 1;\n```\nThat is version 3.5 of the story, and I like it best because the keeper finally gets some company out there. Bye.';
  const whole = closedParts(reply).parts;
  let before = [];
  for (let end = 1; end <= reply.length; end += 1) {
    const { parts } = closedParts(settledText(reply.slice(0, end)));
    assert.deepEqual(parts.slice(0, before.length), before);
    before = parts;
  }
  assert.deepEqual(whole.slice(0, before.length), before);
  assert.ok(before.length >= 2);
  assert.ok(speechParts(reply).join(' ').endsWith('Bye.'));
  assert.equal(settledText('No end yet'), '');
});

test('one press: she listens to one message, sends it and lets go of the microphone', async () => {
  const { createHearing: create } = await page('penny-hearing.mjs');
  const { api, seen, say } = micHarness(create);
  await api.press();
  say(0.003, 20); say(0.2, 40); say(0.003, 70);
  await until(() => seen.said.length === 1 && api.state() === 'off');
  assert.deepEqual(seen.said, ['hello there']);
  assert.equal(seen.closed, 1);
  assert.equal(seen.asked, 1, 'the head start is used, not repeated');
  assert.deepEqual(seen.states, ['opening', 'listening', 'talking', 'understanding', 'off']);

  await api.press();
  say(0.2, 40);
  await api.press();
  assert.equal(seen.said.length, 2, 'a press in the middle means: that was all');

  await api.press();
  say(0.003, 700);
  assert.equal(api.state(), 'off');
  assert.match(seen.notes.at(-1), /Nothing was said/);

  const missing = micHarness(create, { ready: false });
  await missing.api.press();
  assert.deepEqual([missing.seen.missing, missing.api.state()], [1, 'off']);
});

test('hands-free stays open, notices an interruption and never sends empty words', async () => {
  const { createHearing: create } = await page('penny-hearing.mjs');
  let speaking = false;
  const { api, seen, say } = micHarness(create, { handsFree: true, answers: ['first', '', 'wait, stop'], speaking: () => speaking });
  await api.press();
  say(0.2, 40); say(0.003, 70);
  await until(() => seen.said.length === 1 && api.state() === 'listening');
  say(0.2, 40); say(0.003, 70);
  await until(() => seen.asked === 2 && api.state() === 'listening');
  speaking = true;
  const before = seen.starts;
  say(0.008, 50);
  assert.equal(seen.starts, before);
  say(0.2, 40);
  assert.equal(seen.starts, before + 1);
  speaking = false;
  say(0.003, 70);
  await until(() => seen.said.length === 2);
  assert.deepEqual(seen.said, ['first', 'wait, stop']);
  assert.equal(seen.closed, 0);
  api.press();
  assert.deepEqual([seen.closed, api.state()], [1, 'off']);
});

test('she starts the recogniser herself, on this PC only, behind a path nobody can guess', async (t) => {
  const folder = temp(t);
  fs.writeFileSync(path.join(folder, EXE), 'x');
  fs.writeFileSync(path.join(folder, MODEL), 'x');
  let args = [];
  let killed = 0;
  const hearing = createHearing({
    home: folder, searchPaths: [folder], port: 18950, log: () => {},
    spawnImpl: (_file, given) => {
      args = given;
      const child = new EventEmitter();
      const base = args[args.indexOf('--request-path') + 1];
      const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => { res.statusCode = req.url.startsWith(`${base}/`) ? 200 : 404; res.end(JSON.stringify({ text: ' Hello. ' })); });
      }).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
      child.kill = () => { killed += 1; server.closeAllConnections(); server.close(); };
      return child;
    },
  });
  const wav = Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(60)]);
  await assert.rejects(hearing.transcribe(Buffer.from('nope')), /not a sound recording/);
  assert.equal(await hearing.transcribe(wav), 'Hello.');
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
  assert.match(args[args.indexOf('--request-path') + 1], /^\/[0-9a-f]{36}$/);
  hearing.stop();
  assert.deepEqual([killed, hearing.getStatus().running], [1, false]);
});

test('setup downloads both parts, checks them, and refuses anything else', async (t) => {
  const files = { zip: Buffer.from('program zip'), model: Buffer.from('model bytes') };
  const item = (name, data) => ({ name, url: name, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
  const make = (folder, downloads) => createHearing({
    home: folder, configFile: path.join(folder, 'penny-hearing.json'), suggestFolder: () => folder, platform: 'win32', downloads, log: () => {},
    fetchImpl: async (url) => new Response(url === MODEL ? files.model : files.zip),
    unpack: async (_zip, to) => { fs.mkdirSync(path.join(to, 'Release')); for (const name of [EXE, 'ggml.dll', 'other.exe']) fs.writeFileSync(path.join(to, 'Release', name), 'x'); },
  });
  const good = temp(t);
  const hearing = make(good, [item('a.zip', files.zip), item(MODEL, files.model)]);
  assert.equal(hearing.getStatus().ready, false);
  assert.equal(hearing.startSetup().setup.active, true);
  await hearing.setupDone();
  const status = hearing.getStatus();
  assert.deepEqual([status.ready, status.setup], [true, null]);
  assert.deepEqual(fs.readdirSync(path.join(status.folder, 'program')).sort(), ['ggml.dll', EXE].sort());
  assert.deepEqual(fs.readdirSync(status.folder).sort(), [MODEL, 'program']);

  const bad = temp(t);
  const refused = make(bad, [item('a.zip', files.zip), { ...item(MODEL, files.model), sha256: '0'.repeat(64) }]);
  refused.startSetup();
  await refused.setupDone();
  assert.equal(refused.getStatus().ready, false);
  assert.match(refused.getStatus().setup.error, /not the expected file/);
  assert.ok(!fs.existsSync(path.join(bad, 'penny-hearing', 'program')));
});
