const crypto = require('crypto');

const PENNY_CLIENT_PROTOCOL_VERSION = 'penny.client.v1';
const PENNY_CLIENT_SCHEMA_VERSION = 1;
const DEFAULT_PRODUCT_VERSION = '0.1.4';
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

const PUBLIC_ERROR_EXIT_CODES = Object.freeze({
  invalid_request: 2,
  incompatible_protocol: 3,
  runtime_unavailable: 3,
  approval_required: 4,
  provider_unavailable: 5,
  transport_interrupted: 6,
  policy_refusal: 7,
  degraded_result: 8,
});

const FORBIDDEN_LEGACY_CHAT_FIELDS = Object.freeze([
  'developer',
  'memoryPatch',
  'model',
  'provider',
  'system',
  'temperature',
  'tool_choice',
  'tools',
]);

function boundedId(value = '') {
  const id = String(value || '').trim();
  return SAFE_ID_PATTERN.test(id) ? id : '';
}

function randomId(prefix = 'req', randomUUID = crypto.randomUUID) {
  return `${prefix}_${String(randomUUID()).replace(/-/g, '')}`;
}

function createProtocolRequestContext(req = null, {
  randomUUID = crypto.randomUUID,
  requestId = '',
  turnId = '',
} = {}) {
  const requestedId = boundedId(
    requestId
      || req?.headers?.['x-penny-request-id']
      || req?.headers?.['X-Penny-Request-Id'],
  );
  const requestedTurnId = boundedId(
    turnId
      || req?.headers?.['x-penny-turn-id']
      || req?.headers?.['X-Penny-Turn-Id'],
  );
  return Object.freeze({
    protocolVersion: PENNY_CLIENT_PROTOCOL_VERSION,
    requestId: requestedId || randomId('req', randomUUID),
    turnId: requestedTurnId || randomId('turn', randomUUID),
  });
}

function getProtocolRequestContext(req = null, options = {}) {
  return req?.pennyProtocolContext || createProtocolRequestContext(req, options);
}

function applyProtocolResponseHeaders(res, context = {}) {
  if (!res || typeof res.setHeader !== 'function') return;
  const protocolVersion = String(context.protocolVersion || PENNY_CLIENT_PROTOCOL_VERSION);
  const requestId = boundedId(context.requestId);
  res.setHeader('X-Penny-Protocol-Version', protocolVersion);
  if (requestId) res.setHeader('X-Penny-Request-Id', requestId);
  const turnId = boundedId(context.turnId);
  if (turnId) res.setHeader('X-Penny-Turn-Id', turnId);
}

function withProtocolMetadata(payload = {}, context = {}, extra = {}) {
  const value = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  return {
    protocolVersion: String(context.protocolVersion || PENNY_CLIENT_PROTOCOL_VERSION),
    requestId: boundedId(context.requestId),
    ...(boundedId(context.turnId) ? { turnId: boundedId(context.turnId) } : {}),
    ...value,
    ...extra,
  };
}

function createPublicProtocolError({
  code = 'invalid_request',
  message = 'The Penny request was invalid.',
  statusCode = 400,
  retryable = false,
  details = null,
  context = {},
} = {}) {
  const normalizedCode = String(code || 'invalid_request').trim() || 'invalid_request';
  const exitCode = PUBLIC_ERROR_EXIT_CODES[normalizedCode]
    || (statusCode === 503 ? PUBLIC_ERROR_EXIT_CODES.runtime_unavailable : PUBLIC_ERROR_EXIT_CODES.invalid_request);
  return withProtocolMetadata({
    ok: false,
    error: {
      code: normalizedCode,
      message: String(message || 'The Penny request failed.'),
      retryable: retryable === true,
      exitCode,
      ...(details && typeof details === 'object' ? { details } : {}),
    },
  }, context);
}

function inspectLegacyChatInput(payload = {}) {
  const value = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const forbiddenFields = FORBIDDEN_LEGACY_CHAT_FIELDS.filter((field) => Object.prototype.hasOwnProperty.call(value, field));
  const messages = Array.isArray(value.messages) ? value.messages : [];
  const foreignRoles = messages
    .map((message, index) => ({ index, role: String(message?.role || '').trim().toLowerCase() }))
    .filter(({ role }) => role && role !== 'user' && role !== 'assistant');
  if (forbiddenFields.length || foreignRoles.length) {
    return {
      ok: false,
      code: 'untrusted_host_context_rejected',
      statusCode: 400,
      retryable: false,
      message: 'Foreign host instructions and provider controls are not accepted by Penny chat.',
      details: {
        forbiddenFields,
        foreignRoles,
        policy: 'Only explicit user messages and Penny-authored assistant history are accepted by this compatibility route.',
      },
    };
  }

  const latestUserIndex = messages.reduce(
    (found, message, index) => (message?.role === 'user' && String(message?.content || '').trim() ? index : found),
    -1,
  );
  return {
    ok: true,
    latestUserIndex,
    trustedUserInput: latestUserIndex >= 0 ? String(messages[latestUserIndex]?.content || '').trim() : '',
    assistantHistoryCount: messages.filter((message, index) => index < latestUserIndex && message?.role === 'assistant').length,
    userHistoryCount: messages.filter((message, index) => index < latestUserIndex && message?.role === 'user').length,
  };
}

function buildCapabilities({
  productVersion = DEFAULT_PRODUCT_VERSION,
  bootId = '',
  endpoint = '',
  limits = {},
  openAiCompatibilityEnabled = false,
} = {}) {
  return {
    ok: true,
    protocolVersion: PENNY_CLIENT_PROTOCOL_VERSION,
    schemaVersion: PENNY_CLIENT_SCHEMA_VERSION,
    product: {
      name: 'PennyOS',
      version: String(productVersion || DEFAULT_PRODUCT_VERSION),
    },
    runtime: {
      bootId: boundedId(bootId),
      endpoint: String(endpoint || ''),
      readinessAuthority: '/api/penny/status',
    },
    provenance: {
      accepted: ['trusted_user_input', 'penny_assistant_history', 'attachment'],
      quarantined: ['untrusted_host_context'],
      compatibilityRoutePolicy: 'reject-foreign-roles-and-controls',
      memoryExtractionAuthority: 'trusted_user_input-only',
    },
    features: {
      runtimeStatus: { state: 'available', route: '/api/penny/status' },
      legacyChat: { state: 'compatibility', route: '/api/penny/chat', deprecation: 'one documented migration window after session turn API becomes default' },
      sessions: {
        state: 'available',
        route: '/api/penny/sessions',
        revisionControl: true,
        idempotency: true,
        migrationSourceRetained: true,
        transcriptMemorySeparation: true,
      },
      turnCancel: { state: 'available', route: '/api/penny/turns/{turnId}/cancel' },
      runtimeHost: { state: 'available', route: '/api/penny/runtime/manifest' },
      runtimeLogs: { state: 'available', route: '/api/penny/runtime/logs' },
      clientCredentials: { state: 'available', route: '/api/penny/clients' },
      attachments: { state: 'available', image: true, textFile: true, rawRetention: false },
      memory: { state: 'available', canonicalAuthority: 'penny-explicit-memory', archiveIsAdvisory: true },
      web: { state: 'available', paidSearchRequired: false },
      workspaceWrites: { state: 'available', approvalRequired: true },
      voice: { state: 'available', ambientMicrophone: false },
      acp: { state: 'available' },
      mcp: { state: 'available', defaultProfile: 'read-only' },
      openAiCompatibility: {
        state: openAiCompatibilityEnabled === true ? 'available' : 'disabled',
        fidelity: 'reduced',
        defaultEnabled: false,
        route: '/v1/penny/capabilities',
        model: 'penny-agent',
      },
    },
    limits: {
      imageCount: Number(limits.imageCount || 4),
      imageBytesEach: Number(limits.imageBytesEach || 2 * 1024 * 1024),
      imageBatchBytes: Number(limits.imageBatchBytes || 5 * 1024 * 1024),
      textAttachmentBytes: Number(limits.textAttachmentBytes || 256 * 1024),
      requestBodyBytes: Number(limits.requestBodyBytes || 10 * 1024 * 1024),
    },
    scopes: [
      'status',
      'chat',
      'voice',
      'workspace-request',
      'workspace-approve',
      'memory-read',
      'memory-write',
      'settings',
      'admin',
    ],
    streamEvents: [
      'status',
      'tool',
      'message.delta',
      'thinking.delta',
      'stream.reset',
      'keepalive',
      'done',
      'error',
      'cancelled',
    ],
  };
}

function createProtocolEventWriter({ res, context = {}, sendEvent } = {}) {
  if (typeof sendEvent !== 'function') throw new TypeError('createProtocolEventWriter requires sendEvent');
  let terminalEvent = '';
  let eventIndex = 0;
  return {
    send(event = 'message', payload = {}) {
      const type = String(event || 'message');
      const isTerminal = ['done', 'error', 'cancelled'].includes(type);
      if (terminalEvent) return false;
      if (isTerminal) terminalEvent = type;
      eventIndex += 1;
      sendEvent(res, type, withProtocolMetadata(payload, context, {
        eventIndex,
        ...(isTerminal ? { terminalState: type === 'done' ? 'completed' : type } : {}),
      }));
      return true;
    },
    getState() {
      return { terminalEvent, eventIndex };
    },
  };
}

module.exports = {
  PENNY_CLIENT_PROTOCOL_VERSION,
  PENNY_CLIENT_SCHEMA_VERSION,
  PUBLIC_ERROR_EXIT_CODES,
  FORBIDDEN_LEGACY_CHAT_FIELDS,
  applyProtocolResponseHeaders,
  buildCapabilities,
  createProtocolEventWriter,
  createProtocolRequestContext,
  createPublicProtocolError,
  getProtocolRequestContext,
  inspectLegacyChatInput,
  withProtocolMetadata,
};
