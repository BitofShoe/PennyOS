const {
  createPublicProtocolError,
  getProtocolRequestContext,
  withProtocolMetadata,
} = require('./penny-client-protocol');

  function createPennySessionRoutes({ sessionStore, turnRegistry = null, sendJson, safeReadBody, compactTurns = null, contextWindowProvider = null, providerBase = '', providerApiKey = '', compactionBase = '', compactionMaxOutputTokens = null, onChatDeleted = null } = {}) {
  // What was said in a chat goes with the chat. True once it is gone.
  async function forgetChat(sessionId) {
    if (typeof onChatDeleted !== 'function') return false;
    try { await onChatDeleted(sessionId); return true; } catch { return false; }
  }

  if (!sessionStore || typeof sessionStore.getSession !== 'function') throw new TypeError('createPennySessionRoutes requires sessionStore');
  if (typeof sendJson !== 'function') throw new TypeError('createPennySessionRoutes requires sendJson');
  if (typeof safeReadBody !== 'function') throw new TypeError('createPennySessionRoutes requires safeReadBody');

  async function readJson(req) {
    const raw = await safeReadBody(req);
    return raw ? JSON.parse(raw) : {};
  }

  function expectedRevision(req, url, payload = {}) {
    const header = req?.headers?.['if-match'] || req?.headers?.['If-Match'];
    const raw = payload.expectedRevision ?? url.searchParams.get('revision') ?? header;
    if (raw === undefined || raw === null || raw === '') return undefined;
    const value = Number(String(raw).replace(/^W\//i, '').replace(/^"|"$/g, ''));
    return Number.isInteger(value) ? value : raw;
  }

  function requireExpectedRevision(req, url, payload = {}) {
    const value = expectedRevision(req, url, payload);
    if (!Number.isInteger(value) || value < 0) {
      const error = new Error('This session mutation requires an integer expectedRevision.');
      error.code = 'expected_revision_required';
      error.statusCode = 400;
      throw error;
    }
    return value;
  }

  function sendSuccess(req, res, statusCode, payload) {
    sendJson(res, statusCode, withProtocolMetadata({ ok: true, ...payload }, getProtocolRequestContext(req)));
  }

  function sendFailure(req, res, error) {
    const statusCode = Number.isInteger(Number(error?.statusCode)) ? Number(error.statusCode) : 500;
    sendJson(res, statusCode, createPublicProtocolError({
      code: String(error?.code || (statusCode >= 500 ? 'session_store_error' : 'invalid_request')),
      message: statusCode >= 500 ? 'Penny session history could not be completed.' : String(error?.message || 'Session request failed.'),
      statusCode,
      retryable: statusCode >= 500,
      details: error?.details && typeof error.details === 'object' ? error.details : {},
      context: getProtocolRequestContext(req),
    }));
  }

  async function handleSessionRoutes({ req, res, url } = {}) {
    const method = String(req?.method || 'GET').toUpperCase();
    const pathname = String(url?.pathname || '');
    const cancelMatch = pathname.match(/^\/api\/penny\/turns\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\/cancel$/);
    if (!pathname.startsWith('/api/penny/sessions') && !cancelMatch) return false;
    try {
      if (cancelMatch && method === 'POST') {
        if (!turnRegistry || typeof turnRegistry.cancel !== 'function') {
          const error = new Error('Turn cancellation registry is unavailable.');
          error.code = 'turn_cancel_unavailable';
          error.statusCode = 503;
          throw error;
        }
        const payload = await readJson(req);
        const cancellation = turnRegistry.cancel(cancelMatch[1], payload.reason || 'client-cancelled');
        sendSuccess(req, res, 200, { cancellation });
        return true;
      }
      if (pathname === '/api/penny/sessions' && method === 'GET') {
        const sessions = sessionStore.listSessions({
          includeDeleted: url.searchParams.get('includeDeleted') === '1',
          includeArchived: url.searchParams.get('includeArchived') === '1',
          limit: url.searchParams.get('limit') || 50,
        });
        sendSuccess(req, res, 200, { sessions, retention: sessionStore.getRetention(), storeStatus: sessionStore.getStatus() });
        return true;
      }
      if (pathname === '/api/penny/sessions' && method === 'POST') {
        const payload = await readJson(req);
        const session = sessionStore.createSession({ id: payload.sessionId || payload.id, title: payload.title, source: payload.source || 'api', cwd: payload.cwd });
        sendSuccess(req, res, 201, { session });
        return true;
      }
      if (pathname === '/api/penny/sessions/migrate-localstorage' && method === 'POST') {
        const payload = await readJson(req);
        const result = sessionStore.importLegacySession({
          sessionId: payload.sessionId,
          messages: payload.messages,
          title: payload.title,
          expectedRevision: expectedRevision(req, url, payload),
        });
        sendSuccess(req, res, 200, {
          ...result,
          migration: {
            schema: 'penny.localstorage-migration.v1',
            sourceKey: String(payload.sourceKey || 'penny:v3'),
            sourceRetained: true,
            reversible: true,
          },
        });
        return true;
      }

      const match = pathname.match(/^\/api\/penny\/sessions\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})(?:\/(.*))?$/);
      if (!match) return false;
      const sessionId = match[1];
      const tail = String(match[2] || '');

      if (!tail && method === 'GET') {
        sendSuccess(req, res, 200, {
          session: sessionStore.getSession(sessionId, { includeDeleted: url.searchParams.get('includeDeleted') === '1' }),
          running: turnRegistry?.list?.().find((turn) => turn.sessionId === sessionId)?.turnId || '',
        });
        return true;
      }
      if (!tail && method === 'PATCH') {
        const payload = await readJson(req);
        const session = sessionStore.updateSession(sessionId, payload, { expectedRevision: requireExpectedRevision(req, url, payload) });
        sendSuccess(req, res, 200, { session });
        return true;
      }
      if (!tail && method === 'DELETE') {
        const deleted = sessionStore.deleteSession(sessionId, { expectedRevision: requireExpectedRevision(req, url) });
        const archiveDeleted = await forgetChat(sessionId);
        sendSuccess(req, res, 200, { deleted, boundaries: { canonicalMemoryDeleted: false, archiveDeleted } });
        return true;
      }
      if (tail === 'authority' && method === 'PATCH') {
        const payload = await readJson(req);
        const next = sessionStore.setSessionAuthority(sessionId, {
          accessMode: payload.accessMode,
          approvalMode: payload.approvalMode,
          reasoningVisibility: payload.reasoningVisibility,
          cwd: payload.cwd,
          addWorkspace: payload.addWorkspace,
          workspaces: payload.workspaces,
          source: payload.source || 'penny-cli',
        }, { expectedRevision: requireExpectedRevision(req, url, payload) });
        sendSuccess(req, res, 200, { session: next, authority: next.authority });
        return true;
      }
      if (tail === 'restore' && method === 'POST') {
        const payload = await readJson(req);
        const session = sessionStore.restoreSession(sessionId, { expectedRevision: requireExpectedRevision(req, url, payload) });
        sendSuccess(req, res, 200, { session });
        return true;
      }
      if (tail === 'purge' && method === 'POST') {
        const payload = await readJson(req);
        const result = sessionStore.purgeTranscript(sessionId, { expectedRevision: requireExpectedRevision(req, url, payload) });
        await forgetChat(sessionId);
        sendSuccess(req, res, 200, result);
        return true;
      }
      if (tail === 'export' && method === 'GET') {
        sendSuccess(req, res, 200, { export: sessionStore.exportSession(sessionId) });
        return true;
      }
      if (tail === 'fork' && method === 'POST') {
        const payload = await readJson(req);
        const session = sessionStore.forkSession({
          sessionId,
          turnId: payload.turnId,
          title: payload.title,
          expectedRevision: requireExpectedRevision(req, url, payload),
        });
        sendSuccess(req, res, 201, { session });
        return true;
      }
      if (tail === 'turns' && method === 'POST') {
        const payload = await readJson(req);
        const result = sessionStore.beginTurn({
          sessionId,
          turnId: payload.turnId,
          idempotencyKey: payload.idempotencyKey,
          expectedRevision: requireExpectedRevision(req, url, payload),
          userMessage: payload.userMessage,
          retryOf: payload.retryOf,
        });
        sendSuccess(req, res, result.duplicate ? 200 : 201, result);
        return true;
      }

      if (tail === 'compaction' && method === 'GET') {
        sendSuccess(req, res, 200, { compaction: sessionStore.getCompaction(sessionId) });
        return true;
      }
      if (tail === 'compact' && method === 'POST') {
        if (typeof compactTurns !== 'function' || !contextWindowProvider || typeof contextWindowProvider.resolve !== 'function') {
          const error = new Error('Model-driven compaction is not available on this runtime path.');
          error.code = 'compaction_unavailable';
          error.statusCode = 503;
          throw error;
        }
        const payload = await readJson(req);
        const expected = requireExpectedRevision(req, url, payload);
        const observationKey = String(req?.pennyProtocolContext?.turnId || req?.pennyProtocolContext?.requestId || 'manual-compaction');
        const windowInfo = await contextWindowProvider.resolve({ observationKey });
        if (!windowInfo || windowInfo.ok === false || !Number.isFinite(windowInfo.windowTokens)) {
          const error = new Error(windowInfo?.message || 'The active model context window could not be proven.');
          error.code = 'context_window_unknown';
          error.statusCode = 503;
          error.details = {
            source: windowInfo?.source || 'unknown',
            reason: windowInfo?.reason || 'unknown',
            modelId: windowInfo?.modelId || '',
          };
          throw error;
        }
        const session = sessionStore.getSession(sessionId);
        const checkpointedIds = new Set((session.compaction?.checkpoints || []).flatMap((entry) => entry.compactedTurnIds || []));
        const { selectTurnsToCompact, groupTurnsForCompaction } = require('./penny-compaction');
        const compactable = selectTurnsToCompact({
          turns: groupTurnsForCompaction(session.messages),
          checkpointedTurnIds: checkpointedIds,
          reserveTurns: Number(payload.reserveTurns) > 0 ? Number(payload.reserveTurns) : 4,
        });
        if (!compactable.length) {
          sendSuccess(req, res, 200, {
            compaction: { state: 'nothing-to-compact', compactedTurnCount: 0 },
            reason: 'no older turns remain outside a checkpoint',
            receipt: { schema: 'penny.compaction.receipt.v1', trigger: payload.trigger || 'manual', modelId: windowInfo.modelId },
          });
          return true;
        }
        const base = providerBase || payload.base || compactionBase || process.env.PENNY_LMSTUDIO_BASE || 'http://127.0.0.1:18080/v1';
        const abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const cancel = () => { try { abort?.abort('client-disconnected'); } catch {} };
        req?.once?.('aborted', cancel);
        res?.once?.('close', cancel);
        let compacted;
        try {
          compacted = await compactTurns({
            base,
            turns: compactable,
            modelId: windowInfo.modelId || payload.modelId || '',
            apiKey: providerApiKey,
            windowTokens: windowInfo.windowTokens,
            systemHint: payload.systemHint || '',
            maxOutputTokens: compactionMaxOutputTokens,
            timeoutMs: payload.timeoutMs,
            signal: abort?.signal,
          });
        } finally {
          req?.removeListener?.('aborted', cancel);
          res?.removeListener?.('close', cancel);
        }
        const storeResult = sessionStore.addCompactionCheckpoint({
          sessionId,
          compactedTurnIds: compacted.compactedTurnIds,
          checkpoint: compacted.checkpoint,
          note: String(payload.note || payload.trigger || 'manual').slice(0, 200),
          modelId: windowInfo.modelId || compacted.modelId || '',
          expectedRevision: expected,
        });
        sendSuccess(req, res, 201, {
          compaction: storeResult.checkpoint,
          checkpointCount: storeResult.session.compaction.checkpoints.length,
          receipt: {
            schema: 'penny.compaction.receipt.v1',
            trigger: payload.trigger || 'manual',
            compactedTurnCount: compacted.compactedTurnCount,
            modelId: windowInfo.modelId,
            windowTokens: windowInfo.windowTokens,
            source: windowInfo.source,
          },
          model: { windowTokens: windowInfo.windowTokens, modelId: windowInfo.modelId, source: windowInfo.source },
        });
        return true;
      }

      const turnMatch = tail.match(/^turns\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\/(complete|cancel|fail|retry)$/);
      if (turnMatch && method === 'POST') {
        const [, turnId, action] = turnMatch;
        const payload = await readJson(req);
        let result;
        if (action === 'complete') {
          result = sessionStore.completeTurn({ sessionId, turnId, assistantMessage: payload.assistantMessage, expectedRevision: requireExpectedRevision(req, url, payload) });
        } else if (action === 'cancel') {
          result = sessionStore.cancelTurn({ sessionId, turnId, expectedRevision: requireExpectedRevision(req, url, payload) });
        } else if (action === 'fail') {
          result = sessionStore.failTurn({ sessionId, turnId, expectedRevision: requireExpectedRevision(req, url, payload) });
        } else {
          result = sessionStore.retryTurn({
            sessionId,
            turnId,
            newTurnId: payload.turnId,
            idempotencyKey: payload.idempotencyKey,
            expectedRevision: requireExpectedRevision(req, url, payload),
          });
        }
        sendSuccess(req, res, result.duplicate ? 200 : 201, result);
        return true;
      }
      return false;
    } catch (error) {
      sendFailure(req, res, error);
      return true;
    }
  }

  return { handleSessionRoutes };
}

module.exports = { createPennySessionRoutes };
