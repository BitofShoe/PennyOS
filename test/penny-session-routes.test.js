const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createProtocolRequestContext } = require('../lib/penny-client-protocol');
const { createPennySessionRoutes } = require('../lib/penny-session-routes');
const { createPennySessionStore } = require('../lib/penny-session-store');

function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-session-routes-'));
  let ordinal = 0;
  const store = createPennySessionStore({ fs, path, filePath: path.join(root, 'sessions.json'), randomId: () => `route${++ordinal}` });
  let response = null;
  const routes = createPennySessionRoutes({
    sessionStore: store,
    sendJson(_res, statusCode, body) { response = { statusCode, body }; },
    async safeReadBody(req) { return req.body || ''; },
  });
  async function request(method, pathname, body = null, headers = {}) {
    response = null;
    const req = { method, headers, body: body === null ? '' : JSON.stringify(body) };
    req.pennyProtocolContext = createProtocolRequestContext(null, { requestId: `req_${++ordinal}`, turnId: `http_${ordinal}` });
    const handled = await routes.handleSessionRoutes({ req, res: {}, url: new URL(`http://127.0.0.1:4317${pathname}`) });
    return { handled, ...response };
  }
  return { request, store };
}

test('session CRUD, export, and transcript deletion boundaries are protocol metadata aware', async () => {
  const { request } = harness();
  const created = await request('POST', '/api/penny/sessions', { sessionId: 'cross-client', title: 'Desktop made this' });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.protocolVersion, 'penny.client.v1');
  const listed = await request('GET', '/api/penny/sessions');
  assert.equal(listed.body.sessions[0].id, 'cross-client');
  assert.deepEqual(listed.body.retention, { maxSessions: 100, maxMessagesPerSession: 200, journalSnapshots: 3 });
  const patched = await request('PATCH', '/api/penny/sessions/cross-client', { title: 'CLI resumed this', expectedRevision: 1 });
  assert.equal(patched.body.session.revision, 2);
  const missingRevision = await request('PATCH', '/api/penny/sessions/cross-client', { title: 'unsafe mutation' });
  assert.equal(missingRevision.statusCode, 400);
  assert.equal(missingRevision.body.error.code, 'expected_revision_required');
  const archived = await request('PATCH', '/api/penny/sessions/cross-client', { archived: true, expectedRevision: 2 });
  assert.ok(archived.body.session.archivedAt);
  assert.equal((await request('GET', '/api/penny/sessions')).body.sessions.length, 0);
  assert.equal((await request('GET', '/api/penny/sessions?includeArchived=1')).body.sessions[0].id, 'cross-client');
  const unarchived = await request('PATCH', '/api/penny/sessions/cross-client', { archived: false, expectedRevision: 3 });
  assert.equal(unarchived.body.session.archivedAt, '');
  const exported = await request('GET', '/api/penny/sessions/cross-client/export');
  assert.equal(exported.body.export.memoryIncluded, false);
  assert.equal(exported.body.export.retention.maxMessagesPerSession, 200);
  const purged = await request('POST', '/api/penny/sessions/cross-client/purge', { expectedRevision: 4 });
  assert.equal(purged.body.session.messages.length, 0);
  assert.equal(purged.body.boundaries.canonicalMemoryDeleted, false);
  const deleted = await request('DELETE', `/api/penny/sessions/cross-client?revision=${purged.body.session.revision}`);
  assert.deepEqual(deleted.body.boundaries, { canonicalMemoryDeleted: false, archiveDeleted: false });
  const missing = await request('GET', '/api/penny/sessions/cross-client');
  assert.equal(missing.statusCode, 404);
});

test('turn API enforces revisions and idempotency across clients', async () => {
  const { request } = harness();
  await request('POST', '/api/penny/sessions', { sessionId: 'shared-turn' });
  const first = await request('POST', '/api/penny/sessions/shared-turn/turns', {
    turnId: 'turn-one',
    idempotencyKey: 'idem-shared',
    expectedRevision: 1,
    userMessage: { id: 'user-one', role: 'user', content: 'Hello from desktop' },
  });
  assert.equal(first.statusCode, 201);
  const duplicate = await request('POST', '/api/penny/sessions/shared-turn/turns', {
    turnId: 'turn-two',
    idempotencyKey: 'idem-shared',
    expectedRevision: 1,
    userMessage: { id: 'user-two', role: 'user', content: 'Hello from desktop' },
  });
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(duplicate.body.turn.id, 'turn-one');
  const completed = await request('POST', '/api/penny/sessions/shared-turn/turns/turn-one/complete', {
    expectedRevision: 2,
    assistantMessage: { id: 'assistant-one', role: 'assistant', content: 'Hello from Penny' },
  });
  assert.equal(completed.statusCode, 201);
  const stale = await request('PATCH', '/api/penny/sessions/shared-turn', { title: 'stale', expectedRevision: 2 });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.body.error.code, 'revision_conflict');
});

test('localStorage migration explicitly retains the source for rollback', async () => {
  const { request } = harness();
  const migrated = await request('POST', '/api/penny/sessions/migrate-localstorage', {
    sourceKey: 'penny:v3',
    sessionId: 'penny-local-browser',
    messages: [{ id: 'legacy-one', role: 'user', content: 'Browser history' }],
  });
  assert.equal(migrated.statusCode, 200);
  assert.equal(migrated.body.migration.sourceRetained, true);
  assert.equal(migrated.body.migration.reversible, true);
  const resumed = await request('GET', '/api/penny/sessions/penny-local-browser');
  assert.equal(resumed.body.session.messages[0].content, 'Browser history');
});
