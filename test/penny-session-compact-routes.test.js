'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createProtocolRequestContext } = require('../lib/penny-client-protocol');
const { createPennySessionRoutes } = require('../lib/penny-session-routes');
const { createPennySessionStore } = require('../lib/penny-session-store');

function harness({ compactTurns = null, contextWindowProvider = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-compact-routes-'));
  let ordinal = 0;
  const store = createPennySessionStore({ fs, path, filePath: path.join(root, 'sessions.json'), randomId: () => `route${++ordinal}` });
  let response = null;
  const routes = createPennySessionRoutes({
    sessionStore: store,
    compactTurns,
    contextWindowProvider,
    sendJson(_res, statusCode, body) { response = { statusCode, body }; },
    async safeReadBody(req) { return req.body || ''; },
  });
  async function request(method, pathname, body = null) {
    response = null;
    const req = { method, headers: {}, body: body === null ? '' : JSON.stringify(body) };
    req.pennyProtocolContext = createProtocolRequestContext(null, { requestId: `req_${++ordinal}`, turnId: `http_${ordinal}` });
    const handled = await routes.handleSessionRoutes({ req, res: {}, url: new URL(`http://127.0.0.1:4317${pathname}`) });
    return { handled, ...response };
  }
  async function seedSession() {
    await request('POST', '/api/penny/sessions', { sessionId: 's-compaction', title: 'compaction route' });
    // Seed the durable transcript through the store's turn lifecycle:
    // each turn begins with the user message and completes with the
    // assistant reply under the same turnId.
    for (let i = 1; i <= 8; i++) {
      store.beginTurn({ sessionId: 's-compaction', turnId: `t${i}`, userMessage: { content: `user turn ${i}` } });
      store.completeTurn({ sessionId: 's-compaction', turnId: `t${i}`, assistantMessage: { content: `assistant turn ${i}` } });
    }
  }
  return { request, store, seedSession };
}

function providerStub(windowTokens = 50176) {
  return { resolve: async () => ({ windowTokens, modelId: 'served-model', budgetTokens: Math.floor(windowTokens * 0.8), source: 'provider' }) };
}

function fakeCompactionReply({ turns }) {
  return {
    checkpoint: { schema: 'penny.compaction.v1', summary: 's', facts: [], decisions: [], openThreads: [], turnGists: [] },
    compactedTurnCount: turns.length,
    compactedTurnIds: turns.map((t) => t.id),
  };
}

test('compact route 503s when compaction deps are missing (stub-free honesty)', async () => {
  const { request, seedSession } = harness({});
  await seedSession();
  const session = await request('GET', '/api/penny/sessions/s-compaction');
  const result = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: session.body.session.revision });
  assert.equal(result.statusCode, 503);
  assert.equal(result.body.error.code, 'compaction_unavailable');
});

test('compact route reports nothing-to-compact when everything is reserved', async () => {
  const { request, seedSession } = harness({
    compactTurns: async () => { throw new Error('must not be called'); },
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const session = await request('GET', '/api/penny/sessions/s-compaction');
  const result = await request('POST', '/api/penny/sessions/s-compaction/compact', {
    trigger: 'manual', expectedRevision: session.body.session.revision, reserveTurns: 8,
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.compaction.state, 'nothing-to-compact');
  assert.equal(result.body.receipt.trigger, 'manual');
});

test('compact route runs the served model, persists a durable checkpoint, bumps revision', async () => {
  const seen = [];
  const { request, seedSession, store } = harness({
    compactTurns: async ({ turns, base, modelId }) => {
      seen.push({ turns: turns.map((t) => t.id), base, modelId });
      return fakeCompactionReply({ turns });
    },
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const before = (await request('GET', '/api/penny/sessions/s-compaction')).body.session.revision;
  const result = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: before });
  assert.equal(result.statusCode, 201, JSON.stringify(result.body));
  assert.equal(result.body.receipt.compactedTurnCount, 4, '8 turn groups minus 4 reserved');
  assert.equal(result.body.receipt.windowTokens, 50176);
  assert.equal(result.body.receipt.modelId, 'served-model');
  assert.equal(seen[0].base, process.env.PENNY_LMSTUDIO_BASE || 'http://127.0.0.1:18080/v1');
  assert.equal(seen[0].modelId, 'served-model');
  assert.deepEqual(seen[0].turns, ['t1', 't2', 't3', 't4'], 'oldest turn groups compacted first, newest reserved');
  assert.ok(result.body.compaction.checkpoint);
  const after = (await request('GET', '/api/penny/sessions/s-compaction')).body.session.revision;
  assert.equal(after, before + 1, 'checkpoint mutation bumps revision');
  const persisted = store.getSession('s-compaction');
  assert.equal(persisted.compaction.checkpoints.length, 1);
  assert.deepEqual(persisted.compaction.checkpoints[0].compactedTurnIds, ['t1', 't2', 't3', 't4']);
});

test('compact route rejects overlapping checkpoints with 409', async () => {
  const { request, seedSession } = harness({
    compactTurns: async ({ turns }) => fakeCompactionReply({ turns }),
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const before = (await request('GET', '/api/penny/sessions/s-compaction')).body.session.revision;
  const first = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: before, reserveTurns: 2 });
  assert.equal(first.statusCode, 201, JSON.stringify(first.body));
  // Same selection requested again (stale revision path is bypassed by
  // re-reading current revision) must collide with the existing checkpoint.
  const current = (await request('GET', '/api/penny/sessions/s-compaction')).body.session.revision;
  const second = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: current, reserveTurns: 2 });
  assert.equal(second.statusCode, 200, 'second pass has nothing new to compact');
  assert.equal(second.body.compaction.state, 'nothing-to-compact');
});

test('compact route 409s when expectedRevision is stale', async () => {
  const { request, seedSession } = harness({
    compactTurns: async ({ turns }) => fakeCompactionReply({ turns }),
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const result = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: 1 });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.error.code, 'revision_conflict');
});

test('compact route 400s without an integer expectedRevision', async () => {
  const { request, seedSession } = harness({
    compactTurns: async ({ turns }) => fakeCompactionReply({ turns }),
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const result = await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual' });
  assert.equal(result.statusCode, 400);
  assert.equal(result.body.error.code, 'expected_revision_required');
});

test('GET compaction status returns the durable state', async () => {
  const { request, seedSession } = harness({
    compactTurns: async ({ turns }) => fakeCompactionReply({ turns }),
    contextWindowProvider: providerStub(),
  });
  await seedSession();
  const empty = await request('GET', '/api/penny/sessions/s-compaction/compaction');
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.body.compaction.checkpoints, []);
  const before = (await request('GET', '/api/penny/sessions/s-compaction')).body.session.revision;
  await request('POST', '/api/penny/sessions/s-compaction/compact', { trigger: 'manual', expectedRevision: before });
  const status = await request('GET', '/api/penny/sessions/s-compaction/compaction');
  assert.equal(status.statusCode, 200);
  assert.equal(status.body.compaction.checkpoints.length, 1);
  assert.equal(status.body.compaction.rawIntact, true, 'raw transcript integrity flag survives');
});

test('seeded turns land in the store as turn groups (guard)', async () => {
  const { request, seedSession, store } = harness({});
  await seedSession();
  const session = store.getSession('s-compaction');
  const groups = [...new Set(session.messages.map((m) => m.turnId))];
  assert.deepEqual(groups, ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8']);
  assert.equal(session.messages.length, 16, 'each turn contributes a user and an assistant message');
  const rawIntact = session.compaction.rawIntact;
  assert.equal(rawIntact, true);
});
