const crypto = require('crypto');

const { writeJsonFileAtomicSync } = require('./penny-atomic-json');

const SESSION_STORE_SCHEMA = 'penny.sessions.v1';
const SESSION_JOURNAL_SCHEMA = 'penny.sessions.journal.v1';
const DEFAULT_RETENTION = Object.freeze({ maxSessions: 100, maxMessagesPerSession: 200, journalSnapshots: 3 });
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function createSessionStoreError(code, message, statusCode = 400, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function requireId(value, label = 'session id') {
  const id = String(value || '').trim();
  if (!ID_PATTERN.test(id)) throw createSessionStoreError('invalid_session_id', `Invalid ${label}.`, 400);
  return id;
}

function normalizeTitle(value = '') {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function normalizeCwd(value = '', pathImpl = null) {
  const cwd = String(value || '').replace(/\u0000/g, '').trim().slice(0, 1024);
  if (!cwd) return '';
  if (!pathImpl?.isAbsolute?.(cwd)) throw createSessionStoreError('invalid_session_cwd', 'Session cwd must be an absolute path.', 400);
  return pathImpl.normalize(cwd);
}

const AUTHORITY_ACCESS_MODES = ['full', 'workspace', 'read-only'];
const AUTHORITY_APPROVAL_MODES = ['dangerous', 'always', 'off'];
const AUTHORITY_REASONING_VISIBILITY_MODES = ['hidden', 'shown'];

function normalizeSessionAuthority(raw = {}, pathImpl = null) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const cwd = normalizeCwd(value.cwd || '', pathImpl);
  const accessMode = AUTHORITY_ACCESS_MODES.includes(value.accessMode) ? value.accessMode : 'full';
  const approvalMode = AUTHORITY_APPROVAL_MODES.includes(value.approvalMode) ? value.approvalMode : 'dangerous';
  const reasoningVisibility = AUTHORITY_REASONING_VISIBILITY_MODES.includes(value.reasoningVisibility) ? value.reasoningVisibility : 'hidden';
  const workspaces = Array.isArray(value.workspaces)
    ? value.workspaces.map((item) => normalizeCwd(item, pathImpl)).filter(Boolean)
    : [];
  const source = String(value.source || '').slice(0, 40);
  return { cwd, accessMode, approvalMode, reasoningVisibility, workspaces, source };
}

function normalizeMessageThinking(value = {}) {
  if (!value || typeof value !== 'object') return null;
  const thinking = value.thinking;
  if (!thinking || typeof thinking !== 'object') return null;
  const summary = String(thinking.summary ?? '').slice(0, 100000);
  const text = String(thinking.text ?? '').slice(0, 500000);
  const provider = String(thinking.provider ?? '').slice(0, 40);
  const providerState = thinking.providerState ? safeCloneProviderState(thinking.providerState) : null;
  if (!summary && !text && !providerState) return null;
  return { summary, text, provider, providerState, visibleByDefault: thinking.visibleByDefault === true };
}

function safeCloneProviderState(value) {
  if (value && typeof value === 'object') {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return null;
    }
  }
  const primitive = String(value ?? '').slice(0, 100000);
  return primitive || null;
}

function normalizeMessage(value = {}, { nowIso = new Date().toISOString(), fallbackRole = 'user', allowContinuityReceipts = false } = {}) {
  const role = value?.role === 'assistant' ? 'assistant' : fallbackRole;
  const content = String(value?.content || '').replace(/\u0000/g, '').slice(0, 65536);
  const message = {
    id: requireId(value?.id || `msg_${crypto.randomUUID().replace(/-/g, '')}`, 'message id'),
    role,
    content,
    createdAt: String(value?.createdAt || nowIso),
  };
  if (value?.turnId) message.turnId = requireId(value.turnId, 'turn id');
  if (value?.mood) message.mood = String(value.mood).trim().slice(0, 24);
  const thinking = normalizeMessageThinking(value);
  if (thinking) message.thinking = thinking;
  if (Array.isArray(value?.toolsUsed) && value.toolsUsed.length) {
    message.toolsUsed = value.toolsUsed.map((item) => String(item?.name || (typeof item === 'string' ? item : '')).trim().slice(0, 80)).filter(Boolean).slice(0, 32);
  }
  if (allowContinuityReceipts && Array.isArray(value?.continuityReceipts) && value.continuityReceipts.length) {
    message.continuityReceipts = value.continuityReceipts
      .filter((receipt) => ['saved', 'read', 'opened'].includes(receipt?.action) && typeof receipt.target === 'string')
      .map(({ action, target }) => ({ action, target: target.replace(/[\r\n\u0000]/g, '').slice(0, 320) }))
      .slice(0, 12);
  }
  const attachment = value?.attachment && typeof value.attachment === 'object' ? value.attachment : null;
  if (attachment) {
    message.attachment = {
      imageCount: Math.max(0, Math.min(4, Number(attachment.imageCount || 0))),
      hadTextFile: attachment.hadTextFile === true,
      fileName: String(attachment.fileName || '').replace(/[\\/]/g, '_').slice(0, 160),
    };
  }
  return message;
}

function defaultStore(nowIso = new Date().toISOString()) {
  return {
    schema: SESSION_STORE_SCHEMA,
    revision: 0,
    updatedAt: nowIso,
    retention: { ...DEFAULT_RETENTION },
    sessions: {},
  };
}

const COMPACTION_SCHEMA = 'penny.session.compaction.v1';
const MAX_CHECKPOINTS_PER_SESSION = 10;

/**
 * Normalize a session's durable compaction state. Compaction NEVER truncates
 * the raw transcript; `rawIntact` is therefore always true by construction and
 * only flips if a future destructive path (e.g. purge) clears it on purpose.
 */
function normalizeCompaction(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { schema: COMPACTION_SCHEMA, rawIntact: true, checkpoints: [] };
  }
  const checkpoints = (Array.isArray(raw.checkpoints) ? raw.checkpoints : [])
    .filter((checkpoint) => checkpoint && typeof checkpoint === 'object')
    .slice(-MAX_CHECKPOINTS_PER_SESSION)
    .map((checkpoint) => ({
      id: String(checkpoint?.id || '').slice(0, 80),
      createdAt: String(checkpoint?.createdAt || ''),
      modelId: String(checkpoint?.modelId || '').slice(0, 160),
      compactedTurnIds: (Array.isArray(checkpoint?.compactedTurnIds) ? checkpoint.compactedTurnIds : [])
        .map((turnId) => String(turnId || '').slice(0, 80))
        .filter(Boolean),
      compactedTurnCount: Math.max(0, Number(checkpoint?.compactedTurnCount) || 0),
      checkpoint: checkpoint?.checkpoint && typeof checkpoint.checkpoint === 'object'
        ? checkpoint.checkpoint
        : { summary: '', facts: [], decisions: [], openThreads: [], turnGists: [] },
      note: String(checkpoint?.note || checkpoint?.trigger || '').slice(0, 200) || '',
    }));
  return {
    schema: COMPACTION_SCHEMA,
    rawIntact: raw.rawIntact !== false,
    checkpoints,
  };
}

function validateStore(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.schema !== SESSION_STORE_SCHEMA) return false;
  if (!Number.isInteger(value.revision) || value.revision < 0) return false;
  if (!value.sessions || typeof value.sessions !== 'object' || Array.isArray(value.sessions)) return false;
  return true;
}

function normalizeStore(value, nowIso = new Date().toISOString(), pathImpl) {
  if (!validateStore(value)) throw createSessionStoreError('invalid_session_store', 'Session store schema is invalid.', 409);
  const retention = {
    maxSessions: Math.max(1, Math.min(1000, Number(value.retention?.maxSessions || DEFAULT_RETENTION.maxSessions))),
    maxMessagesPerSession: Math.max(2, Math.min(2000, Number(value.retention?.maxMessagesPerSession || DEFAULT_RETENTION.maxMessagesPerSession))),
    journalSnapshots: Math.max(2, Math.min(10, Number(value.retention?.journalSnapshots || DEFAULT_RETENTION.journalSnapshots))),
  };
  const sessions = {};
  for (const [rawId, rawSession] of Object.entries(value.sessions || {})) {
    let id;
    try { id = requireId(rawSession?.id || rawId); } catch { continue; }
    const messages = (Array.isArray(rawSession?.messages) ? rawSession.messages : [])
      .slice(-retention.maxMessagesPerSession)
      .map((message) => normalizeMessage(message, { nowIso, fallbackRole: message?.role === 'assistant' ? 'assistant' : 'user', allowContinuityReceipts: true }));
    const turns = {};
    for (const [rawTurnId, rawTurn] of Object.entries(rawSession?.turns || {})) {
      let turnId;
      try { turnId = requireId(rawTurn?.id || rawTurnId, 'turn id'); } catch { continue; }
      turns[turnId] = {
        id: turnId,
        status: ['in_progress', 'completed', 'cancelled', 'failed'].includes(rawTurn?.status) ? rawTurn.status : 'failed',
        idempotencyKey: String(rawTurn?.idempotencyKey || '').slice(0, 128),
        requestHash: String(rawTurn?.requestHash || '').slice(0, 128),
        userMessageId: String(rawTurn?.userMessageId || '').slice(0, 128),
        assistantMessageId: String(rawTurn?.assistantMessageId || '').slice(0, 128),
        retryOf: String(rawTurn?.retryOf || '').slice(0, 128),
        createdAt: String(rawTurn?.createdAt || nowIso),
        updatedAt: String(rawTurn?.updatedAt || nowIso),
      };
    }
    const cwd = normalizeCwd(rawSession?.cwd || '', pathImpl);
    const fork = rawSession?.forkedFrom;
    const forkedFrom = typeof fork?.sessionId === 'string' && typeof fork?.turnId === 'string'
      && ID_PATTERN.test(fork.sessionId) && ID_PATTERN.test(fork.turnId)
      ? { sessionId: fork.sessionId, turnId: fork.turnId }
      : null;
    sessions[id] = {
      schema: 'penny.session.v1',
      id,
      title: normalizeTitle(rawSession?.title) || 'New chat',
      revision: Math.max(0, Number(rawSession?.revision || 0)),
      createdAt: String(rawSession?.createdAt || nowIso),
      updatedAt: String(rawSession?.updatedAt || nowIso),
      deletedAt: rawSession?.deletedAt ? String(rawSession.deletedAt) : '',
      archivedAt: rawSession?.archivedAt ? String(rawSession.archivedAt) : '',
      source: String(rawSession?.source || 'penny').slice(0, 40),
      ...(cwd ? { cwd } : {}),
      authority: normalizeSessionAuthority(rawSession?.authority || {}, pathImpl),
      ...(forkedFrom ? { forkedFrom } : {}),
      messages,
      turns,
      compaction: normalizeCompaction(rawSession?.compaction),
    };
  }
  const ordered = Object.values(sessions).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const limited = Object.fromEntries(ordered.slice(0, retention.maxSessions).map((session) => [session.id, session]));
  return {
    schema: SESSION_STORE_SCHEMA,
    revision: Math.max(0, Number(value.revision || 0)),
    updatedAt: String(value.updatedAt || nowIso),
    retention,
    sessions: limited,
  };
}

function stableHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function createPennySessionStore({
  fs,
  path,
  filePath = '',
  journalPath = '',
  now = () => new Date(),
  randomId = () => crypto.randomUUID().replace(/-/g, ''),
} = {}) {
  if (!fs || !path) throw new TypeError('createPennySessionStore requires fs and path');
  const target = String(filePath || '').trim();
  if (!target) throw new TypeError('createPennySessionStore requires filePath');
  const journal = String(journalPath || `${target}.journal`).trim();
  let lastStatus = { ok: true, code: 'ok', recovered: false, discardedJournalLines: 0, filePath: target, journalPath: journal };

  function nowIso() { return now().toISOString(); }
  function ensureFiles() {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target)) writeJsonFileAtomicSync({ fs, path, filePath: target, value: defaultStore(nowIso()) });
    if (!fs.existsSync(journal)) fs.writeFileSync(journal, '', 'utf8');
  }

  function readJournalRecovery() {
    if (!fs.existsSync(journal)) return { value: null, discarded: 0 };
    const lines = String(fs.readFileSync(journal, 'utf8') || '').split(/\r?\n/);
    let value = null;
    let discarded = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry?.schema !== SESSION_JOURNAL_SCHEMA || !validateStore(entry.state) || stableHash(entry.state) !== entry.sha256) {
          discarded += 1;
          continue;
        }
        value = normalizeStore(entry.state, nowIso(), path);
      } catch {
        discarded += 1;
      }
    }
    return { value, discarded };
  }

  function readState() {
    ensureFiles();
    try {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
      const value = normalizeStore(parsed, nowIso(), path);
      lastStatus = { ok: true, code: 'ok', recovered: false, discardedJournalLines: 0, filePath: target, journalPath: journal };
      return { value, status: { ...lastStatus } };
    } catch (primaryError) {
      const recovery = readJournalRecovery();
      if (!recovery.value) {
        lastStatus = { ok: false, code: 'session_store_corrupt', recovered: false, discardedJournalLines: recovery.discarded, filePath: target, journalPath: journal };
        return { value: defaultStore(nowIso()), status: { ...lastStatus } };
      }
      writeJsonFileAtomicSync({ fs, path, filePath: target, value: recovery.value });
      lastStatus = { ok: true, code: 'recovered_journal', recovered: true, discardedJournalLines: recovery.discarded, filePath: target, journalPath: journal };
      return { value: recovery.value, status: { ...lastStatus } };
    }
  }

  function writeJournalSnapshot(value) {
    const entry = JSON.stringify({
      schema: SESSION_JOURNAL_SCHEMA,
      revision: value.revision,
      sha256: stableHash(value),
      state: value,
    });
    fs.appendFileSync(journal, `${entry}\n`, 'utf8');
    const lines = String(fs.readFileSync(journal, 'utf8') || '').split(/\r?\n/).filter(Boolean);
    if (lines.length <= value.retention.journalSnapshots) return;
    const retained = `${lines.slice(-value.retention.journalSnapshots).join('\n')}\n`;
    const tempPath = path.join(path.dirname(journal), `.${path.basename(journal)}.${process.pid}.${randomId()}.tmp`);
    try {
      fs.writeFileSync(tempPath, retained, 'utf8');
      fs.renameSync(tempPath, journal);
    } catch (error) {
      try { fs.unlinkSync(tempPath); } catch {}
      throw error;
    }
  }

  function write(value) {
    const normalized = normalizeStore(value, nowIso(), path);
    writeJournalSnapshot(normalized);
    writeJsonFileAtomicSync({ fs, path, filePath: target, value: normalized });
    lastStatus = { ok: true, code: 'ok', recovered: false, discardedJournalLines: 0, filePath: target, journalPath: journal };
    return normalized;
  }

  function mutate(mutator) {
    const current = readState();
    if (!current.status.ok) throw createSessionStoreError('session_store_corrupt', 'Penny session history could not be recovered.', 500);
    const draft = structuredClone(current.value);
    const result = mutator(draft);
    draft.revision += 1;
    draft.updatedAt = nowIso();
    const written = write(draft);
    return { store: written, result };
  }

  function requireSession(store, sessionId, { includeDeleted = false } = {}) {
    const id = requireId(sessionId);
    const session = store.sessions[id];
    if (!session || (!includeDeleted && session.deletedAt)) {
      throw createSessionStoreError('session_not_found', 'Session not found.', 404, { sessionId: id });
    }
    return session;
  }

  function assertRevision(session, expectedRevision) {
    if (expectedRevision === undefined || expectedRevision === null || expectedRevision === '') return;
    const expected = Number(expectedRevision);
    if (!Number.isInteger(expected) || expected !== session.revision) {
      throw createSessionStoreError('revision_conflict', 'Session changed since the client last read it.', 409, {
        expectedRevision: Number.isInteger(expected) ? expected : null,
        actualRevision: session.revision,
      });
    }
  }

  function createSession({ id = '', title = '', source = 'penny', cwd = '', authority = null, messages = [] } = {}) {
    const sessionId = requireId(id || `session_${randomId()}`);
    const normalizedCwd = normalizeCwd(cwd, path);
    const normalizedAuthority = authority ? normalizeSessionAuthority({ ...authority, cwd: normalizedCwd || authority.cwd }, path) : (normalizedCwd ? normalizeSessionAuthority({ cwd: normalizedCwd, source }, path) : normalizeSessionAuthority({ source }, path));
    return mutate((store) => {
      if (store.sessions[sessionId] && !store.sessions[sessionId].deletedAt) {
        throw createSessionStoreError('session_exists', 'Session already exists.', 409, { sessionId });
      }
      const timestamp = nowIso();
      const session = {
        schema: 'penny.session.v1',
        id: sessionId,
        title: normalizeTitle(title) || 'New chat',
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: '',
        archivedAt: '',
        source: String(source || 'penny').slice(0, 40),
        ...(normalizedCwd ? { cwd: normalizedCwd } : {}),
        authority: normalizedAuthority,
        messages: (Array.isArray(messages) ? messages : []).slice(-store.retention.maxMessagesPerSession).map((message) => normalizeMessage(message, { nowIso: timestamp, fallbackRole: message?.role === 'assistant' ? 'assistant' : 'user' })),
        turns: {},
        compaction: normalizeCompaction(),
      };
      store.sessions[sessionId] = session;
      return structuredClone(session);
    }).result;
  }

  // A chat nobody named goes by the first thing that was said in it.
  function readableTitle(session) {
    const title = String(session.title || '').trim();
    if (title && !/^(?:browser chat|new chat|untitled chat|penny chat|chat)$/i.test(title)) return title;
    const first = String(session.messages.find((message) => message.role === 'user')?.content || '').replace(/\s+/g, ' ').trim();
    if (!first) return title;
    return first.length > 64 ? `${first.slice(0, 61).replace(/\s+\S*$/, '')}...` : first;
  }

  function listSessions({ includeDeleted = false, includeArchived = false, limit = 50 } = {}) {
    const { value, status } = readState();
    if (!status.ok) throw createSessionStoreError('session_store_corrupt', 'Penny session history could not be recovered.', 500);
    return Object.values(value.sessions)
      .filter((session) => includeDeleted || !session.deletedAt)
      .filter((session) => includeArchived || !session.archivedAt)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, Math.max(1, Math.min(100, Number(limit || 50))))
      .map((session) => ({
        id: session.id,
        title: readableTitle(session),
        revision: session.revision,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        deletedAt: session.deletedAt,
        archivedAt: session.archivedAt,
        ...(session.cwd ? { cwd: session.cwd } : {}),
        ...(session.forkedFrom ? { forkedFrom: session.forkedFrom } : {}),
        messageCount: session.messages.length,
        lastMessagePreview: String(session.messages.at(-1)?.content || '').slice(0, 160),
      }));
  }

  function forkSession({ sessionId, turnId, title, expectedRevision } = {}) {
    const sourceTurnId = requireId(turnId, 'turn id');
    const childId = requireId(`session_${randomId()}`);
    return mutate((store) => {
      const source = requireSession(store, sessionId);
      assertRevision(source, expectedRevision);
      const turn = Object.hasOwn(source.turns, sourceTurnId) && source.turns[sourceTurnId];
      if (!turn) throw createSessionStoreError('turn_not_found', 'Turn not found.', 404);
      const start = source.messages.findIndex((message) => message.turnId === sourceTurnId && message.id === turn.userMessageId && message.role === 'user');
      const end = source.messages.findIndex((message) => message.turnId === sourceTurnId && message.id === turn.assistantMessageId && message.role === 'assistant');
      if (turn.status !== 'completed' || start < 0 || end <= start) {
        throw createSessionStoreError('turn_not_forkable', 'Choose a completed turn whose messages are still in the transcript.', 409);
      }
      if (Object.hasOwn(store.sessions, childId)) {
        throw createSessionStoreError('session_exists', 'Session already exists.', 409, { sessionId: childId });
      }
      if (Object.keys(store.sessions).length >= store.retention.maxSessions) {
        throw createSessionStoreError('session_retention_limit', 'A new fork would exceed the session retention limit.', 409);
      }

      const messages = source.messages.slice(0, end + 1);
      const messageRefs = new Set(messages.map((message) => JSON.stringify([message.turnId, message.id])));
      const turns = Object.fromEntries(Object.entries(source.turns)
        .filter(([id, prior]) => prior.status === 'completed'
          && messageRefs.has(JSON.stringify([id, prior.userMessageId]))
          && messageRefs.has(JSON.stringify([id, prior.assistantMessageId])))
        .map(([id, prior]) => [id, { ...prior, idempotencyKey: '', requestHash: '' }]));
      const timestamp = nowIso();
      const child = {
        schema: 'penny.session.v1',
        id: childId,
        title: normalizeTitle(title) || normalizeTitle(`Fork of ${source.title}`),
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: '',
        archivedAt: '',
        source: 'fork',
        ...(source.cwd ? { cwd: source.cwd } : {}),
        forkedFrom: { sessionId: source.id, turnId: sourceTurnId },
        messages,
        turns,
        compaction: normalizeCompaction(),
      };
      store.sessions[childId] = child;
      return structuredClone(child);
    }).result;
  }

  function getSession(sessionId, options = {}) {
    const { value, status } = readState();
    if (!status.ok) throw createSessionStoreError('session_store_corrupt', 'Penny session history could not be recovered.', 500);
    return structuredClone(requireSession(value, sessionId, options));
  }

  function updateSession(sessionId, patch = {}, { expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      assertRevision(session, expectedRevision);
      if (Object.prototype.hasOwnProperty.call(patch, 'title')) session.title = normalizeTitle(patch.title) || 'New chat';
      if (Object.prototype.hasOwnProperty.call(patch, 'archived')) session.archivedAt = patch.archived === true ? (session.archivedAt || nowIso()) : '';
      if (patch?.authority && typeof patch.authority === 'object') {
        session.authority = normalizeSessionAuthority({ ...patch.authority, cwd: normalizeCwd(patch.authority.cwd || session.authority?.cwd || '', path) }, path);
      }
      session.revision += 1;
      session.updatedAt = nowIso();
      return structuredClone(session);
    }).result;
  }

  function deleteSession(sessionId, { expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      assertRevision(session, expectedRevision);
      session.deletedAt = nowIso();
      session.updatedAt = session.deletedAt;
      session.revision += 1;
      return { id: session.id, revision: session.revision, deletedAt: session.deletedAt };
    }).result;
  }

  function restoreSession(sessionId, { expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId, { includeDeleted: true });
      assertRevision(session, expectedRevision);
      session.deletedAt = '';
      session.updatedAt = nowIso();
      session.revision += 1;
      return structuredClone(session);
    }).result;
  }

  function purgeTranscript(sessionId, { expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      assertRevision(session, expectedRevision);
      const removedMessages = session.messages.length;
      const removedTurns = Object.keys(session.turns).length;
      session.messages = [];
      session.turns = {};
      session.compaction = normalizeCompaction();
      session.compaction.rawIntact = false;
      session.updatedAt = nowIso();
      session.revision += 1;
      return {
        session: structuredClone(session),
        removedMessages,
        removedTurns,
        boundaries: { canonicalMemoryDeleted: false, archiveDeleted: false, rawAttachmentsDeleted: false },
      };
    }).result;
  }

  function importLegacySession({ sessionId, messages = [], title = 'Imported browser chat', expectedRevision } = {}) {
    const id = requireId(sessionId);
    const existing = (() => { try { return getSession(id, { includeDeleted: true }); } catch { return null; } })();
    if (!existing) return { session: createSession({ id, title, source: 'browser-localstorage-v3', messages }), imported: true, replaced: false };
    return mutate((store) => {
      const session = requireSession(store, id, { includeDeleted: true });
      assertRevision(session, expectedRevision);
      session.deletedAt = '';
      session.archivedAt = '';
      session.title = normalizeTitle(title) || session.title;
      session.source = 'browser-localstorage-v3';
      session.messages = (Array.isArray(messages) ? messages : []).slice(-store.retention.maxMessagesPerSession).map((message) => normalizeMessage(message, { nowIso: nowIso(), fallbackRole: message?.role === 'assistant' ? 'assistant' : 'user' }));
      session.revision += 1;
      session.updatedAt = nowIso();
      return { session: structuredClone(session), imported: true, replaced: true };
    }).result;
  }

  function beginTurn({ sessionId, turnId = '', idempotencyKey = '', expectedRevision, userMessage = {}, retryOf = '' } = {}) {
    const id = requireId(sessionId);
    const key = requireId(idempotencyKey || `idem_${randomId()}`, 'idempotency key');
    const normalizedUser = normalizeMessage({ ...userMessage, role: 'user' }, { nowIso: nowIso(), fallbackRole: 'user' });
    const requestHash = stableHash({ role: 'user', content: normalizedUser.content, attachment: normalizedUser.attachment || null, retryOf: String(retryOf || '') });
    return mutate((store) => {
      const session = requireSession(store, id);
      const existing = Object.values(session.turns).find((turn) => turn.idempotencyKey === key);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw createSessionStoreError('idempotency_conflict', 'Idempotency key was already used for different turn input.', 409, { idempotencyKey: key });
        }
        return { duplicate: true, session: structuredClone(session), turn: structuredClone(existing) };
      }
      assertRevision(session, expectedRevision);
      const nextTurnId = requireId(turnId || `turn_${randomId()}`, 'turn id');
      if (session.turns[nextTurnId]) throw createSessionStoreError('turn_exists', 'Turn already exists.', 409, { turnId: nextTurnId });
      const timestamp = nowIso();
      normalizedUser.turnId = nextTurnId;
      if (session.title === 'New chat' && normalizedUser.content && !session.messages.length) {
        session.title = normalizeTitle(normalizedUser.content.replace(/\s+/g, ' ').slice(0, 60)) || session.title;
      }
      session.messages.push(normalizedUser);
      session.messages = session.messages.slice(-store.retention.maxMessagesPerSession);
      session.turns[nextTurnId] = {
        id: nextTurnId,
        status: 'in_progress',
        idempotencyKey: key,
        requestHash,
        userMessageId: normalizedUser.id,
        assistantMessageId: '',
        retryOf: retryOf ? requireId(retryOf, 'retry turn id') : '',
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      session.revision += 1;
      session.updatedAt = timestamp;
      return { duplicate: false, session: structuredClone(session), turn: structuredClone(session.turns[nextTurnId]) };
    }).result;
  }

  function completeTurn({ sessionId, turnId, assistantMessage = {}, continuityReceipts = [], expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      const id = requireId(turnId, 'turn id');
      const turn = session.turns[id];
      if (!turn) throw createSessionStoreError('turn_not_found', 'Turn not found.', 404, { turnId: id });
      if (turn.status === 'completed') return { duplicate: true, session: structuredClone(session), turn: structuredClone(turn) };
      if (turn.status !== 'in_progress') throw createSessionStoreError('turn_not_active', 'Turn is not active.', 409, { turnId: id, status: turn.status });
      assertRevision(session, expectedRevision);
      const timestamp = nowIso();
      const normalizedAssistant = normalizeMessage(
        { ...assistantMessage, role: 'assistant', turnId: id, continuityReceipts },
        { nowIso: timestamp, fallbackRole: 'assistant', allowContinuityReceipts: true },
      );
      const thinking = normalizeMessageThinking(assistantMessage);
      if (thinking) normalizedAssistant.thinking = thinking;
      session.messages.push(normalizedAssistant);
      session.messages = session.messages.slice(-store.retention.maxMessagesPerSession);
      turn.status = 'completed';
      turn.assistantMessageId = normalizedAssistant.id;
      turn.updatedAt = timestamp;
      session.revision += 1;
      session.updatedAt = timestamp;
      return { duplicate: false, session: structuredClone(session), turn: structuredClone(turn) };
    }).result;
  }

  function endTurn(sessionId, turnId, status, { expectedRevision } = {}) {
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      const id = requireId(turnId, 'turn id');
      const turn = session.turns[id];
      if (!turn) throw createSessionStoreError('turn_not_found', 'Turn not found.', 404, { turnId: id });
      if (turn.status === status) return { duplicate: true, session: structuredClone(session), turn: structuredClone(turn) };
      if (turn.status !== 'in_progress') throw createSessionStoreError('turn_not_active', 'Turn is not active.', 409, { turnId: id, status: turn.status });
      assertRevision(session, expectedRevision);
      turn.status = status;
      turn.updatedAt = nowIso();
      session.revision += 1;
      session.updatedAt = turn.updatedAt;
      return { duplicate: false, session: structuredClone(session), turn: structuredClone(turn) };
    }).result;
  }

  function retryTurn({ sessionId, turnId, newTurnId = '', idempotencyKey = '', expectedRevision } = {}) {
    const session = getSession(sessionId);
    const priorId = requireId(turnId, 'turn id');
    const prior = session.turns[priorId];
    if (!prior) throw createSessionStoreError('turn_not_found', 'Turn not found.', 404, { turnId: priorId });
    const user = session.messages.find((message) => message.id === prior.userMessageId);
    if (!user) throw createSessionStoreError('turn_input_missing', 'Original turn input is missing.', 409, { turnId: priorId });
    return beginTurn({
      sessionId,
      turnId: newTurnId,
      idempotencyKey,
      expectedRevision,
      userMessage: { ...user, id: `msg_${randomId()}`, createdAt: nowIso() },
      retryOf: priorId,
    });
  }

  function getSessionAuthority(sessionId) {
    const session = getSession(sessionId);
    return structuredClone(session.authority || normalizeSessionAuthority({}, path));
  }

  function setSessionAuthority(sessionId, patch = {}, { expectedRevision } = {}) {
    const current = getSessionAuthority(sessionId);
    if (patch.accessMode !== undefined && !AUTHORITY_ACCESS_MODES.includes(patch.accessMode)) {
      throw createSessionStoreError('invalid_access_mode', 'Access mode must be full, workspace, or read-only.', 400);
    }
    if (patch.approvalMode !== undefined && !AUTHORITY_APPROVAL_MODES.includes(patch.approvalMode)) {
      throw createSessionStoreError('invalid_approval_mode', 'Approval mode must be dangerous, always, or off.', 400);
    }
    if (patch.reasoningVisibility !== undefined && !AUTHORITY_REASONING_VISIBILITY_MODES.includes(patch.reasoningVisibility)) {
      throw createSessionStoreError('invalid_reasoning_visibility', 'Reasoning visibility must be hidden or shown.', 400);
    }
    const next = {
      cwd: patch.cwd !== undefined ? normalizeCwd(patch.cwd, path) : current.cwd,
      accessMode: patch.accessMode !== undefined ? patch.accessMode : current.accessMode,
      approvalMode: patch.approvalMode !== undefined ? patch.approvalMode : current.approvalMode,
      reasoningVisibility: patch.reasoningVisibility !== undefined ? patch.reasoningVisibility : current.reasoningVisibility,
      workspaces: patch.workspaces !== undefined ? normalizeWorkspaces(patch.workspaces, path) : current.workspaces,
      source: patch.source !== undefined ? String(patch.source || '').slice(0, 40) : current.source,
    };
    if (patch.addWorkspace) {
      const added = normalizeCwd(patch.addWorkspace, path);
      if (added && !next.workspaces.includes(added)) next.workspaces = [...next.workspaces, added];
    }
    return updateSession(sessionId, { authority: next }, { expectedRevision });
  }

  function getCompaction(sessionId) {
    const session = getSession(sessionId);
    const checkpointIds = new Set((session.compaction?.checkpoints || []).flatMap((entry) => entry.compactedTurnIds || []));
    const checkpointedTurnCount = checkpointIds.size;
    return structuredClone({
      ...session.compaction,
      sessionId: session.id,
      revision: session.revision,
      checkpointedTurnCount,
      eligibleTurnCount: session.messages.filter((message) => message.role === 'user' || message.role === 'assistant').length - checkpointedTurnCount,
      boundaryExceeded: session.messages.length >= (readState().value.retention?.maxMessagesPerSession || 0),
    });
  }

  /**
   * Store a durable compaction checkpoint. This NEVER removes or reorders any
   * raw transcript data; it only records which turns were compacted and the
   * derived checkpoint. `compactedTurnIds` is required, must not overlap an
   * existing checkpoint, and must reference turns that still exist.
   */
  function addCompactionCheckpoint({
    sessionId,
    compactedTurnIds = [],
    checkpoint = {},
    note = '',
    modelId = '',
    id = '',
    createdAt = '',
    expectedRevision,
  } = {}) {
    const idList = (Array.isArray(compactedTurnIds) ? compactedTurnIds : [])
      .map((turnId) => requireId(turnId, 'compacted turn id'))
      .filter(Boolean);
    if (!idList.length) throw createSessionStoreError('compaction_empty', 'Compaction requires at least one compacted turn id.', 400);
    const checkpointId = requireId(id || `ckpt_${randomId()}`, 'checkpoint id');
    return mutate((store) => {
      const session = requireSession(store, sessionId);
      assertRevision(session, expectedRevision);
      const existing = session.compaction?.checkpoints || [];
      const allCompacted = new Set(existing.flatMap((entry) => entry.compactedTurnIds || []));
      const overlap = idList.filter((turnId) => allCompacted.has(turnId));
      if (overlap.length) {
        throw createSessionStoreError('compaction_overlap', 'Some turns are already compacted; a checkpoint must cover disjoint turns.', 409, { overlap: overlap.slice(0, 8) });
      }
      const messages = session.messages;
      const present = (Array.isArray(messages) ? messages : []).map((message) => message.turnId || message.id).filter(Boolean);
      for (const turnId of idList) {
        if (!present.includes(turnId)) {
          throw createSessionStoreError('compaction_turn_missing', 'A compacted turn id does not exist in the transcript.', 409, { turnId });
        }
      }
      const timestamp = createdAt || nowIso();
      const entry = {
        id: checkpointId,
        createdAt: timestamp,
        modelId: String(modelId || '').slice(0, 160),
        compactedTurnIds: idList,
        compactedTurnCount: idList.length,
        checkpoint: checkpoint && typeof checkpoint === 'object' ? checkpoint : { summary: '', facts: [], decisions: [], openThreads: [], turnGists: [] },
        note: String(note || '').slice(0, 200),
      };
      session.compaction.checkpoints = [...existing, entry].slice(-MAX_CHECKPOINTS_PER_SESSION);
      session.revision += 1;
      session.updatedAt = timestamp;
      return { session: structuredClone(session), checkpoint: structuredClone(entry) };
    }).result;
  }

  function exportSession(sessionId) {
    const { value } = readState();
    const session = getSession(sessionId);
    return {
      schema: 'penny.session.export.v1',
      exportedAt: nowIso(),
      memoryIncluded: false,
      archiveIncluded: false,
      retention: { ...value.retention },
      session,
      boundaries: {
        visibleTranscript: 'included',
        canonicalMemory: 'separate-use-memory-export',
        archive: 'separate-advisory-store',
        rawAttachments: 'never-retained',
      },
    };
  }

  return {
    readState,
    listSessions,
    getSession,
    createSession,
    forkSession,
    updateSession,
    deleteSession,
    restoreSession,
    purgeTranscript,
    importLegacySession,
    beginTurn,
    completeTurn,
    cancelTurn: (args = {}) => endTurn(args.sessionId, args.turnId, 'cancelled', args),
    failTurn: (args = {}) => endTurn(args.sessionId, args.turnId, 'failed', args),
    retryTurn,
    exportSession,
    getCompaction,
    addCompactionCheckpoint,
    getSessionAuthority,
    setSessionAuthority,
    getStatus: () => ({ ...lastStatus }),
    getRetention: () => ({ ...readState().value.retention }),
  };
}

module.exports = {
  DEFAULT_RETENTION,
  SESSION_JOURNAL_SCHEMA,
  SESSION_STORE_SCHEMA,
  COMPACTION_SCHEMA,
  MAX_CHECKPOINTS_PER_SESSION,
  createPennySessionStore,
  createSessionStoreError,
  normalizeMessage,
  normalizeCompaction,
  normalizeStore,
  validateStore,
};
