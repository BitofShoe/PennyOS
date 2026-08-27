'use strict';

// HTTP surface for parked run_shell approvals (shell tool v1).
//
// Why a route at all: a turn over ACP blocks inside the tool executor waiting
// for approval, so the approving client cannot answer through the same
// request that is parked. The turn stream emits an `approval.shell` event
// carrying the pending id; the client then POSTs the decision here. Ids are
// crypto-random and single-use, so possession of the id is the capability —
// the same security model the workspace-writes approve/deny routes use.

const SHELL_APPROVALS_PATH = '/api/penny/shell-approvals';

function createShellRoutes({
  shellApprovalBridge,
  sendJson,
  parseJsonBody,
  writeObservabilityReceipt = null,
  buildApprovalReceipt = null,
  productVersion = '',
  bootId = '',
} = {}) {
  if (!shellApprovalBridge || typeof shellApprovalBridge.resolvePending !== 'function') {
    throw new TypeError('createShellRoutes requires shellApprovalBridge');
  }
  const {
    resolvePending,
    listPending,
    listSessionGrants,
    clearSessionGrants,
    getPending,
  } = shellApprovalBridge;

  async function handleShellApprovalRoutes({ req, res, url }) {
    if (!url.pathname.startsWith(SHELL_APPROVALS_PATH)) return false;
    const protocolContext = req?.pennyProtocolContext || null;
    const clientId = req?.pennyClientAuth?.clientId || '';
    try {
      if (req.method === 'GET' && url.pathname === SHELL_APPROVALS_PATH) {
        const sessionId = String(url.searchParams.get('sessionId') || '');
        sendJson(res, 200, {
          ok: true,
          pending: sessionId ? listPending(sessionId) : listPending(),
          grants: sessionId ? listSessionGrants(sessionId) : [],
        });
        return true;
      }
      if (req.method === 'POST' && url.pathname === `${SHELL_APPROVALS_PATH}/resolve`) {
        const body = await parseJsonBody(req);
        const id = String(body?.id || '').trim();
        const record = getPending(id);
        if (!record) {
          sendJson(res, 404, { ok: false, error: 'Unknown or already-settled shell approval.' });
          return true;
        }
        const requestedSession = String(body?.sessionId || '').trim();
        if (requestedSession && record.sessionId && requestedSession !== record.sessionId) {
          sendJson(res, 403, { ok: false, error: 'Shell approval belongs to a different session.' });
          return true;
        }
        const decision = String(body?.decision || '').trim().toLowerCase();
        if (!['once', 'session', 'deny'].includes(decision)) {
          sendJson(res, 400, { ok: false, error: 'decision must be once, session, or deny.' });
          return true;
        }
        const resolved = resolvePending({ id, decision, prefix: body?.prefix || '' });
        if (!resolved) {
          // Lost a race against timeout/cancel; the turn already saw it settle.
          sendJson(res, 409, { ok: false, error: 'Shell approval already settled.' });
          return true;
        }
        sendJson(res, 200, { ok: true, resolved });
        if (writeObservabilityReceipt && buildApprovalReceipt) {
          writeObservabilityReceipt(buildApprovalReceipt({
            productVersion,
            protocolVersion: protocolContext?.protocolVersion,
            bootId,
            requestId: protocolContext?.requestId,
            turnId: protocolContext?.turnId,
            clientId,
            decision: decision === 'deny' ? 'denied' : 'granted',
            approvalRequestId: id,
          }));
        }
        return true;
      }
      if (req.method === 'POST' && url.pathname === `${SHELL_APPROVALS_PATH}/clear-grants`) {
        const body = await parseJsonBody(req);
        const sessionId = String(body?.sessionId || '').trim();
        if (!sessionId) {
          sendJson(res, 400, { ok: false, error: 'clear-grants requires sessionId.' });
          return true;
        }
        clearSessionGrants(sessionId);
        sendJson(res, 200, { ok: true, cleared: true });
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Unsupported shell approval route.' });
      return true;
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error).trim() });
      return true;
    }
  }

  return { handleShellApprovalRoutes, SHELL_APPROVALS_PATH };
}

module.exports = { createShellRoutes, SHELL_APPROVALS_PATH };
