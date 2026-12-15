const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { URL } = require('url');

const { createPennyApiSecurity } = require('./penny-api-security');
const { createProtocolRequestContext, applyProtocolResponseHeaders } = require('./penny-client-protocol');
const { createProviderError } = require('./penny-provider-errors');
const { createPennyRouteHandlers } = require('./penny-route-handlers');
const { createPennySessionRoutes } = require('./penny-session-routes');
const { createPennySessionStore } = require('./penny-session-store');
const { createPennyTurnRegistry } = require('./penny-turn-registry');
const { createPennyOpenAiFacade } = require('./penny-openai-facade');
const { buildLastRouteInfo } = require('./penny-runtime-artifacts');
const {
  beginEventStream,
  postJsonLongRunning,
  postJsonSse,
  safeReadBody,
  sendEventStream,
  sendJson,
  startEventStreamKeepAlive,
} = require('./penny-server-http');

function createDisposablePennyProtocolServer({ accessToken = 'fixture-token', openAiFacade = false } = {}) {
  const sessionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-client-conformance-'));
  const sessionStore = createPennySessionStore({ fs, path, filePath: path.join(sessionRoot, 'sessions.json') });
  const turnRegistry = createPennyTurnRegistry();
  const memoryStore = new Map();
  const archiveReceipts = [];
  const facadeReceipts = [];
  const sessionState = { turns: 0, lastMood: 'calm', memory: [] };
  const runtimeContext = {
    memories: [],
    retrieval: null,
    archiveContext: null,
    researchLedger: null,
    promptComposition: null,
    promptTruth: null,
    latencyBudget: { latencyClass: 'casual-companion' },
    semanticMemory: { ready: false, mode: 'disabled' },
  };

  const { handleSessionRoutes } = createPennySessionRoutes({ sessionStore, turnRegistry, sendJson, safeReadBody });
  const handlers = createPennyRouteHandlers({
    sendJson,
    safeReadBody,
    getStoredMemory(sessionId = 'default') {
      return { memory: memoryStore.get(sessionId) || { sessionId, brainMode: 'local', memories: [] }, status: { ok: true } };
    },
    saveStoredMemory(sessionId = 'default', memory = {}) {
      memoryStore.set(sessionId, memory);
      return memory;
    },
    mergeMemoryItems(items = []) { return items; },
    mergeMemoryState(base = {}, patch = {}) { return { ...base, ...patch }; },
    buildChatMemoryState(sessionId = 'default', clientMemory = {}) {
      return {
        memory: { sessionId, brainMode: clientMemory.brainMode || 'local', memories: [] },
        patch: { provenance: [], reviewCandidates: [] },
      };
    },
    sanitizeChatMessages(messages = []) {
      return (Array.isArray(messages) ? messages : [])
        .filter((message) => ['user', 'assistant'].includes(message?.role) && String(message?.content || '').trim())
        .map((message) => ({ role: message.role, content: String(message.content).trim() }));
    },
    sanitizeImageDataUrl() { return null; },
    sanitizeImageAttachments() { return []; },
    sanitizeFileAttachment() { return null; },
    appendAttachmentContext(text = '') { return String(text); },
    async buildRuntimeMemoryContext() { return runtimeContext; },
    selectLocalLane() { return { localLane: 'chat', reason: 'fixture-chat', needsTools: false, directIntent: null }; },
    async runLmStudioLocalSmart() {
      return { text: 'Fixture reply [mood:calm]', toolsUsed: [], toolRecords: [], localLane: 'chat', resolvedModel: 'fixture-model', executionPath: 'mock-provider' };
    },
    async streamLmStudioLocalSmart({ userText, onEvent, abortSignal }) {
      onEvent?.({ type: 'status', stage: 'provider.connected', label: 'fixture provider' });
      if (String(userText || '').includes('[provider-failure]')) {
        throw createProviderError({
          code: 'provider_timeout',
          provider: 'mock-provider',
          operation: 'chat-stream',
        });
      }
      if (String(userText || '').includes('[stream-reset]')) {
        onEvent?.({ type: 'stream.reset', reason: 'fixture-transport-retry' });
      }
      if (String(userText || '').includes('[wait-for-cancel]')) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 500);
          const onAbort = () => {
            clearTimeout(timer);
            const error = new Error('Fixture turn aborted');
            error.name = 'AbortError';
            reject(error);
          };
          if (abortSignal?.aborted) onAbort();
          else abortSignal?.addEventListener?.('abort', onAbort, { once: true });
        });
      }
      onEvent?.({ type: 'message.delta', content: 'Fixture', text: 'Fixture' });
      onEvent?.({ type: 'message.delta', content: ' reply', text: 'Fixture reply' });
      return { text: 'Fixture reply [mood:calm]', toolsUsed: [], toolRecords: [], localLane: 'chat', resolvedModel: 'fixture-model', executionPath: 'mock-provider' };
    },
    scheduleResearchLedgerUpdate() { return { status: 'skipped', reason: 'fixture' }; },
    scheduleArchiveConsolidation(receipt) { archiveReceipts.push(receipt); },
    buildLastRouteInfo,
    retagAssistantReply(text = '') { return String(text); },
    pickMood() { return 'calm'; },
    stripReplyMoodTags(text = '') { return String(text).replace(/\s*\[mood:[^\]]+\]\s*$/i, '').trim(); },
    beginEventStream,
    sendEventStream,
    startEventStreamKeepAlive,
    getLmStudioConnectionStatus: async () => ({ reachable: true, resolvedModel: 'fixture-model' }),
    contextWindowProvider: {
      async resolve() {
        return {
          ok: true,
          windowTokens: 8192,
          modelId: 'fixture-model',
          source: 'disposable-mock-provider',
        };
      },
    },
    getSemanticMemoryStatus: async () => ({ ready: false, mode: 'disabled' }),
    getStaticEmbeddingStatus: () => null,
    listPendingWorkspaceWrites: () => ({ pending: [], count: 0, directWritesEnabled: false }),
    approvePendingWorkspaceWrite: () => { throw new Error('Fixture has no staged workspace writes.'); },
    denyPendingWorkspaceWrite: () => { throw new Error('Fixture has no staged workspace writes.'); },
    handleSessionRoutes,
    sessionStore,
    turnRegistry,
    sessionState,
    constants: {
      PRODUCT_VERSION: '0.1.4-fixture',
      RUNTIME_BOOT_ID: 'boot_fixture_server',
      LOCAL_LLM_BACKEND: 'mock-provider',
      LOCAL_RUNTIME_LABEL: 'Fixture Provider',
      MEMORY_FILE: 'fixture-memory',
      MEMORY_ARCHIVE_FILE: 'fixture-archive',
      MEMORY_EMBEDDINGS_FILE: 'fixture-embeddings',
      WEB_SEARCH_ENABLED: false,
      PENNY_OPENAI_FACADE_ENABLED: openAiFacade === true,
    },
  });

  const security = createPennyApiSecurity({
    env: {},
    sendJson,
    accessToken,
  });

  const facade = createPennyOpenAiFacade({
    enabled: openAiFacade,
    authenticateRequest: (req, scope) => security.authenticateRequestToken(req, scope),
    sessionStore,
    safeReadBody,
    sendJson,
    postJsonLongRunning,
    postJsonSse,
    internalAccessToken: accessToken,
    resolveEndpoint: () => {
      const address = server.address();
      return `http://127.0.0.1:${address.port}`;
    },
    logReceipt: (value) => facadeReceipts.push(value),
  });

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request URL.' });
      return;
    }
    req.pennyProtocolContext = createProtocolRequestContext(req);
    applyProtocolResponseHeaders(res, req.pennyProtocolContext);
    if (await facade.handleRoute({ req, res, url })) return;
    if (security.handleApiSecurity({ req, res, url })) return;
    if (await handlers.handleApiRoute({ req, res, url })) return;
    sendJson(res, 404, { ok: false, error: 'Not found.' });
  });

  async function start() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    return {
      endpoint: `http://127.0.0.1:${address.port}`,
      accessToken,
    };
  }

  async function close() {
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
    fs.rmSync(sessionRoot, { recursive: true, force: true });
  }

  return {
    server,
    start,
    close,
    getReceipts() {
      return {
        archiveReceipts: [...archiveReceipts],
        memorySessions: [...memoryStore.keys()],
        assistantMessages: sessionState.memory.filter((message) => message.role === 'assistant').length,
        visibleSessions: sessionStore.listSessions().map(({ id, revision, messageCount }) => ({ id, revision, messageCount })),
        facadeReceipts: [...facadeReceipts],
      };
    },
  };
}

module.exports = {
  createDisposablePennyProtocolServer,
};
