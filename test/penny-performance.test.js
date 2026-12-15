const assert = require('node:assert/strict');
const test = require('node:test');
const { createStreamEventForwarder } = require('../lib/penny-stream-state');
const { normalizeToolOutcome } = require('../lib/penny-runtime-artifacts');

async function driver() {
  const { createPennyPerformance } = await import('../public/js/penny-performance.mjs');
  const styles = new Map();
  const shell = { dataset: {}, style: { setProperty: (name, value) => styles.set(name, value) } };
  let frame;
  let nextTimer = 0;
  const timers = new Map();
  let motion = true;
  const windowRef = {
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { frame = fn; return 2; },
    cancelAnimationFrame() { frame = null; },
  };
  return { shell, styles, update: () => frame?.(), expire: () => {
    const active = [...timers.values()];
    timers.clear();
    for (const run of active) run();
  },
    reduce: () => { motion = false; }, performance: createPennyPerformance({ shell, windowRef, canMove: () => motion }) };
}

test('reaction follows actual tool calls, a terminal receipt and explicit approvals', async () => {
  const { createClientStreamReducer } = await import('../public/js/penny-stream-state.mjs');
  const { shell, expire, performance } = await driver();
  const reduce = createClientStreamReducer();
  const send = createStreamEventForwarder(event => {
    if (reduce.apply(event.type, event).changed) performance.tool(17, event);
  });
  performance.attention();
  assert.equal(shell.dataset.pennyReaction, 'attention-nod');
  expire();
  performance.attention();
  assert.equal(shell.dataset.pennyReaction, 'attention-tilt');
  performance.start(17);
  assert.equal(shell.dataset.pennyReaction, 'thinking');
  for (const callId of ['one', 'two']) send({ type: 'tool', state: 'running', name: 'read', callId });
  send({ type: 'tool', state: 'done', name: 'read', callId: 'one', ok: true });
  assert.equal(shell.dataset.pennyReaction, 'working');
  send({ type: 'tool', state: 'done', name: 'read', callId: 'two', ok: true });
  assert.equal(shell.dataset.pennyReaction, 'working');
  expire();
  assert.equal(shell.dataset.pennyReaction, 'thinking');
  performance.complete(17, { toolOutcome: normalizeToolOutcome({ confirmedWriteCount: 1, interrupted: true }) });
  assert.equal(shell.dataset.pennyReaction, 'idle');
  performance.start(19);
  performance.tool(19, { state: 'running', name: 'save' });
  performance.reset(19);
  assert.equal(shell.dataset.pennyReaction, 'thinking');
  performance.complete(17, { toolOutcome: { confirmedWriteCount: 1 } });
  assert.equal(shell.dataset.pennyReaction, 'thinking');
  performance.complete(19, { toolOutcome: { confirmedWriteCount: 1 } });
  assert.equal(shell.dataset.pennyReaction, 'verified');
  expire();
  performance.approved({ applied: false });
  assert.equal(shell.dataset.pennyReaction, 'idle');
  performance.approved({ applied: true });
  assert.equal(shell.dataset.pennyReaction, 'verified');
});

test('speech head motion uses current, audible playback and acoustic pauses', async () => {
  const { shell, styles, update, reduce, performance } = await driver();
  const audio = { currentTime: 0.31, paused: true, muted: false, ended: false, volume: 1 };
  const current = { audio, generationId: 11 };
  performance.voice({ type: 'start', ...current }, current);
  assert.equal(shell.dataset.pennySpeaking, '0');
  audio.paused = false;
  performance.voice({ type: 'start', ...current }, { ...current, generationId: 12 });
  assert.equal(shell.dataset.pennySpeaking, '0');
  performance.voice({ type: 'start', ...current }, current);
  assert.equal(shell.dataset.pennySpeaking, '1');
  assert.notEqual(styles.get('--penny-head-roll'), '0.00deg');
  performance.voice({ type: 'native-timeline-ready', ...current, timeline: {
    voicedRegions: [{ startMs: 0, endMs: 380 }, { startMs: 900, endMs: 1350 }],
  } }, current);
  audio.currentTime = .70;
  update();
  assert.equal(styles.get('--penny-head-roll'), '0.00deg');
  audio.currentTime = 1.16;
  update();
  assert.match(styles.get('--penny-head-roll'), /^-/);
  performance.voice({ type: 'native-fallback', ...current }, current);
  performance.voice({ type: 'stop', ...current, generationId: 10 }, current);
  assert.equal(shell.dataset.pennySpeaking, '1');
  reduce();
  update();
  assert.equal(styles.get('--penny-head-roll'), '0.00deg');
  performance.voice({ type: 'ended', ...current }, current);
  assert.equal(shell.dataset.pennySpeaking, '0');
});
