'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { maybeJitCompactForChat } = require('../lib/penny-compaction');
const { createCompactionAhead } = require('../lib/penny-compaction-ahead');

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
function setup({ turns = 9, slow = 0 } = {}) {
  const session = { id: 's', revision: 3, turns: {}, messages: [], compaction: { checkpoints: [] } };
  const add = (n) => { session.turns[`t${n}`] = { status: 'completed' }; session.messages.push({ id: `u${n}`, turnId: `t${n}`, role: 'user', content: `q${n}` }, { id: `a${n}`, turnId: `t${n}`, role: 'assistant', content: `r${n}` }); };
  for (let n = 1; n <= turns; n += 1) add(n);
  const asked = [];
  const saved = [];
  const store = { getSession: () => structuredClone(session), addCompactionCheckpoint: (entry) => { saved.push(entry); return { session }; } };
  const compactTurns = async ({ turns: list, signal }) => {
    asked.push(list.map((turn) => turn.id));
    await pause(slow);
    if (signal?.aborted) throw new Error('stopped');
    return { checkpoint: { schema: 'x', summary: 'short' }, compactedTurnIds: list.map((turn) => turn.id), compactedTurnCount: list.length };
  };
  const provider = { resolve: async () => ({ ok: true, windowTokens: 32768, budgetTokens: 20000, modelId: 'm' }) };
  const ahead = createCompactionAhead({ compact: maybeJitCompactForChat, compactTurns, getSession: store.getSession, contextWindowProvider: provider, wait: 1 });
  const next = () => ahead.compact({ sessionId: 's', session: store.getSession(), requestMessages: session.messages, sessionStore: store, contextWindowProvider: provider, compactAfterTurns: 8 });
  return { ahead, next, asked, saved, add };
}

test('the summary is ready before the next message, and the chat is untouched until then', async () => {
  const { ahead, next, asked, saved } = setup();
  ahead.turnEnded('s', { compactAfterTurns: 8 });
  await pause(40);
  assert.equal(asked.length, 1);
  assert.equal(saved.length, 0);
  assert.equal((await next()).compactedTurnCount, asked[0].length);
  assert.equal(asked.length, 1, 'not summed up twice');
  assert.equal(saved.length, 1);
});

test('one that is nearly ready is waited for, one for something else is not used', async () => {
  const near = setup({ slow: 60 });
  near.ahead.turnEnded('s', { compactAfterTurns: 8 });
  await pause(25);
  await near.next();
  assert.equal(near.asked.length, 1);
  const other = setup();
  other.ahead.turnEnded('s', { compactAfterTurns: 8 });
  await pause(40);
  other.add(10);
  await other.next();
  assert.equal(other.asked.length, 2);
});

test('a short chat is left alone, and another message stops the work', async () => {
  const short = setup({ turns: 3 });
  short.ahead.turnEnded('s', { compactAfterTurns: 8 });
  await pause(40);
  assert.equal(short.asked.length, 0);
  const stopped = setup({ slow: 60 });
  stopped.ahead.turnEnded('s', { compactAfterTurns: 8 });
  await pause(25);
  stopped.ahead.turnStarted();
  await pause(60);
  await stopped.next();
  assert.equal(stopped.asked.length, 2);
});
