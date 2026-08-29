'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  COMPACTION_SCHEMA,
  MARKER_TAG,
  buildCompactionPrompt,
  parseCompactionReply,
  selectTurnsToCompact,
  compactTurns,
  renderCheckpointForPrompt,
  maybeJitCompactForChat,
  createCompactionError,
} = require('../lib/penny-compaction');

function turn(i, role = null) {
  return {
    id: `t${i}`,
    turnId: `t${i}`,
    role: role || (i % 2 ? 'user' : 'assistant'),
    content: `turn ${i} body`,
  };
}

function compactionReply(overrides = {}) {
  const payload = {
    schema: COMPACTION_SCHEMA,
    summary: 'The user and Penny configured context handling.',
    facts: ['Penny runs on a locally served model'],
    decisions: [{ what: 'Adopt adaptive budgets', reason: 'window can change on reload' }],
    openThreads: [{ what: 'prove JIT path', owner: 'penny' }],
    turnGists: [{ index: 1, role: 'user', gist: 'asked about context' }],
    ...overrides,
  };
  return `\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
}

function fakeStore({ session = null } = {}) {
  const calls = { checkpoints: [] };
  return {
    calls,
    getSession(sessionId) {
      return session ? { revision: 7, compaction: { checkpoints: [] }, messages: [], ...session } : null;
    },
    addCompactionCheckpoint(entry) {
      calls.checkpoints.push(entry);
      return { session: { compaction: { checkpoints: [{ ...entry, id: `ckpt_${calls.checkpoints.length}` }] } }, checkpoint: entry };
    },
  };
}

test('buildCompactionPrompt marks turns and carries the marker tag', () => {
  const prompt = buildCompactionPrompt({ turns: [turn(1, 'user'), turn(2, 'assistant')], modelId: 'm' });
  assert.match(prompt.system, new RegExp(MARKER_TAG));
  assert.match(prompt.user, /\[turn 1 · User\]/);
  assert.match(prompt.user, /\[turn 2 · Assistant\]/);
  assert.match(prompt.system, /Served model: m/);
});

test('buildCompactionPrompt joins array content parts', () => {
  const prompt = buildCompactionPrompt({
    turns: [{ id: 'a', role: 'user', content: [{ type: 'text', text: 'part one' }, { type: 'image_url', image_url: 'x' }, { type: 'text', text: 'part two' }] }],
  });
  assert.match(prompt.user, /part one\npart two/);
  assert.doesNotMatch(prompt.user, /image_url/);
});

test('parseCompactionReply accepts fenced and embedded blocks', () => {
  const parsed = parseCompactionReply(`Preamble noise.\n${compactionReply()}\nTrailing noise.`);
  assert.equal(parsed.schema, COMPACTION_SCHEMA);
  assert.deepEqual(parsed.facts, ['Penny runs on a locally served model']);
  assert.equal(parsed.decisions[0].what, 'Adopt adaptive budgets');
  assert.equal(parsed.turnGists[0].index, 1);
});

test('parseCompactionReply rejects missing/invalid/foreign-schema replies', () => {
  assert.throws(() => parseCompactionReply('no json here'), /no JSON object/);
  assert.throws(() => parseCompactionReply('```json\n{"schema":"other.v1"}\n```'), /unexpected schema/);
  assert.throws(() => parseCompactionReply('```json\n{bad json}\n```'), /not valid JSON/);
  const err = createCompactionError('compaction_parse_failed', 'x', 502);
  assert.equal(err.code, 'compaction_parse_failed');
  assert.equal(err.statusCode, 502);
});

test('selectTurnsToCompact reserves the newest turns and skips checkpointed ones', () => {
  const turns = [1, 2, 3, 4, 5, 6, 7, 8].map(turn);
  const checkpointed = new Set(['t1', 't3']);
  const picked = selectTurnsToCompact({ turns, checkpointedTurnIds: checkpointed, reserveTurns: 4 });
  assert.ok(!picked.some((t) => checkpointed.has(t.id)), 'never re-compacts checkpointed turns');
  const all = selectTurnsToCompact({ turns, checkpointedTurnIds: new Set(), reserveTurns: 1 });
  assert.equal(all.length, 7, 'reserve clamps to a minimum of 1');
  // With default reserve of 4, only the oldest 4 of 8 are eligible.
  const half = selectTurnsToCompact({ turns, checkpointedTurnIds: new Set(), reserveTurns: 4 });
  assert.deepEqual(half.map((t) => t.id), ['t1', 't2', 't3', 't4']);
});

test('selectTurnsToCompact returns nothing when the tail is all reserve', () => {
  const turns = [1, 2, 3].map(turn);
  assert.deepEqual(selectTurnsToCompact({ turns, checkpointedTurnIds: new Set(), reserveTurns: 4 }), []);
});

test('compactTurns runs through the SAME served chat model and normalizes the checkpoint', async () => {
  const seen = [];
  const postJson = async (url, body) => {
    seen.push({ url, body });
    return { choices: [{ message: { content: compactionReply() } }] };
  };
  const result = await compactTurns({
    base: 'http://127.0.0.1:18080',
    turns: [turn(1, 'user'), turn(2, 'assistant'), turn(3, 'user')],
    modelId: 'qwen3.8-27b@q6_k_xl',
    postJson,
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'http://127.0.0.1:18080/v1/chat/completions');
  assert.equal(seen[0].body.model, 'qwen3.8-27b@q6_k_xl');
  assert.equal(seen[0].body.stream, false);
  assert.equal(result.compactedTurnCount, 3);
  assert.deepEqual(result.compactedTurnIds, ['t1', 't2', 't3']);
  assert.equal(result.checkpoint.schema, COMPACTION_SCHEMA);
  assert.ok(result.createdAtIso);
});

test('compactTurns surfaces provider errors as compaction_provider_error', async () => {
  const postJson = async () => {
    throw createCompactionError('compaction_provider_error', 'Compaction provider responded 500', 502);
  };
  await assert.rejects(
    () => compactTurns({ base: 'http://x', turns: [turn(1)], postJson }),
    (error) => error.code === 'compaction_provider_error',
  );
});

test('compactTurns rejects an empty reply', async () => {
  const postJson = async () => ({ choices: [{ message: { content: '' } }] });
  await assert.rejects(
    () => compactTurns({ base: 'http://x', turns: [turn(1)], postJson }),
    (error) => error.code === 'compaction_empty_reply',
  );
});

test('renderCheckpointForPrompt includes facts, decisions, threads, gists', () => {
  const parsed = parseCompactionReply(compactionReply());
  const block = renderCheckpointForPrompt(parsed);
  assert.match(block, /Penny checkpoint/);
  assert.match(block, /Facts:/);
  assert.match(block, /locally served model/);
  assert.match(block, /Adopt adaptive budgets/);
  assert.match(block, /Open threads:/);
  assert.match(block, /\[penny\]/);
  assert.match(block, /Turn gists:/);
  assert.match(block, /1\. \[user\] asked about context/);
});

test('maybeJitCompactForChat returns null when the request fits the budget', async () => {
  const store = fakeStore({ session: { messages: [turn(1)], revision: 1 } });
  const result = await maybeJitCompactForChat({
    sessionId: 's1',
    requestMessages: [{ role: 'user', content: 'hi' }],
    sessionStore: store,
    budgetTokens: 10_000,
    estimateMessageTokens: () => 5,
    compactTurnsFn: async () => { throw new Error('must not be called'); },
  });
  assert.equal(result, null);
});

test('maybeJitCompactForChat compacts from the DURABLE store transcript and persists the checkpoint', async () => {
  const session = {
    revision: 7,
    messages: [turn(1), turn(2), turn(3), turn(4), turn(5), turn(6)],
    compaction: { checkpoints: [] },
  };
  const store = fakeStore({ session });
  const result = await maybeJitCompactForChat({
    sessionId: 's1',
    requestMessages: Array.from({ length: 40 }, (_, i) => ({ role: 'user', content: `big ${i}` })),
    sessionStore: store,
    base: 'http://127.0.0.1:18080',
    modelId: 'qwen3.8-27b@q6_k_xl',
    budgetTokens: 100,
    estimateMessageTokens: () => 10,
    compactTurnsFn: async ({ turns }) => ({
      checkpoint: parseCompactionReply(compactionReply()),
      compactedTurnCount: turns.length,
      compactedTurnIds: turns.map((t) => t.id),
    }),
  });
  assert.ok(result, 'compaction should have run');
  assert.equal(result.note, 'jit-auto');
  assert.match(result.checkpointBlock, /Penny checkpoint/);
  assert.equal(result.compactedTurnCount, 2, '6 eligible minus 4 reserved');
  assert.equal(store.calls.checkpoints.length, 1, 'checkpoint persisted once');
  assert.equal(store.calls.checkpoints[0].note, 'jit-auto');
  assert.deepEqual(store.calls.checkpoints[0].compactedTurnIds, ['t1', 't2']);
});

test('maybeJitCompactForChat respects existing checkpoints (no overlap)', async () => {
  const session = {
    revision: 9,
    messages: [turn(1), turn(2), turn(3), turn(4), turn(5), turn(6), turn(7), turn(8)],
    compaction: { checkpoints: [{ compactedTurnIds: ['t1', 't2'] }] },
  };
  const store = fakeStore({ session });
  const result = await maybeJitCompactForChat({
    sessionId: 's1',
    requestMessages: Array.from({ length: 40 }, () => ({ role: 'user', content: 'x' })),
    sessionStore: store,
    budgetTokens: 100,
    estimateMessageTokens: () => 10,
    compactTurnsFn: async ({ turns }) => ({
      checkpoint: parseCompactionReply(compactionReply()),
      compactedTurnCount: turns.length,
      compactedTurnIds: turns.map((t) => t.id),
    }),
  });
  assert.ok(result);
  assert.deepEqual(store.calls.checkpoints[0].compactedTurnIds, ['t3', 't4']);
});

test('maybeJitCompactForChat skips when the store has no compactable turns', async () => {
  const store = fakeStore({ session: { messages: [turn(1), turn(2)], compaction: { checkpoints: [] } } });
  const result = await maybeJitCompactForChat({
    sessionId: 's1',
    requestMessages: Array.from({ length: 40 }, () => ({ role: 'user', content: 'x' })),
    sessionStore: store,
    budgetTokens: 100,
    estimateMessageTokens: () => 10,
  });
  assert.equal(result, null);
  assert.equal(store.calls.checkpoints.length, 0);
});

test('maybeJitCompactForChat uses the adaptive provider budget when none is passed', async () => {
  const session = {
    revision: 1,
    messages: [turn(1), turn(2), turn(3), turn(4), turn(5), turn(6)],
    compaction: { checkpoints: [] },
  };
  const store = fakeStore({ session });
  const result = await maybeJitCompactForChat({
    sessionId: 's1',
    requestMessages: Array.from({ length: 40 }, () => ({ role: 'user', content: 'x' })),
    sessionStore: store,
    contextWindowProvider: { resolve: async () => ({ windowTokens: 50176, budgetTokens: 200 }) },
    estimateMessageTokens: () => 50,
    compactTurnsFn: async ({ turns }) => ({
      checkpoint: parseCompactionReply(compactionReply()),
      compactedTurnCount: turns.length,
      compactedTurnIds: turns.map((t) => t.id),
    }),
  });
  assert.ok(result, 'should compact under the adaptive 200-token budget');
});
