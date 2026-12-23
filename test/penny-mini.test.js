const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

function pair() {
  const sent = [];
  const channel = { postMessage: (message) => sent.push(structuredClone(message)), onmessage: null };
  return { sent, channel, say: (data) => channel.onmessage({ data }) };
}

test('the small window gets a plain copy of the conversation and nothing it cannot be sent', async () => {
  const { miniMessage, notificationText } = await import('../public/js/penny-mini-link.mjs');
  const live = { id: 'a1', role: 'assistant', content: 'Hel [MOOD:hap', streaming: true, thinking: { text: 'secret thoughts' }, run() {},
    steps: [{ kind: 'note', text: 'n' }, { kind: 'tool', text: 'Reading notes.txt', state: 'running' }] };
  const copy = miniMessage(live, (text) => text.replace(/\[MOOD.*$/, '').trim());
  assert.deepEqual(copy, { id: 'a1', role: 'assistant', content: 'Hel', streaming: true, waiting: null, step: { text: 'Reading notes.txt', state: 'running' }, steps: 1, extras: 0 });
  assert.doesNotThrow(() => structuredClone(copy));
  assert.equal(notificationText('**Done.** See [notes](http://x.test)\n```js\ncode\n```'), 'Done. See notes (code)');
  assert.ok(notificationText('a '.repeat(500)).length <= 170);
});

test('nothing is sent while no small window is open, and a burst becomes one update', async () => {
  const { createMiniLink } = await import('../public/js/penny-mini-link.mjs');
  const { sent, channel, say } = pair();
  let count = 0;
  const link = createMiniLink({ channel, delay: 1, snapshot: () => ({ count: count += 1 }), actions: {} });
  assert.deepEqual(sent.splice(0), [{ type: 'main-ready' }]);
  link.publish();
  await wait();
  assert.equal(sent.length, 0);
  say({ type: 'hello' });
  link.publish(); link.publish(); link.publish();
  await wait();
  assert.deepEqual(sent.map((message) => message.type), ['state', 'state']);
  say({ type: 'bye' });
  link.publish();
  await wait();
  assert.equal(sent.length, 2);
});

test('a message from the small window is only cleared there once it is in the conversation', async () => {
  const { createMiniLink } = await import('../public/js/penny-mini-link.mjs');
  const { sent, channel, say } = pair();
  const heard = [];
  createMiniLink({ channel, snapshot: () => ({}), actions: {
    async send(text, accepted) { heard.push(text); if (text === 'busy') return 'She is still answering.'; accepted(); return ''; },
    answer: (id, decision) => heard.push([id, decision]),
  } });
  sent.length = 0;
  say({ type: 'send', text: ' hi ', key: '1' });
  say({ type: 'send', text: 'busy', key: '2' });
  say({ type: 'answer', id: 'x', decision: 'always' });
  say({ type: 'answer', id: 'x', decision: 'deny' });
  await wait();
  assert.deepEqual(sent, [{ type: 'sent', key: '1', ok: true }, { type: 'sent', key: '2', ok: false, reason: 'She is still answering.' }]);
  assert.deepEqual(heard, ['hi', 'busy', ['x', 'deny']]);
});

test('the desktop app allows her pages the window commands and nothing more', () => {
  const capability = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/capabilities/penny-windows.json'), 'utf8'));
  assert.deepEqual(capability.remote.urls, ['http://127.0.0.1:*']);
  assert.ok(capability.permissions.every((name) => /^allow-(shell|mini|main)-/.test(name)));
  const page = fs.readFileSync(path.join(ROOT, 'public/mini.html'), 'utf8');
  const script = fs.readFileSync(path.join(ROOT, 'public/js/penny-mini.mjs'), 'utf8');
  for (const [, id] of script.matchAll(/\bel\('(\w+)'\)/g)) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(fs.readFileSync(path.join(ROOT, 'src-tauri/src/desktop.rs'), 'utf8'), /keep_in_tray: false/);
});

test('a window closed to the tray draws slowly, and at full speed again when it returns', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'public/js/penny-quiet-frames.js'), 'utf8');
  const real = [];
  const listeners = {};
  const window = { requestAnimationFrame: (callback) => real.push(callback), cancelAnimationFrame: (id) => { real[id - 1] = null; },
    setTimeout: (callback) => setTimeout(callback, 1), clearTimeout, addEventListener: (name, heard) => { listeners[name] = heard; } };
  new Function('window', source)(window);
  let frames = 0;
  window.requestAnimationFrame(() => { frames += 1; });
  assert.equal(real.length, 1);
  listeners['penny:window']({ detail: { visible: false } });
  window.requestAnimationFrame(() => { frames += 1; });
  window.cancelAnimationFrame(window.requestAnimationFrame(() => { frames += 10; }));
  await wait();
  assert.deepEqual([real.length, frames], [1, 1]);
  listeners['penny:window']({ detail: { visible: true } });
  window.requestAnimationFrame(() => {});
  assert.equal(real.length, 2);
});
