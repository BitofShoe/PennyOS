const { randomUUID } = require('node:crypto');

/**
 * @typedef {Object} ChatResponseMeta
 * @property {string} mood
 * @property {number} turns
 * @property {string} backend
 * @property {boolean} durableMemory
 * @property {'local' | 'shadow'} requestedMode
 * @property {boolean} usedFallback
 * @property {boolean} shadowEnabled
 * @property {string} [localLane]
 * @property {string} [requestedModel]
 * @property {string} [resolvedModel]
 * @property {string} [executionPath]
 * @property {boolean} [laneFallback]
 * @property {boolean} [semanticMemoryReady]
 * @property {string} [semanticMemoryMode]
 * @property {boolean} [researchLedgerRendered] Canonical field; true only when research-ledger context actually rendered into prompt context.
 * @property {boolean} [researchLedgerPromptInjected] Compatibility alias; true only when research-ledger context actually rendered into prompt context.
 * @property {Object|null} [researchLedgerUpdate]
 * @property {Object|null} [promptTruth]
 * @property {Array<Object>} [toolsUsed]
 * @property {Object|null} [toolOutcome]
 * @property {Object|null} [repair]
 * @property {Object|null} [responseLimit]
 * @property {Object} [artifact]
 * @property {Object} [performance]
 * @property {Object} [readiness]
 * @property {Object} [reasoningContract]
 * @property {string} [shadowError]
 */

const {
  normalizePerformance,
  normalizeReadiness,
  normalizeToolOutcome,
  buildRuntimeReadiness,
  buildRuntimeStatusPerformance,
} = require('./penny-runtime-artifacts');
const {
  deriveResearchLedgerRendered,
  preferRenderedCompatibilityBoolean,
  projectAuditRetrievalFromPromptTruth,
} = require('./penny-prompttruth');
const {
  buildExplicitMemoryExport,
} = require('./penny-memory-export');
const {
  createProviderError,
  isProviderError,
  toPublicProviderError,
} = require('./penny-provider-errors');
const {
  createStreamEventForwarder,
} = require('./penny-stream-state');
const {
  buildCapabilities,
  createProtocolEventWriter,
  createPublicProtocolError,
  getProtocolRequestContext,
  inspectLegacyChatInput,
  withProtocolMetadata,
} = require('./penny-client-protocol');
const {
  createTurnCancellationScope,
} = require('./penny-turn-cancellation');
const {
  buildApprovalReceipt,
  buildTurnReceipt,
} = require('./penny-observability');
const {
  renderSessionCheckpointsForPrompt,
  hydrateDurableSessionMessages,
} = require('./penny-compaction');

function createRouteHttpError(statusCode = 500, message = 'Penny route failed.') {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isoNow(ms = Date.now()) {
  return new Date(ms).toISOString();
}

function createPerformanceTracker(latencyClass = 'casual-companion') {
  const startedAt = isoNow();
  return {
    latencyClass,
    request: {
      startedAt,
      available: true,
      source: 'chat-route',
      note: 'Penny chat route accepted the request.',
    },
    promptAssembly: {},
    archiveRetrieval: {},
    semanticRender: {
      attempted: false,
      used: false,
    },
    modelResolution: {},
    semanticProbe: {},
    firstToken: {
      available: false,
    },
    modelRoundTrip: {},
  };
}

function recordPerformanceStage(tracker = {}, key = 'request', patch = {}) {
  tracker[key] = {
    ...(tracker[key] && typeof tracker[key] === 'object' ? tracker[key] : {}),
    ...(patch && typeof patch === 'object' ? patch : {}),
  };
  return tracker;
}

function recordMeasuredStage(tracker = {}, key = 'request', startedMs = Date.now(), patch = {}) {
  const finishedMs = Date.now();
  return recordPerformanceStage(tracker, key, {
    startedAt: isoNow(startedMs),
    finishedAt: isoNow(finishedMs),
    durationMs: Math.max(0, finishedMs - startedMs),
    available: true,
    ...(patch && typeof patch === 'object' ? patch : {}),
  });
}

function finalizePerformanceTracker(tracker = {}) {
  const request = tracker.request && typeof tracker.request === 'object' ? tracker.request : {};
  if (!request.finishedAt) {
    recordMeasuredStage(tracker, 'request', Date.parse(request.startedAt || isoNow()) || Date.now(), {
      source: request.source || 'chat-route',
      note: request.note || 'Penny chat route completed.',
    });
  }
  return normalizePerformance(tracker);
}

function mergePerformanceTracker(tracker = {}, extra = null) {
  if (!extra || typeof extra !== 'object') return tracker;
  if (extra.latencyClass) tracker.latencyClass = extra.latencyClass;
  for (const key of ['request', 'promptAssembly', 'archiveRetrieval', 'semanticRender', 'modelResolution', 'semanticProbe', 'firstToken', 'modelRoundTrip']) {
    if (!extra[key] || typeof extra[key] !== 'object') continue;
    tracker[key] = {
      ...(tracker[key] && typeof tracker[key] === 'object' ? tracker[key] : {}),
      ...extra[key],
    };
  }
  return tracker;
}

function bindClientDisconnectAbort(req, res, controller) {
  // A phone goes to sleep in a pocket. She finishes anyway, and the page asks for the answer later.
  if (req?.pennyPhone || !controller || typeof controller.abort !== 'function') {
    return {
      isClosed: () => false,
      cleanup: () => {},
    };
  }

  let clientClosed = false;
  const markClosed = () => {
    clientClosed = true;
    try {
      controller.abort();
    } catch {}
  };

  req?.on?.('aborted', markClosed);
  req?.on?.('close', markClosed);
  res?.on?.('close', markClosed);

  return {
    isClosed: () => clientClosed,
    cleanup: () => {
      req?.removeListener?.('aborted', markClosed);
      req?.removeListener?.('close', markClosed);
      res?.removeListener?.('close', markClosed);
    },
  };
}

function buildTurnReadiness({
  requestedMode = 'local',
  selectedLane = 'chat',
  resolvedModel = '',
  semanticMemoryReady = false,
  semanticMemoryMode = 'disabled',
  usedFallback = false,
  laneFallback = false,
  modelUsed = true,
} = {}) {
  const normalizedModelUsage = modelUsed === false ? 'not-used' : 'used';
  const hasResolvedModel = !!String(resolvedModel || '').trim();
  if (requestedMode === 'shadow') {
    return normalizeReadiness({
      chatModelReady: true,
      toolModelReady: true,
      embeddingReady: semanticMemoryReady === true,
      fallbackActive: usedFallback === true,
      availability: {
        providerReachable: true,
        chatReady: true,
        toolReady: true,
        embeddingReady: semanticMemoryReady === true,
        requiredReady: true,
      },
      compatibilityFallback: {
        active: false,
        chat: false,
        tool: false,
        reasons: [],
      },
      semanticDegradation: {
        active: semanticMemoryReady !== true,
        mode: semanticMemoryMode,
        required: false,
        reason: semanticMemoryReady === true ? '' : 'semantic-memory-not-ready',
      },
      degradation: {
        active: usedFallback === true || semanticMemoryReady !== true,
        reasons: [
          ...(usedFallback === true ? ['shadow-route-fallback'] : []),
          ...(semanticMemoryReady !== true ? ['semantic-degradation'] : []),
        ],
      },
      modelUsage: 'used',
      warmState: usedFallback === true ? 'degraded' : 'warm',
      checkedAt: isoNow(),
      cacheAgeMs: 0,
      cacheExpiresAt: '',
      cacheHit: false,
    });
  }
  if (modelUsed === false) {
    return normalizeReadiness({
      chatModelReady: true,
      toolModelReady: true,
      embeddingReady: semanticMemoryReady === true,
      fallbackActive: usedFallback === true,
      availability: {
        providerReachable: true,
        chatReady: true,
        toolReady: true,
        embeddingReady: semanticMemoryReady === true,
        requiredReady: true,
      },
      compatibilityFallback: {
        active: false,
        chat: false,
        tool: false,
        reasons: [],
      },
      semanticDegradation: {
        active: semanticMemoryReady !== true,
        mode: semanticMemoryMode,
        required: false,
        reason: semanticMemoryReady === true ? '' : 'semantic-memory-not-ready',
      },
      degradation: {
        active: usedFallback === true || semanticMemoryReady !== true,
        reasons: [
          ...(usedFallback === true ? ['route-fallback'] : []),
          ...(semanticMemoryReady !== true ? ['semantic-degradation'] : []),
        ],
      },
      modelUsage: normalizedModelUsage,
      warmState: usedFallback === true ? 'degraded' : 'warm',
      checkedAt: isoNow(),
      cacheAgeMs: 0,
      cacheExpiresAt: '',
      cacheHit: false,
    });
  }
  const chatModelReady = selectedLane === 'tool' ? true : hasResolvedModel;
  const toolModelReady = selectedLane === 'chat' ? true : hasResolvedModel;
  const compatibilityFallbackActive = laneFallback === true;
  const semanticDegradationActive = semanticMemoryReady !== true;
  const fallbackActive = usedFallback === true || compatibilityFallbackActive || semanticDegradationActive;
  const warmState = hasResolvedModel && !fallbackActive ? 'warm' : 'degraded';
  return normalizeReadiness({
    chatModelReady,
    toolModelReady,
    embeddingReady: semanticMemoryReady === true,
    fallbackActive,
    availability: {
      providerReachable: hasResolvedModel,
      chatReady: chatModelReady,
      toolReady: toolModelReady,
      embeddingReady: semanticMemoryReady === true,
      requiredReady: hasResolvedModel,
    },
    compatibilityFallback: {
      active: compatibilityFallbackActive,
      chat: compatibilityFallbackActive && selectedLane === 'chat',
      tool: compatibilityFallbackActive && selectedLane === 'tool',
      reasons: compatibilityFallbackActive ? ['lane-model-fallback'] : [],
    },
    semanticDegradation: {
      active: semanticDegradationActive,
      mode: semanticMemoryMode,
      required: false,
      reason: semanticDegradationActive ? 'semantic-memory-not-ready' : '',
    },
    degradation: {
      active: fallbackActive || !hasResolvedModel,
      reasons: [
        ...(!hasResolvedModel ? ['model-unavailable'] : []),
        ...(usedFallback === true ? ['route-fallback'] : []),
        ...(compatibilityFallbackActive ? ['compatibility-fallback'] : []),
        ...(semanticDegradationActive ? ['semantic-degradation'] : []),
      ],
    },
    modelUsage: normalizedModelUsage,
    warmState,
    checkedAt: isoNow(),
    cacheAgeMs: 0,
    cacheExpiresAt: '',
    cacheHit: false,
  });
}

function createPennyRouteHandlers(deps = {}) {
  const {
    sendJson,
    safeReadBody,
    buildCombinedMemoryInspector,
    getStoredMemory,
    saveStoredMemory,
    mergeMemoryItems,
    mergeMemoryState,
    reviewPromotion,
    purgeArchiveMemory,
    purgeResearchLedger,
    buildChatMemoryState,
    sanitizeChatMessages,
    sanitizeImageDataUrl,
    sanitizeImageAttachments = null,
    sanitizeFileAttachment,
    appendAttachmentContext,
    buildRuntimeMemoryContext,
    scheduleResearchLedgerUpdate,
    selectLocalLane,
    setActiveSessionAuthority = null,
    getActiveSessionAuthority = null,
    runLmStudioLocalSmart,
    streamLmStudioLocalSmart,
    streamImageTurns = false,
    buildPennyReply,
    scheduleArchiveConsolidation,
    buildLastRouteInfo,
    runOpenClawShadow,
    retagAssistantReply,
    pickMood,
    stripReplyMoodTags,
    beginEventStream,
    sendEventStream,
    startEventStreamKeepAlive,
    describeLocalBrainFailure,
    getLmStudioConnectionStatus,
    getSemanticMemoryStatus,
    getStaticEmbeddingStatus = null,
    setRuntimePreferredChatModel,
    getRuntimePreferredChatModel,
    setRuntimePreferredToolModel = null,
    getRuntimePreferredToolModel = null,
    setRuntimePreferredEmbedModel = null,
    getRuntimePreferredEmbedModel = null,
    setRuntimeModelFallbackDisabled = null,
    getRuntimeModelFallbackDisabled = null,
    getProviderStatus = null,
    connectOpenAiProvider = null,
    connectLocalProvider = null,
    resetLocalProvider = null,
    getWebSettings = null,
    saveWebSettings = null,
    listPendingWorkspaceWrites = null,
    readWorkspaceDownload = null,
    approvePendingWorkspaceWrite = null,
    denyPendingWorkspaceWrite = null,
    shellApprovalBridge = null,
    handleShellApprovalRoutes = null,
    runSidecarWorkflow = null,
    runtimeVoice = null,
    handleRuntimeRoutes = null,
    handleIntegrationRoutes = null,
    handleClientRoutes = null,
    handleHearingRoutes = null,
    handleShelfRoutes = null,
    handleConnectionRoutes = null,
    handleBrowserRoutes = null,
    handleFileHistoryRoutes = null,
    handleJobRoutes = null,
    handleSessionRoutes = null,
    logObservabilityReceipt = null,
    sessionStore = null,
    turnRegistry = null,
    sessionState,
    constants,
    maybeJitCompactForChat = null,
    contextWindowProvider = null,
    getCheckpointedHistory = null,
  } = deps;

  function readImageAttachments(payload = {}) {
    const rawImages = Array.isArray(payload?.images)
      ? payload.images
      : (payload?.image ? [payload.image] : []);
    if (typeof sanitizeImageAttachments === 'function') return sanitizeImageAttachments(rawImages);
    if (rawImages.length > 4) {
      throw createRouteHttpError(413, 'Too many images. Keep each turn to 4 images or fewer.');
    }
    return rawImages.map(sanitizeImageDataUrl).filter(Boolean);
  }

  const {
    OPENCLAW_ENABLED,
    OPENCLAW_TIMEOUT_MS,
    PENNY_LMSTUDIO_EMBED_MODEL,
    LMSTUDIO_BASE,
    LMSTUDIO_EMBED_BASE,
    LMSTUDIO_NATIVE_BASE,
    LMSTUDIO_MODEL,
    LOCAL_LLM_TRANSPORT,
    LOCAL_LLM_BACKEND,
    LOCAL_RUNTIME_LABEL,
    LOCAL_ENDPOINT_BASE,
    RESPONSES_THEN_CHAT_FALLBACK,
    LMSTUDIO_MAX_OUTPUT_TOKENS,
    LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
    MEMORY_FILE,
    MEMORY_ARCHIVE_FILE,
    MEMORY_EMBEDDINGS_FILE,
    WEB_SEARCH_ENABLED,
    WEB_ANSWER_MODE = 'model',
    PENNY_ENABLE_REVIEW_SIDECARS = false,
    PENNY_OPENAI_FACADE_ENABLED = false,
    PRODUCT_VERSION = '0.1.4',
    RUNTIME_BOOT_ID = '',
    MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024,
    MAX_IMAGE_DATA_BYTES = 2 * 1024 * 1024,
    MAX_IMAGE_ATTACHMENT_COUNT = 4,
    MAX_IMAGE_BATCH_BYTES = 5 * 1024 * 1024,
    MAX_TEXT_ATTACHMENT_BYTES = 220 * 1024,
  } = constants || {};
  const localLlmBackend = String(LOCAL_LLM_BACKEND || 'lm_studio').trim() || 'lm_studio';
  const localRuntimeLabel = String(LOCAL_RUNTIME_LABEL || 'LM Studio').trim() || 'LM Studio';
  const localEndpointBase = String(LOCAL_ENDPOINT_BASE || LMSTUDIO_BASE || '').trim();
  let latestVoiceDiagnostics = null;

  function writeObservabilityReceipt(receipt) {
    if (typeof logObservabilityReceipt !== 'function') return;
    try { logObservabilityReceipt(receipt); } catch {}
  }

  function observeTurn(req, protocolContext, values = {}) {
    writeObservabilityReceipt(buildTurnReceipt({
      productVersion: PRODUCT_VERSION,
      protocolVersion: protocolContext?.protocolVersion,
      bootId: RUNTIME_BOOT_ID,
      requestId: protocolContext?.requestId,
      turnId: protocolContext?.turnId,
      clientId: req?.pennyClientAuth?.clientId,
      ...values,
    }));
  }

  function boundedDiagnosticNumber(value, minimum = 0, maximum = 120000) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : null;
  }

  function compactVoiceDiagnostics(payload = {}) {
    const value = payload && typeof payload === 'object' ? payload : {};
    const runtime = value.runtime && typeof value.runtime === 'object' ? value.runtime : {};
    const timeline = runtime.timeline && typeof runtime.timeline === 'object' ? runtime.timeline : null;
    const avatar = value.avatar && typeof value.avatar === 'object' ? value.avatar : {};
    const controller = avatar.controller && typeof avatar.controller === 'object' ? avatar.controller : {};
    const events = Array.isArray(runtime.events) ? runtime.events.slice(-80) : [];
    return {
      schema: 'penny-voice-diagnostics.v1',
      receivedAt: isoNow(),
      event: {
        type: String(value.event?.type || '').slice(0, 48),
        generationId: boundedDiagnosticNumber(value.event?.generationId, 0, 1_000_000),
      },
      runtime: {
        active: runtime.active === true,
        playbackUnlocked: runtime.playbackUnlocked === true,
        nativeEnabled: runtime.nativeEnabled === true,
        nativePreparing: runtime.nativePreparing === true,
        nativeActive: runtime.nativeActive === true,
        generationId: boundedDiagnosticNumber(runtime.generationId, 0, 1_000_000),
        timeline: timeline ? {
          durationMs: boundedDiagnosticNumber(timeline.durationMs),
          cueCount: boundedDiagnosticNumber(timeline.cueCount, 0, 160),
          voicedRegionCount: boundedDiagnosticNumber(timeline.voicedRegionCount, 0, 160),
          clock: String(timeline.clock || '').slice(0, 48),
          cueSource: String(timeline.cueSource || '').slice(0, 48),
          durationEstimated: timeline.durationEstimated === true,
          envelopeEstimated: timeline.envelopeEstimated === true,
        } : null,
        events: events.map((event) => ({
          type: String(event?.type || '').slice(0, 48),
          generationId: boundedDiagnosticNumber(event?.generationId, 0, 1_000_000),
          atMs: boundedDiagnosticNumber(event?.atMs, 0, 4_000_000_000_000),
        })),
      },
      avatar: {
        compositionMode: String(avatar.compositionMode || '').slice(0, 80),
        layeredState: String(avatar.layeredState || '').slice(0, 48),
        layeredReady: avatar.layeredReady === true,
        audioAlignedVisemes: avatar.audioAlignedVisemes === true,
        nativeMouthPose: String(avatar.nativeMouthPose || '').slice(0, 24),
        nativeMouthSource: String(avatar.nativeMouthSource || '').slice(0, 48),
        fallbackReason: String(avatar.fallbackReason || '').slice(0, 120),
        avatarMotionMode: String(avatar.avatarMotionMode || '').slice(0, 24),
        vesselFit: String(avatar.vesselFit || '').slice(0, 4),
        viewportWidth: boundedDiagnosticNumber(avatar.viewportWidth, 0, 20000),
        reducedMotion: avatar.reducedMotion === true,
        controller: {
          nativeActive: controller.nativeActive === true,
          running: controller.running === true,
          mediaClockFallbackActive: controller.mediaClockFallbackActive === true,
          pose: String(controller.pose || '').slice(0, 24),
          renderedPose: String(controller.renderedPose || '').slice(0, 24),
          eventTypes: Array.isArray(controller.eventTypes)
            ? controller.eventTypes.slice(-80).map((type) => String(type || '').slice(0, 48))
            : [],
        },
      },
    };
  }

  function publicProviderFailure(error, {
    provider = localLlmBackend,
    operation = 'chat',
  } = {}) {
    return toPublicProviderError(error, { provider, operation });
  }

  async function parseJsonBody(req) {
    const rawBody = await safeReadBody(req);
    return rawBody ? JSON.parse(rawBody) : {};
  }

  function scrubProviderSecretStrings(value) {
    return String(value || '').replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-...redacted');
  }

  function sanitizeProviderRouteValue(value, seen = new WeakSet()) {
    if (value == null) return value;
    if (typeof value === 'string') return scrubProviderSecretStrings(value);
    if (typeof value !== 'object') return value;
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) return value.map((item) => sanitizeProviderRouteValue(item, seen));
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (['apiKey', 'PENNY_LMSTUDIO_API_KEY', 'authorization', 'Authorization', 'accessToken', 'token', 'secret'].includes(key)) {
        out[key] = item ? 'redacted' : '';
        continue;
      }
      out[key] = sanitizeProviderRouteValue(item, seen);
    }
    return out;
  }

  function buildResponseMeta({
    mood,
    turns,
    backend,
    requestedMode,
    usedFallback = false,
    localLane = '',
    requestedModel = '',
    resolvedModel = '',
    executionPath = '',
    laneFallback = false,
    semanticMemoryReady = false,
    semanticMemoryMode = 'disabled',
    researchLedgerRendered = false,
    researchLedgerPromptInjected = false,
    researchLedgerUpdate = null,
    toolsUsed = [],
    toolOutcome = null,
    repair = null,
    responseLimit = null,
    artifact = null,
    performance = null,
    readiness = null,
    reasoningContract = null,
    promptTruth = null,
    shadowError = '',
    statelessConsult = false,
  }) {
    const researchLedgerRenderedFallback = preferRenderedCompatibilityBoolean(
      researchLedgerRendered,
      researchLedgerPromptInjected,
      preferRenderedCompatibilityBoolean(
        artifact?.researchLedgerRendered,
        artifact?.researchLedgerPromptInjected,
        false,
      ),
    );
    const effectiveResearchLedgerRendered = deriveResearchLedgerRendered(
      promptTruth || artifact?.promptTruth || artifact?.modelAdvisory?.promptTruth || null,
      researchLedgerRenderedFallback,
    );
    /** @type {ChatResponseMeta} */
    const meta = {
      mood,
      turns,
      backend,
      durableMemory: statelessConsult !== true,
      persistence: statelessConsult ? 'none' : 'canonical',
      toolPolicy: statelessConsult ? 'disabled' : 'canonical',
      requestedMode,
      usedFallback,
      shadowEnabled: OPENCLAW_ENABLED === true,
      localLane,
      requestedModel,
      resolvedModel,
      executionPath,
      laneFallback,
      semanticMemoryReady,
      semanticMemoryMode,
      researchLedgerRendered: effectiveResearchLedgerRendered,
      researchLedgerPromptInjected: effectiveResearchLedgerRendered,
      researchLedgerUpdate,
      promptTruth,
      toolsUsed,
      toolOutcome: toolOutcome && typeof toolOutcome === 'object'
        ? normalizeToolOutcome(toolOutcome)
        : null,
    };
    if (repair && typeof repair === 'object') meta.repair = repair;
    if (responseLimit && typeof responseLimit === 'object') meta.responseLimit = responseLimit;
    if (artifact && typeof artifact === 'object') meta.artifact = artifact;
    if (performance && typeof performance === 'object') meta.performance = normalizePerformance(performance);
    if (readiness && typeof readiness === 'object') meta.readiness = normalizeReadiness(readiness);
    if (reasoningContract && typeof reasoningContract === 'object') meta.reasoningContract = reasoningContract;
    if (shadowError) meta.shadowError = shadowError;
    return meta;
  }

  function buildRouteArtifact(options = {}) {
    const lastRoute = buildLastRouteInfo(options);
    return lastRoute?.artifact || null;
  }

  function persistRoutedMemory({
    sessionId,
    memories,
    selectedLane,
    requestedMode,
    reason,
    backend,
    usedFallback = false,
    laneFallback = false,
    requestedModel = '',
    resolvedModel = '',
    executionPath = '',
    semanticMemoryReady = false,
    semanticMemoryMode = 'disabled',
    toolsUsed = [],
    toolOutcome = null,
    toolRecords = [],
    toolEvidenceFacts = [],
    retrieval = null,
    archiveContext = null,
    researchLedgerContext = null,
    matchedBooks = [],
    cleanup = null,
    cleanupTransform = null,
    canonicalFactsPresent = false,
    canonicalOverrideActive = false,
    repair = null,
    mood = '',
    shadowError = '',
    routePath = '/api/penny/chat',
    archiveEligible = false,
    artifact = null,
    epistemics = null,
    synthesis = null,
    performance = null,
    readiness = null,
    reasoningContract = null,
    promptComposition = null,
    promptTruth = null,
    openLoopPromptBridge = null,
    initiativePromptBridge = null,
    turnStatePromptBridge = null,
    lexiconPromptBridge = null,
    latencyBudget = null,
    researchLedgerRendered = false,
    researchLedgerPromptInjected = false,
    researchLedgerUpdate = null,
  }) {
    return saveStoredMemory(sessionId, {
      ...memories,
      lastRoute: buildLastRouteInfo({
        sessionId,
        selectedLane,
        requestedMode,
        reason,
        backend,
        executionPath,
        usedFallback,
        laneFallback,
        requestedModel,
        resolvedModel,
        semanticMemoryReady,
        semanticMemoryMode,
        toolsUsed,
        toolOutcome,
        toolRecords,
        toolEvidenceFacts,
        retrieval,
        archiveContext,
        researchLedgerContext,
        matchedBooks,
        cleanup,
        cleanupTransform,
        canonicalFactsPresent,
        canonicalOverrideActive,
        repair,
        mood,
        shadowError,
        routePath,
        archiveEligible,
        artifact,
        epistemics,
        synthesis,
        performance,
        readiness,
        reasoningContract,
        promptComposition,
        promptTruth,
        openLoopPromptBridge,
        initiativePromptBridge,
        turnStatePromptBridge,
        lexiconPromptBridge,
        latencyBudget,
        researchLedgerRendered,
        researchLedgerPromptInjected,
        researchLedgerUpdate,
      }),
    });
  }

  function trimAuditText(value = '', limit = 220) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    if (text.length <= limit) return text;
    return `${text.slice(0, Math.max(0, limit - 3)).trimEnd()}...`;
  }

  function buildArchiveAuditSnapshot({
    sessionId = 'default',
    selectedLane = 'chat',
    requestedMode = 'local',
    executionPath = 'llm-chat',
    userText = '',
    retrieval = null,
    promptTruth = null,
    artifact = null,
    researchLedgerUpdate = null,
  } = {}) {
    const usedAt = String(artifact?.timestamps?.usedAt || retrieval?.usedAt || '').trim() || isoNow();
    const mode = String(retrieval?.mode || '').trim() || 'keyword';
    const promptTruthAuditProjection = projectAuditRetrievalFromPromptTruth(promptTruth);
    const researchLedgerRendered = deriveResearchLedgerRendered(
      promptTruth || artifact?.promptTruth || artifact?.modelAdvisory?.promptTruth || null,
      preferRenderedCompatibilityBoolean(
        artifact?.researchLedgerRendered,
        artifact?.researchLedgerPromptInjected,
        false,
      ),
    );
    // `selected*Ids` are candidate-selection summaries for audit continuity, not rendered-only prompt receipts.
    return {
      turnId: `${String(sessionId || 'default').trim() || 'default'}:${usedAt}`,
      usedAt,
      userTextExcerpt: trimAuditText(userText, 220),
      selectedLane: String(selectedLane || '').trim() || 'chat',
      requestedMode: String(requestedMode || '').trim() || 'local',
      executionPath: String(executionPath || '').trim() || 'llm-chat',
      retrieval: {
        mode,
        reasonCode: String(retrieval?.reasonCode || '').trim()
          || (mode === 'semantic' ? 'semantic_query' : 'keyword_fallback'),
        ...promptTruthAuditProjection,
        compression: {
          used: retrieval?.compression?.used === true,
        },
        semanticReady: retrieval?.semanticReady === true,
        semanticDowngrade: retrieval?.semanticDowngrade === true,
      },
      promptTruth,
      artifactSummary: {
        kind: artifact?.kind || '',
        authority: {
          reply: artifact?.authority?.reply || '',
        },
        approximatePath: {
          status: artifact?.modelAdvisory?.approximatePath?.status || '',
        },
        researchLedgerRendered,
        researchLedgerPromptInjected: researchLedgerRendered,
      },
      researchLedger: {
        updateStatus: researchLedgerUpdate?.status || 'skipped',
        topicId: researchLedgerUpdate?.topicId || researchLedgerUpdate?.topic?.topicId || '',
        topicLabel: researchLedgerUpdate?.topicLabel || researchLedgerUpdate?.topic?.topicLabel || '',
      },
    };
  }

  function archiveIfEligible({
    sessionId,
    requestedMode,
    localLane,
    selectedLane,
    executionPath,
    userText,
    assistantText,
    retrieval,
    promptTruth,
    artifact,
    researchLedgerUpdate,
    provenance,
    reviewCandidates,
  }) {
    if (requestedMode === 'shadow' || localLane === 'chat') {
      scheduleArchiveConsolidation({
        sessionId,
        userText,
        assistantText,
        retrieval,
        audit: buildArchiveAuditSnapshot({
          sessionId,
          selectedLane,
          requestedMode,
          executionPath,
          userText,
          retrieval,
          promptTruth,
          artifact,
          researchLedgerUpdate,
        }),
        provenance,
        reviewCandidates,
      });
    }
  }

  function ledgerIfEligible({
    sessionId,
    requestedMode,
    localLane,
    userText,
    assistantText,
    toolOutcome = null,
    toolRecords,
    provenance,
    backend,
  }) {
    if (requestedMode === 'shadow') {
      return {
        status: 'skipped',
        reason: 'shadow-mode',
        context: null,
        topic: null,
      };
    }
    if (toolOutcome?.writeIntentRequired === true && toolOutcome?.writeIntentSatisfied === false) {
      return {
        status: 'skipped',
        reason: String(toolOutcome.failureReason || 'write-required-unmet').trim() || 'write-required-unmet',
        context: null,
        topic: null,
      };
    }
    return scheduleResearchLedgerUpdate?.({
      sessionId,
      userText,
      assistantText,
      selectedLane: localLane,
      backend,
      toolOutcome,
      toolRecords,
      provenance,
    }) || {
      status: 'skipped',
      reason: 'ledger-update-unavailable',
      context: null,
      topic: null,
    };
  }

  function finalizeLedgerState({
    runtimeMemoryContext = null,
    sessionId = 'default',
    requestedMode = 'local',
    localLane = 'chat',
    userText = '',
    assistantText = '',
    toolOutcome = null,
    toolRecords = [],
    provenance = [],
    backend = '',
  } = {}) {
    const researchLedgerUpdate = ledgerIfEligible({
      sessionId,
      requestedMode,
      localLane,
      userText,
      assistantText,
      toolOutcome,
      toolRecords,
      provenance,
      backend,
    });
    return {
      researchLedgerUpdate,
      researchLedgerContext: runtimeMemoryContext?.researchLedger || null,
    };
  }

  function recordAssistantTurn(text) {
    sessionState.lastMood = pickMood(text);
    sessionState.memory.push({ role: 'assistant', content: stripReplyMoodTags(text), ts: Date.now() });
    if (sessionState.memory.length > 12) sessionState.memory = sessionState.memory.slice(-12);
  }

  function getHealthyStoredMemory(sessionId = 'default') {
    const stored = getStoredMemory(sessionId);
    if (stored.status?.ok !== false) return stored;
    const error = new Error(stored.status.message || 'Penny canonical memory store is unavailable.');
    error.code = stored.status.code || 'memory_store_unavailable';
    error.statusCode = error.code === 'invalid-schema' ? 409 : 500;
    throw error;
  }

  function sendMemoryStoreError(res, error) {
    sendJson(res, error?.statusCode || 500, {
      ok: false,
      code: error?.code || 'memory_store_unavailable',
      error: error?.message || 'Penny canonical memory store is unavailable.',
    });
  }

  async function handleMemoryRoutes({ req, res, url }) {
    if (req.method === 'GET' && url.pathname === '/api/penny/memory/export') {
      try {
        const sessionId = url.searchParams.get('sessionId') || 'default';
        const { memory } = getHealthyStoredMemory(sessionId);
        sendJson(res, 200, { ok: true, export: buildExplicitMemoryExport(memory) });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/penny/memory') {
      try {
        const sessionId = url.searchParams.get('sessionId') || 'default';
        const { memory } = getHealthyStoredMemory(sessionId);
        sendJson(res, 200, { ok: true, memory });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/memory') {
      try {
        const payload = await parseJsonBody(req);
        const sessionId = payload.sessionId || 'default';
        const existing = getHealthyStoredMemory(sessionId).memory;
        // Only the name field itself clears the name (PATCH), not a window that never had it.
        const incoming = { ...(payload.memory || {}) };
        if (!incoming.userName) delete incoming.userName;
        const merged = mergeMemoryState(existing, incoming);
        const saved = saveStoredMemory(sessionId, merged);
        sendJson(res, 200, { ok: true, memory: saved });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'PATCH' && url.pathname === '/api/penny/memory') {
      try {
        const payload = await parseJsonBody(req);
        const sessionId = payload.sessionId || 'default';
        const existing = getHealthyStoredMemory(sessionId).memory;
        const merged = mergeMemoryState(existing, payload.patch || {});
        const saved = saveStoredMemory(sessionId, merged);
        sendJson(res, 200, { ok: true, memory: saved });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/penny/memory/inspector') {
      try {
        const sessionId = url.searchParams.get('sessionId') || 'default';
        const explicitMemory = getHealthyStoredMemory(sessionId).memory;
        const inspector = await buildCombinedMemoryInspector(sessionId, explicitMemory);
        sendJson(res, 200, { ok: true, memory: explicitMemory, inspector });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/memory/review') {
      try {
        const payload = await parseJsonBody(req);
        const sessionId = payload.sessionId || 'default';
        const review = reviewPromotion({
          queueId: payload.queueId || payload.id || '',
          action: payload.action === 'reject' ? 'reject' : 'approve',
        });
        if (!review) {
          sendJson(res, 404, { ok: false, error: 'Memory review item not found.' });
          return true;
        }
        let memory = getHealthyStoredMemory(sessionId).memory;
        if (review.promotedMemory) {
          memory = saveStoredMemory(sessionId, {
            ...memory,
            memories: mergeMemoryItems([review.promotedMemory, ...(memory.memories || [])]),
          });
        }
        const inspector = await buildCombinedMemoryInspector(sessionId, memory);
        sendJson(res, 200, {
          ok: true,
          action: review.action,
          memory,
          inspector,
          reviewed: review.item,
        });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/memory/purge') {
      try {
        const payload = await parseJsonBody(req);
        const sessionId = payload.sessionId || 'default';
        let memory = getHealthyStoredMemory(sessionId).memory;
        if (payload.clearExplicit === true) {
          memory = saveStoredMemory(sessionId, {
            ...memory,
            memories: [],
          });
        }
        const archive = await purgeArchiveMemory({
          sessionId,
          clearSessionArchive: payload.clearSessionArchive === true,
          clearGlobalArchive: payload.clearGlobalArchive === true,
          clearEmbeddings: payload.clearEmbeddings === true,
        });
        await purgeResearchLedger?.({
          sessionId,
          clearSessionLedger: payload.clearSessionArchive === true,
          clearGlobalLedger: payload.clearGlobalArchive === true,
        });
        const inspector = await buildCombinedMemoryInspector(sessionId, memory);
        sendJson(res, 200, { ok: true, memory, inspector, archive });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/consolidate') {
      try {
        const payload = await parseJsonBody(req);
        const messages = Array.isArray(payload.messages) ? payload.messages : [];
        const sessionId = payload.sessionId || 'default';
        getHealthyStoredMemory(sessionId);
        const prepared = buildChatMemoryState(sessionId, payload.memories || {}, messages);
        const saved = saveStoredMemory(sessionId, prepared.memory);
        sendJson(res, 200, { ok: true, memory: saved, patch: prepared.patch });
      } catch (error) {
        sendMemoryStoreError(res, error);
      }
      return true;
    }

    return false;
  }

  async function handleShadowRoutes({ req, res, url }) {
    if (req.method === 'GET' && url.pathname === '/api/penny/shadow-status') {
      sendJson(res, 200, {
        ok: true,
        enabled: OPENCLAW_ENABLED,
        timeoutMs: OPENCLAW_TIMEOUT_MS,
        modelPath: 'openclaw agent --agent main',
        fallback: 'legacy /api/penny/chat/shadow falls back locally; main /api/penny/chat blocks on shadow failure',
        warning: 'Shadow is an optional experimental lane. It is not Penny\'s main chat brain, and the main chat route should surface failures instead of silently faking a reply.',
      });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/chat/shadow') {
      try {
        const payload = await parseJsonBody(req);
        const protocolContext = getProtocolRequestContext(req);
        const provenanceInspection = inspectLegacyChatInput(payload);
        if (!provenanceInspection.ok) {
          sendJson(res, provenanceInspection.statusCode, createPublicProtocolError({
            code: provenanceInspection.code,
            message: provenanceInspection.message,
            statusCode: provenanceInspection.statusCode,
            retryable: provenanceInspection.retryable,
            details: provenanceInspection.details,
            context: protocolContext,
          }));
          return true;
        }
        const messages = sanitizeChatMessages(payload.messages);
        const sessionId = payload.sessionId || 'default';
        const prepared = buildChatMemoryState(sessionId, payload.memories || {}, messages);
        const memories = prepared.memory;
        const turnProvenance = Array.isArray(prepared.patch?.provenance) ? prepared.patch.provenance : [];
        const turnReviewCandidates = Array.isArray(prepared.patch?.reviewCandidates) ? prepared.patch.reviewCandidates : [];
        const lastUserMessage = [...messages].reverse().find((msg) => msg && msg.role === 'user');
        const userText = String(lastUserMessage?.content || '').trim();
        if (!userText) {
          sendJson(res, 400, { error: 'Missing user message content.' });
          return true;
        }

        const fileAttachment = sanitizeFileAttachment(payload.file || null);
        const promptUserText = appendAttachmentContext(userText, fileAttachment);
        const runtimeMemoryContext = await buildRuntimeMemoryContext({
          sessionId,
          memories,
          userText,
          messages,
          lane: 'shadow',
          attachmentType: fileAttachment ? 'file' : 'none',
        });
        const semanticMemoryReady = runtimeMemoryContext.semanticMemory?.ready === true;
        const semanticMemoryMode = runtimeMemoryContext.semanticMemory?.mode || 'disabled';
        const promptMemories = runtimeMemoryContext.memories;
        const matchedBooks = Array.isArray(runtimeMemoryContext.retrieval?.books) ? runtimeMemoryContext.retrieval.books : [];
        const epistemics = runtimeMemoryContext.epistemics || null;
        const synthesis = runtimeMemoryContext.synthesis || null;
        saveStoredMemory(sessionId, memories);

        if (!OPENCLAW_ENABLED) {
          const fallbackText = buildPennyReply({ userText, memories: promptMemories });
          scheduleArchiveConsolidation({
            sessionId,
            userText,
            assistantText: fallbackText,
            retrieval: runtimeMemoryContext.retrieval,
            provenance: turnProvenance,
            reviewCandidates: turnReviewCandidates,
          });
          const artifact = buildRouteArtifact({
            sessionId,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'local-stable',
            usedFallback: true,
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
          });
          const routedMemory = persistRoutedMemory({
            sessionId,
            memories,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'local-stable',
            usedFallback: true,
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
            artifact,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
          });
          sendJson(res, 200, {
            ok: true,
            enabled: false,
            usedFallback: true,
            text: fallbackText,
            memory: routedMemory,
            meta: {
              ...buildResponseMeta({
                mood: pickMood(fallbackText),
                turns: sessionState.turns,
                backend: 'local-stable',
                requestedMode: 'shadow',
                usedFallback: true,
                localLane: 'shadow',
                semanticMemoryReady,
                semanticMemoryMode,
                artifact,
              }),
              shadowAvailable: false,
            },
          });
          return true;
        }

        try {
          const text = await runOpenClawShadow({ sessionId, userText: promptUserText, messages, memories: promptMemories });
          scheduleArchiveConsolidation({
            sessionId,
            userText,
            assistantText: text,
            retrieval: runtimeMemoryContext.retrieval,
            provenance: turnProvenance,
            reviewCandidates: turnReviewCandidates,
          });
          const artifact = buildRouteArtifact({
            sessionId,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'openclaw-shadow',
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
          });
          const routedMemory = persistRoutedMemory({
            sessionId,
            memories,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'openclaw-shadow',
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
            artifact,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
          });
          sendJson(res, 200, {
            ok: true,
            enabled: true,
            usedFallback: false,
            text,
            memory: routedMemory,
            meta: {
              ...buildResponseMeta({
                mood: pickMood(text),
                turns: sessionState.turns,
                backend: 'openclaw-shadow',
                requestedMode: 'shadow',
                usedFallback: false,
                localLane: 'shadow',
                semanticMemoryReady,
                semanticMemoryMode,
                artifact,
              }),
              shadowAvailable: true,
            },
          });
          return true;
        } catch (error) {
          const publicFailure = publicProviderFailure(error, {
            provider: 'openclaw',
            operation: 'legacy-shadow-chat',
          });
          const fallbackText = buildPennyReply({ userText, memories: promptMemories });
          scheduleArchiveConsolidation({
            sessionId,
            userText,
            assistantText: fallbackText,
            retrieval: runtimeMemoryContext.retrieval,
            provenance: turnProvenance,
            reviewCandidates: turnReviewCandidates,
          });
          const artifact = buildRouteArtifact({
            sessionId,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'local-stable',
            usedFallback: true,
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            shadowError: publicFailure.message,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
          });
          const routedMemory = persistRoutedMemory({
            sessionId,
            memories,
            selectedLane: 'shadow',
            requestedMode: 'shadow',
            reason: 'shadow-mode-requested',
            backend: 'local-stable',
            usedFallback: true,
            semanticMemoryReady,
            semanticMemoryMode,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            shadowError: publicFailure.message,
            routePath: '/api/penny/chat/shadow',
            archiveEligible: true,
            artifact,
            epistemics,
            synthesis,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
          });
          sendJson(res, 200, {
            ok: true,
            enabled: true,
            usedFallback: true,
            text: fallbackText,
            memory: routedMemory,
            meta: {
              ...buildResponseMeta({
                mood: pickMood(fallbackText),
                turns: sessionState.turns,
                backend: 'local-stable',
                requestedMode: 'shadow',
                usedFallback: true,
                localLane: 'shadow',
                semanticMemoryReady,
                semanticMemoryMode,
                artifact,
                shadowError: publicFailure.message,
              }),
              shadowAvailable: true,
            },
          });
          return true;
        }
      } catch (error) {
        sendJson(res, error?.statusCode || 500, { ok: false, error: error.message });
        return true;
      }
    }

    return false;
  }

  async function handleLmStudioRoutes({ req, res, url }) {
    if (req.method === 'GET' && url.pathname === '/api/penny/lmstudio/status') {
      const force = url.searchParams.get('refresh') === '1';
      const lmStudio = await getLmStudioConnectionStatus({ force });
      const semanticMemory = await getSemanticMemoryStatus({ force, lmStatus: lmStudio });
      const readiness = buildRuntimeReadiness({ lmStudio, semanticMemory });
      const performance = buildRuntimeStatusPerformance({ lmStudio, semanticMemory });
      sendJson(res, 200, {
        ...lmStudio,
        localLlmBackend: lmStudio.localLlmBackend || localLlmBackend,
        localRuntimeLabel: lmStudio.localRuntimeLabel || localRuntimeLabel,
        localEndpointBase: lmStudio.localEndpointBase || localEndpointBase,
        embedPreferredModel: typeof getRuntimePreferredEmbedModel === 'function'
          ? (getRuntimePreferredEmbedModel() || PENNY_LMSTUDIO_EMBED_MODEL)
          : PENNY_LMSTUDIO_EMBED_MODEL,
        embedBase: LMSTUDIO_EMBED_BASE || LMSTUDIO_BASE,
        semanticMemory,
        readiness,
        performance,
      });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/lmstudio/model') {
      try {
        const payload = await parseJsonBody(req);
        const chatModel = String(payload.chatModel ?? payload.model ?? '').trim();
        const toolModel = String(payload.toolModel ?? '').trim();
        const embedModel = String(payload.embedModel ?? '').trim();
        const hasChatModel = Object.prototype.hasOwnProperty.call(payload, 'chatModel')
          || Object.prototype.hasOwnProperty.call(payload, 'model');
        const hasToolModel = Object.prototype.hasOwnProperty.call(payload, 'toolModel');
        const hasEmbedModel = Object.prototype.hasOwnProperty.call(payload, 'embedModel');
        const hasFallbackPolicy = Object.prototype.hasOwnProperty.call(payload, 'disableModelFallback');
        if (hasChatModel) setRuntimePreferredChatModel(chatModel);
        if (hasToolModel) {
          if (typeof setRuntimePreferredToolModel !== 'function') {
            throw createRouteHttpError(501, 'Tool model runtime selection is not available in this build.');
          }
          setRuntimePreferredToolModel(toolModel);
        }
        if (hasEmbedModel) {
          if (typeof setRuntimePreferredEmbedModel !== 'function') {
            throw createRouteHttpError(501, 'Embedding model runtime selection is not available in this build.');
          }
          setRuntimePreferredEmbedModel(embedModel);
        }
        if (hasFallbackPolicy) {
          if (typeof setRuntimeModelFallbackDisabled !== 'function') {
            throw createRouteHttpError(501, 'Model fallback runtime selection is not available in this build.');
          }
          setRuntimeModelFallbackDisabled(payload.disableModelFallback === true);
        }
        const lmStudio = await getLmStudioConnectionStatus({ force: true });
        const semanticMemory = await getSemanticMemoryStatus({ force: true, lmStatus: lmStudio });
        sendJson(res, 200, {
          ok: true,
          runtimePreferredModel: getRuntimePreferredChatModel() || null,
          runtimePreferredChatModel: getRuntimePreferredChatModel() || null,
          runtimePreferredToolModel: typeof getRuntimePreferredToolModel === 'function'
            ? (getRuntimePreferredToolModel() || null)
            : (lmStudio.runtimePreferredToolModel || null),
          runtimePreferredEmbedModel: typeof getRuntimePreferredEmbedModel === 'function'
            ? (getRuntimePreferredEmbedModel() || null)
            : (semanticMemory.configuredModel || null),
          embedPreferredModel: semanticMemory.configuredModel || null,
          semanticMemory,
          chatPreferredModel: lmStudio.chatPreferredModel || null,
          toolPreferredModel: lmStudio.toolPreferredModel || null,
          resolvedModel: lmStudio.resolvedModel,
          resolvedChatModel: lmStudio.resolvedChatModel,
          resolvedToolModel: lmStudio.resolvedToolModel,
          modelFallbackDisabled: typeof getRuntimeModelFallbackDisabled === 'function'
            ? getRuntimeModelFallbackDisabled()
            : lmStudio.modelFallbackDisabled === true,
          routingMode: lmStudio.routingMode || 'auto',
        });
      } catch (error) {
        sendJson(res, error?.statusCode || 500, { ok: false, error: error.message });
      }
      return true;
    }

    return false;
  }

  async function handleProviderRoutes({ req, res, url }) {
    if (req.method === 'GET' && url.pathname === '/api/penny/provider/status') {
      if (typeof getProviderStatus !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Provider settings are not available in this build.' });
        return true;
      }
      sendJson(res, 200, sanitizeProviderRouteValue(getProviderStatus()));
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/provider/openai/connect') {
      if (typeof connectOpenAiProvider !== 'function') {
        sendJson(res, 503, { ok: false, error: 'OpenAI cloud provider setup is not available in this build.' });
        return true;
      }
      try {
        const payload = await parseJsonBody(req);
        if (payload?.acceptCloudDisclosure !== true) {
          sendJson(res, 400, {
            ok: false,
            error: 'Confirm the cloud privacy disclosure before connecting OpenAI.',
          });
          return true;
        }
        const result = await connectOpenAiProvider(payload);
        sendJson(res, 200, sanitizeProviderRouteValue(result));
      } catch (error) {
        if (isProviderError(error)) {
          const failure = publicProviderFailure(error, {
            provider: 'openai',
            operation: 'provider-connect',
          });
          sendJson(res, failure.statusCode, {
            ok: false,
            error: failure.message,
            code: failure.code,
            retryable: failure.retryable,
            providerFailure: failure,
          });
        } else {
          sendJson(res, error?.statusCode || 500, {
            ok: false,
            error: scrubProviderSecretStrings(error.message || 'OpenAI cloud provider setup failed.'),
          });
        }
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/provider/local/connect') {
      if (typeof connectLocalProvider !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Local provider setup is not available in this build.' });
        return true;
      }
      try {
        const payload = await parseJsonBody(req);
        const result = await connectLocalProvider(payload);
        sendJson(res, 200, sanitizeProviderRouteValue(result));
      } catch (error) {
        sendJson(res, error?.statusCode || 500, {
          ok: false,
          error: scrubProviderSecretStrings(error.message || 'Local provider setup failed.'),
        });
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/provider/local/reset') {
      if (typeof resetLocalProvider !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Local provider reset is not available in this build.' });
        return true;
      }
      try {
        const payload = await parseJsonBody(req);
        const result = await resetLocalProvider(payload);
        sendJson(res, 200, sanitizeProviderRouteValue(result));
      } catch (error) {
        sendJson(res, error?.statusCode || 500, {
          ok: false,
          error: scrubProviderSecretStrings(error.message || 'Local provider reset failed.'),
        });
      }
      return true;
    }

    return false;
  }

  async function handleWebSettingsRoutes({ req, res, url }) {
    if (req.method === 'GET' && url.pathname === '/api/penny/web-settings') {
      if (typeof getWebSettings !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Web settings are not available in this build.' });
        return true;
      }
      sendJson(res, 200, getWebSettings());
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/penny/web-settings') {
      if (typeof saveWebSettings !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Web settings are not available in this build.' });
        return true;
      }
      try {
        const payload = await parseJsonBody(req);
        sendJson(res, 200, await saveWebSettings(payload));
      } catch (error) {
        sendJson(res, error?.statusCode || 500, { ok: false, error: error.message });
      }
      return true;
    }

    return false;
  }

  const workspaceDownloads = new Map();
  function appendReplyLinks(text, links) {
    if (!links.length) return text;
    const mood = text.match(/\s*\[MOOD:[^\]]+\]\s*$/i)?.[0] || '';
    const reply = mood ? text.slice(0, -mood.length).trimEnd() : text.trimEnd();
    return `${reply}\n\n${links.join(' · ')}${mood}`;
  }

  function linkConfirmedWorkspaceWrites(text, userText, records, req) {
    if (typeof readWorkspaceDownload !== 'function' || !/\b(?:link|download)\b/i.test(userText)) return text;
    const owner = req.pennyClientAuth?.clientId;
    if (!owner) return text;
    for (const row of records) {
      const data = row.result?.data;
      if (!/^(?:write|replace_in|insert_in)_project_file$/.test(row.name)
        || row.result?.ok !== true || data?.applied !== true || typeof data.path !== 'string') continue;
      const id = randomUUID();
      const target = `/api/penny/workspace-writes/download?id=${id}`;
      workspaceDownloads.set(id, { owner, path: data.path });
      if (workspaceDownloads.size > 128) workspaceDownloads.delete(workspaceDownloads.keys().next().value);
      let linked = false;
      text = text.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (whole, label, path) => {
        try {
          if (decodeURIComponent(path.trim()).replace(/^\.\//, '').replace(/\\/g, '/') !== data.path) return whole;
        } catch { return whole; }
        linked = true;
        return `[${label}](${target})`;
      });
      if (!linked) {
        const link = `[Download ${data.path.split('/').at(-1).replace(/[\[\]]/g, '')}](${target})`;
        text = appendReplyLinks(text, [link]);
      }
    }
    return text;
  }

  function linkReadWebSources(text, userText, records) {
    if (!/\b(?:links?|sources?|citations?|cite)\b/i.test(userText)) return text;
    const links = [];
    const seen = new Set();
    for (const row of records) {
      if (row.name !== 'read_web_page' || row.result?.ok !== true) continue;
      const { url, title } = row.result.data || {};
      let target;
      try { target = new URL(url); } catch { continue; }
      const href = target.href.replaceAll('(', '%28').replaceAll(')', '%29');
      if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password
        || text.includes(`](${href})`) || seen.has(target.href)) continue;
      const label = String(title || target.hostname).replace(/[\[\]\r\n]/g, '').slice(0, 135);
      links.push(`[${label}](${href})`);
      seen.add(target.href);
      if (links.length === 3) break;
    }
    return appendReplyLinks(text, links);
  }

  function collectContinuityReceipts(records) {
    return records.flatMap(({ name, result }) => {
      if (result?.ok !== true) return [];
      const data = result.data || {};
      if (['write_project_file', 'replace_in_project_file', 'insert_in_project_file'].includes(name)
        && data.path && data.applied !== false && data.pendingApproval !== true) {
        return [{ action: 'saved', target: data.path }];
      }
      if (['read_project_file', 'read_project_file_around_match'].includes(name) && data.path) {
        return [{ action: 'read', target: data.path }];
      }
      if (name === 'read_web_page' && data.url) {
        try {
          const url = new URL(data.url);
          if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
            return [{ action: 'opened', target: url.origin + url.pathname }];
          }
        } catch { /* An invalid URL is not a verified source. */ }
      }
      return [];
    });
  }

  async function handleChatRoutes({ req, res, url }) {
    const sessionTurnMatch = String(url.pathname || '').match(/^\/api\/penny\/sessions\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\/turn$/);
    const statelessConsult = url.pathname === '/api/penny/consult';
    if (!(req.method === 'POST' && (url.pathname === '/api/penny/chat' || url.pathname === '/api/companion/chat' || statelessConsult || sessionTurnMatch))) {
      return false;
    }

    const requestStartedAt = Date.now();
    const performanceTracker = createPerformanceTracker();
    const protocolContext = getProtocolRequestContext(req);
    try {
      const promptAssemblyStartedAt = Date.now();
      const payload = await parseJsonBody(req);
      const provenanceInspection = inspectLegacyChatInput(payload);
      if (!provenanceInspection.ok) {
        sendJson(res, provenanceInspection.statusCode, createPublicProtocolError({
          code: provenanceInspection.code,
          message: provenanceInspection.message,
          statusCode: provenanceInspection.statusCode,
          retryable: provenanceInspection.retryable,
          details: provenanceInspection.details,
          context: protocolContext,
        }));
        return true;
      }
      let messages = sanitizeChatMessages(payload.messages);
      const sessionId = sessionTurnMatch ? sessionTurnMatch[1] : (payload.sessionId || 'default');
      if (sessionTurnMatch) {
        messages = hydrateDurableSessionMessages({
          session: sessionStore?.getSession?.(sessionId),
          incomingMessages: messages,
          currentTurnId: protocolContext.turnId,
        });
      }
      const trustedMemoryInput = !statelessConsult && provenanceInspection.latestUserIndex >= 0
        ? [{ role: 'user', content: provenanceInspection.trustedUserInput }]
        : [];
      const prepared = buildChatMemoryState(sessionId, payload.memories || {}, trustedMemoryInput);
      const memories = prepared.memory;
      // Another app asking Penny for advice gets her help, not her person's private facts.
      if (statelessConsult) Object.assign(memories, { userName: '', memories: [] });
      const turnProvenance = Array.isArray(prepared.patch?.provenance) ? prepared.patch.provenance : [];
      const turnReviewCandidates = Array.isArray(prepared.patch?.reviewCandidates) ? prepared.patch.reviewCandidates : [];
      const lastUserMessage = [...messages].reverse().find((msg) => msg && msg.role === 'user');
      const userText = String(lastUserMessage?.content || '').trim();
      if (!userText) {
        sendJson(res, 400, createPublicProtocolError({
          code: 'missing_trusted_user_input',
          message: 'Missing trusted user message content.',
          statusCode: 400,
          context: protocolContext,
        }));
        return true;
      }
      const imageAttachments = readImageAttachments(payload);
      const images = imageAttachments.map(attachment => attachment?.dataUrl).filter(Boolean);
      const imagePayload = images.length ? images : null;
      const fileAttachment = sanitizeFileAttachment(payload.file || null);
      const promptUserText = appendAttachmentContext(userText, fileAttachment);
      const wantsStream = payload.stream === true || url.searchParams.get('stream') === '1';
      let sharedTurn = null;
      if (sessionTurnMatch) {
        if (!sessionStore || typeof sessionStore.beginTurn !== 'function') {
          throw createRouteHttpError(503, 'Shared session persistence is unavailable.');
        }
        const idempotencyKey = String(payload.idempotencyKey || '').trim();
        const expectedRevision = Number(payload.expectedRevision);
        if (!idempotencyKey) {
          const error = createRouteHttpError(400, 'Session turns require an idempotency key.');
          error.code = 'idempotency_key_required';
          throw error;
        }
        if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
          const error = createRouteHttpError(400, 'Session turns require an integer expectedRevision.');
          error.code = 'expected_revision_required';
          throw error;
        }
        sharedTurn = sessionStore.beginTurn({
          sessionId,
          turnId: protocolContext.turnId,
          idempotencyKey,
          expectedRevision,
          retryOf: String(payload.retryOf || ''),
          userMessage: {
            id: String(payload.userMessageId || `user_${protocolContext.turnId}`),
            role: 'user',
            content: userText,
            attachment: {
              imageCount: images.length,
              hadTextFile: !!fileAttachment,
              fileName: String(fileAttachment?.name || ''),
            },
          },
        });
        if (typeof setActiveSessionAuthority === 'function') {
          try {
            const authority = sessionStore.getSessionAuthority
              ? sessionStore.getSessionAuthority(sessionId)
              : null;
            setActiveSessionAuthority(authority || null);
          } catch { /* authority not available; leave cleared */ }
        }
        if (sharedTurn.duplicate) {
          if (sharedTurn.turn.status !== 'completed') {
            const error = createRouteHttpError(409, `Turn is already ${sharedTurn.turn.status}.`);
            error.code = sharedTurn.turn.status === 'in_progress' ? 'turn_in_progress' : `turn_${sharedTurn.turn.status}`;
            throw error;
          }
          const assistant = sharedTurn.session.messages.find((message) => message.id === sharedTurn.turn.assistantMessageId);
          const replay = {
            text: String(assistant?.content || ''),
            memory: memories,
            session: { id: sharedTurn.session.id, revision: sharedTurn.session.revision },
            meta: { replayed: true, idempotent: true, turns: sessionState.turns },
          };
          if (wantsStream) {
            beginEventStream(res);
            const replayEvents = createProtocolEventWriter({ res, context: protocolContext, sendEvent: sendEventStream });
            replayEvents.send('done', replay);
            res.end();
          } else {
            sendJson(res, 200, withProtocolMetadata(replay, protocolContext));
          }
          observeTurn(req, protocolContext, {
            sessionId,
            adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
            fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
            lane: 'replay',
            provider: 'none',
            model: 'none',
            executionPath: 'idempotent-replay',
            terminalState: 'completed',
            replayed: true,
            idempotency: true,
          });
          return true;
        }
      }
      const requestedMode = memories?.brainMode === 'shadow' ? 'shadow' : 'local';
      const laneSelection = statelessConsult
        ? { localLane: 'chat', directIntent: null, needsTools: false, reason: 'stateless-read-only-consult' }
        : requestedMode === 'local'
        ? selectLocalLane({ userText, image: imagePayload, file: fileAttachment, useTools: payload.useTools === true })
        : { localLane: 'chat', directIntent: null, needsTools: false, reason: 'shadow-mode-requested' };
      recordMeasuredStage(performanceTracker, 'promptAssembly', promptAssemblyStartedAt, {
        source: 'route-prep',
        note: 'Prompt inputs and lane selection prepared.',
      });
      const archiveRetrievalStartedAt = Date.now();
      const runtimeMemoryContext = statelessConsult ? {
        memories,
        retrieval: { session: [], global: [], books: [], reasonCode: 'stateless-read-only-consult' },
        archiveContext: null,
        researchLedger: null,
        semanticMemory: { ready: false, mode: 'disabled', reason: 'stateless-read-only-consult' },
        epistemics: null,
        synthesis: null,
        promptComposition: null,
        promptTruth: null,
        openLoopPromptBridge: null,
        initiativePromptBridge: null,
        turnStatePromptBridge: null,
        lexiconPromptBridge: null,
        latencyBudget: null,
        researchLedgerRendered: false,
        researchLedgerPromptInjected: false,
      } : await buildRuntimeMemoryContext({
        sessionId,
        memories,
        userText,
        messages,
        lane: requestedMode === 'shadow' ? 'shadow' : laneSelection.localLane,
        attachmentType: images.length ? 'image' : (fileAttachment ? 'file' : 'none'),
      });
      performanceTracker.latencyClass = String(runtimeMemoryContext?.latencyBudget?.latencyClass || performanceTracker.latencyClass || 'casual-companion');
      recordMeasuredStage(performanceTracker, 'archiveRetrieval', archiveRetrievalStartedAt, {
        source: 'archive-memory',
        note: 'Archive retrieval and runtime memory context prepared.',
        sessionItems: Array.isArray(runtimeMemoryContext?.retrieval?.session) ? runtimeMemoryContext.retrieval.session.length : 0,
        globalItems: Array.isArray(runtimeMemoryContext?.retrieval?.global) ? runtimeMemoryContext.retrieval.global.length : 0,
        semanticReady: runtimeMemoryContext?.semanticMemory?.ready === true,
        reasonCode: String(runtimeMemoryContext?.retrieval?.reasonCode || '').trim(),
      });
      if (runtimeMemoryContext?.semanticMemory?.probe) {
        recordPerformanceStage(performanceTracker, 'semanticProbe', {
          ...runtimeMemoryContext.semanticMemory.probe,
          available: true,
          source: 'semantic-memory-status',
          note: String(runtimeMemoryContext.semanticMemory.reason || '').trim(),
        });
      }
      let promptMemories = runtimeMemoryContext.memories;
      async function prepareLocalHistory(signal) {
        if (!sharedTurn || typeof getCheckpointedHistory !== 'function') return;
        let stored = sharedTurn.session;
        const windowInfo = await contextWindowProvider?.resolve();
        try {
          const result = await maybeJitCompactForChat?.({
            sessionId,
            session: stored,
            requestMessages: messages,
            sessionStore,
            base: LMSTUDIO_BASE,
            apiKey: constants.LMSTUDIO_API_KEY,
            contextWindowProvider,
            compactAfterTurns: 8,
            signal,
          });
          if (result?.session) stored = result.session;
        } catch (error) {
          console.log(`[penny:compaction] deferred (${error?.code || 'unavailable'})`);
        }
        const continuity = getCheckpointedHistory(stored, windowInfo?.budgetTokens || 26214);
        if (!continuity) return;
        messages = sanitizeChatMessages(continuity.messages);
        promptMemories = {
          ...(promptMemories || {}),
          jitCompactionCheckpoint: continuity.checkpointBlock,
          lmStudioThread: null,
        };
      }
      const matchedBooks = Array.isArray(runtimeMemoryContext.retrieval?.books) ? runtimeMemoryContext.retrieval.books : [];
      const researchLedgerRendered = deriveResearchLedgerRendered(
        runtimeMemoryContext.promptTruth,
        preferRenderedCompatibilityBoolean(
          runtimeMemoryContext.researchLedgerRendered,
          runtimeMemoryContext.researchLedgerPromptInjected,
          false,
        ),
      );
      let epistemics = runtimeMemoryContext.epistemics || null;
      let synthesis = runtimeMemoryContext.synthesis || null;
      if (!statelessConsult) {
        saveStoredMemory(sessionId, memories);
        sessionState.turns += 1;
        sessionState.memory.push({ role: 'user', content: userText, ts: Date.now() });
        if (sessionState.memory.length > 12) sessionState.memory = sessionState.memory.slice(-12);
      }

      let text;
      let backend = 'local-lmstudio';
      let usedFallback = false;
      let shadowError = '';
      let toolsUsed = [];
      let toolRecords = [];
      let toolOutcome = null;
      let toolEvidenceFacts = [];
      let repair = null;
      let responseLimit = null;
      let cleanup = null;
      let cleanupTransform = null;
      let reasoningContract = null;
      let reasoning = null;
      let localLane = 'chat';
      let requestedModel = '';
      let resolvedModel = '';
      let executionPath = requestedMode === 'shadow' ? 'shadow' : 'llm-chat';
      let laneFallback = false;
      let modelUsed = requestedMode === 'shadow';
      let canonicalFactsPresent = false;
      let canonicalOverrideActive = false;
      const semanticMemoryReady = runtimeMemoryContext.semanticMemory?.ready === true;
      const semanticMemoryMode = runtimeMemoryContext.semanticMemory?.mode || 'disabled';

      async function prepareLocalPrompt(signal) {
        if (!contextWindowProvider || typeof contextWindowProvider.resolve !== 'function') {
          throw createProviderError({
            code: 'context_window_unknown',
            provider: localLlmBackend,
            operation: 'context-window',
          });
        }
        const contextWindowInfo = await contextWindowProvider.resolve({
          modelId: LMSTUDIO_MODEL,
          observationKey: protocolContext.turnId,
        });
        if (!contextWindowInfo || contextWindowInfo.ok === false || !Number.isFinite(contextWindowInfo.windowTokens)) {
          throw createProviderError({
            code: 'context_window_unknown',
            provider: localLlmBackend,
            operation: 'context-window',
            reasonCode: String(contextWindowInfo?.reason || 'unknown').replace(/[^a-z0-9_]/gi, '_').toLowerCase(),
          });
        }
        const renderDurableCheckpoints = () => {
          let durableSession = null;
          try {
            durableSession = sessionStore?.getSession?.(sessionId) || null;
          } catch {
            // Legacy/stateless chat callers may supply a conversation id
            // without owning a durable session. They simply have no
            // checkpoint to render; durable session routes stay strict.
          }
          const block = renderSessionCheckpointsForPrompt(durableSession?.compaction || {});
          if (block) {
            promptMemories = {
              ...(promptMemories || {}),
              conversationCompactionCheckpoint: block,
            };
          }
          return block;
        };
        renderDurableCheckpoints();
        try {
          const jit = await maybeJitCompactForChat?.({
            sessionId,
            requestMessages: messages,
            sessionStore,
            base: LMSTUDIO_BASE,
            budgetTokens: null,
            contextWindowInfo,
            maxOutputTokens: LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS || LMSTUDIO_MAX_OUTPUT_TOKENS,
            signal,
          });
          if (jit?.note) {
            renderDurableCheckpoints();
            messages = hydrateDurableSessionMessages({
              session: sessionStore?.getSession?.(sessionId),
              incomingMessages: messages,
              currentTurnId: protocolContext.turnId,
            });
          }
        } catch (error) {
          if (error?.code === 'context_window_unknown' || error?.code === 'context_budget_exhausted') throw error;
          // Model-driven JIT compaction remains best-effort; the explicit
          // emergency trim is the auditable last resort for this turn.
        }
        return contextWindowInfo;
      }

      if (wantsStream) {
        beginEventStream(res);
        if (typeof req.setTimeout === 'function') req.setTimeout(0);
        if (typeof res.setTimeout === 'function') res.setTimeout(0);
        if (req.socket && typeof req.socket.setTimeout === 'function') req.socket.setTimeout(0);
        const protocolEvents = createProtocolEventWriter({
          res,
          context: protocolContext,
          sendEvent: sendEventStream,
        });
        const keepAlive = startEventStreamKeepAlive(res, {
          sendEvent: (_target, event, payload) => protocolEvents.send(event, payload),
        });
        const turnCancellation = createTurnCancellationScope({ turnId: protocolContext.turnId });
        if (sharedTurn) {
          turnCancellation.register('persistence', () => {
            try { sharedTurn = sessionStore.cancelTurn({ sessionId, turnId: sharedTurn.turn.id }); } catch {}
          });
        }
        const releaseTurnRegistration = turnRegistry?.register?.({
          turnId: protocolContext.turnId,
          sessionId,
          scope: turnCancellation,
        }) || (() => {});
        const clientDisconnect = bindClientDisconnectAbort(req, res, {
          abort: () => turnCancellation.cancel('client-disconnected'),
        });
        // run_shell approval bridge: this turn's client declared
        // capabilities.shellApproval and holds the SSE stream, so parked asks
        // leave as `approval.shell` events and return via the resolve route.
        // A turn cancel (or client disconnect, which triggers it) settles any
        // ask still parked for this session — a dead stream must not hang.
        if (shellApprovalBridge) {
          turnCancellation.register('tools', () => {
            try { shellApprovalBridge.cancelPendingForSession(sessionId, 'turn-cancelled', protocolContext.turnId); } catch {}
          });
        }
        const firstTokenStartedAt = Date.now();
        let firstTokenSeen = false;
        const forwardStreamEvent = createStreamEventForwarder((evt) => {
          if (clientDisconnect.isClosed()) return;
          if (evt?.type === 'message.delta') {
            if (!firstTokenSeen) {
              firstTokenSeen = true;
              recordMeasuredStage(performanceTracker, 'firstToken', firstTokenStartedAt, {
                source: 'stream-event',
                note: 'First streamed token reached the browser.',
                available: true,
              });
            }
            protocolEvents.send('message.delta', {
              content: evt.content || '',
              text: evt.text || '',
            });
          } else if (evt?.type === 'status') {
            protocolEvents.send('status', {
              stage: evt.stage || '',
              label: evt.label || '',
            });
          } else if (evt?.type === 'thinking.delta') {
            // Only produced when this client asked to see it.
            protocolEvents.send('thinking.delta', { content: evt.content || '' });
          } else if (evt?.type === 'tool') {
            protocolEvents.send('tool', evt);
          } else if (evt?.type === 'job') {
            protocolEvents.send('job', { job: evt.job });
          } else if (evt?.type === 'approval.shell') {
            // run_shell parked ask: clients that declared shellApproval read
            // the id from this event and settle it via the resolve route.
            protocolEvents.send('approval.shell', {
              id: evt.id || '',
              command: evt.command || '',
              cwd: evt.cwd ?? null,
              risk: evt.risk || 'plain',
              reason: evt.reason || '',
              suggestedPrefix: evt.suggestedPrefix || '',
              ...(evt.kind ? { kind: evt.kind, title: evt.title || '' } : {}),
              sessionId: evt.sessionId || '',
              turnId: evt.turnId || '',
            });
          } else if (evt?.type === 'stream.reset') {
            protocolEvents.send('stream.reset', {
              reason: evt.reason || 'transport-retry',
            });
          }
        });

        try {
          forwardStreamEvent({ type: 'status', stage: 'accepted', label: 'link open' });
          if (requestedMode === 'local') {
            const modelRoundTripStartedAt = Date.now();
            await prepareLocalHistory(turnCancellation.signal);
            // The shell gate only trusts a capability the client actually
            // declared on THIS turn body; absent/false fails closed to deny.
            const shellTurnContext = shellApprovalBridge ? {
              sessionId,
              turnId: protocolContext.turnId,
              capabilities: { shellApproval: payload?.capabilities?.shellApproval === true && wantsStream },
              emitApproval: (evt) => forwardStreamEvent(evt),
            } : null;
            const runLocalTurn = () => images.length && !streamImageTurns
              ? runLmStudioLocalSmart({
                  userText,
                  sessionId,
                  messages,
                  memories: promptMemories,
                  image: imagePayload,
                  file: fileAttachment,
                  abortSignal: turnCancellation.signal,
                  laneSelection,
                  latencyBudget: runtimeMemoryContext.latencyBudget,
                })
              : streamLmStudioLocalSmart({
                  userText,
                  sessionId,
                  messages,
                  memories: promptMemories,
                  image: imagePayload,
                  file: fileAttachment,
                  abortSignal: turnCancellation.signal,
                  laneSelection,
                  latencyBudget: runtimeMemoryContext.latencyBudget,
                  thinkingLevel: String(payload?.thinking || ''),
                  showThinking: payload?.showThinking === true,
                  onEvent: (evt) => {
                    forwardStreamEvent(evt);
                  },
                });
            const result = shellTurnContext
              ? await shellApprovalBridge.withShellContext(shellTurnContext, runLocalTurn)
              : await runLocalTurn();
            mergePerformanceTracker(performanceTracker, result?.performance);
            text = result.text;
            toolsUsed = Array.isArray(result.toolsUsed) ? result.toolsUsed : [];
            toolRecords = Array.isArray(result.toolRecords) ? result.toolRecords : [];
            toolOutcome = result.toolOutcome && typeof result.toolOutcome === 'object' ? result.toolOutcome : null;
            toolEvidenceFacts = Array.isArray(result.toolEvidenceFacts) ? result.toolEvidenceFacts : [];
            repair = result.repair && typeof result.repair === 'object' ? result.repair : null;
            responseLimit = result.responseLimit && typeof result.responseLimit === 'object' ? result.responseLimit : null;
            cleanup = result.cleanup && typeof result.cleanup === 'object' ? result.cleanup : null;
            cleanupTransform = result.cleanupTransform && typeof result.cleanupTransform === 'object' ? result.cleanupTransform : null;
            reasoningContract = result.reasoningContract && typeof result.reasoningContract === 'object'
              ? result.reasoningContract
              : null;
            // Capture persisted reasoning for durable storage (independent of delivery visibility).
            reasoning = result.reasoning && typeof result.reasoning === 'object' ? result.reasoning : null;
            epistemics = result.epistemics || epistemics;
            synthesis = result.synthesis || synthesis;
            backend = toolsUsed.length ? 'local-lmstudio-tools' : 'local-lmstudio';
            localLane = result.localLane || 'chat';
            requestedModel = result.requestedModel || '';
            resolvedModel = result.resolvedModel || '';
            executionPath = result.executionPath || (localLane === 'tool' ? 'deterministic-tool' : 'llm-chat');
            laneFallback = result.laneFallback === true;
            modelUsed = result.modelUsed !== false;
            canonicalFactsPresent = result.canonicalFactsPresent === true;
            canonicalOverrideActive = result.canonicalOverrideActive === true;
            if (modelUsed) {
              recordMeasuredStage(performanceTracker, 'modelRoundTrip', modelRoundTripStartedAt, {
                source: 'lmstudio-route',
                transport: String(backend || 'local-lmstudio').trim(),
                note: 'LM Studio completed the turn.',
              });
            } else {
              recordPerformanceStage(performanceTracker, 'modelRoundTrip', {
                available: false,
                source: executionPath,
                note: 'Turn completed without invoking the model.',
                transport: '',
              });
            }
          } else if (!OPENCLAW_ENABLED) {
            protocolEvents.send('error', {
              error: 'Shadow brain requested but not enabled on the server.',
              meta: {
                requestedMode,
                backend: 'shadow-unavailable',
                shadowEnabled: false,
                usedFallback: false,
              },
            });
            res.end();
            return true;
          } else {
            const modelRoundTripStartedAt = Date.now();
            text = await runOpenClawShadow({
              sessionId,
              userText: promptUserText,
              messages,
              memories: promptMemories,
              abortSignal: turnCancellation.signal,
            });
            recordMeasuredStage(performanceTracker, 'modelRoundTrip', modelRoundTripStartedAt, {
              source: 'shadow-route',
              transport: 'openclaw-shadow',
              note: 'Shadow runtime completed the turn.',
            });
            backend = 'openclaw-shadow';
            executionPath = 'shadow';
            modelUsed = true;
          }

          text = retagAssistantReply(text, '', {
            balanceMood: true,
            previousMood: sessionState.lastMood,
          });
          if (requestedMode === 'local' && images.length && !clientDisconnect.isClosed()) {
            forwardStreamEvent({ type: 'status', stage: 'image.reply.ready', label: 'replying' });
            forwardStreamEvent({ type: 'message.delta', content: text, text });
          }
          if (requestedMode === 'shadow' && !clientDisconnect.isClosed()) {
            forwardStreamEvent({ type: 'message.delta', content: text, text });
          }

          if (clientDisconnect.isClosed() || !turnCancellation.canFinalize()) return true;
          text = linkReadWebSources(text, userText, toolRecords);
          if (!statelessConsult) text = linkConfirmedWorkspaceWrites(text, userText, toolRecords, req);
          if (sharedTurn) {
            sharedTurn = sessionStore.completeTurn({
              sessionId,
              turnId: sharedTurn.turn.id,
              continuityReceipts: collectContinuityReceipts(toolRecords),
              assistantMessage: {
                id: `assistant_${sharedTurn.turn.id}`,
                role: 'assistant',
                content: stripReplyMoodTags(text),
                mood: sessionState.lastMood,
                toolsUsed,
                // Persist reasoning (independent of visibility). Only attach when it has
                // actual content, mirroring buildPersistedThinking's emptiness guard.
                thinking: (reasoning && (reasoning.text || reasoning.summary || reasoning.providerState)) ? reasoning : undefined,
              },
            });
          }
          if (typeof setActiveSessionAuthority === 'function') {
            try { setActiveSessionAuthority(null); } catch { /* noop */ }
          }
          if (!statelessConsult) recordAssistantTurn(text);
          const archiveEligible = !statelessConsult && (requestedMode === 'shadow' || localLane === 'chat');
          const ledgerState = statelessConsult ? {
            researchLedgerUpdate: { status: 'skipped', reason: 'stateless-read-only-consult', context: null, topic: null },
            researchLedgerContext: runtimeMemoryContext?.researchLedger || null,
          } : finalizeLedgerState({
            runtimeMemoryContext,
            sessionId,
            requestedMode,
            localLane,
            userText,
            assistantText: text,
            toolOutcome,
            toolRecords,
            provenance: turnProvenance,
            backend,
          });
          const readiness = buildTurnReadiness({
            requestedMode,
            selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
            resolvedModel,
            semanticMemoryReady,
            semanticMemoryMode,
            usedFallback,
            laneFallback,
            modelUsed,
          });
          const performance = finalizePerformanceTracker(performanceTracker);
          const artifact = buildRouteArtifact({
            sessionId,
            selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
            requestedMode,
            reason: requestedMode === 'shadow' ? 'shadow-mode-requested' : String(laneSelection.reason || ''),
            backend,
            executionPath,
            usedFallback,
            laneFallback,
            requestedModel,
            resolvedModel,
            semanticMemoryReady,
            semanticMemoryMode,
            toolsUsed,
            toolOutcome,
            toolRecords,
            toolEvidenceFacts,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            cleanup,
            cleanupTransform,
            reasoningContract,
            canonicalFactsPresent,
            canonicalOverrideActive,
            repair,
            epistemics,
            synthesis,
            performance,
            readiness,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
            researchLedgerRendered,
            researchLedgerPromptInjected: researchLedgerRendered,
            researchLedgerUpdate: ledgerState.researchLedgerUpdate,
            shadowEnabled: OPENCLAW_ENABLED === true,
            shadowError,
            mood: sessionState.lastMood,
            archiveEligible,
          });
          const routedMemory = statelessConsult ? memories : persistRoutedMemory({
            sessionId,
            memories,
            selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
            requestedMode,
            reason: requestedMode === 'shadow' ? 'shadow-mode-requested' : String(laneSelection.reason || ''),
            backend,
            executionPath,
            usedFallback,
            laneFallback,
            requestedModel,
            resolvedModel,
            semanticMemoryReady,
            semanticMemoryMode,
            toolsUsed,
            toolOutcome,
            toolRecords,
            toolEvidenceFacts,
            retrieval: runtimeMemoryContext.retrieval,
            archiveContext: runtimeMemoryContext.archiveContext,
            researchLedgerContext: runtimeMemoryContext.researchLedger,
            matchedBooks,
            cleanup,
            cleanupTransform,
            reasoningContract,
            canonicalFactsPresent,
            canonicalOverrideActive,
            repair,
            mood: sessionState.lastMood,
            shadowError,
            archiveEligible,
            artifact,
            epistemics,
            synthesis,
            performance,
            readiness,
            promptComposition: runtimeMemoryContext.promptComposition,
            promptTruth: runtimeMemoryContext.promptTruth,
            openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
            initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
            turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
            lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
            latencyBudget: runtimeMemoryContext.latencyBudget,
            researchLedgerRendered,
            researchLedgerPromptInjected: researchLedgerRendered,
            researchLedgerUpdate: ledgerState.researchLedgerUpdate,
          });
          if (!statelessConsult) {
            archiveIfEligible({
              sessionId,
              requestedMode,
              localLane,
              selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
              executionPath,
              userText,
              assistantText: text,
              retrieval: runtimeMemoryContext.retrieval,
              promptTruth: runtimeMemoryContext.promptTruth,
              artifact,
              researchLedgerUpdate: ledgerState.researchLedgerUpdate,
              provenance: turnProvenance,
              reviewCandidates: turnReviewCandidates,
            });
          }
          if (!clientDisconnect.isClosed() && turnCancellation.canFinalize()) {
            protocolEvents.send('done', {
              text,
              memory: routedMemory,
              ...(sharedTurn ? { session: { id: sharedTurn.session.id, revision: sharedTurn.session.revision } } : {}),
              meta: buildResponseMeta({
                statelessConsult,
                mood: sessionState.lastMood,
                turns: sessionState.turns,
                backend,
                requestedMode,
                usedFallback,
                localLane,
                requestedModel,
                resolvedModel,
                executionPath,
                laneFallback,
                semanticMemoryReady,
                semanticMemoryMode,
                researchLedgerRendered,
                researchLedgerPromptInjected: researchLedgerRendered,
                researchLedgerUpdate: ledgerState.researchLedgerUpdate,
                toolsUsed,
                toolOutcome,
                repair,
                responseLimit,
                artifact,
                performance,
                readiness,
                reasoningContract,
                shadowError,
              }),
            });
            observeTurn(req, protocolContext, {
              sessionId,
              adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
              fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
              lane: requestedMode === 'shadow' ? 'shadow' : localLane,
              provider: backend,
              model: resolvedModel,
              executionPath,
              tools: toolRecords.length ? toolRecords : toolsUsed,
              performance,
              terminalState: 'completed',
              retry: Boolean(String(payload.retryOf || '')),
              idempotency: Boolean(String(payload.idempotencyKey || '')),
            });
            turnCancellation.complete();
          }
          res.end();
          return true;
        } catch (error) {
          if (turnCancellation.snapshot().state === 'cancelled') {
            if (!clientDisconnect.isClosed()) {
              protocolEvents.send('cancelled', {
                reason: turnCancellation.snapshot().reason || 'client-cancelled',
                ...(sharedTurn ? { session: { id: sharedTurn.session.id, revision: sharedTurn.session.revision } } : {}),
              });
              observeTurn(req, protocolContext, {
                sessionId,
                adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
                fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
                lane: requestedMode === 'shadow' ? 'shadow' : localLane,
                provider: backend,
                model: resolvedModel,
                executionPath,
                tools: toolRecords.length ? toolRecords : toolsUsed,
                performance: finalizePerformanceTracker(performanceTracker),
                terminalState: 'cancelled',
                retry: Boolean(String(payload.retryOf || '')),
                idempotency: Boolean(String(payload.idempotencyKey || '')),
              });
              res.end();
            }
            return true;
          }
          if (sharedTurn && sharedTurn.turn.status === 'in_progress') {
            try { sharedTurn = sessionStore.failTurn({ sessionId, turnId: sharedTurn.turn.id }); } catch {}
          }
          if (typeof setActiveSessionAuthority === 'function') {
            try { setActiveSessionAuthority(null); } catch { /* noop */ }
          }
          const publicFailure = publicProviderFailure(error, {
            provider: requestedMode === 'local' ? localLlmBackend : 'openclaw',
            operation: requestedMode === 'local' ? 'chat-stream' : 'shadow-stream',
          });
          if (!clientDisconnect.isClosed()) {
            protocolEvents.send('error', {
              error: requestedMode === 'local' ? `Local ${localRuntimeLabel} brain failed.` : 'Penny chat route failed.',
              detail: publicFailure.message,
              code: publicFailure.code,
              retryable: publicFailure.retryable,
              providerFailure: publicFailure,
              ...(sharedTurn ? { session: { id: sharedTurn.session.id, revision: sharedTurn.session.revision } } : {}),
              meta: {
                requestedMode,
                backend: requestedMode === 'local' ? 'local-lmstudio-failed' : backend,
                shadowEnabled: OPENCLAW_ENABLED,
                usedFallback: false,
                localLane,
                requestedModel,
                resolvedModel,
                laneFallback,
                toolsUsed,
                ...(shadowError ? { shadowError: publicFailure.message } : {}),
              },
            });
            observeTurn(req, protocolContext, {
              sessionId,
              adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
              fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
              lane: requestedMode === 'shadow' ? 'shadow' : localLane,
              provider: requestedMode === 'local' ? localLlmBackend : 'openclaw',
              model: resolvedModel,
              executionPath,
              tools: toolRecords.length ? toolRecords : toolsUsed,
              performance: finalizePerformanceTracker(performanceTracker),
              terminalState: 'error',
              publicCode: publicFailure.code,
              retry: Boolean(String(payload.retryOf || '')),
              idempotency: Boolean(String(payload.idempotencyKey || '')),
            });
            res.end();
          }
          return true;
        } finally {
          clearInterval(keepAlive);
          clientDisconnect.cleanup();
          releaseTurnRegistration();
        }
      }

      const turnCancellation = createTurnCancellationScope({ turnId: protocolContext.turnId });
      if (sharedTurn) {
        turnCancellation.register('persistence', () => {
          try { sharedTurn = sessionStore.cancelTurn({ sessionId, turnId: sharedTurn.turn.id }); } catch {}
        });
      }
      const releaseTurnRegistration = turnRegistry?.register?.({
        turnId: protocolContext.turnId,
        sessionId,
        scope: turnCancellation,
      }) || (() => {});
      const clientDisconnect = bindClientDisconnectAbort(req, res, {
        abort: () => turnCancellation.cancel('client-disconnected'),
      });
      try {
        if (requestedMode === 'local') {
          try {
            const modelRoundTripStartedAt = Date.now();
            await prepareLocalHistory(turnCancellation.signal);
            const result = await runLmStudioLocalSmart({
              userText,
              sessionId,
              messages,
              memories: promptMemories,
              image: imagePayload,
              file: fileAttachment,
              abortSignal: turnCancellation.signal,
              laneSelection,
              latencyBudget: runtimeMemoryContext.latencyBudget,
            });
            mergePerformanceTracker(performanceTracker, result?.performance);
            if (clientDisconnect.isClosed()) return true;
            text = result.text;
            toolsUsed = Array.isArray(result.toolsUsed) ? result.toolsUsed : [];
            toolRecords = Array.isArray(result.toolRecords) ? result.toolRecords : [];
            toolOutcome = result.toolOutcome && typeof result.toolOutcome === 'object' ? result.toolOutcome : null;
            toolEvidenceFacts = Array.isArray(result.toolEvidenceFacts) ? result.toolEvidenceFacts : [];
            repair = result.repair && typeof result.repair === 'object' ? result.repair : null;
            responseLimit = result.responseLimit && typeof result.responseLimit === 'object' ? result.responseLimit : null;
            cleanup = result.cleanup && typeof result.cleanup === 'object' ? result.cleanup : null;
            cleanupTransform = result.cleanupTransform && typeof result.cleanupTransform === 'object' ? result.cleanupTransform : null;
            reasoningContract = result.reasoningContract && typeof result.reasoningContract === 'object'
              ? result.reasoningContract
              : null;
            // Capture persisted reasoning for durable storage (independent of delivery visibility).
            reasoning = result.reasoning && typeof result.reasoning === 'object' ? result.reasoning : null;
            epistemics = result.epistemics || epistemics;
            synthesis = result.synthesis || synthesis;
            backend = toolsUsed.length ? 'local-lmstudio-tools' : 'local-lmstudio';
            localLane = result.localLane || 'chat';
            requestedModel = result.requestedModel || '';
            resolvedModel = result.resolvedModel || '';
            executionPath = result.executionPath || (localLane === 'tool' ? 'deterministic-tool' : 'llm-chat');
            laneFallback = result.laneFallback === true;
            modelUsed = result.modelUsed !== false;
            canonicalFactsPresent = result.canonicalFactsPresent === true;
            canonicalOverrideActive = result.canonicalOverrideActive === true;
            if (modelUsed) {
              recordMeasuredStage(performanceTracker, 'modelRoundTrip', modelRoundTripStartedAt, {
                source: 'lmstudio-route',
                transport: 'local-lmstudio',
                note: 'LM Studio completed the turn.',
              });
            } else {
              recordPerformanceStage(performanceTracker, 'modelRoundTrip', {
                available: false,
                source: executionPath,
                note: 'Turn completed without invoking the model.',
                transport: '',
              });
            }
          } catch (error) {
            if (turnCancellation.snapshot().state === 'cancelled') {
              if (!clientDisconnect.isClosed()) {
                sendJson(res, 409, createPublicProtocolError({
                  code: 'turn_cancelled',
                  message: 'The Penny turn was cancelled.',
                  statusCode: 409,
                  context: protocolContext,
                }));
              }
              return true;
            }
            if (clientDisconnect.isClosed()) return true;
            const publicFailure = publicProviderFailure(error, {
              provider: localLlmBackend,
              operation: 'chat',
            });
            sendJson(res, publicFailure.statusCode, {
              error: `Local ${localRuntimeLabel} brain failed.`,
              detail: publicFailure.message,
              code: publicFailure.code,
              retryable: publicFailure.retryable,
              providerFailure: publicFailure,
              meta: {
                requestedMode,
                backend: 'local-lmstudio-failed',
                shadowEnabled: OPENCLAW_ENABLED,
                usedFallback: false,
                localLane,
                requestedModel,
                resolvedModel,
                laneFallback,
                toolsUsed,
                shadowError: publicFailure.message,
              },
            });
            return true;
          }
        } else if (!OPENCLAW_ENABLED) {
          if (clientDisconnect.isClosed()) return true;
          sendJson(res, 503, {
            error: 'Shadow brain requested but not enabled on the server.',
            meta: {
              requestedMode,
              backend: 'shadow-unavailable',
              shadowEnabled: false,
              usedFallback: false,
            },
          });
          return true;
        } else {
          try {
            const modelRoundTripStartedAt = Date.now();
            text = await runOpenClawShadow({
              sessionId,
              userText: promptUserText,
              messages,
              memories: promptMemories,
              abortSignal: turnCancellation.signal,
            });
            recordMeasuredStage(performanceTracker, 'modelRoundTrip', modelRoundTripStartedAt, {
              source: 'shadow-route',
              transport: 'openclaw-shadow',
              note: 'Shadow runtime completed the turn.',
            });
            if (clientDisconnect.isClosed()) return true;
            backend = 'openclaw-shadow';
            executionPath = 'shadow';
            modelUsed = true;
          } catch (error) {
            if (turnCancellation.snapshot().state === 'cancelled') {
              if (!clientDisconnect.isClosed()) {
                sendJson(res, 409, createPublicProtocolError({
                  code: 'turn_cancelled',
                  message: 'The Penny turn was cancelled.',
                  statusCode: 409,
                  context: protocolContext,
                }));
              }
              return true;
            }
            if (clientDisconnect.isClosed()) return true;
            const publicFailure = publicProviderFailure(error, {
              provider: 'openclaw',
              operation: 'shadow-chat',
            });
            sendJson(res, publicFailure.statusCode, {
              error: 'Shadow brain failed, so the reply was blocked instead of silently degrading.',
              detail: publicFailure.message,
              code: publicFailure.code,
              retryable: publicFailure.retryable,
              providerFailure: publicFailure,
              meta: {
                requestedMode,
                backend: 'shadow-failed',
                shadowEnabled: true,
                usedFallback: false,
                shadowError: publicFailure.message,
              },
            });
            return true;
          }
        }

      text = retagAssistantReply(text, '', {
        balanceMood: true,
        previousMood: sessionState.lastMood,
      });
      if (!turnCancellation.canFinalize()) return true;
      text = linkReadWebSources(text, userText, toolRecords);
      if (!statelessConsult) text = linkConfirmedWorkspaceWrites(text, userText, toolRecords, req);
      if (sharedTurn) {
        sharedTurn = sessionStore.completeTurn({
          sessionId,
          turnId: sharedTurn.turn.id,
          continuityReceipts: collectContinuityReceipts(toolRecords),
          assistantMessage: {
            id: `assistant_${sharedTurn.turn.id}`,
            role: 'assistant',
            content: stripReplyMoodTags(text),
            mood: sessionState.lastMood,
            toolsUsed,
          },
        });
      }
      if (!statelessConsult) recordAssistantTurn(text);
      const archiveEligible = !statelessConsult && (requestedMode === 'shadow' || localLane === 'chat');
      const ledgerState = statelessConsult ? {
        researchLedgerUpdate: { status: 'skipped', reason: 'stateless-read-only-consult', context: null, topic: null },
        researchLedgerContext: runtimeMemoryContext?.researchLedger || null,
      } : finalizeLedgerState({
        runtimeMemoryContext,
        sessionId,
        requestedMode,
        localLane,
        userText,
        assistantText: text,
        toolOutcome,
        toolRecords,
        provenance: turnProvenance,
        backend,
      });
      const readiness = buildTurnReadiness({
        requestedMode,
        selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
        resolvedModel,
        semanticMemoryReady,
        semanticMemoryMode,
        usedFallback,
        laneFallback,
        modelUsed,
      });
      const performance = finalizePerformanceTracker(performanceTracker);
      const artifact = buildRouteArtifact({
        sessionId,
        selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
        requestedMode,
        reason: requestedMode === 'shadow' ? 'shadow-mode-requested' : String(laneSelection.reason || ''),
        backend,
        executionPath,
        usedFallback,
        laneFallback,
        requestedModel,
        resolvedModel,
        semanticMemoryReady,
        semanticMemoryMode,
        toolsUsed,
        toolOutcome,
        toolRecords,
        toolEvidenceFacts,
        retrieval: runtimeMemoryContext.retrieval,
        archiveContext: runtimeMemoryContext.archiveContext,
        researchLedgerContext: runtimeMemoryContext.researchLedger,
        matchedBooks,
        cleanup,
        cleanupTransform,
        reasoningContract,
        canonicalFactsPresent,
        canonicalOverrideActive,
        repair,
        epistemics,
        synthesis,
        performance,
        readiness,
        promptComposition: runtimeMemoryContext.promptComposition,
        promptTruth: runtimeMemoryContext.promptTruth,
        openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
        initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
        turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
        lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
        latencyBudget: runtimeMemoryContext.latencyBudget,
        researchLedgerRendered,
        researchLedgerPromptInjected: researchLedgerRendered,
        researchLedgerUpdate: ledgerState.researchLedgerUpdate,
        shadowEnabled: OPENCLAW_ENABLED === true,
        shadowError,
        mood: sessionState.lastMood,
        archiveEligible,
      });

      const savedMemory = statelessConsult ? memories : persistRoutedMemory({
        sessionId,
        memories,
        selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
        requestedMode,
        reason: requestedMode === 'shadow' ? 'shadow-mode-requested' : String(laneSelection.reason || ''),
        backend,
        executionPath,
        usedFallback,
        laneFallback,
        requestedModel,
        resolvedModel,
        semanticMemoryReady,
        semanticMemoryMode,
        toolsUsed,
        toolOutcome,
        toolRecords,
        toolEvidenceFacts,
        retrieval: runtimeMemoryContext.retrieval,
        archiveContext: runtimeMemoryContext.archiveContext,
        researchLedgerContext: runtimeMemoryContext.researchLedger,
        matchedBooks,
        cleanup,
        cleanupTransform,
        reasoningContract,
        canonicalFactsPresent,
        canonicalOverrideActive,
        repair,
        mood: sessionState.lastMood,
        shadowError,
        archiveEligible,
        artifact,
        epistemics,
        synthesis,
        performance,
        readiness,
        promptComposition: runtimeMemoryContext.promptComposition,
        promptTruth: runtimeMemoryContext.promptTruth,
        openLoopPromptBridge: runtimeMemoryContext.openLoopPromptBridge,
        initiativePromptBridge: runtimeMemoryContext.initiativePromptBridge,
        turnStatePromptBridge: runtimeMemoryContext.turnStatePromptBridge,
        lexiconPromptBridge: runtimeMemoryContext.lexiconPromptBridge,
        latencyBudget: runtimeMemoryContext.latencyBudget,
        researchLedgerRendered,
        researchLedgerPromptInjected: researchLedgerRendered,
        researchLedgerUpdate: ledgerState.researchLedgerUpdate,
      });
      if (!statelessConsult) {
        archiveIfEligible({
          sessionId,
          requestedMode,
          localLane,
          selectedLane: requestedMode === 'shadow' ? 'shadow' : localLane,
          executionPath,
          userText,
          assistantText: text,
          retrieval: runtimeMemoryContext.retrieval,
          promptTruth: runtimeMemoryContext.promptTruth,
          artifact,
          researchLedgerUpdate: ledgerState.researchLedgerUpdate,
          provenance: turnProvenance,
          reviewCandidates: turnReviewCandidates,
        });
      }
      if (!turnCancellation.canFinalize()) return true;
      sendJson(res, 200, withProtocolMetadata({
        text,
        memory: savedMemory,
        ...(sharedTurn ? { session: { id: sharedTurn.session.id, revision: sharedTurn.session.revision } } : {}),
        meta: buildResponseMeta({
          statelessConsult,
          mood: sessionState.lastMood,
          turns: sessionState.turns,
          backend,
          requestedMode,
          usedFallback,
          localLane,
          requestedModel,
          resolvedModel,
          executionPath,
          laneFallback,
          semanticMemoryReady,
          semanticMemoryMode,
          researchLedgerRendered,
          researchLedgerPromptInjected: researchLedgerRendered,
          researchLedgerUpdate: ledgerState.researchLedgerUpdate,
          toolsUsed,
          toolOutcome,
          repair,
          responseLimit,
          artifact,
          performance,
          readiness,
          reasoningContract,
          shadowError,
        }),
      }, protocolContext));
      observeTurn(req, protocolContext, {
        sessionId,
        adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
        fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
        lane: requestedMode === 'shadow' ? 'shadow' : localLane,
        provider: backend,
        model: resolvedModel,
        executionPath,
        tools: toolRecords.length ? toolRecords : toolsUsed,
        performance,
        terminalState: 'completed',
        retry: Boolean(String(payload.retryOf || '')),
        idempotency: Boolean(String(payload.idempotencyKey || '')),
      });
      turnCancellation.complete();
      return true;
      } finally {
        clientDisconnect.cleanup();
        releaseTurnRegistration();
      }
    } catch (error) {
      const statusCode = Number(error?.statusCode);
      const responseStatus = statusCode >= 400 && statusCode < 500 ? statusCode : 500;
      sendJson(res, responseStatus, createPublicProtocolError({
        code: error?.code || (responseStatus < 500 ? 'invalid_request' : 'runtime_error'),
        message: responseStatus < 500
          ? String(error?.message || 'The request was invalid.')
          : 'The request could not be completed.',
        statusCode: responseStatus,
        retryable: responseStatus >= 500,
        context: protocolContext,
      }));
      observeTurn(req, protocolContext, {
        sessionId: sessionTurnMatch?.[1] || 'default',
        adapter: statelessConsult ? 'mcp-stateless-consult' : 'penny-client-v1',
        fidelity: statelessConsult ? 'bounded-read-only' : 'canonical',
        lane: 'unresolved',
        provider: 'unresolved',
        model: 'unresolved',
        executionPath: 'request-validation-or-runtime-error',
        performance: finalizePerformanceTracker(performanceTracker),
        terminalState: 'error',
        publicCode: error?.code || (responseStatus < 500 ? 'invalid_request' : 'runtime_error'),
      });
      return true;
    }
  }

  async function handleCapabilitiesRoutes({ req, res, url }) {
    if (!(req.method === 'GET' && url.pathname === '/api/penny/capabilities')) return false;
    const protocolContext = getProtocolRequestContext(req);
    sendJson(res, 200, withProtocolMetadata(buildCapabilities({
      productVersion: PRODUCT_VERSION,
      bootId: RUNTIME_BOOT_ID,
      endpoint: `${url.protocol}//${url.host}`,
      limits: {
        requestBodyBytes: MAX_REQUEST_BODY_BYTES,
        imageBytesEach: MAX_IMAGE_DATA_BYTES,
        imageCount: MAX_IMAGE_ATTACHMENT_COUNT,
        imageBatchBytes: MAX_IMAGE_BATCH_BYTES,
        textAttachmentBytes: MAX_TEXT_ATTACHMENT_BYTES,
      },
      openAiCompatibilityEnabled: PENNY_OPENAI_FACADE_ENABLED,
    }), protocolContext));
    return true;
  }

  async function handleStatusRoutes({ req, res, url }) {
    if (!(req.method === 'GET' && (url.pathname === '/api/penny/status' || url.pathname === '/api/companion/status'))) {
      return false;
    }
    const force = url.searchParams.get('refresh') === '1';
    const protocolContext = getProtocolRequestContext(req);
    const lmStudio = await getLmStudioConnectionStatus({ force });
    const semanticMemory = await getSemanticMemoryStatus({ force, lmStatus: lmStudio });
    const staticEmbedding = typeof getStaticEmbeddingStatus === 'function'
      ? getStaticEmbeddingStatus()
      : null;
    const readiness = buildRuntimeReadiness({ lmStudio, semanticMemory });
    const performance = buildRuntimeStatusPerformance({ lmStudio, semanticMemory });
    sendJson(res, 200, withProtocolMetadata({
      ok: true,
      name: 'Penny',
      turns: sessionState.turns,
      mood: sessionState.lastMood,
      backend: 'local-lmstudio',
      memoryEntries: sessionState.memory.length,
      durableMemoryConfigured: Boolean(MEMORY_FILE),
      memoryArchiveConfigured: Boolean(MEMORY_ARCHIVE_FILE),
      memoryEmbeddingsConfigured: Boolean(MEMORY_EMBEDDINGS_FILE),
      localPathsRedacted: true,
      shadowEnabled: OPENCLAW_ENABLED,
      webSearchEnabled: WEB_SEARCH_ENABLED,
      webAnswerMode: WEB_ANSWER_MODE,
      lmStudioBase: LMSTUDIO_BASE,
      lmStudioEmbedBase: LMSTUDIO_EMBED_BASE || LMSTUDIO_BASE,
      lmStudioNativeBase: LMSTUDIO_NATIVE_BASE,
      lmStudioModel: LMSTUDIO_MODEL,
      localLlmBackend,
      localRuntimeLabel,
      localEndpointBase,
      localLlmTransport: LOCAL_LLM_TRANSPORT,
      responsesChatFallback: RESPONSES_THEN_CHAT_FALLBACK,
      maxOutputTokens: LMSTUDIO_MAX_OUTPUT_TOKENS,
      semanticMemory,
      lmStudio,
      staticEmbedding,
      readiness,
      performance,
    }, protocolContext, { bootId: RUNTIME_BOOT_ID }));
    return true;
  }

  async function handleWorkspaceWriteRoutes({ req, res, url }) {
    if (!url.pathname.startsWith('/api/penny/workspace-writes')) return false;
    if (req.method === 'GET' && url.pathname === '/api/penny/workspace-writes/download') {
      const entry = workspaceDownloads.get(url.searchParams.get('id'));
      if (!entry || entry.owner !== req.pennyClientAuth?.clientId || typeof readWorkspaceDownload !== 'function') {
        sendJson(res, 404, { ok: false, error: 'Workspace download is unavailable.' });
        return true;
      }
      try {
        const { name, data } = await readWorkspaceDownload(entry.path);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${name.replace(/[^a-z0-9._ -]/gi, '_')}"`,
          'Content-Length': data.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(data);
      } catch {
        sendJson(res, 404, { ok: false, error: 'Workspace download is unavailable.' });
      }
      return true;
    }
    if (
      typeof listPendingWorkspaceWrites !== 'function'
      || typeof approvePendingWorkspaceWrite !== 'function'
      || typeof denyPendingWorkspaceWrite !== 'function'
    ) {
      sendJson(res, 503, { ok: false, error: 'Workspace write approval is not available.' });
      return true;
    }
    try {
      if (req.method === 'GET' && url.pathname === '/api/penny/workspace-writes') {
        const listed = listPendingWorkspaceWrites();
        sendJson(res, 200, { ok: true, ...listed });
        for (const write of (Array.isArray(listed?.pending) ? listed.pending : []).slice(0, 24)) {
          writeObservabilityReceipt(buildApprovalReceipt({
            productVersion: PRODUCT_VERSION,
            protocolVersion: req?.pennyProtocolContext?.protocolVersion,
            bootId: RUNTIME_BOOT_ID,
            requestId: req?.pennyProtocolContext?.requestId,
            turnId: req?.pennyProtocolContext?.turnId,
            clientId: req?.pennyClientAuth?.clientId,
            decision: 'requested',
            approvalRequestId: write?.id,
          }));
        }
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/penny/workspace-writes/approve') {
        const body = await parseJsonBody(req);
        const write = approvePendingWorkspaceWrite(body);
        sendJson(res, 200, { ok: true, write });
        writeObservabilityReceipt(buildApprovalReceipt({
          productVersion: PRODUCT_VERSION,
          protocolVersion: req?.pennyProtocolContext?.protocolVersion,
          bootId: RUNTIME_BOOT_ID,
          requestId: req?.pennyProtocolContext?.requestId,
          turnId: req?.pennyProtocolContext?.turnId,
          clientId: req?.pennyClientAuth?.clientId,
          decision: 'granted',
          approvalRequestId: write?.id || body?.id,
        }));
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/penny/workspace-writes/deny') {
        const body = await parseJsonBody(req);
        const write = denyPendingWorkspaceWrite(body);
        sendJson(res, 200, { ok: true, write });
        writeObservabilityReceipt(buildApprovalReceipt({
          productVersion: PRODUCT_VERSION,
          protocolVersion: req?.pennyProtocolContext?.protocolVersion,
          bootId: RUNTIME_BOOT_ID,
          requestId: req?.pennyProtocolContext?.requestId,
          turnId: req?.pennyProtocolContext?.turnId,
          clientId: req?.pennyClientAuth?.clientId,
          decision: 'denied',
          approvalRequestId: write?.id || body?.id,
        }));
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Unsupported workspace write approval route.' });
      return true;
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error).trim() });
      return true;
    }
  }

  async function handleSidecarRoutes({ req, res, url }) {
    const sidecarRoutes = {
      '/api/penny/sidecars/search': 'search',
      '/api/penny/sidecars/docs': 'docs',
      '/api/penny/sidecars/rag': 'docs',
      '/api/penny/sidecars/audio': 'audio',
      '/api/penny/sidecars/tts': 'audio',
    };
    const kind = sidecarRoutes[url.pathname];
    if (!kind) return false;
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Unsupported sidecar workflow route.' });
      return true;
    }
    if (PENNY_ENABLE_REVIEW_SIDECARS !== true) {
      sendJson(res, 410, {
        ok: false,
        error: 'Review sidecar workflows are disabled in this build. Set PENNY_ENABLE_REVIEW_SIDECARS=1 for source/dev harness work.',
      });
      return true;
    }
    if (typeof runSidecarWorkflow !== 'function') {
      sendJson(res, 503, { ok: false, error: 'Sidecar workflows are not available.' });
      return true;
    }
    try {
      const payload = await parseJsonBody(req);
      const workflow = await runSidecarWorkflow(kind, payload);
      const blocked = workflow?.ok === false;
      const failureReason = String(workflow?.failure?.reason || '');
      const statusCode = blocked && failureReason.endsWith('permission_required') ? 403 : 200;
      sendJson(res, statusCode, {
        ok: !blocked,
        workflow,
      });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error?.message || error).trim() });
      return true;
    }
  }

  async function handleRuntimeVoiceRoutes({ req, res, url }) {
    if (!url.pathname.startsWith('/api/penny/voice/')) return false;
    if (!runtimeVoice || typeof runtimeVoice !== 'object') {
      sendJson(res, 503, { ok: false, error: 'Runtime voice is not available.' });
      return true;
    }
    try {
      if (req.method === 'GET' && url.pathname === '/api/penny/voice/status') {
        if (typeof runtimeVoice.getStatus !== 'function') {
          sendJson(res, 503, { ok: false, error: 'Runtime voice status is not available.' });
          return true;
        }
        sendJson(res, 200, await runtimeVoice.getStatus());
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/penny/voice/diagnostics') {
        sendJson(res, 200, { ok: true, diagnostics: latestVoiceDiagnostics });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/penny/voice/diagnostics') {
        latestVoiceDiagnostics = compactVoiceDiagnostics(await parseJsonBody(req));
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/penny/voice/config') {
        if (typeof runtimeVoice.setConfig !== 'function') {
          sendJson(res, 503, { ok: false, error: 'Runtime voice config is not available.' });
          return true;
        }
        const payload = await parseJsonBody(req);
        const configResult = await runtimeVoice.setConfig(payload);
        const status = typeof runtimeVoice.getStatus === 'function'
          ? await runtimeVoice.getStatus()
          : null;
        sendJson(res, 200, { ok: true, ...configResult, status });
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/penny/voice/speech') {
        if (typeof runtimeVoice.synthesizeSpeech !== 'function') {
          sendJson(res, 503, { ok: false, error: 'Runtime voice speech is not available.' });
          return true;
        }
        const payload = await parseJsonBody(req);
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.once?.('close', abort);
        let result;
        try {
          result = await runtimeVoice.synthesizeSpeech({
            text: payload?.text,
            voice: payload?.voice,
            gain: payload?.gain,
            speed: payload?.speed,
            signal: controller.signal,
          });
        } finally {
          res.off?.('close', abort);
        }
        if (res.destroyed) return true;
        const audioBuffer = Buffer.isBuffer(result?.audioBuffer)
          ? result.audioBuffer
          : Buffer.from(result?.audioBuffer || []);
        res.writeHead(200, {
          'Content-Type': result?.contentType || 'audio/wav',
          'Content-Length': audioBuffer.length,
          'Cache-Control': 'no-store',
          'X-Penny-Voice-Provider': result?.provider || 'speaches',
        });
        res.end(audioBuffer);
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Unsupported runtime voice route.' });
      return true;
    } catch (error) {
      if (res.destroyed) return true;
      const rawStatusCode = Number(error?.statusCode || 500);
      const statusCode = Number.isInteger(rawStatusCode) && rawStatusCode >= 400 && rawStatusCode <= 599
        ? rawStatusCode
        : 500;
      sendJson(res, statusCode, {
        ok: false,
        code: error?.code || 'runtime_voice_error',
        error: String(error?.message || error).trim(),
      });
      return true;
    }
  }

  async function handleApiRoute(context) {
    if (await handleCapabilitiesRoutes(context)) return true;
    if (typeof handleRuntimeRoutes === 'function' && await handleRuntimeRoutes(context)) return true;
    if (typeof handleIntegrationRoutes === 'function' && await handleIntegrationRoutes(context)) return true;
    if (typeof handleClientRoutes === 'function' && await handleClientRoutes(context)) return true;
    if (typeof handleSessionRoutes === 'function' && await handleSessionRoutes(context)) return true;
    if (await handleMemoryRoutes(context)) return true;
    if (await handleShadowRoutes(context)) return true;
    if (await handleProviderRoutes(context)) return true;
    if (await handleWebSettingsRoutes(context)) return true;
    if (await handleLmStudioRoutes(context)) return true;
    if (await handleWorkspaceWriteRoutes(context)) return true;
    if (typeof handleShellApprovalRoutes === 'function' && await handleShellApprovalRoutes(context)) return true;
    if (typeof handleFileHistoryRoutes === 'function' && await handleFileHistoryRoutes(context)) return true;
    if (typeof handleJobRoutes === 'function' && await handleJobRoutes(context)) return true;
    if (typeof handleBrowserRoutes === 'function' && await handleBrowserRoutes(context)) return true;
    if (typeof handleConnectionRoutes === 'function' && await handleConnectionRoutes(context)) return true;
    if (typeof handleShelfRoutes === 'function' && await handleShelfRoutes(context)) return true;
    if (typeof handleHearingRoutes === 'function' && await handleHearingRoutes(context)) return true;
    if (await handleRuntimeVoiceRoutes(context)) return true;
    if (await handleSidecarRoutes(context)) return true;
    if (await handleChatRoutes(context)) return true;
    if (await handleStatusRoutes(context)) return true;
    return false;
  }

  return {
    handleApiRoute,
  };
}

module.exports = {
  bindClientDisconnectAbort,
  createPennyRouteHandlers,
};
