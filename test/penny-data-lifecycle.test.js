'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  SESSION_STORE_SCHEMA,
  createPennySessionStore,
} = require('../lib/penny-session-store');

function hash(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function fixture(now = () => new Date('2026-08-24T12:00:00.000Z')) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-data-lifecycle-'));
  const filePath = path.join(root, 'penny-sessions.json');
  const journalPath = `${filePath}.journal`;
  const memoryPath = path.join(root, 'penny-memory.json');
  const archivePath = path.join(root, 'penny-memory-archive.json');
  fs.writeFileSync(memoryPath, JSON.stringify({ schema: 'canary.memory', secret: 'MEMORY_CANARY_KEEP' }), 'utf8');
  fs.writeFileSync(archivePath, JSON.stringify({ schema: 'canary.archive', secret: 'ARCHIVE_CANARY_KEEP' }), 'utf8');
  return {
    root,
    filePath,
    journalPath,
    memoryPath,
    archivePath,
    store: createPennySessionStore({ fs, path, filePath, journalPath, now, randomId: () => 'fixed' }),
  };
}

test('retention compacts generated long history to the newest 100 sessions and 200 messages without crossing data boundaries', (t) => {
  const fx = fixture();
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));
  const sessions = {};
  for (let sessionIndex = 0; sessionIndex < 125; sessionIndex += 1) {
    const id = `history-${String(sessionIndex).padStart(3, '0')}`;
    const messages = [];
    for (let messageIndex = 0; messageIndex < 230; messageIndex += 1) {
      messages.push({
        id: `msg-${sessionIndex}-${messageIndex}`,
        role: messageIndex % 2 ? 'assistant' : 'user',
        content: `session=${sessionIndex};message=${messageIndex}`,
        attachment: messageIndex === 0 ? { imageCount: 4, hadTextFile: true, fileName: '..\\private\\canary.txt', rawBytes: 'MUST_NOT_SURVIVE' } : undefined,
      });
    }
    sessions[id] = {
      id,
      title: `Generated history ${sessionIndex}`,
      revision: sessionIndex,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, sessionIndex)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, sessionIndex)).toISOString(),
      messages,
      turns: {},
    };
  }
  fs.writeFileSync(fx.filePath, JSON.stringify({
    schema: SESSION_STORE_SCHEMA,
    revision: 125,
    updatedAt: '2026-08-24T12:00:00.000Z',
    retention: { maxSessions: 100, maxMessagesPerSession: 200, journalSnapshots: 3 },
    sessions,
  }), 'utf8');

  const beforeBoundary = { memory: hash(fx.memoryPath), archive: hash(fx.archivePath) };
  const state = fx.store.readState().value;
  assert.equal(Object.keys(state.sessions).length, 100);
  assert.equal(state.sessions['history-124'].messages.length, 200);
  assert.equal(state.sessions['history-124'].messages[0].content, 'session=124;message=30');
  assert.equal(state.sessions['history-024'], undefined);
  assert.ok(state.sessions['history-025']);
  const attachment = state.sessions['history-124'].messages.find((message) => message.attachment)?.attachment;
  assert.equal(attachment, undefined, 'the only attachment metadata was on a compacted-away message');
  assert.equal(JSON.stringify(state).includes('MUST_NOT_SURVIVE'), false);
  assert.deepEqual({ memory: hash(fx.memoryPath), archive: hash(fx.archivePath) }, beforeBoundary);
});

test('export and guarded purge remain restartable, bounded, revision-safe, and leave memory/archive canaries byte-exact', (t) => {
  let clock = 0;
  const fx = fixture(() => new Date(Date.UTC(2026, 7, 24, 12, 0, clock++)));
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));
  const beforeBoundary = { memory: hash(fx.memoryPath), archive: hash(fx.archivePath) };
  let session = fx.store.createSession({
    id: 'purge-export-retention',
    title: 'Disposable destructive UX fixture',
    messages: Array.from({ length: 230 }, (_, index) => ({
      id: `visible-${index}`,
      role: index % 2 ? 'assistant' : 'user',
      content: `VISIBLE_CANARY_${index}`,
      attachment: index === 229 ? { imageCount: 1, hadTextFile: true, fileName: 'private.txt', bytes: 'RAW_ATTACHMENT_BYTES' } : undefined,
    })),
  });
  assert.equal(session.messages.length, 200);
  assert.equal(session.messages[0].content, 'VISIBLE_CANARY_30');

  const exported = fx.store.exportSession(session.id);
  assert.equal(exported.session.messages.length, 200);
  assert.equal(exported.memoryIncluded, false);
  assert.equal(exported.archiveIncluded, false);
  assert.equal(exported.boundaries.rawAttachments, 'never-retained');
  assert.equal(JSON.stringify(exported).includes('RAW_ATTACHMENT_BYTES'), false);

  assert.throws(
    () => fx.store.purgeTranscript(session.id, { expectedRevision: session.revision - 1 }),
    (error) => error.code === 'revision_conflict',
  );
  assert.equal(fx.store.getSession(session.id).messages.length, 200);

  const purged = fx.store.purgeTranscript(session.id, { expectedRevision: session.revision });
  assert.equal(purged.removedMessages, 200);
  assert.deepEqual(purged.boundaries, {
    canonicalMemoryDeleted: false,
    archiveDeleted: false,
    rawAttachmentsDeleted: false,
  });
  assert.equal(fx.store.exportSession(session.id).session.messages.length, 0);
  assert.deepEqual({ memory: hash(fx.memoryPath), archive: hash(fx.archivePath) }, beforeBoundary);

  const restarted = createPennySessionStore({ fs, path, filePath: fx.filePath, journalPath: fx.journalPath });
  session = restarted.getSession(session.id);
  assert.equal(session.messages.length, 0);
  assert.equal(session.id, 'purge-export-retention');
  assert.ok(session.revision > 0);
  const journalLines = fs.readFileSync(fx.journalPath, 'utf8').split(/\r?\n/).filter(Boolean);
  assert.ok(journalLines.length <= 3);
  assert.deepEqual({ memory: hash(fx.memoryPath), archive: hash(fx.archivePath) }, beforeBoundary);
});
