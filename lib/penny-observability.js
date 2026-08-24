const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function safeId(value = '') {
  const normalized = String(value || '').trim();
  return SAFE_ID.test(normalized) ? normalized : '';
}

function safeLabel(value = '', fallback = 'unknown') {
  const normalized = String(value || '').replace(/[^A-Za-z0-9._:/-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 96);
  return normalized || fallback;
}

function safeDuration(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : null;
}

function toolReceipts(tools = []) {
  return (Array.isArray(tools) ? tools : []).slice(0, 24).map((tool) => ({
    name: safeLabel(typeof tool === 'string' ? tool : (tool?.name || tool?.tool || tool?.label)),
    status: safeLabel(typeof tool === 'object' ? (tool?.status || tool?.state || 'used') : 'used'),
  }));
}

function buildTurnReceipt({
  productVersion = '',
  protocolVersion = '',
  bootId = '',
  requestId = '',
  turnId = '',
  sessionId = '',
  clientId = '',
  adapter = 'penny-client-v1',
  fidelity = 'canonical',
  lane = '',
  provider = '',
  model = '',
  executionPath = '',
  tools = [],
  performance = null,
  terminalState = 'completed',
  publicCode = '',
  replayed = false,
  retry = false,
  idempotency = false,
  approval = null,
  recordedAt = new Date().toISOString(),
} = {}) {
  const perf = performance && typeof performance === 'object' ? performance : {};
  const receipt = {
    schema: 'penny.turn-observability.v1',
    recordedAt: String(recordedAt),
    productVersion: safeLabel(productVersion),
    protocolVersion: safeLabel(protocolVersion),
    bootId: safeId(bootId),
    requestId: safeId(requestId),
    turnId: safeId(turnId),
    sessionId: safeId(sessionId),
    clientId: safeId(clientId),
    adapter: safeLabel(adapter),
    fidelity: safeLabel(fidelity),
    lane: safeLabel(lane),
    provider: safeLabel(provider),
    model: safeLabel(model),
    executionPath: safeLabel(executionPath),
    tools: toolReceipts(tools),
    timingMs: {
      firstToken: safeDuration(perf?.firstToken?.durationMs),
      total: safeDuration(perf?.request?.durationMs),
    },
    terminalState: safeLabel(terminalState),
    publicCode: publicCode ? safeLabel(publicCode) : '',
    replayed: replayed === true,
    retry: retry === true,
    idempotency: idempotency === true,
    approval: approval && typeof approval === 'object' ? {
      type: safeLabel(approval.type),
      decision: safeLabel(approval.decision),
      requestId: safeId(approval.requestId),
    } : null,
    privacy: {
      contentIncluded: false,
      pathsIncluded: false,
      secretsIncluded: false,
    },
  };
  return receipt;
}

function buildApprovalReceipt({
  productVersion = '',
  protocolVersion = '',
  bootId = '',
  requestId = '',
  turnId = '',
  clientId = '',
  approvalType = 'workspace-write',
  decision = 'requested',
  approvalRequestId = '',
  publicCode = '',
} = {}) {
  return buildTurnReceipt({
    productVersion,
    protocolVersion,
    bootId,
    requestId,
    turnId,
    clientId,
    adapter: 'penny-client-v1',
    fidelity: 'canonical',
    lane: 'approval',
    provider: 'none',
    model: 'none',
    executionPath: 'workspace-write-approval',
    terminalState: decision === 'requested' ? 'approval-requested' : `approval-${decision}`,
    publicCode,
    approval: { type: approvalType, decision, requestId: approvalRequestId },
  });
}

module.exports = {
  buildApprovalReceipt,
  buildTurnReceipt,
  safeDuration,
  safeId,
  safeLabel,
  toolReceipts,
};
