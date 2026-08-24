const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPennySessionStore } = require('../lib/penny-session-store');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-sessions-'));
  let tick = 0;
  const store = createPennySessionStore({
    fs,
    path,
    filePath: path.join(root, 'sessions.json'),
    now: () => new Date(Date.UTC(2026, 7, 24, 12, 0, tick++)),
    randomId: () => `fixed${tick}`,
  });
  return { root, store, filePath: path.join(root, 'sessions.json'), journalPath: path.join(root, 'sessions.json.journal') };
}

test('session store keeps visible transcript separate from memory and raw attachments', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'desktop-session', title: 'Desktop chat' });
  const begun = store.beginTurn({
    sessionId: session.id,
    expectedRevision: session.revision,
    idempotencyKey: 'desktop-turn-1',
    turnId: 'turn-desktop-1',
    userMessage: { id: 'user-1', content: 'Inspect this image', attachment: { imageCount: 1, raw: 'forbidden' } },
  });
  const completed = store.completeTurn({
    sessionId: session.id,
    turnId: begun.turn.id,
    expectedRevision: begun.session.revision,
    assistantMessage: { id: 'assistant-1', content: 'I can see it.', mood: 'calm' },
  });
  assert.deepEqual(completed.session.messages.map(({ role, content }) => [role, content]), [
    ['user', 'Inspect this image'],
    ['assistant', 'I can see it.'],
  ]);
  assert.deepEqual(completed.session.messages[0].attachment, { imageCount: 1, hadTextFile: false, fileName: '' });
  const exported = store.exportSession(session.id);
  assert.equal(exported.memoryIncluded, false);
  assert.equal(exported.archiveIncluded, false);
  assert.equal(exported.boundaries.rawAttachments, 'never-retained');
});

test('ACP working directory metadata is bounded to an absolute path and survives listing', () => {
  const { store } = fixture();
  const cwd = path.resolve('fixture-acp-workspace');
  const session = store.createSession({ id: 'acp-cwd-session', source: 'penny-acp', cwd });
  assert.equal(session.cwd, cwd);
  assert.equal(store.listSessions()[0].cwd, cwd);
  assert.equal(store.getSession(session.id).cwd, cwd);
  assert.throws(
    () => store.createSession({ id: 'bad-acp-cwd', cwd: 'relative/workspace' }),
    (error) => error.code === 'invalid_session_cwd' && error.statusCode === 400,
  );
});

test('optimistic revisions and idempotency prevent duplicate turns after reconnect', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'reconnect-session' });
  const first = store.beginTurn({ sessionId: session.id, expectedRevision: 1, idempotencyKey: 'idem-one', turnId: 'turn-one', userMessage: { id: 'user-one', content: 'Hello' } });
  const duplicate = store.beginTurn({ sessionId: session.id, expectedRevision: 1, idempotencyKey: 'idem-one', turnId: 'turn-other', userMessage: { id: 'user-other', content: 'Hello' } });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.turn.id, first.turn.id);
  assert.equal(duplicate.session.messages.length, 1);
  assert.throws(
    () => store.beginTurn({ sessionId: session.id, idempotencyKey: 'idem-one', userMessage: { content: 'Different' } }),
    (error) => error.code === 'idempotency_conflict' && error.statusCode === 409,
  );
  assert.throws(
    () => store.updateSession(session.id, { title: 'stale' }, { expectedRevision: 1 }),
    (error) => error.code === 'revision_conflict' && error.details.actualRevision === 2,
  );
});

test('retry reuses the original user input without copying an assistant reply', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'retry-session' });
  const first = store.beginTurn({ sessionId: session.id, expectedRevision: 1, idempotencyKey: 'idem-first', turnId: 'turn-first', userMessage: { id: 'user-first', content: 'Try this' } });
  const failed = store.failTurn({ sessionId: session.id, turnId: first.turn.id, expectedRevision: first.session.revision });
  const retry = store.retryTurn({ sessionId: session.id, turnId: first.turn.id, newTurnId: 'turn-retry', idempotencyKey: 'idem-retry', expectedRevision: failed.session.revision });
  assert.equal(retry.turn.retryOf, first.turn.id);
  assert.equal(retry.session.messages.at(-1).content, 'Try this');
  assert.equal(retry.session.messages.filter(({ role }) => role === 'assistant').length, 0);
});

test('soft delete and restore do not alter canonical memory because it is not in this store', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'delete-session' });
  const deleted = store.deleteSession(session.id, { expectedRevision: 1 });
  assert.throws(() => store.getSession(session.id), (error) => error.code === 'session_not_found');
  const restored = store.restoreSession(session.id, { expectedRevision: deleted.revision });
  assert.equal(restored.deletedAt, '');
  assert.equal(store.getSession(session.id).id, session.id);
});

test('archive is revisioned, reversible, and distinct from deletion', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'archive-session' });
  const archived = store.updateSession(session.id, { archived: true }, { expectedRevision: session.revision });
  assert.ok(archived.archivedAt);
  assert.equal(archived.deletedAt, '');
  assert.equal(store.listSessions().length, 0);
  assert.equal(store.listSessions({ includeArchived: true })[0].id, session.id);
  const restored = store.updateSession(session.id, { archived: false }, { expectedRevision: archived.revision });
  assert.equal(restored.archivedAt, '');
  assert.equal(store.listSessions()[0].id, session.id);
});

test('transcript purge keeps the session id and explicitly leaves memory and archive alone', () => {
  const { store } = fixture();
  const session = store.createSession({ id: 'purge-session', messages: [{ id: 'user-purge', role: 'user', content: 'Visible only' }] });
  const purged = store.purgeTranscript(session.id, { expectedRevision: session.revision });
  assert.equal(purged.session.id, session.id);
  assert.equal(purged.session.messages.length, 0);
  assert.equal(purged.removedMessages, 1);
  assert.deepEqual(purged.boundaries, { canonicalMemoryDeleted: false, archiveDeleted: false, rawAttachmentsDeleted: false });
});

test('corrupt primary and truncated journal tail recover the latest valid journal snapshot', () => {
  const { store, filePath, journalPath } = fixture();
  store.createSession({ id: 'recover-session', title: 'Recover me' });
  store.updateSession('recover-session', { title: 'Recovered title' }, { expectedRevision: 1 });
  fs.writeFileSync(filePath, '{truncated', 'utf8');
  fs.appendFileSync(journalPath, '{"schema":"penny.sessions.journal.v1","state":', 'utf8');
  const recovered = store.readState();
  assert.equal(recovered.status.ok, true);
  assert.equal(recovered.status.code, 'recovered_journal');
  assert.equal(recovered.status.recovered, true);
  assert.equal(recovered.status.discardedJournalLines, 1);
  assert.equal(recovered.value.sessions['recover-session'].title, 'Recovered title');
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(filePath, 'utf8')));
});

test('legacy browser import is reversible because caller-owned localStorage is never removed', () => {
  const { store } = fixture();
  const imported = store.importLegacySession({
    sessionId: 'penny-local-old',
    title: 'Imported browser chat',
    messages: [{ id: 'legacy-user', role: 'user', content: 'Old hello' }, { id: 'legacy-assistant', role: 'assistant', content: 'Old reply' }],
  });
  assert.equal(imported.imported, true);
  assert.equal(imported.session.source, 'browser-localstorage-v3');
  assert.equal(store.getSession('penny-local-old').messages.length, 2);
});
