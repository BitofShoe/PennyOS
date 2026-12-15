const {
  normalizeEpistemicCaution,
  normalizeArchiveSynthesis,
} = require('./penny-epistemics');
const {
  normalizeConsolidationPacket,
  normalizeProbationState,
} = require('./penny-knowledge-contracts');
const {
  normalizePromptSlotSummary,
} = require('./penny-prompt-stack');
const {
  normalizePromptTruth,
  advisoryPromptTruthChannels,
  preferRenderedCompatibilityBoolean,
  promptTruthRenderedSourceIds,
  promptTruthCandidateSourceIds,
  promptTruthRenderedCount,
  promptTruthCandidateCount,
  promptTruthHeldBackReason,
  promptTruthChannelState,
  hasPromptTruthReceipt,
  deriveResearchLedgerRendered,
} = require('./penny-prompttruth');
const {
  LATENCY_CLASSES,
} = require('./penny-latency-budget');
const {
  buildToolCostHintForToolName,
  normalizeToolCostHint,
} = require('./penny-tool-registry');
const {
  buildTurnStateRetentionPolicy,
  sanitizeTurnStatePromptTextForRetention,
} = require('./penny-turn-state');
const {
  createFrameBudgetReceipt,
  frameBudgetSidecarToBudgetEvent,
  normalizeFrameBudgetSidecarReceipt,
  normalizeFrameBudgetReceipt,
} = require('./penny-frame-budget');
const {
  buildRuntimeContractReceipt,
} = require('./penny-runtime-contract-receipt');
const {
  normalizeReasoningContract,
} = require('./penny-reasoning-contract');
const {
  modelsLookCompatible,
} = require('./penny-local-readiness-summary');

function isAppliedWorkspaceWriteResult(result = {}) {
  if (!result || result.ok !== true) return false;
  const data = result.data && typeof result.data === 'object' ? result.data : {};
  if (data.pendingApproval === true || data.applied === false) return false;
  if (data.applied === true || data.directWrite === true || data.approved === true) return true;
  return data.applied == null && data.pendingApproval == null;
}

const RUNTIME_ARTIFACT_VERSION = 'penny-runtime-artifact.v1';
const TOOL_EVIDENCE_RECEIPT_SCHEMA = 'penny-tool-evidence-receipt.v1';
const TOOL_EVIDENCE_PATHS = new Set([
  'direct_deterministic',
  'direct_single_tool_context_answer',
  'direct_open_ended_sequence',
  'native_tool_loop',
  'manual_tool_loop',
  'write_rescue',
  'semantic_render',
  'artifact_provenance_fallback',
  'unknown',
]);
const TOOL_EVIDENCE_PROMPT_VISIBILITY = new Set(['prompt_visible', 'not_prompt_visible', 'unknown']);
const TOOL_EVIDENCE_NON_PROMPT_USE = new Set(['none', 'deterministic_only', 'provenance_only', 'unknown']);
const TOOL_EVIDENCE_RENDER_FORM = new Set([
  'raw_json',
  'auto_verification_json',
  'summarized_write_rescue',
  'summarized_semantic_core',
  'none',
  'unknown',
]);
const TOOL_EVIDENCE_MODEL_HOP = new Set(['none', 'single', 'multi', 'unknown']);
const HIGH_COST_TOOL_OUTPUT_SHAPES = new Set(['linear-corpus', 'external-page', 'raw-dump', 'unbounded']);
const RAW_DUMP_RISK_TOOL_OUTPUT_SHAPES = new Set(['raw-dump', 'unbounded']);

function trimText(value = '', limit = 220) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, Math.max(limit - 4, 0))).trimEnd()}...`;
}

function trimIso(value = '', fallback = '') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toISOString();
}

function uniqueStrings(values = [], limit = 12) {
  const seen = new Set();
  const output = [];
  for (const value of Array.isArray(values) ? values : []) {
    const text = String(value || '').trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(text);
    if (output.length >= limit) break;
  }
  return output;
}

function normalizeNonNegativeNumber(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return Math.max(0, Number(fallback) || 0);
  return Math.round(parsed);
}

function normalizeNonNegativeFiniteNumber(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return Math.max(0, Number(fallback) || 0);
  return parsed;
}

function normalizeNullableNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function latestIso(values = []) {
  let latest = '';
  let latestMs = -1;
  for (const value of values) {
    const iso = trimIso(value, '');
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    if (ms > latestMs) {
      latestMs = ms;
      latest = iso;
    }
  }
  return latest;
}

function normalizePerformanceStage(raw = {}, defaults = {}) {
  const source = {
    ...(defaults && typeof defaults === 'object' ? defaults : {}),
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  return {
    startedAt: trimIso(source.startedAt, ''),
    finishedAt: trimIso(source.finishedAt, ''),
    durationMs: normalizeNonNegativeNumber(source.durationMs, 0),
    available: source.available === true,
    cacheHit: source.cacheHit === true,
    source: String(source.source || '').trim(),
    note: trimText(source.note || '', 160),
  };
}

function normalizeLatencyClass(value = '') {
  const text = String(value || '').trim();
  if (!text) return LATENCY_CLASSES.CASUAL_COMPANION;
  if (Object.values(LATENCY_CLASSES).includes(text)) return text;
  return LATENCY_CLASSES.CASUAL_COMPANION;
}

function normalizeExecutionPath(value = '', fallback = 'llm-chat') {
  const text = String(value || fallback || '').trim();
  if (['deterministic-tool', 'llm-chat', 'llm-tool-loop', 'shadow'].includes(text)) return text;
  return fallback || 'llm-chat';
}

function normalizeModelUsage(value = '', fallback = 'used') {
  const text = String(value || fallback || '').trim();
  return text === 'not-used' ? 'not-used' : 'used';
}

function normalizeResearchLedgerUpdate(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const requestedStatus = String(value.status || fallback.status || '').trim();
  const status = ['skipped', 'applied', 'failed'].includes(requestedStatus) ? requestedStatus : 'skipped';
  return {
    status,
    reason: trimText(value.reason || fallback.reason || '', 180),
    topicId: trimText(value.topicId || value?.topic?.topicId || fallback.topicId || fallback?.topic?.topicId || '', 140),
    topicLabel: trimText(value.topicLabel || value?.topic?.topicLabel || fallback.topicLabel || fallback?.topic?.topicLabel || '', 180),
  };
}

function normalizeToolOutcomeDebug(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const manualFallbackRaw = value.manualFallback && typeof value.manualFallback === 'object'
    ? value.manualFallback
    : (fallback.manualFallback && typeof fallback.manualFallback === 'object' ? fallback.manualFallback : {});
  const writeRescueRaw = value.writeRescue && typeof value.writeRescue === 'object'
    ? value.writeRescue
    : (fallback.writeRescue && typeof fallback.writeRescue === 'object' ? fallback.writeRescue : {});
  return {
    manualFallback: {
      used: manualFallbackRaw.used === true,
      reasonCode: trimText(manualFallbackRaw.reasonCode || '', 120),
      reason: trimText(manualFallbackRaw.reason || '', 180),
      lastPlannerStatus: trimText(manualFallbackRaw.lastPlannerStatus || '', 80),
      lastDecisionKind: trimText(manualFallbackRaw.lastDecisionKind || '', 40),
      lastDecisionTool: trimText(manualFallbackRaw.lastDecisionTool || '', 120),
      lastDecisionError: trimText(manualFallbackRaw.lastDecisionError || '', 180),
      lastAssistantText: trimText(manualFallbackRaw.lastAssistantText || '', 240),
      invalidReplyCount: normalizeNonNegativeNumber(manualFallbackRaw.invalidReplyCount, 0),
      emptyReplyCount: normalizeNonNegativeNumber(manualFallbackRaw.emptyReplyCount, 0),
    },
    writeRescue: {
      attempted: writeRescueRaw.attempted === true,
      phase: trimText(writeRescueRaw.phase || '', 40),
      status: trimText(writeRescueRaw.status || '', 80),
      responseStatusCode: normalizeNonNegativeNumber(writeRescueRaw.responseStatusCode, 0),
      decisionKind: trimText(writeRescueRaw.decisionKind || '', 40),
      tool: trimText(writeRescueRaw.tool || '', 120),
      argsPath: trimText(writeRescueRaw.argsPath || '', 220),
      parseError: trimText(writeRescueRaw.parseError || '', 180),
      assistantText: trimText(writeRescueRaw.assistantText || '', 240),
      responseBody: '',
    },
  };
}

function normalizeToolOutcome(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const writeIntentRequired = value.writeIntentRequired === true || fallback.writeIntentRequired === true;
  const confirmedWriteCount = normalizeNonNegativeNumber(
    value.confirmedWriteCount,
    fallback.confirmedWriteCount || 0,
  );
  const writeIntentSatisfied = writeIntentRequired
    ? (value.writeIntentSatisfied === true || fallback.writeIntentSatisfied === true)
    : true;
  const debug = normalizeToolOutcomeDebug(value.debug, fallback.debug);
  const debugActive = debug.manualFallback.used === true
    || debug.writeRescue.attempted === true
    || debug.manualFallback.invalidReplyCount > 0
    || debug.manualFallback.emptyReplyCount > 0
    || !!String(debug.manualFallback.lastPlannerStatus || '').trim();
  return {
    writeIntentRequired,
    writeIntentSatisfied,
    confirmedWriteCount,
    failureReason: trimText(value.failureReason || fallback.failureReason || '', 120),
    ...(value.interrupted === true || fallback.interrupted === true ? { interrupted: true } : {}),
    debug: debugActive ? debug : null,
  };
}

function normalizeToolEvidenceEnum(value, allowedValues, fallback = 'unknown') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  return allowedValues.has(text) ? text : fallback;
}

function toolCostHintFromToolRecord(toolRecord = {}) {
  const explicitHint = normalizeToolCostHint(toolRecord?.toolCostHint);
  if (explicitHint) return explicitHint;
  return buildToolCostHintForToolName(toolRecord?.name || '');
}

function normalizeToolEvidenceSourceRef(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const toolRecordIndex = Number.isInteger(value.toolRecordIndex)
    ? value.toolRecordIndex
    : (Number.isInteger(fallback.toolRecordIndex) ? fallback.toolRecordIndex : -1);
  const toolName = trimText(value.toolName || fallback.toolName || '', 120);
  const target = trimText(value.target || fallback.target || '', 220);
  const toolCostHint = normalizeToolCostHint(value.toolCostHint) || normalizeToolCostHint(fallback.toolCostHint);
  if (toolRecordIndex < 0 && !toolName && !target) return null;
  const normalized = {};
  if (toolRecordIndex >= 0) normalized.toolRecordIndex = toolRecordIndex;
  if (toolName) normalized.toolName = toolName;
  if (target) normalized.target = target;
  if (toolCostHint) normalized.toolCostHint = toolCostHint;
  return normalized;
}

function buildToolEvidenceSourceRefFromToolRecord(toolRecord = {}, toolRecordIndex = -1) {
  const data = toolRecord?.result?.data && typeof toolRecord.result.data === 'object'
    ? toolRecord.result.data
    : {};
  return normalizeToolEvidenceSourceRef({
    toolRecordIndex,
    toolName: toolRecord?.name || '',
    target: data.path || data.url || data.requestedUrl || '',
    toolCostHint: toolCostHintFromToolRecord(toolRecord),
  });
}

function normalizeToolEvidenceReceiptItem(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const sourceRefsRaw = Array.isArray(value.sourceRefs)
    ? value.sourceRefs
    : (Array.isArray(fallback.sourceRefs) ? fallback.sourceRefs : []);
  return {
    path: normalizeToolEvidenceEnum(value.path || fallback.path, TOOL_EVIDENCE_PATHS),
    promptVisibility: normalizeToolEvidenceEnum(
      value.promptVisibility || fallback.promptVisibility,
      TOOL_EVIDENCE_PROMPT_VISIBILITY,
    ),
    nonPromptUse: normalizeToolEvidenceEnum(
      value.nonPromptUse || fallback.nonPromptUse,
      TOOL_EVIDENCE_NON_PROMPT_USE,
    ),
    renderForm: normalizeToolEvidenceEnum(
      value.renderForm || fallback.renderForm,
      TOOL_EVIDENCE_RENDER_FORM,
    ),
    modelHop: normalizeToolEvidenceEnum(
      value.modelHop || fallback.modelHop,
      TOOL_EVIDENCE_MODEL_HOP,
    ),
    sourceRefs: sourceRefsRaw
      .map((item, index) => normalizeToolEvidenceSourceRef(item, fallback.sourceRefs?.[index]))
      .filter(Boolean)
      .slice(0, 12),
    truncated: value.truncated === true || fallback.truncated === true,
  };
}

function summarizeToolEvidenceReceiptItems(items = []) {
  const sourceRecordIndexes = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    for (const ref of Array.isArray(item?.sourceRefs) ? item.sourceRefs : []) {
      if (Number.isInteger(ref?.toolRecordIndex) && ref.toolRecordIndex >= 0) {
        sourceRecordIndexes.add(ref.toolRecordIndex);
      }
    }
  }
  const normalizedItems = Array.isArray(items) ? items : [];
  return {
    toolRecordCount: sourceRecordIndexes.size,
    itemCount: normalizedItems.length,
    promptVisibleItemCount: normalizedItems.filter((item) => item.promptVisibility === 'prompt_visible').length,
    deterministicOnlyItemCount: normalizedItems.filter((item) => item.nonPromptUse === 'deterministic_only').length,
    provenanceOnlyItemCount: normalizedItems.filter((item) => item.nonPromptUse === 'provenance_only').length,
    unknownItemCount: normalizedItems.filter((item) => (
      item.path === 'unknown'
      || item.promptVisibility === 'unknown'
      || item.nonPromptUse === 'unknown'
      || item.renderForm === 'unknown'
      || item.modelHop === 'unknown'
    )).length,
    rawJsonItemCount: normalizedItems.filter((item) => item.renderForm === 'raw_json').length,
    autoVerificationItemCount: normalizedItems.filter((item) => item.renderForm === 'auto_verification_json').length,
    summarizedItemCount: normalizedItems.filter((item) => String(item.renderForm || '').startsWith('summarized_')).length,
    multiHopItemCount: normalizedItems.filter((item) => item.modelHop === 'multi').length,
  };
}

function sameToolEvidenceRecordIndexes(left = [], right = []) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function appendToolEvidenceFact(toolEvidenceFacts = [], fact = null) {
  const existingFacts = Array.isArray(toolEvidenceFacts) ? toolEvidenceFacts : [];
  if (!fact || typeof fact !== 'object') return existingFacts;
  const alreadyPresent = existingFacts.some((entry = {}) => (
    String(entry.path || '').trim() === fact.path
    && String(entry.promptVisibility || '').trim() === fact.promptVisibility
    && String(entry.nonPromptUse || '').trim() === fact.nonPromptUse
    && String(entry.renderForm || '').trim() === fact.renderForm
    && String(entry.modelHop || '').trim() === fact.modelHop
    && sameToolEvidenceRecordIndexes(entry.toolRecordIndexes, fact.toolRecordIndexes)
  ));
  if (alreadyPresent) return existingFacts;
  return [...existingFacts, fact];
}

function buildToolEvidenceReceipt({
  toolEvidenceFacts = [],
  toolRecords = [],
} = {}) {
  if (!Array.isArray(toolEvidenceFacts) || !toolEvidenceFacts.length) return null;
  const items = toolEvidenceFacts.map((fact = {}) => {
    const rawIndexes = Array.isArray(fact?.toolRecordIndexes)
      ? fact.toolRecordIndexes
      : (Number.isInteger(fact?.toolRecordIndex) ? [fact.toolRecordIndex] : []);
    const sourceRefs = rawIndexes
      .map((index) => {
        if (!Number.isInteger(index) || index < 0) return null;
        return buildToolEvidenceSourceRefFromToolRecord(toolRecords[index], index);
      })
      .filter(Boolean);
    return normalizeToolEvidenceReceiptItem({
      ...fact,
      sourceRefs,
      truncated: fact?.truncated === true,
    });
  });
  return {
    schema: TOOL_EVIDENCE_RECEIPT_SCHEMA,
    summary: summarizeToolEvidenceReceiptItems(items),
    items,
  };
}

function normalizeToolCostSummary(raw = null, defaults = null) {
  const value = raw && typeof raw === 'object' ? raw : null;
  const fallback = defaults && typeof defaults === 'object' ? defaults : null;
  if (!value && !fallback) return null;
  const source = value || fallback || {};
  return {
    highCostToolCalls: normalizeNonNegativeNumber(source.highCostToolCalls, 0),
    rawDumpRisk: source.rawDumpRisk === true || normalizeNonNegativeNumber(source.rawDumpRisk, 0) > 0,
    externalSourceCalls: normalizeNonNegativeNumber(source.externalSourceCalls, 0),
    boundedListCalls: normalizeNonNegativeNumber(source.boundedListCalls, 0),
  };
}

function buildToolCostSummary(toolRecords = []) {
  const summary = {
    highCostToolCalls: 0,
    rawDumpRisk: false,
    externalSourceCalls: 0,
    boundedListCalls: 0,
  };
  let hintedToolCalls = 0;
  for (const record of Array.isArray(toolRecords) ? toolRecords : []) {
    const hint = toolCostHintFromToolRecord(record);
    if (!hint) continue;
    hintedToolCalls += 1;
    if (HIGH_COST_TOOL_OUTPUT_SHAPES.has(hint.outputCostShape)) {
      summary.highCostToolCalls += 1;
    }
    if (RAW_DUMP_RISK_TOOL_OUTPUT_SHAPES.has(hint.outputCostShape)) {
      summary.rawDumpRisk = true;
    }
    if (hint.sourceShape === 'external-source') {
      summary.externalSourceCalls += 1;
    }
    if (hint.outputCostShape === 'bounded-list') {
      summary.boundedListCalls += 1;
    }
  }
  return hintedToolCalls ? summary : null;
}

function normalizeToolEvidenceReceipt(raw = null, defaults = null) {
  const value = raw && typeof raw === 'object' ? raw : null;
  const fallback = defaults && typeof defaults === 'object' ? defaults : null;
  if (!value && !fallback) return null;
  const source = value || fallback || {};
  const itemDefaults = Array.isArray(fallback?.items) ? fallback.items : [];
  const itemsRaw = Array.isArray(source.items) ? source.items : [];
  const items = itemsRaw
    .map((item, index) => normalizeToolEvidenceReceiptItem(item, itemDefaults[index]))
    .filter(Boolean)
    .slice(0, 12);
  return {
    schema: TOOL_EVIDENCE_RECEIPT_SCHEMA,
    summary: summarizeToolEvidenceReceiptItems(items),
    items,
  };
}

function normalizePerformance(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const archiveRaw = { ...(fallback.archiveRetrieval || {}), ...(raw.archiveRetrieval || {}) };
  const semanticRenderRaw = { ...(fallback.semanticRender || {}), ...(raw.semanticRender || {}) };
  const modelRoundTripRaw = { ...(fallback.modelRoundTrip || {}), ...(raw.modelRoundTrip || {}) };
  return {
    latencyClass: normalizeLatencyClass(raw.latencyClass || fallback.latencyClass),
    request: normalizePerformanceStage(raw.request, fallback.request),
    promptAssembly: normalizePerformanceStage(raw.promptAssembly, fallback.promptAssembly),
    archiveRetrieval: {
      ...normalizePerformanceStage(archiveRaw, fallback.archiveRetrieval),
      sessionItems: normalizeNonNegativeNumber(archiveRaw.sessionItems, 0),
      globalItems: normalizeNonNegativeNumber(archiveRaw.globalItems, 0),
      semanticReady: archiveRaw.semanticReady === true,
      reasonCode: String(archiveRaw.reasonCode || '').trim(),
    },
    semanticRender: {
      ...normalizePerformanceStage(semanticRenderRaw, fallback.semanticRender),
      attempted: semanticRenderRaw.attempted === true,
      used: semanticRenderRaw.used === true,
    },
    modelResolution: normalizePerformanceStage(raw.modelResolution, fallback.modelResolution),
    semanticProbe: normalizePerformanceStage(raw.semanticProbe, fallback.semanticProbe),
    firstToken: {
      ...normalizePerformanceStage(raw.firstToken, fallback.firstToken),
      available: raw?.firstToken?.available === true
        || fallback?.firstToken?.available === true
        || Number.isFinite(Number(raw?.firstToken?.durationMs))
        || Number.isFinite(Number(fallback?.firstToken?.durationMs)),
    },
    modelRoundTrip: {
      ...normalizePerformanceStage(modelRoundTripRaw, fallback.modelRoundTrip),
      transport: String(modelRoundTripRaw.transport || '').trim(),
    },
  };
}

function normalizeReadiness(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const availabilityRaw = {
    ...(fallback.availability && typeof fallback.availability === 'object' ? fallback.availability : {}),
    ...(raw.availability && typeof raw.availability === 'object' ? raw.availability : {}),
  };
  const compatibilityRaw = {
    ...(fallback.compatibilityFallback && typeof fallback.compatibilityFallback === 'object'
      ? fallback.compatibilityFallback
      : {}),
    ...(raw.compatibilityFallback && typeof raw.compatibilityFallback === 'object'
      ? raw.compatibilityFallback
      : {}),
  };
  const semanticRaw = {
    ...(fallback.semanticDegradation && typeof fallback.semanticDegradation === 'object'
      ? fallback.semanticDegradation
      : {}),
    ...(raw.semanticDegradation && typeof raw.semanticDegradation === 'object'
      ? raw.semanticDegradation
      : {}),
  };
  const degradationRaw = {
    ...(fallback.degradation && typeof fallback.degradation === 'object' ? fallback.degradation : {}),
    ...(raw.degradation && typeof raw.degradation === 'object' ? raw.degradation : {}),
  };
  const checkedAt = trimIso(raw.checkedAt || fallback.checkedAt, '');
  const cacheExpiresAt = trimIso(raw.cacheExpiresAt || fallback.cacheExpiresAt, '');
  const cacheHit = raw.cacheHit === true || fallback.cacheHit === true;
  const chatModelReady = availabilityRaw.chatReady === true
    || raw.chatModelReady === true
    || fallback.chatModelReady === true;
  const toolModelReady = availabilityRaw.toolReady === true
    || raw.toolModelReady === true
    || fallback.toolModelReady === true;
  const embeddingReady = availabilityRaw.embeddingReady === true
    || raw.embeddingReady === true
    || fallback.embeddingReady === true;
  const compatibilityFallbackActive = compatibilityRaw.active === true;
  const semanticDegradationActive = semanticRaw.active === true;
  const explicitDegradation = degradationRaw.active === true;
  const legacyFallbackInput = raw.fallbackActive === true || fallback.fallbackActive === true;
  const hasExplicitReadinessCategories = !!(
    raw.availability
    || raw.compatibilityFallback
    || raw.semanticDegradation
    || raw.degradation
  );
  const legacyFallbackUnclassified = legacyFallbackInput && !hasExplicitReadinessCategories;
  const fallbackActive = legacyFallbackInput || compatibilityFallbackActive || semanticDegradationActive;
  const degradationReasons = uniqueStrings([
    ...(Array.isArray(degradationRaw.reasons) ? degradationRaw.reasons : []),
    ...(!chatModelReady ? ['chat-unavailable'] : []),
    ...(!toolModelReady ? ['tool-unavailable'] : []),
    ...(compatibilityFallbackActive ? ['compatibility-fallback'] : []),
    ...(semanticDegradationActive ? ['semantic-degradation'] : []),
    ...(legacyFallbackUnclassified
      ? ['legacy-fallback-active']
      : []),
  ], 12);
  const degradationActive = explicitDegradation || degradationReasons.length > 0;
  const readinessState = String(raw.readinessState || fallback.readinessState || '').trim()
    || (!chatModelReady || !toolModelReady
      ? 'unavailable'
      : (compatibilityFallbackActive
        ? 'compatibility-fallback'
        : (semanticDegradationActive ? 'ready-with-semantic-degradation' : 'ready')));
  const requestedWarmState = String(raw.warmState || fallback.warmState || '').trim();
  const warmState = ['warm', 'cold', 'degraded'].includes(requestedWarmState)
    ? requestedWarmState
    : (fallbackActive ? 'degraded' : (cacheHit ? 'warm' : 'cold'));
  return {
    schema: 'penny-runtime-readiness.v2',
    readinessState,
    availability: {
      providerReachable: availabilityRaw.providerReachable === true,
      chatReady: chatModelReady,
      toolReady: toolModelReady,
      embeddingReady,
      requiredReady: availabilityRaw.requiredReady === true
        || (chatModelReady && toolModelReady),
    },
    compatibilityFallback: {
      active: compatibilityFallbackActive,
      chat: compatibilityRaw.chat === true,
      tool: compatibilityRaw.tool === true,
      reasons: uniqueStrings(compatibilityRaw.reasons, 8),
    },
    semanticDegradation: {
      active: semanticDegradationActive,
      mode: String(semanticRaw.mode || (embeddingReady ? 'semantic' : 'unknown')).trim() || 'unknown',
      required: semanticRaw.required === true,
      reason: trimText(semanticRaw.reason || '', 180),
    },
    degradation: {
      active: degradationActive,
      reasons: degradationReasons,
    },
    legacyFallbackProjection: {
      active: fallbackActive,
      sources: uniqueStrings([
        ...(compatibilityFallbackActive ? ['compatibility-fallback'] : []),
        ...(semanticDegradationActive ? ['semantic-degradation'] : []),
        ...(legacyFallbackUnclassified
          ? ['legacy-fallback-active']
          : []),
      ], 8),
      deprecatedField: 'fallbackActive',
    },
    chatModelReady,
    toolModelReady,
    embeddingReady,
    fallbackActive,
    modelUsage: normalizeModelUsage(raw.modelUsage, fallback.modelUsage),
    warmState,
    checkedAt,
    cacheAgeMs: normalizeNonNegativeNumber(raw.cacheAgeMs, fallback.cacheAgeMs || 0),
    cacheExpiresAt,
    cacheHit,
  };
}

function buildStatusRuntimeContractReceipt({
  lmStudio = {},
  semanticMemory = {},
  generatedAt = new Date().toISOString(),
} = {}) {
  const status = lmStudio && typeof lmStudio === 'object' ? lmStudio : {};
  const semantic = semanticMemory && typeof semanticMemory === 'object' ? semanticMemory : {};
  const endpoint = trimText(
    status.localEndpointBase
      || status.endpoint
      || status.base
      || status.lmStudioBase
      || status.url
      || '',
    260,
  );
  const backend = trimText(
    status.localLlmBackend
      || status.backendFamily
      || status.backend_family
      || status.backend
      || '',
    120,
  );
  const loadedModels = uniqueStrings([
    ...(Array.isArray(status.loadedModels) ? status.loadedModels : []),
    ...(Array.isArray(status.loaded_models) ? status.loaded_models : []),
    ...(Array.isArray(status.availableModels) ? status.availableModels : []),
    ...(Array.isArray(status.installedModels) ? status.installedModels : []),
  ], 32);
  const resolvedModel = trimText(
    status.resolvedChatModel
      || status.resolvedModel
      || status.resolved_model_id
      || status.chatPreferredModel
      || status.configuredChatModel
      || status.configuredModel
      || loadedModels[0]
      || 'unknown',
    260,
  );
  const capabilities = status.capabilities && typeof status.capabilities === 'object'
    ? status.capabilities
    : {};
  const contextLength = status.contextLength
    ?? status.context_length
    ?? status.maxContext
    ?? status.max_context_advertised
    ?? null;
  const cloudEndpoint = endpoint
    && !/(^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])|^https?:\/\/10\.|^https?:\/\/192\.168\.|^https?:\/\/172\.(?:1[6-9]|2\d|3[0-1])\.)/i.test(endpoint);
  return buildRuntimeContractReceipt({
    generatedAt,
    endpointCompatibility: {
      endpoint,
      read_only: true,
      model_calls: false,
      backend_family: backend || 'unknown',
      loaded_models: loadedModels,
      resolved_model_id: resolvedModel,
      capabilities,
      max_context_advertised: contextLength,
    },
    endpoint,
    backend: backend || 'unknown',
    requestedModelId: resolvedModel,
    modelId: resolvedModel,
    fileFormat: status.fileFormat || status.file_format || 'unknown',
    quant: status.quant || status.quantization || 'unknown',
    contextLength,
    chatTemplate: status.chatTemplate || status.chat_template || 'unknown',
    promptTemplate: status.promptTemplate || status.prompt_template || status.chatTemplate || status.chat_template || 'unknown',
    samplingDefaults: status.samplingDefaults || status.sampling_defaults || {},
    capabilities,
    memoryLaneStatus: {
      status: semantic.mode || (semantic.ready === true ? 'semantic' : 'keyword'),
      semanticReady: semantic.ready === true,
      semanticKnown: typeof semantic.ready === 'boolean',
      requestedEmbeddingModel: semantic.configuredModel || semantic.configured_model || status.embedPreferredModel || status.configuredEmbedModel || '',
      privacyFlag: 'local-only',
      reviewStatus: 'runtime-status-only',
      downstreamUse: 'memory-inspector-readiness-only',
    },
    privacyWarningState: cloudEndpoint ? 'cloud-warning-required' : 'local-first',
    smokePrompt: {
      status: 'not_run',
      modelCall: false,
      reason: 'Memory inspector runtime contract receipt is status-only; no smoke model call was run.',
    },
    statePreservation: {
      model_state_preserved: true,
      started_models: false,
      stopped_models: false,
      loaded_models: false,
      unloaded_models: false,
      swapped_models: false,
      downloaded_models: false,
      memory_changed: false,
      runtime_voice_changed: false,
      prompt_defaults_changed: false,
      default_model_changed: false,
    },
    readinessSummary: null,
  });
}

function buildRuntimeReadiness({ lmStudio = {}, semanticMemory = {} } = {}) {
  const chatModelReady = lmStudio?.reachable === true
    && !!String(lmStudio?.resolvedChatModel || lmStudio?.resolvedModel || '').trim();
  const toolModelReady = lmStudio?.reachable === true
    && !!String(lmStudio?.resolvedToolModel || '').trim();
  const embeddingReady = semanticMemory?.ready === true;
  const resolvedChatModel = String(lmStudio?.resolvedChatModel || lmStudio?.resolvedModel || '').trim();
  const resolvedToolModel = String(lmStudio?.resolvedToolModel || '').trim();
  const requestedChatModel = String(lmStudio?.chatPreferredModel || lmStudio?.configuredChatModel || '').trim();
  const requestedToolModel = String(lmStudio?.toolPreferredModel || lmStudio?.configuredToolModel || '').trim();
  const chatCompatibilityFallback = !!(
    chatModelReady
    && requestedChatModel
    && resolvedChatModel
    && !modelsLookCompatible(requestedChatModel, resolvedChatModel)
  );
  const toolCompatibilityFallback = !!(
    toolModelReady
    && requestedToolModel
    && resolvedToolModel
    && !modelsLookCompatible(requestedToolModel, resolvedToolModel)
  );
  const compatibilityFallbackActive = chatCompatibilityFallback || toolCompatibilityFallback;
  const semanticDegradationActive = semanticMemory?.fallback === true
    || semanticMemory?.ready === false;
  const fallbackActive = !chatModelReady
    || !toolModelReady
    || compatibilityFallbackActive
    || semanticDegradationActive;
  const checkedAt = latestIso([
    lmStudio?.probe?.checkedAt,
    semanticMemory?.probe?.checkedAt,
  ]);
  const cacheExpiresAt = latestIso([
    lmStudio?.probe?.cacheExpiresAt,
    semanticMemory?.probe?.cacheExpiresAt,
  ]);
  const cacheAgeMs = Math.max(
    normalizeNonNegativeNumber(lmStudio?.probe?.cacheAgeMs, 0),
    normalizeNonNegativeNumber(semanticMemory?.probe?.cacheAgeMs, 0),
  );
  const cacheHit = lmStudio?.probe?.cacheHit === true || semanticMemory?.probe?.cacheHit === true;
  return normalizeReadiness({
    chatModelReady,
    toolModelReady,
    embeddingReady,
    fallbackActive,
    availability: {
      providerReachable: lmStudio?.reachable === true,
      chatReady: chatModelReady,
      toolReady: toolModelReady,
      embeddingReady,
      requiredReady: chatModelReady && toolModelReady,
    },
    compatibilityFallback: {
      active: compatibilityFallbackActive,
      chat: chatCompatibilityFallback,
      tool: toolCompatibilityFallback,
      reasons: [
        ...(chatCompatibilityFallback ? ['chat-model-mismatch'] : []),
        ...(toolCompatibilityFallback ? ['tool-model-mismatch'] : []),
      ],
    },
    semanticDegradation: {
      active: semanticDegradationActive,
      mode: String(semanticMemory?.mode || (embeddingReady ? 'semantic' : 'keyword-fallback')).trim(),
      required: semanticMemory?.required === true,
      reason: String(semanticMemory?.reason || '').trim(),
    },
    degradation: {
      active: fallbackActive,
      reasons: [
        ...(!chatModelReady ? ['chat-unavailable'] : []),
        ...(!toolModelReady ? ['tool-unavailable'] : []),
        ...(compatibilityFallbackActive ? ['compatibility-fallback'] : []),
        ...(semanticDegradationActive ? ['semantic-degradation'] : []),
      ],
    },
    modelUsage: 'not-used',
    warmState: fallbackActive ? 'degraded' : (cacheHit ? 'warm' : 'cold'),
    checkedAt,
    cacheAgeMs,
    cacheExpiresAt,
    cacheHit,
  });
}

function buildRuntimeStatusPerformance({ lmStudio = {}, semanticMemory = {} } = {}) {
  return normalizePerformance({
    latencyClass: LATENCY_CLASSES.CASUAL_COMPANION,
    request: {
      startedAt: latestIso([lmStudio?.probe?.startedAt, semanticMemory?.probe?.startedAt]),
      finishedAt: latestIso([lmStudio?.probe?.finishedAt, semanticMemory?.probe?.finishedAt]),
      durationMs: Math.max(
        normalizeNonNegativeNumber(lmStudio?.probe?.durationMs, 0),
        normalizeNonNegativeNumber(semanticMemory?.probe?.durationMs, 0),
      ),
      available: true,
      note: 'Status probe summary.',
    },
    modelResolution: {
      ...lmStudio?.probe,
      available: true,
      source: 'lmstudio-status',
      note: String(lmStudio?.error || lmStudio?.hint || '').trim(),
    },
    semanticProbe: {
      ...semanticMemory?.probe,
      available: true,
      source: 'semantic-memory-status',
      note: String(semanticMemory?.reason || '').trim(),
    },
  });
}

function normalizeEvidenceEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim() || 'note';
  const source = String(raw.source || '').trim() || '';
  const label = trimText(raw.label || '', 140);
  const text = trimText(raw.text || raw.preview || raw.value || '', 220);
  const target = trimText(raw.target || raw.path || raw.url || '', 220);
  if (!label && !text && !target) return null;
  return {
    type,
    source,
    label,
    text,
    target,
  };
}

function normalizeArtifactEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim() || 'note';
  const value = trimText(raw.value || raw.path || raw.url || raw.label || '', 220);
  if (!value) return null;
  return {
    type,
    value,
  };
}

function normalizeStaticEmbeddingCandidate(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const staticEmbedding = raw.staticEmbedding && typeof raw.staticEmbedding === 'object'
    ? raw.staticEmbedding
    : {};
  const policy = raw.policy && typeof raw.policy === 'object' ? raw.policy : {};
  const id = String(raw.id || raw.sourceItemId || '').trim();
  const textPreview = trimText(raw.textPreview || raw.text || raw.excerpt || '', 220);
  if (!id && !textPreview) return null;
  return {
    id,
    textPreview,
    sourceType: String(raw.sourceType || '').trim() || 'archive',
    sourceAuthority: String(raw.sourceAuthority || '').trim() || 'advisory',
    supportState: String(raw.supportState || '').trim() || 'candidate',
    candidateChannels: uniqueStrings([
      ...(Array.isArray(raw.candidateChannels) ? raw.candidateChannels : []),
      'static-embedding',
    ], 6),
    staticEmbedding: {
      provider: String(staticEmbedding.provider || raw.provider || '').trim(),
      modelId: String(staticEmbedding.modelId || raw.modelId || '').trim(),
      dimensions: normalizeNullableNumber(staticEmbedding.dimensions ?? raw.dimensions),
      similarity: normalizeNullableNumber(staticEmbedding.similarity ?? raw.similarity),
      rank: normalizeNullableNumber(staticEmbedding.rank ?? raw.rank),
      queryMs: normalizeNonNegativeFiniteNumber(staticEmbedding.queryMs ?? raw.queryMs, 0),
    },
    policy: {
      selected: false,
      rendered: false,
      heldBackReason: trimText(policy.heldBackReason || 'live-shadow-trace-only', 120),
      reasons: uniqueStrings(
        Array.isArray(policy.reasons) && policy.reasons.length
          ? policy.reasons
          : ['static-embedding-shadow', 'trace-only'],
        8,
      ),
    },
    selected: false,
    rendered: false,
    wouldHaveSelected: false,
  };
}

function normalizeFrameBudgetSidecarOrNull(value = null) {
  if (!value || typeof value !== 'object') return null;
  return normalizeFrameBudgetSidecarReceipt(value);
}

function normalizeStaticEmbeddingShadow(raw = null) {
  if (!raw || typeof raw !== 'object') return null;
  const candidates = (Array.isArray(raw.topCandidates) ? raw.topCandidates : [])
    .map(normalizeStaticEmbeddingCandidate)
    .filter(Boolean)
    .slice(0, 12);
  const candidateCount = normalizeNonNegativeNumber(raw.candidateCount, candidates.length);
  const hasSignal = candidates.length > 0
    || candidateCount > 0
    || raw.skipped === true
    || !!String(raw.mode || raw.provider || '').trim();
  if (!hasSignal) return null;
  const frameBudgetSidecar = normalizeFrameBudgetSidecarOrNull(raw.frameBudgetSidecar);
  return {
    mode: String(raw.mode || '').trim() || 'live-shadow',
    provider: String(raw.provider || '').trim(),
    queryMs: normalizeNonNegativeFiniteNumber(raw.queryMs, 0),
    candidateCount,
    topCandidates: candidates,
    wouldHaveSelected: false,
    ...(raw.candidatePoolMerged === true ? { candidatePoolMerged: true } : {}),
    ...(raw.mergedCandidateCount != null ? { mergedCandidateCount: normalizeNonNegativeNumber(raw.mergedCandidateCount, 0) } : {}),
    ...(raw.staticOnlyCandidateCount != null ? { staticOnlyCandidateCount: normalizeNonNegativeNumber(raw.staticOnlyCandidateCount, 0) } : {}),
    ...(raw.staticOnlyRenderedCap != null ? { staticOnlyRenderedCap: normalizeNonNegativeNumber(raw.staticOnlyRenderedCap, 0) } : {}),
    ...(frameBudgetSidecar ? { frameBudgetSidecar } : {}),
    ...(raw.skipped === true ? { skipped: true, skippedReason: trimText(raw.skippedReason || raw.reason || '', 140) || 'not-ready' } : {}),
    ...(raw.ready === true || raw.ready === false ? { ready: raw.ready === true } : {}),
  };
}

function normalizeSideEffectEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim() || 'note';
  const target = trimText(raw.target || raw.path || raw.label || '', 220);
  const status = String(raw.status || '').trim() || 'observed';
  if (!target) return null;
  return {
    type,
    target,
    status,
  };
}

function normalizeEvidenceRefSummary(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim() || 'evidence';
  const tool = trimText(raw.tool || '', 80);
  const ref = trimText(raw.ref || raw.target || raw.path || raw.url || raw.query || '', 220);
  const label = trimText(raw.label || '', 160);
  const note = trimText(raw.note || '', 220);
  const status = String(raw.status || '').trim() || 'verified';
  if (!ref && !label && !note) return null;
  return {
    type,
    tool,
    ref,
    label,
    note,
    status,
  };
}

function normalizeRetrievalTraceEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const channel = String(raw.channel || '').trim() || 'archive';
  const sourceId = trimText(raw.sourceId || raw.id || '', 140);
  const sourceLabel = trimText(raw.sourceLabel || raw.source || channel, 140);
  const reason = trimText(raw.reason || '', 140);
  const contradictionState = trimText(raw.contradictionState || 'none', 80) || 'none';
  const rendered = raw.rendered === true
    ? true
    : (raw.rendered === false ? false : raw.injected !== false);
  // Compatibility alias: `injected` stays serialized, but true means the item actually rendered into prompt context.
  const injected = rendered;
  const score = Number.isFinite(Number(raw.score)) ? Math.round(Number(raw.score) * 1000) / 1000 : 0;
  const sourceType = trimText(raw.sourceType || '', 80);
  const scope = trimText(raw.scope || raw.sourceScope || '', 80);
  const createdAt = trimIso(raw.createdAt, '');
  const snippet = trimText(raw.snippet || raw.evidenceSnippet || raw.detail || raw.text || '', 220);
  const sourceEpisodeIds = uniqueStrings(raw.sourceEpisodeIds || raw.evidenceIds || [], 8);
  const sourceSessionIds = uniqueStrings(
    raw.sourceSessionIds
      || (raw.sourceSessionId ? [raw.sourceSessionId] : []),
    8,
  );
  const sourceTurnIds = uniqueStrings(raw.sourceTurnIds || [], 12);
  const matchedTokens = uniqueStrings(raw.matchedTokens || [], 6);
  const evidenceRefs = (Array.isArray(raw.evidenceRefs) ? raw.evidenceRefs : [])
    .map(normalizeEvidenceRefSummary)
    .filter(Boolean)
    .slice(0, 4);
  const consolidationPacket = normalizeConsolidationPacket(raw.consolidation || raw.mergeProvenance || {}, {
    lossy: raw?.consolidation?.lossy === true,
    freshnessLabel: raw?.consolidation?.freshnessLabel || 'unknown',
  });
  const probation = raw.probation || raw.reviewStatus || raw.reviewedAt
    ? normalizeProbationState(raw.probation || {}, {
        reviewStatus: raw.reviewStatus || '',
        reviewedAt: raw.reviewedAt || '',
        reviewerDecision: raw.reviewerDecision || '',
        canonical: false,
        scope: 'archive-advisory',
      })
    : null;
  if (!sourceId && !sourceLabel) return null;
  return {
    channel,
    sourceId,
    sourceLabel,
    score,
    reason,
    contradictionState,
    rendered,
    injected,
    sourceType,
    scope,
    createdAt,
    snippet,
    sourceEpisodeIds,
    sourceSessionIds,
    sourceTurnIds,
    matchedTokens,
    evidenceRefs,
    reviewStatus: probation?.reviewStatus || '',
    probationary: probation?.probationary === true,
    consolidation: {
      lossy: consolidationPacket.lossy === true,
      mergeKind: consolidationPacket.mergeKind,
      mergeReason: consolidationPacket.mergeReason,
      mergeBasis: consolidationPacket.mergeBasis,
      discardedDetailSummary: consolidationPacket.discardedDetailSummary,
      sourceScope: consolidationPacket.sourceScope,
      freshnessLabel: consolidationPacket.freshnessLabel,
    },
  };
}

function normalizeTraceStateEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const layer = String(raw.layer || raw.type || '').trim() || 'note';
  const label = trimText(raw.label || raw.title || layer, 140);
  const detail = trimText(raw.detail || raw.text || '', 220);
  const status = String(raw.status || '').trim() || 'noted';
  const count = Number.isFinite(Number(raw.count)) ? Math.max(0, Math.round(Number(raw.count))) : 0;
  if (!label && !detail) return null;
  return {
    layer,
    label,
    detail,
    status,
    count,
  };
}

function normalizeTraceEvidenceEntry(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim() || 'note';
  const channel = String(raw.channel || '').trim() || 'runtime';
  const label = trimText(raw.label || raw.title || '', 140);
  const detail = trimText(raw.detail || raw.text || '', 220);
  const status = String(raw.status || '').trim() || 'recorded';
  if (!label && !detail) return null;
  return {
    type,
    channel,
    label,
    detail,
    status,
  };
}

function normalizeQaValiditySummary(raw = {}) {
  if (!raw || typeof raw !== 'object' || raw.active !== true) {
    return {
      active: false,
      verdict: 'n/a',
      reasons: [],
    };
  }
  return {
    active: true,
    verdict: String(raw.verdict || '').trim() || 'unknown',
    reasons: uniqueStrings(raw.reasons || [], 6),
  };
}

function normalizeArtifactProvenance(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    retrieval: (Array.isArray(value.retrieval) ? value.retrieval : fallback.retrieval || [])
      .map(normalizeRetrievalTraceEntry)
      .filter(Boolean)
      .slice(0, 12),
    contradictions: (Array.isArray(value.contradictions) ? value.contradictions : fallback.contradictions || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    openQuestions: (Array.isArray(value.openQuestions) ? value.openQuestions : fallback.openQuestions || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    ongoingInvestigations: (Array.isArray(value.ongoingInvestigations) ? value.ongoingInvestigations : fallback.ongoingInvestigations || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    acceptedEvidence: (Array.isArray(value.acceptedEvidence) ? value.acceptedEvidence : fallback.acceptedEvidence || [])
      .map(normalizeTraceEvidenceEntry)
      .filter(Boolean)
      .slice(0, 8),
    rejectedEvidence: (Array.isArray(value.rejectedEvidence) ? value.rejectedEvidence : fallback.rejectedEvidence || [])
      .map(normalizeTraceEvidenceEntry)
      .filter(Boolean)
      .slice(0, 8),
  };
}

function normalizeTraceState(raw = {}, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const laneChoiceRaw = { ...(fallback.laneChoice || {}), ...(value.laneChoice || {}) };
  const researchLedgerRendered = laneChoiceRaw.researchLedgerRendered === true
    ? true
    : (laneChoiceRaw.researchLedgerRendered === false
      ? false
      : laneChoiceRaw.researchLedgerPromptInjected === true);
  return {
    laneChoice: {
      requestedMode: String(laneChoiceRaw.requestedMode || '').trim() || 'local',
      selectedLane: String(laneChoiceRaw.selectedLane || '').trim() || 'chat',
      backend: String(laneChoiceRaw.backend || '').trim(),
      route: String(laneChoiceRaw.route || '').trim() || '/api/penny/chat',
      requestedModel: String(laneChoiceRaw.requestedModel || '').trim(),
      resolvedModel: String(laneChoiceRaw.resolvedModel || '').trim(),
      executionPath: normalizeExecutionPath(laneChoiceRaw.executionPath, 'llm-chat'),
      usedFallback: laneChoiceRaw.usedFallback === true,
      laneFallback: laneChoiceRaw.laneFallback === true,
      researchLedgerRendered,
      researchLedgerPromptInjected: researchLedgerRendered,
      researchLedgerUpdateStatus: String(laneChoiceRaw.researchLedgerUpdateStatus || '').trim() || 'skipped',
    },
    reasoningPolicy: normalizeReasoningPolicy(value.reasoningPolicy, fallback.reasoningPolicy),
    wakeHierarchy: (Array.isArray(value.wakeHierarchy) ? value.wakeHierarchy : fallback.wakeHierarchy || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 8),
    retrievalChannels: (Array.isArray(value.retrievalChannels) ? value.retrievalChannels : fallback.retrievalChannels || [])
      .map(normalizeRetrievalTraceEntry)
      .filter(Boolean)
      .slice(0, 12),
    contradictions: (Array.isArray(value.contradictions) ? value.contradictions : fallback.contradictions || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    openQuestions: (Array.isArray(value.openQuestions) ? value.openQuestions : fallback.openQuestions || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    ongoingInvestigations: (Array.isArray(value.ongoingInvestigations) ? value.ongoingInvestigations : fallback.ongoingInvestigations || [])
      .map(normalizeTraceStateEntry)
      .filter(Boolean)
      .slice(0, 6),
    evidenceAccepted: (Array.isArray(value.evidenceAccepted) ? value.evidenceAccepted : fallback.evidenceAccepted || [])
      .map(normalizeTraceEvidenceEntry)
      .filter(Boolean)
      .slice(0, 8),
    evidenceRejected: (Array.isArray(value.evidenceRejected) ? value.evidenceRejected : fallback.evidenceRejected || [])
      .map(normalizeTraceEvidenceEntry)
      .filter(Boolean)
      .slice(0, 8),
    qaValidity: normalizeQaValiditySummary(value.qaValidity || fallback.qaValidity),
  };
}

function normalizeRepairInfo(value) {
  if (!value || typeof value !== 'object') return null;
  const firstPassGuardCodes = uniqueStrings(value.firstPassGuardCodes || [], 6);
  const repairAttempted = value.repairAttempted === true;
  const repairAccepted = value.repairAccepted === true;
  const repairRejectedReason = String(value.repairRejectedReason || '').trim();
  const finalCandidateSource = String(value.finalCandidateSource || '').trim() || 'first-pass';
  const scope = String(value.scope || '').trim() || 'semantic-render';
  if (!firstPassGuardCodes.length && !repairAttempted && !repairAccepted && !repairRejectedReason && finalCandidateSource === 'first-pass') {
    return null;
  }
  return {
    firstPassGuardCodes,
    repairAttempted,
    repairAccepted,
    repairRejectedReason,
    finalCandidateSource,
    scope,
  };
}

function normalizeCleanupInfo(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    reasonCode: String(raw.reasonCode || fallback.reasonCode || '').trim() || 'none',
    cleanupApplied: raw.cleanupApplied === true || fallback.cleanupApplied === true,
    materialChange: raw.materialChange === true || fallback.materialChange === true,
    reconstructedReply: raw.reconstructedReply === true || fallback.reconstructedReply === true,
    usedReasoningFallback: raw.usedReasoningFallback === true || fallback.usedReasoningFallback === true,
  };
}

function normalizeCleanupTransformInfo(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    class: String(raw.class || fallback.class || '').trim() || 'pass-through',
    scope: String(raw.scope || fallback.scope || '').trim() || 'presentation-only',
    semanticRepair: raw.semanticRepair === true || fallback.semanticRepair === true,
    materiality: String(raw.materiality || fallback.materiality || '').trim() || 'none',
    idempotent: raw.idempotent !== false && fallback.idempotent !== false,
    expectedIdempotence: String(raw.expectedIdempotence || fallback.expectedIdempotence || '').trim() || 'stable-once-cleaned',
    operations: uniqueStrings(
      Array.isArray(raw.operations) ? raw.operations : (fallback.operations || []),
      12,
    ),
  };
}

function deriveCleanupTransformInfoFromCleanup(cleanup = null) {
  const normalizedCleanup = normalizeCleanupInfo(cleanup);
  const reasonCode = String(normalizedCleanup.reasonCode || 'none').trim() || 'none';
  let transformClass = 'pass-through';
  if (reasonCode === 'raw_reasoning_fallback') transformClass = 'reasoning-fallback';
  else if (['salvaged_draft_candidate', 'salvaged_quote_candidate'].includes(reasonCode)) transformClass = 'salvage-reconstruction';
  else if (reasonCode === 'tagged_visible_reply') transformClass = 'tag-extract';
  else if (normalizedCleanup.cleanupApplied === true) transformClass = 'presentation-cleanup';
  const operations = [];
  if (reasonCode === 'salvaged_draft_candidate') operations.push('salvage-draft-candidate');
  if (reasonCode === 'salvaged_quote_candidate') operations.push('salvage-quoted-reply');
  if (normalizedCleanup.usedReasoningFallback === true) operations.push('fallback-to-reasoning');
  if (transformClass === 'presentation-cleanup') operations.push('presentation-cleanup');
  if (transformClass === 'tag-extract') operations.push('extract-visible-tag');
  return {
    class: transformClass,
    scope: 'presentation-only',
    semanticRepair: false,
    materiality: normalizedCleanup.reconstructedReply
      ? 'reconstructed'
      : (normalizedCleanup.cleanupApplied
        ? (normalizedCleanup.materialChange ? 'material' : 'surface')
        : 'none'),
    idempotent: true,
    expectedIdempotence: 'stable-once-cleaned',
    operations,
  };
}

function normalizePromptComposition(value = {}, defaults = {}) {
  return normalizePromptSlotSummary(
    value && typeof value === 'object' ? value : {},
    defaults && typeof defaults === 'object' ? defaults : {},
  );
}

function normalizeOpenLoopPromptBridge(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const rawPromptBridge = raw.promptBridge && typeof raw.promptBridge === 'object' ? raw.promptBridge : {};
  const fallbackPromptBridge = fallback.promptBridge && typeof fallback.promptBridge === 'object'
    ? fallback.promptBridge
    : {};
  const rawSelection = raw.selection && typeof raw.selection === 'object' ? raw.selection : {};
  const fallbackSelection = fallback.selection && typeof fallback.selection === 'object' ? fallback.selection : {};
  const renderedCount = Math.max(0, Math.min(1, Number(
    raw.renderedCount
      ?? rawPromptBridge.renderedCount
      ?? fallback.renderedCount
      ?? fallbackPromptBridge.renderedCount
      ?? 0,
  )));
  const rawSelected = Array.isArray(raw.selected) ? raw.selected : (Array.isArray(fallback.selected) ? fallback.selected : []);
  const rawHeldBack = Array.isArray(raw.heldBack) ? raw.heldBack : (Array.isArray(fallback.heldBack) ? fallback.heldBack : []);
  const frameBudgetSidecar = normalizeFrameBudgetSidecarOrNull(raw.frameBudgetSidecar || fallback.frameBudgetSidecar);
  return {
    schema: trimText(raw.schema || fallback.schema || 'penny-open-loop-prompt-bridge.v1', 120),
    enabled: raw.enabled === true || fallback.enabled === true,
    disabledReason: trimText(raw.disabledReason || fallback.disabledReason || '', 160),
    measurementMode: trimText(raw.measurementMode || fallback.measurementMode || 'disabled', 80),
    livePromptBridge: raw.livePromptBridge === true || fallback.livePromptBridge === true,
    liveChatTouched: raw.liveChatTouched === true || fallback.liveChatTouched === true,
    renderedCount,
    maxRenderedLoops: Math.max(0, Math.min(1, Number(raw.maxRenderedLoops ?? fallback.maxRenderedLoops ?? 1))),
    maxSnippetWords: Math.max(0, Math.min(160, Number(raw.maxSnippetWords ?? fallback.maxSnippetWords ?? 0))),
    promptTruthExpanded: false,
    promptTruthChannelAdded: false,
    toolEvidenceReceiptChanged: false,
    memoryWrites: false,
    autonomousActions: false,
    selected: rawSelected
      .map((item) => ({
        id: trimText(item?.id || '', 120),
        status: trimText(item?.status || '', 80),
        authority: trimText(item?.authority || 'advisory', 80),
        confidence: trimText(item?.confidence || '', 60),
        surfaceReason: trimText(item?.surfaceReason || '', 140),
      }))
      .filter((item) => item.id || item.surfaceReason)
      .slice(0, 1),
    heldBack: rawHeldBack
      .map((item) => ({
        id: trimText(item?.id || '', 120),
        reason: trimText(item?.reason || '', 120),
        score: normalizeNullableNumber(item?.score),
      }))
      .filter((item) => item.id || item.reason)
      .slice(0, 8),
    selection: {
      inspectedCount: normalizeNonNegativeNumber(rawSelection.inspectedCount ?? fallbackSelection.inspectedCount, 0),
      scoredCount: normalizeNonNegativeNumber(rawSelection.scoredCount ?? fallbackSelection.scoredCount, 0),
      selectedCount: normalizeNonNegativeNumber(rawSelection.selectedCount ?? fallbackSelection.selectedCount, renderedCount),
      heldBackCount: normalizeNonNegativeNumber(rawSelection.heldBackCount ?? fallbackSelection.heldBackCount, rawHeldBack.length),
    },
    ...(frameBudgetSidecar ? { frameBudgetSidecar } : {}),
  };
}

function normalizeInitiativePromptBridge(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const rawPromptBridge = raw.promptBridge && typeof raw.promptBridge === 'object' ? raw.promptBridge : {};
  const fallbackPromptBridge = fallback.promptBridge && typeof fallback.promptBridge === 'object'
    ? fallback.promptBridge
    : {};
  const rawScaffold = raw.scaffold && typeof raw.scaffold === 'object' ? raw.scaffold : {};
  const fallbackScaffold = fallback.scaffold && typeof fallback.scaffold === 'object' ? fallback.scaffold : {};
  const rawSelected = Array.isArray(raw.selected) ? raw.selected : (Array.isArray(fallback.selected) ? fallback.selected : []);
  const rawHeldBack = Array.isArray(raw.heldBack) ? raw.heldBack : (Array.isArray(fallback.heldBack) ? fallback.heldBack : []);
  const renderedCount = Math.max(0, Number(
    raw.renderedCount
      ?? rawPromptBridge.renderedCount
      ?? rawScaffold.renderedCount
      ?? fallback.renderedCount
      ?? fallbackPromptBridge.renderedCount
      ?? fallbackScaffold.renderedCount
      ?? 0,
  ));
  const selected = rawSelected
    .map((item) => ({
      initiativeType: trimText(item?.initiativeType || '', 80),
      candidateId: trimText(item?.candidateId || item?.id || '', 120),
      sourceLabel: trimText(item?.sourceLabel || item?.source || '', 160),
      confidence: trimText(item?.confidence || '', 60),
      riskClass: trimText(item?.riskClass || '', 60),
    }))
    .filter((item) => item.initiativeType || item.candidateId || item.sourceLabel)
    .slice(0, 1);
  return {
    schema: trimText(raw.schema || fallback.schema || 'penny-initiative-prompt-bridge.v1', 120),
    enabled: raw.enabled === true || fallback.enabled === true,
    disabledReason: trimText(raw.disabledReason || fallback.disabledReason || '', 160),
    livePromptBridge: raw.livePromptBridge === true || fallback.livePromptBridge === true,
    liveChatTouched: raw.liveChatTouched === true || fallback.liveChatTouched === true,
    renderedCount,
    maxPerTurn: Math.max(0, Math.min(1, Number(raw.maxPerTurn ?? fallback.maxPerTurn ?? 1))),
    cooldownTurns: Math.max(0, Math.min(20, Number(raw.cooldownTurns ?? fallback.cooldownTurns ?? 3))),
    promptTruthExpanded: false,
    promptTruthChannelAdded: false,
    toolEvidenceReceiptChanged: false,
    memoryWrites: false,
    autonomousActions: false,
    selected,
    heldBack: rawHeldBack
      .map((item) => ({
        reason: trimText(item?.reason || '', 120),
        initiativeType: trimText(item?.initiativeType || '', 80),
      }))
      .filter((item) => item.reason || item.initiativeType)
      .slice(0, 8),
  };
}

function normalizeTurnStatePromptBridge(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const rawPromptBridge = raw.promptBridge && typeof raw.promptBridge === 'object' ? raw.promptBridge : {};
  const fallbackPromptBridge = fallback.promptBridge && typeof fallback.promptBridge === 'object'
    ? fallback.promptBridge
    : {};
  const rawPromptText = trimText(rawPromptBridge.promptText || fallbackPromptBridge.promptText || '', 700);
  const retainedPromptText = sanitizeTurnStatePromptTextForRetention(rawPromptText);
  const promptTextRedacted = !!rawPromptText && !retainedPromptText;
  const renderedCount = Math.max(0, Math.min(1, Number(
    raw.renderedCount
      ?? rawPromptBridge.renderedCount
      ?? fallback.renderedCount
      ?? fallbackPromptBridge.renderedCount
      ?? 0,
  )));
  const maxTokens = Math.max(0, Math.min(180, Number(
    raw.maxTokens
      ?? rawPromptBridge.maxTokens
      ?? fallback.maxTokens
      ?? fallbackPromptBridge.maxTokens
      ?? 120,
  )));
  const rawSummary = raw.turnStateSummary && typeof raw.turnStateSummary === 'object'
    ? raw.turnStateSummary
    : (fallback.turnStateSummary && typeof fallback.turnStateSummary === 'object'
      ? fallback.turnStateSummary
      : null);
  const turnStateSummary = rawSummary
    ? {
        schema: trimText(rawSummary.schema || 'penny-turn-state.v1', 120),
        measurementMode: trimText(rawSummary.measurementMode || 'ephemeral', 60),
        persist: false,
        desiredDepth: trimText(rawSummary.desiredDepth || 'unknown', 60),
        responseMode: trimText(rawSummary.responseMode || 'unknown', 80),
        activeProjectThread: sanitizeTurnStatePromptTextForRetention(trimText(rawSummary.activeProjectThread || '', 160)),
        explicitInstructionCount: Math.max(0, Number(rawSummary.explicitInstructionCount || 0)),
        activeConstraintCount: Math.max(0, Number(rawSummary.activeConstraintCount || 0)),
        riskFlagCount: Math.max(0, Number(rawSummary.riskFlagCount || 0)),
        sourceCheckNeeded: rawSummary.sourceCheckNeeded === true,
        openLoopsTouchedCount: Math.max(0, Number(rawSummary.openLoopsTouchedCount || 0)),
        warningCount: Math.max(0, Number(rawSummary.warningCount || 0)),
        rejectedFieldCount: Math.max(0, Number(rawSummary.rejectedFieldCount || 0)),
      }
    : null;
  const omittedFields = uniqueStrings(
    Array.isArray(raw.omittedFields) ? raw.omittedFields : (fallback.omittedFields || []),
    16,
  );
  const retentionPolicy = buildTurnStateRetentionPolicy({
    promptText: retainedPromptText,
    summary: turnStateSummary,
    omittedFields,
    promptTextRetained: !!retainedPromptText,
    promptTextRedacted,
  });
  const frameBudgetSidecar = normalizeFrameBudgetSidecarOrNull(raw.frameBudgetSidecar || fallback.frameBudgetSidecar);
  return {
    schema: trimText(raw.schema || fallback.schema || 'penny-turn-state-prompt-bridge.v1', 120),
    enabled: raw.enabled === true || fallback.enabled === true,
    disabledReason: trimText(raw.disabledReason || fallback.disabledReason || '', 160),
    measurementMode: trimText(raw.measurementMode || fallback.measurementMode || 'disabled', 80),
    turnStateMeasurementMode: trimText(raw.turnStateMeasurementMode || fallback.turnStateMeasurementMode || 'ephemeral', 80),
    persist: false,
    livePromptBridge: raw.livePromptBridge === true || fallback.livePromptBridge === true,
    liveChatTouched: raw.liveChatTouched === true || fallback.liveChatTouched === true,
    renderedCount,
    maxTokens,
    promptTruthExpanded: false,
    promptTruthChannelAdded: false,
    toolEvidenceReceiptChanged: false,
    memoryWrites: false,
    autonomousActions: false,
    sensitiveInferenceExcluded: retentionPolicy.sensitiveFieldsOmitted,
    renderedFields: uniqueStrings(Array.isArray(raw.renderedFields) ? raw.renderedFields : (fallback.renderedFields || []), 12, 80),
    omittedFields: retentionPolicy.omittedFields,
    promptBridge: {
      renderedCount,
      promptText: retainedPromptText,
      wordCount: retainedPromptText
        ? Math.max(0, Number(rawPromptBridge.wordCount ?? fallbackPromptBridge.wordCount ?? 0))
        : 0,
      maxTokens,
    },
    retentionPolicy,
    turnStateSummary,
    ...(frameBudgetSidecar ? { frameBudgetSidecar } : {}),
  };
}

function normalizeApproximatePath(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    status: String(raw.status || fallback.status || '').trim() || 'exact',
    degraded: raw.degraded === true || fallback.degraded === true,
    approximateByPolicy: raw.approximateByPolicy === true || fallback.approximateByPolicy === true,
    latencyClass: String(raw.latencyClass || fallback.latencyClass || '').trim() || LATENCY_CLASSES.CASUAL_COMPANION,
    policyMode: String(raw.policyMode || fallback.policyMode || '').trim() || 'bounded-approximate',
    policyNote: trimText(raw.policyNote || fallback.policyNote || '', 220),
    semanticQueryAllowed: raw.semanticQueryAllowed === true || fallback.semanticQueryAllowed === true,
    archiveCompressionAllowed: raw.archiveCompressionAllowed === true || fallback.archiveCompressionAllowed === true,
    semanticRenderAllowed: raw.semanticRenderAllowed === true || fallback.semanticRenderAllowed === true,
    compressionUsed: raw.compressionUsed === true || fallback.compressionUsed === true,
    semanticDowngrade: raw.semanticDowngrade === true || fallback.semanticDowngrade === true,
    usedFallback: raw.usedFallback === true || fallback.usedFallback === true,
    laneFallback: raw.laneFallback === true || fallback.laneFallback === true,
    reasons: uniqueStrings(
      Array.isArray(raw.reasons) ? raw.reasons : (fallback.reasons || []),
      10,
    ),
  };
}

function normalizeReasoningMode(value = '', fallback = 'minimal') {
  const text = String(value || fallback || '').trim();
  if (['minimal', 'deliberate', 'verifier-first', 'attachment-bounded'].includes(text)) return text;
  return fallback || 'minimal';
}

function normalizeExecutionPreference(value = '', fallback = 'model-led') {
  const text = String(value || fallback || '').trim();
  if (['model-led', 'verifier-first', 'attachment-bounded'].includes(text)) return text;
  return fallback || 'model-led';
}

function normalizeReasoningPolicy(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    mode: normalizeReasoningMode(raw.mode, fallback.mode || 'minimal'),
    sourceLatencyClass: normalizeLatencyClass(raw.sourceLatencyClass || fallback.sourceLatencyClass),
    executionPreference: normalizeExecutionPreference(raw.executionPreference, fallback.executionPreference || 'model-led'),
    semanticQueryAllowed: raw.semanticQueryAllowed === true || fallback.semanticQueryAllowed === true,
    archiveCompressionAllowed: raw.archiveCompressionAllowed === true || fallback.archiveCompressionAllowed === true,
    verifierUsed: raw.verifierUsed === true || fallback.verifierUsed === true,
    shortCircuitApplied: raw.shortCircuitApplied === true || fallback.shortCircuitApplied === true,
    shortCircuitReason: String(raw.shortCircuitReason || fallback.shortCircuitReason || '').trim(),
    reasonCodes: uniqueStrings(
      Array.isArray(raw.reasonCodes) ? raw.reasonCodes : (fallback.reasonCodes || []),
      10,
    ),
  };
}

function reasoningModeForLatencyClass(latencyClass = LATENCY_CLASSES.CASUAL_COMPANION) {
  switch (normalizeLatencyClass(latencyClass)) {
    case LATENCY_CLASSES.MEMORY_HEAVY_RECALL:
      return 'deliberate';
    case LATENCY_CLASSES.TOOL_HEAVY:
      return 'verifier-first';
    case LATENCY_CLASSES.IMAGE_HEAVY:
      return 'attachment-bounded';
    default:
      return 'minimal';
  }
}

function executionPreferenceForReasoningMode(mode = 'minimal') {
  const normalizedMode = normalizeReasoningMode(mode);
  if (normalizedMode === 'verifier-first') return 'verifier-first';
  if (normalizedMode === 'attachment-bounded') return 'attachment-bounded';
  return 'model-led';
}

function buildReasoningPolicy({
  latencyBudget = null,
  selectedLane = 'chat',
  executionPath = '',
  readiness = null,
  toolState = null,
  toolsUsed = [],
  performance = null,
  approximatePath = null,
} = {}) {
  const budget = latencyBudget && typeof latencyBudget === 'object' ? latencyBudget : {};
  const normalizedExecutionPath = normalizeExecutionPath(
    executionPath,
    selectedLane === 'tool' ? 'deterministic-tool' : 'llm-chat',
  );
  const sourceLatencyClass = normalizeLatencyClass(
    budget.latencyClass
      || performance?.latencyClass
      || (selectedLane === 'tool' ? LATENCY_CLASSES.TOOL_HEAVY : LATENCY_CLASSES.CASUAL_COMPANION),
  );
  let mode = reasoningModeForLatencyClass(sourceLatencyClass);
  if (normalizedExecutionPath === 'deterministic-tool') mode = 'verifier-first';
  const toolNames = Array.isArray(toolsUsed)
    ? toolsUsed.map((item) => String(item?.name || '').trim()).filter(Boolean)
    : [];
  const verifierToolNames = new Set(['run_node_check', 'get_git_status']);
  const verifierUsed = normalizedExecutionPath === 'deterministic-tool'
    || (toolState?.evidence?.length || 0) > 0
    || toolNames.some((name) => verifierToolNames.has(name));
  const shortCircuitApplied = normalizedExecutionPath === 'deterministic-tool';
  let shortCircuitReason = '';
  if (shortCircuitApplied) {
    if (selectedLane === 'tool' && budget.allowSemanticRender === false) shortCircuitReason = 'semantic-render-held-back';
    else if (readiness?.modelUsage === 'not-used') shortCircuitReason = 'deterministic-tool';
    else shortCircuitReason = 'deterministic-tool';
  }
  return normalizeReasoningPolicy({
    mode,
    sourceLatencyClass,
    executionPreference: executionPreferenceForReasoningMode(mode),
    semanticQueryAllowed: budget.allowSemanticQuery === true,
    archiveCompressionAllowed: budget.allowArchiveCompression === true,
    verifierUsed,
    shortCircuitApplied,
    shortCircuitReason,
    reasonCodes: uniqueStrings([
      ...(Array.isArray(approximatePath?.reasons) ? approximatePath.reasons : []),
      ...(shortCircuitReason ? [shortCircuitReason] : []),
      ...(normalizedExecutionPath === 'deterministic-tool' ? ['deterministic-tool'] : []),
      ...(verifierUsed && normalizedExecutionPath !== 'deterministic-tool' ? ['verified-tool-evidence'] : []),
    ], 10),
  });
}

function normalizeAdvisoryMergeSummary(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  return {
    advisoryItems: normalizeNonNegativeNumber(raw.advisoryItems, fallback.advisoryItems || 0),
    lossyItems: normalizeNonNegativeNumber(raw.lossyItems, fallback.lossyItems || 0),
    reviewGatedItems: normalizeNonNegativeNumber(raw.reviewGatedItems, fallback.reviewGatedItems || 0),
    sameSessionItems: normalizeNonNegativeNumber(raw.sameSessionItems, fallback.sameSessionItems || 0),
    crossSessionItems: normalizeNonNegativeNumber(raw.crossSessionItems, fallback.crossSessionItems || 0),
    mergeBasis: uniqueStrings(Array.isArray(raw.mergeBasis) ? raw.mergeBasis : fallback.mergeBasis || [], 10),
    discardedDetailSummary: uniqueStrings(
      Array.isArray(raw.discardedDetailSummary) ? raw.discardedDetailSummary : fallback.discardedDetailSummary || [],
      10,
    ),
    sourceScopes: uniqueStrings(Array.isArray(raw.sourceScopes) ? raw.sourceScopes : fallback.sourceScopes || [], 6),
    freshnessLabels: uniqueStrings(Array.isArray(raw.freshnessLabels) ? raw.freshnessLabels : fallback.freshnessLabels || [], 6),
  };
}

function normalizeAuthorityPressure(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const advisoryChannelsRendered = normalizeNonNegativeNumber(
    raw.advisoryChannelsRendered,
    fallback.advisoryChannelsRendered ?? raw.advisoryChannelsInjected ?? fallback.advisoryChannelsInjected ?? 0,
  );
  const advisoryItemsRendered = normalizeNonNegativeNumber(
    raw.advisoryItemsRendered,
    fallback.advisoryItemsRendered ?? raw.advisoryItemsInjected ?? fallback.advisoryItemsInjected ?? 0,
  );
  return {
    canonicalFactsPresent: raw.canonicalFactsPresent === true || fallback.canonicalFactsPresent === true,
    canonicalOverrideActive: raw.canonicalOverrideActive === true || fallback.canonicalOverrideActive === true,
    advisoryChannelsRendered,
    advisoryItemsRendered,
    // Compatibility aliases: these counts stay serialized as `*Injected`, but they count rendered advisory prompt context only.
    advisoryChannelsInjected: advisoryChannelsRendered,
    advisoryItemsInjected: advisoryItemsRendered,
    sameSessionAdvisoryItems: normalizeNonNegativeNumber(raw.sameSessionAdvisoryItems, fallback.sameSessionAdvisoryItems || 0),
    crossSessionAdvisoryItems: normalizeNonNegativeNumber(raw.crossSessionAdvisoryItems, fallback.crossSessionAdvisoryItems || 0),
  };
}

function formatCountLabel(count = 0, singular = 'item', plural = 'items') {
  const safeCount = Math.max(0, Number(count || 0));
  return `${safeCount} ${safeCount === 1 ? singular : plural}`;
}

function formatHeldBackReason(value = '') {
  return trimText(String(value || '').replace(/[-_]+/g, ' '), 120);
}

function describePromptTruthLayer({
  state = 'unknown',
  renderedCount = 0,
  candidateCount = 0,
  heldBackReason = '',
  singular = 'item',
  plural = 'items',
  emptyText = 'No advisory context was selected for this turn.',
} = {}) {
  const safeRenderedCount = Math.max(0, Number(renderedCount || 0));
  const safeCandidateCount = Math.max(0, Number(candidateCount || 0));
  const reason = formatHeldBackReason(heldBackReason);
  const normalizedState = String(state || '').trim().toLowerCase() || 'unknown';
  if (normalizedState === 'rendered' || safeRenderedCount > 0) {
    return {
      detail: `${formatCountLabel(safeRenderedCount, singular, plural)} ${safeRenderedCount === 1 ? 'was' : 'were'} rendered into the prompt.`,
      status: 'present',
      count: safeRenderedCount,
    };
  }
  if (normalizedState === 'disabled') {
    return {
      detail: safeCandidateCount > 0
        ? `${formatCountLabel(safeCandidateCount, singular, plural)} ${safeCandidateCount === 1 ? 'was' : 'were'} selected but the channel was disabled${reason ? ` (${reason})` : ''}.`
        : 'This prompt channel was disabled for this turn.',
      status: 'disabled',
      count: safeCandidateCount,
    };
  }
  if (normalizedState === 'held_back') {
    return {
      detail: `${formatCountLabel(safeCandidateCount, singular, plural)} ${safeCandidateCount === 1 ? 'was' : 'were'} selected but held back${reason ? ` (${reason})` : ''}.`,
      status: 'held-back',
      count: safeCandidateCount,
    };
  }
  if (normalizedState === 'candidate' || safeCandidateCount > 0) {
    return {
      detail: `${formatCountLabel(safeCandidateCount, singular, plural)} ${safeCandidateCount === 1 ? 'was' : 'were'} selected but not rendered into the prompt.`,
      status: 'candidate-only',
      count: safeCandidateCount,
    };
  }
  if (normalizedState === 'ineligible') {
    return {
      detail: 'This prompt channel was ineligible for this turn.',
      status: 'ineligible',
      count: 0,
    };
  }
  if (normalizedState === 'unavailable') {
    return {
      detail: 'This prompt channel was unavailable for this turn.',
      status: 'unavailable',
      count: 0,
    };
  }
  if (normalizedState === 'unknown') {
    return {
      detail: 'Prompt-truth state for this channel is unknown for this turn.',
      status: 'unknown',
      count: 0,
    };
  }
  return {
    detail: emptyText,
    status: 'empty',
    count: 0,
  };
}

function promptTruthAdvisoryRenderedCount(promptTruth = null) {
  return advisoryPromptTruthChannels()
    .reduce((sum, channel) => sum + promptTruthRenderedCount(promptTruth, channel), 0);
}

function promptTruthAdvisoryCandidateCount(promptTruth = null) {
  return advisoryPromptTruthChannels()
    .reduce((sum, channel) => sum + promptTruthCandidateCount(promptTruth, channel), 0);
}

function promptTruthTotalCandidateCount(promptTruth = null) {
  return ['stableFacts', ...advisoryPromptTruthChannels()]
    .reduce((sum, channel) => sum + promptTruthCandidateCount(promptTruth, channel), 0);
}

function promptTruthTotalRenderedCount(promptTruth = null) {
  return ['stableFacts', ...advisoryPromptTruthChannels()]
    .reduce((sum, channel) => sum + promptTruthRenderedCount(promptTruth, channel), 0);
}

function nullableDurationMs(stage = {}) {
  const value = normalizeNullableNumber(stage?.durationMs);
  return value !== null && value >= 0 ? value : null;
}

function sumNullableDurations(values = []) {
  let total = 0;
  let sawValue = false;
  for (const value of values) {
    const parsed = normalizeNullableNumber(value);
    if (parsed === null || parsed < 0) continue;
    total += parsed;
    sawValue = true;
  }
  return sawValue ? total : null;
}

function staticOnlyRenderedCount(staticEmbeddingShadow = null) {
  if (!staticEmbeddingShadow || typeof staticEmbeddingShadow !== 'object') return 0;
  return (Array.isArray(staticEmbeddingShadow.topCandidates) ? staticEmbeddingShadow.topCandidates : [])
    .filter((candidate) => (
      candidate?.rendered === true
      || candidate?.policy?.rendered === true
    ))
    .filter((candidate) => (
      Array.isArray(candidate?.candidateChannels)
        ? candidate.candidateChannels.includes('static-embedding')
        : true
    ))
    .length;
}

function buildFrameBudgetForRuntimeArtifact({
  generatedAt = '',
  turnId = '',
  selectedLane = '',
  executionPath = '',
  performance = null,
  promptTruth = null,
  staticEmbeddingShadow = null,
  openLoopPromptBridge = null,
  turnStatePromptBridge = null,
} = {}) {
  const safePerformance = performance && typeof performance === 'object' ? performance : {};
  const staticSidecar = normalizeFrameBudgetSidecarOrNull(staticEmbeddingShadow?.frameBudgetSidecar);
  const openLoopSidecar = normalizeFrameBudgetSidecarOrNull(openLoopPromptBridge?.frameBudgetSidecar);
  const turnStateSidecar = normalizeFrameBudgetSidecarOrNull(turnStatePromptBridge?.frameBudgetSidecar);
  const promptBuildMs = nullableDurationMs(safePerformance.promptAssembly);
  const archiveRetrievalMs = nullableDurationMs(safePerformance.archiveRetrieval);
  const staticMemoryQueryMs = normalizeNullableNumber(staticSidecar?.actualMs ?? staticEmbeddingShadow?.queryMs);
  const openLoopQueryMs = normalizeNullableNumber(openLoopSidecar?.actualMs);
  const turnStateMs = normalizeNullableNumber(turnStateSidecar?.actualMs);
  const modelRoundTripMs = nullableDurationMs(safePerformance.modelRoundTrip);
  const firstTokenMs = nullableDurationMs(safePerformance.firstToken);
  const totalTurnMs = nullableDurationMs(safePerformance.request);
  const staticCandidateCount = normalizeNonNegativeNumber(staticSidecar?.candidateCount ?? staticEmbeddingShadow?.candidateCount, 0);
  const openLoopCount = normalizeNonNegativeNumber(openLoopSidecar?.openLoopCount ?? openLoopPromptBridge?.selection?.inspectedCount, 0);
  const selectedCount = promptTruthTotalCandidateCount(promptTruth);
  const renderedCount = promptTruthTotalRenderedCount(promptTruth);
  const budgetEvents = [turnStateSidecar, openLoopSidecar, staticSidecar]
    .filter(Boolean)
    .map(frameBudgetSidecarToBudgetEvent);
  return createFrameBudgetReceipt({
    generatedAt,
    turnId,
    lane: selectedLane || 'unknown',
    mode: executionPath || 'runtime-artifact',
    measurementMode: 'runtime-artifact',
    targets: {
      maxStaticOnlyRendered: staticEmbeddingShadow?.staticOnlyRenderedCap ?? null,
    },
    timings: {
      turnStateMs,
      staticMemoryQueryMs,
      openLoopQueryMs,
      archiveRetrievalMs,
      promptBuildMs,
      lmStudioFirstTokenMs: firstTokenMs,
      lmStudioTotalMs: modelRoundTripMs,
      modelRoundTripMs,
      totalPrePromptMs: sumNullableDurations([
        turnStateMs,
        openLoopQueryMs,
        archiveRetrievalMs,
        staticMemoryQueryMs,
        promptBuildMs,
      ]),
      totalTurnMs,
    },
    workDone: {
      rawCandidatesInspected: selectedCount + staticCandidateCount + openLoopCount,
      staticCandidatesInspected: staticCandidateCount,
      openLoopsScored: openLoopCount,
      candidatesSelected: selectedCount,
      candidatesRendered: renderedCount,
      staticOnlyRendered: staticOnlyRenderedCount(staticEmbeddingShadow),
    },
    budgetEvents,
  });
}

function promptTruthHeldBackChannels(promptTruth = null) {
  return advisoryPromptTruthChannels()
    .map((channel) => ({
      channel,
      state: promptTruthChannelState(promptTruth, channel),
      reason: promptTruthHeldBackReason(promptTruth, channel),
      candidateCount: promptTruthCandidateCount(promptTruth, channel),
      renderedCount: promptTruthRenderedCount(promptTruth, channel),
    }))
    .filter((item) => item.state === 'held_back');
}

function promptTruthDisabledChannels(promptTruth = null) {
  return advisoryPromptTruthChannels()
    .map((channel) => ({
      channel,
      state: promptTruthChannelState(promptTruth, channel),
      reason: promptTruthHeldBackReason(promptTruth, channel),
      candidateCount: promptTruthCandidateCount(promptTruth, channel),
    }))
    .filter((item) => item.state === 'disabled');
}

function buildLaneAdvisorySummaryText({
  requestedMode = 'local',
  selectedLane = 'chat',
  executionPath = '',
  readiness = null,
  toolEvidenceCount = 0,
  promptTruth = null,
  reasoningPolicy = null,
  toolOutcome = null,
} = {}) {
  const policy = normalizeReasoningPolicy(reasoningPolicy);
  const normalizedToolOutcome = normalizeToolOutcome(toolOutcome);
  const modeLabel = policy.mode === 'deliberate'
    ? 'Deliberate recall turn'
    : policy.mode === 'verifier-first'
      ? 'Verifier-first turn'
      : policy.mode === 'attachment-bounded'
        ? 'Attachment-bounded turn'
        : 'Minimal ordinary turn';
  if (normalizedToolOutcome.writeIntentRequired === true && normalizedToolOutcome.writeIntentSatisfied === false) {
    return normalizedToolOutcome.failureReason
      ? `${modeLabel} did not complete a verified edit (${formatHeldBackReason(normalizedToolOutcome.failureReason)}).`
      : `${modeLabel} did not complete a verified edit.`;
  }
  if (toolEvidenceCount > 0) {
    return policy.shortCircuitApplied && policy.shortCircuitReason
      ? `${modeLabel} with ${toolEvidenceCount} verified evidence item${toolEvidenceCount === 1 ? '' : 's'}; short-circuited before extra model reasoning (${policy.shortCircuitReason}).`
      : `${modeLabel} with ${toolEvidenceCount} verified evidence item${toolEvidenceCount === 1 ? '' : 's'}.`;
  }
  if (executionPath === 'deterministic-tool' || readiness?.modelUsage === 'not-used') {
    return policy.shortCircuitReason
      ? `${modeLabel} short-circuited before extra model reasoning (${policy.shortCircuitReason}).`
      : `${modeLabel} without model generation.`;
  }
  const renderedCount = promptTruthAdvisoryRenderedCount(promptTruth);
  if (renderedCount > 0) {
    return `${modeLabel} with ${renderedCount} rendered advisory context item${renderedCount === 1 ? '' : 's'}.`;
  }
  const heldBackChannels = promptTruthHeldBackChannels(promptTruth);
  if (heldBackChannels.length) {
    const canonOnly = heldBackChannels.every((item) => item.reason === 'canon-priority-suppression');
    return canonOnly
      ? `${modeLabel} with advisory context held back canon-first.`
      : `${modeLabel} with advisory context held back by policy.`;
  }
  const disabledChannels = promptTruthDisabledChannels(promptTruth);
  if (disabledChannels.length) {
    return `${modeLabel} with advisory prompt channels disabled by policy.`;
  }
  const candidateCount = promptTruthAdvisoryCandidateCount(promptTruth);
  if (candidateCount > 0) {
    return `${modeLabel} without rendered advisory context.`;
  }
  return `${modeLabel} without rendered advisory context.`;
}

function buildAuthorityPressure({
  sessionId = 'default',
  retrievalTrace = [],
  canonicalFactsPresent = false,
  canonicalOverrideActive = false,
} = {}) {
  const renderedAdvisoryItems = (Array.isArray(retrievalTrace) ? retrievalTrace : [])
    .filter((item) => item?.rendered !== false)
    .filter((item) => ['archive-session', 'archive-global', 'archive-chapter', 'memory-book', 'research-ledger'].includes(String(item?.channel || '').trim()));
  const renderedAdvisoryChannelCount = new Set(
    renderedAdvisoryItems
      .map((item) => String(item?.channel || '').trim())
      .filter(Boolean),
  ).size;
  let sameSessionAdvisoryItems = 0;
  let crossSessionAdvisoryItems = 0;
  const normalizedSessionId = String(sessionId || '').trim() || 'default';
  for (const item of renderedAdvisoryItems) {
    const channel = String(item?.channel || '').trim();
    if (!channel || channel === 'memory-book') continue;
    if (channel === 'archive-session') {
      sameSessionAdvisoryItems += 1;
      continue;
    }
    const sourceSessionIds = Array.isArray(item?.sourceSessionIds)
      ? item.sourceSessionIds.map((value) => String(value || '').trim()).filter(Boolean)
      : [];
    if (sourceSessionIds.length) {
      if (sourceSessionIds.includes(normalizedSessionId)) sameSessionAdvisoryItems += 1;
      else crossSessionAdvisoryItems += 1;
      continue;
    }
    if (channel === 'archive-global' || channel === 'archive-chapter' || channel === 'research-ledger') {
      crossSessionAdvisoryItems += 1;
    }
  }
  return normalizeAuthorityPressure({
    canonicalFactsPresent,
    canonicalOverrideActive,
    advisoryChannelsRendered: renderedAdvisoryChannelCount,
    advisoryItemsRendered: renderedAdvisoryItems.length,
    advisoryChannelsInjected: renderedAdvisoryChannelCount,
    advisoryItemsInjected: renderedAdvisoryItems.length,
    sameSessionAdvisoryItems,
    crossSessionAdvisoryItems,
  });
}

function buildApproximatePath({
  latencyBudget = null,
  retrieval = null,
  readiness = null,
  usedFallback = false,
  laneFallback = false,
} = {}) {
  const budget = latencyBudget && typeof latencyBudget === 'object' ? latencyBudget : {};
  const semanticDowngrade = retrieval?.semanticDowngrade === true;
  const compressionUsed = retrieval?.compression?.used === true;
  const degraded = usedFallback === true || laneFallback === true || readiness?.fallbackActive === true || semanticDowngrade;
  const approximateByPolicy = budget.approximateByPolicy === true;
  const reasons = [];
  if (budget.approximateByPolicy === true) reasons.push('bounded-latency-policy');
  if (budget.allowSemanticQuery === false) reasons.push('semantic-query-held-back');
  if (budget.allowArchiveCompression === false) reasons.push('chapter-compression-held-back');
  if (budget.allowSemanticRender === false) reasons.push('semantic-render-held-back');
  if (compressionUsed) reasons.push('chapter-compression-used');
  if (semanticDowngrade) reasons.push(String(retrieval?.semanticDowngradeReason || 'semantic-downgrade').trim() || 'semantic-downgrade');
  if (laneFallback) reasons.push('lane-fallback');
  if (usedFallback === true || readiness?.fallbackActive === true) reasons.push('runtime-fallback');
  return normalizeApproximatePath({
    status: degraded ? 'degraded' : ((approximateByPolicy || compressionUsed) ? 'bounded-approximate' : 'exact'),
    degraded,
    approximateByPolicy,
    latencyClass: budget.latencyClass || LATENCY_CLASSES.CASUAL_COMPANION,
    policyMode: budget.policyMode || 'bounded-approximate',
    policyNote: budget.policyNote || '',
    semanticQueryAllowed: budget.allowSemanticQuery === true,
    archiveCompressionAllowed: budget.allowArchiveCompression === true,
    semanticRenderAllowed: budget.allowSemanticRender === true,
    compressionUsed,
    semanticDowngrade,
    usedFallback,
    laneFallback,
    reasons,
  });
}

function buildAdvisoryMergeSummary({ sessionId = 'default', retrievalTrace = [] } = {}) {
  const normalizedSessionId = String(sessionId || '').trim() || 'default';
  const advisoryItems = (Array.isArray(retrievalTrace) ? retrievalTrace : [])
    .filter((item) => item?.rendered !== false)
    .filter((item) => ['archive-session', 'archive-global', 'archive-chapter', 'research-ledger'].includes(String(item?.channel || '').trim()));
  const mergeBasis = [];
  const discardedDetailSummary = [];
  const sourceScopes = [];
  const freshnessLabels = [];
  let lossyItems = 0;
  let reviewGatedItems = 0;
  let sameSessionItems = 0;
  let crossSessionItems = 0;
  for (const item of advisoryItems) {
    const consolidation = item?.consolidation && typeof item.consolidation === 'object' ? item.consolidation : {};
    if (consolidation.lossy === true) lossyItems += 1;
    if (item?.probationary === true || item?.reviewStatus === 'pending') reviewGatedItems += 1;
    mergeBasis.push(...(Array.isArray(consolidation.mergeBasis) ? consolidation.mergeBasis : []));
    discardedDetailSummary.push(...(Array.isArray(consolidation.discardedDetailSummary) ? consolidation.discardedDetailSummary : []));
    if (consolidation.sourceScope) sourceScopes.push(consolidation.sourceScope);
    if (consolidation.freshnessLabel) freshnessLabels.push(consolidation.freshnessLabel);
    const sourceSessionIds = Array.isArray(item?.sourceSessionIds)
      ? item.sourceSessionIds.map((value) => String(value || '').trim()).filter(Boolean)
      : [];
    if (sourceSessionIds.length) {
      if (sourceSessionIds.includes(normalizedSessionId)) sameSessionItems += 1;
      else crossSessionItems += 1;
    } else if (item?.channel === 'archive-session') {
      sameSessionItems += 1;
    } else {
      crossSessionItems += 1;
    }
  }
  return normalizeAdvisoryMergeSummary({
    advisoryItems: advisoryItems.length,
    lossyItems,
    reviewGatedItems,
    sameSessionItems,
    crossSessionItems,
    mergeBasis,
    discardedDetailSummary,
    sourceScopes,
    freshnessLabels,
  });
}

function sourceLabelForRetrievalItem(item = {}) {
  const sourceLabel = String(item.sourceLabel || '').trim();
  if (sourceLabel) return sourceLabel;
  const source = String(item.source || '').trim();
  if (source) return source;
  const scope = String(item.scope || '').trim();
  if (scope === 'session') return 'archive-session';
  if (scope === 'global') return 'archive-global';
  return 'archive';
}

function buildRetrievalTraceState(
  retrieval = null,
  matchedBooks = [],
  researchLedgerContext = null,
  promptTruth = null,
) {
  const entries = [];
  const renderedSessionIds = new Set(promptTruthRenderedSourceIds(promptTruth, 'sessionArchive'));
  const renderedGlobalIds = new Set(promptTruthRenderedSourceIds(promptTruth, 'globalArchive'));
  const renderedBookIds = new Set(promptTruthRenderedSourceIds(promptTruth, 'memoryBooks'));
  const renderedLedgerIds = new Set(promptTruthRenderedSourceIds(promptTruth, 'researchLedger'));
  const contradictionState = Array.isArray(retrieval?.provenance) && retrieval.provenance.length
    ? 'tracked'
    : 'none';
  const reason = String(retrieval?.reasonCode || '').trim();
  for (const item of Array.isArray(retrieval?.session) ? retrieval.session : []) {
    entries.push({
      channel: 'archive-session',
      sourceId: item?.id || '',
      sourceLabel: sourceLabelForRetrievalItem(item),
      score: item?.score,
      reason: reason || 'archive-session',
      contradictionState,
      rendered: renderedSessionIds.has(String(item?.id || '').trim()),
      injected: renderedSessionIds.has(String(item?.id || '').trim()),
      sourceType: item?.sourceType || 'archive',
      scope: item?.scope || 'session',
      createdAt: item?.createdAt || '',
      snippet: item?.evidenceSnippet || item?.text || '',
      sourceEpisodeIds: item?.sourceEpisodeIds || [],
      sourceSessionIds: item?.sourceSessionIds || (item?.sessionId ? [item.sessionId] : []),
      sourceTurnIds: item?.sourceTurnIds || [],
      matchedTokens: item?.matchedTokens || [],
      consolidation: item?.consolidation || null,
      probation: item?.probation || null,
      reviewStatus: item?.reviewStatus || item?.probation?.reviewStatus || '',
    });
  }
  for (const item of Array.isArray(retrieval?.global) ? retrieval.global : []) {
    entries.push({
      channel: 'archive-global',
      sourceId: item?.id || '',
      sourceLabel: sourceLabelForRetrievalItem(item),
      score: item?.score,
      reason: reason || 'archive-global',
      contradictionState,
      rendered: renderedGlobalIds.has(String(item?.id || '').trim()),
      injected: renderedGlobalIds.has(String(item?.id || '').trim()),
      sourceType: item?.sourceType || 'archive',
      scope: item?.scope || 'global',
      createdAt: item?.createdAt || '',
      snippet: item?.evidenceSnippet || item?.text || '',
      sourceEpisodeIds: item?.sourceEpisodeIds || [],
      sourceSessionIds: item?.sourceSessionIds || (item?.sessionId ? [item.sessionId] : []),
      sourceTurnIds: item?.sourceTurnIds || [],
      matchedTokens: item?.matchedTokens || [],
      consolidation: item?.consolidation || null,
      probation: item?.probation || null,
      reviewStatus: item?.reviewStatus || item?.probation?.reviewStatus || '',
    });
  }
  for (const item of Array.isArray(retrieval?.compression?.chapters) ? retrieval.compression.chapters : []) {
    entries.push({
      channel: 'archive-chapter',
      sourceId: item?.id || '',
      sourceLabel: String(item?.sourceType || 'chapter').trim() || 'chapter',
      score: item?.confidence,
      reason: String(retrieval?.compression?.reasonCode || '').trim() || 'chapter-compression',
      contradictionState,
      rendered: false,
      injected: false,
      sourceType: item?.sourceType || 'chapter',
      scope: 'chapter',
      createdAt: item?.createdAt || '',
      snippet: item?.evidenceSnippet || item?.text || '',
      sourceEpisodeIds: item?.sourceEpisodeIds || [],
      sourceSessionIds: item?.sourceSessionIds || [],
      sourceTurnIds: item?.sourceTurnIds || [],
      matchedTokens: item?.matchedTokens || [],
      consolidation: item?.consolidation || retrieval?.compression?.consolidation || {
        lossy: retrieval?.compression?.used === true,
        mergeKind: retrieval?.compression?.used === true ? 'compression-fallback' : 'compression-idle',
        mergeReason: retrieval?.compression?.reasonCode || retrieval?.compression?.reason || '',
        mergeBasis: retrieval?.compression?.explanation?.selectedSignals
          || (Array.isArray(retrieval?.provenance) && retrieval.provenance.length ? ['active-contradiction'] : []),
        discardedDetailSummary: retrieval?.compression?.explanation?.penalties || [],
        freshnessLabel: retrieval?.compression?.used === true ? 'rolling' : 'unknown',
        sourceScope: 'chapter',
      },
      probation: item?.probation || null,
      reviewStatus: item?.reviewStatus || item?.probation?.reviewStatus || '',
    });
  }
  for (const item of Array.isArray(matchedBooks) ? matchedBooks : []) {
    entries.push({
      channel: 'memory-book',
      sourceId: item?.id || '',
      sourceLabel: String(item?.sourceLabel || item?.source || 'book').trim() || 'book',
      score: item?.score,
      reason: 'memory-book-match',
      contradictionState: 'none',
      rendered: renderedBookIds.has(String(item?.id || '').trim()),
      injected: renderedBookIds.has(String(item?.id || '').trim()),
      sourceType: 'memory-book',
      scope: item?.placement || 'memory',
      snippet: item?.evidenceSnippet || item?.text || '',
      matchedTokens: item?.matchedPhrases || [],
    });
  }
  for (const item of Array.isArray(researchLedgerContext?.topics) ? researchLedgerContext.topics : []) {
    entries.push({
      channel: 'research-ledger',
      sourceId: item?.topicId || '',
      sourceLabel: trimText(item?.topicLabel || item?.summary || 'ongoing-investigation', 140),
      score: item?.status === 'open' ? 1 : item?.status === 'provisional' ? 0.75 : 0.5,
      reason: 'research-continuity-ledger',
      contradictionState: Array.isArray(item?.contradictions) && item.contradictions.length ? 'tracked' : 'none',
      rendered: renderedLedgerIds.has(String(item?.topicId || '').trim()),
      injected: renderedLedgerIds.has(String(item?.topicId || '').trim()),
      sourceType: 'research-ledger',
      scope: 'research-ledger',
      createdAt: item?.lastTouchedAt || '',
      snippet: item?.summary || item?.conclusion || item?.question || '',
      sourceSessionIds: item?.sourceSessionIds || [],
      sourceTurnIds: item?.sourceTurnIds || [],
      evidenceRefs: item?.evidenceRefs || [],
    });
  }
  return entries
    .map(normalizeRetrievalTraceEntry)
    .filter(Boolean)
    .slice(0, 12);
}

function buildArtifactProvenance({ retrievalTrace = [], trace = null } = {}) {
  const traceState = trace && typeof trace === 'object' ? trace : {};
  return normalizeArtifactProvenance({
    retrieval: retrievalTrace,
    contradictions: traceState.contradictions || [],
    openQuestions: traceState.openQuestions || [],
    ongoingInvestigations: traceState.ongoingInvestigations || [],
    acceptedEvidence: traceState.evidenceAccepted || [],
    rejectedEvidence: traceState.evidenceRejected || [],
  });
}

function buildToolArtifactState(toolRecords = [], toolsUsed = []) {
  const evidence = [];
  const artifacts = [];
  const sideEffects = [];
  const seenToolPaths = new Set();
  const labelByName = new Map();
  for (const entry of Array.isArray(toolsUsed) ? toolsUsed : []) {
    const name = String(entry?.name || '').trim();
    const label = String(entry?.label || '').trim();
    if (name && label) labelByName.set(name, label);
  }

  for (const record of Array.isArray(toolRecords) ? toolRecords : []) {
    const name = String(record?.name || '').trim();
    if (!name) continue;
    const result = record?.result && typeof record.result === 'object' ? record.result : {};
    const data = result?.data && typeof result.data === 'object' ? result.data : {};
    const label = trimText(result.label || labelByName.get(name) || name, 140);
    const pathValue = trimText(data.path || '', 220);
    const urlValue = trimText(data.url || data.requestedUrl || '', 220);
    const queryValue = trimText(data.query || '', 160);
    const preview = trimText(data.textPreview || data.title || queryValue || pathValue || urlValue || label, 220);
    evidence.push({
      type: 'tool',
      source: 'verified-tool',
      label,
      text: preview,
      target: pathValue || urlValue || '',
    });
    if (pathValue && !seenToolPaths.has(pathValue.toLowerCase())) {
      seenToolPaths.add(pathValue.toLowerCase());
      artifacts.push({ type: 'project-path', value: pathValue });
    }
    if (urlValue) artifacts.push({ type: 'web-url', value: urlValue });
    if (result.ok && ['write_project_file', 'replace_in_project_file', 'insert_in_project_file'].includes(name) && pathValue) {
      sideEffects.push({
        type: 'file-write',
        target: pathValue,
        status: isAppliedWorkspaceWriteResult(result) ? 'verified' : 'pending-approval',
      });
    }
    if (result.ok && name === 'run_node_check' && pathValue) {
      sideEffects.push({ type: 'syntax-check', target: pathValue, status: 'verified' });
    }
    if (result.ok && name === 'get_git_status') {
      sideEffects.push({ type: 'git-status-read', target: 'repo', status: 'verified' });
    }
  }

  return {
    evidence: evidence.map(normalizeEvidenceEntry).filter(Boolean),
    artifacts: artifacts.map(normalizeArtifactEntry).filter(Boolean),
    sideEffects: sideEffects.map(normalizeSideEffectEntry).filter(Boolean),
  };
}

function primaryToolArtifactPath(toolState = null) {
  const artifacts = Array.isArray(toolState?.artifacts) ? toolState.artifacts : [];
  const projectPath = artifacts.find((item) => String(item?.type || '').trim() === 'project-path');
  if (projectPath?.value) return String(projectPath.value).trim();
  const evidence = Array.isArray(toolState?.evidence) ? toolState.evidence : [];
  const toolEvidence = evidence.find((item) => String(item?.target || '').trim());
  return String(toolEvidence?.target || '').trim();
}

function buildRetrievalArtifactState(retrieval = null, matchedBooks = []) {
  const evidence = [];
  const artifacts = [];
  const sourceItems = [];
  if (retrieval && typeof retrieval === 'object') {
    sourceItems.push(...(Array.isArray(retrieval.session) ? retrieval.session : []));
    sourceItems.push(...(Array.isArray(retrieval.global) ? retrieval.global : []));
  }
  for (const item of sourceItems.slice(0, 4)) {
    evidence.push({
      type: 'memory-hit',
      source: sourceLabelForRetrievalItem(item),
      label: trimText(item.sourceType || item.type || 'memory', 80),
      text: trimText(item.evidenceSnippet || item.text || item.excerpt || '', 220),
      target: trimText((item.matchedTokens || []).join(', '), 140),
    });
  }
  for (const book of Array.isArray(matchedBooks) ? matchedBooks.slice(0, 2) : []) {
    evidence.push({
      type: 'memory-hit',
      source: String(book.sourceLabel || book.source || 'book').trim(),
      label: trimText(book.id || 'book', 80),
      text: trimText(book.evidenceSnippet || book.text || '', 220),
      target: trimText((book.matchedPhrases || []).join(', '), 140),
    });
    artifacts.push({
      type: 'memory-book',
      value: trimText(book.id || book.text || '', 220),
    });
  }
  return {
    evidence: evidence.map(normalizeEvidenceEntry).filter(Boolean),
    artifacts: artifacts.map(normalizeArtifactEntry).filter(Boolean),
  };
}

function buildRuntimeTraceState({
  requestedMode = 'local',
  selectedLane = 'chat',
  backend = '',
  routePath = '/api/penny/chat',
  requestedModel = '',
  resolvedModel = '',
  executionPath = '',
  usedFallback = false,
  laneFallback = false,
  researchLedgerRendered = false,
  researchLedgerPromptInjected = false,
  researchLedgerUpdate = null,
  retrievalTrace = [],
  toolState = null,
  retrieval = null,
  archiveContext = null,
  researchLedgerContext = null,
  promptTruth = null,
  reasoningPolicy = null,
  toolOutcome = null,
} = {}) {
  const toolEvidence = Array.isArray(toolState?.evidence) ? toolState.evidence : [];
  const normalizedToolOutcome = normalizeToolOutcome(toolOutcome);
  const writeRequiredUnmet = normalizedToolOutcome.writeIntentRequired === true
    && normalizedToolOutcome.writeIntentSatisfied === false;
  const activeContradictions = Array.isArray(archiveContext?.activeContradictions)
    ? archiveContext.activeContradictions
    : (Array.isArray(retrieval?.provenance) ? retrieval.provenance : []);
  const openQuestions = Array.isArray(archiveContext?.openLoops) ? archiveContext.openLoops : [];
  const ongoingInvestigations = Array.isArray(researchLedgerContext?.topics) ? researchLedgerContext.topics : [];
  const promptTruthAvailable = hasPromptTruthReceipt(promptTruth);
  const sessionLayer = describePromptTruthLayer({
    state: promptTruthAvailable ? promptTruthChannelState(promptTruth, 'sessionArchive') : 'unknown',
    renderedCount: promptTruthAvailable
      ? promptTruthRenderedCount(promptTruth, 'sessionArchive')
      : (Array.isArray(retrieval?.session) ? retrieval.session.length : 0),
    candidateCount: promptTruthAvailable
      ? promptTruthCandidateCount(promptTruth, 'sessionArchive')
      : (Array.isArray(retrieval?.session) ? retrieval.session.length : 0),
    heldBackReason: promptTruthAvailable ? promptTruthHeldBackReason(promptTruth, 'sessionArchive') : '',
    singular: 'session recall hit',
    plural: 'session recall hits',
    emptyText: 'No session archive hits were selected for this turn.',
  });
  const ledgerLayer = describePromptTruthLayer({
    state: promptTruthAvailable ? promptTruthChannelState(promptTruth, 'researchLedger') : 'unknown',
    renderedCount: promptTruthAvailable
      ? promptTruthRenderedCount(promptTruth, 'researchLedger')
      : ongoingInvestigations.length,
    candidateCount: promptTruthAvailable
      ? promptTruthCandidateCount(promptTruth, 'researchLedger')
      : ongoingInvestigations.length,
    heldBackReason: promptTruthAvailable ? promptTruthHeldBackReason(promptTruth, 'researchLedger') : '',
    singular: 'research continuity topic',
    plural: 'research continuity topics',
    emptyText: 'No ongoing investigation topics were active for this turn.',
  });
  const renderedLedgerIds = new Set(promptTruthRenderedSourceIds(promptTruth, 'researchLedger'));
  const candidateLedgerIds = new Set(promptTruthCandidateSourceIds(promptTruth, 'researchLedger'));
  const ledgerHoldBackReason = promptTruthHeldBackReason(promptTruth, 'researchLedger');
  const toolDebug = normalizedToolOutcome.debug && typeof normalizedToolOutcome.debug === 'object'
    ? normalizedToolOutcome.debug
    : {};
  const manualFallbackDebug = toolDebug.manualFallback && typeof toolDebug.manualFallback === 'object'
    ? toolDebug.manualFallback
    : {};
  const writeRescueDebug = toolDebug.writeRescue && typeof toolDebug.writeRescue === 'object'
    ? toolDebug.writeRescue
    : {};
  const renderedRetrievalCount = retrievalTrace.filter((item) => item?.rendered !== false).length;
  const notRenderedRetrievalCount = retrievalTrace.filter((item) => item?.rendered === false).length;
  const channelCount = new Set(retrievalTrace.map((item) => String(item?.channel || '').trim()).filter(Boolean)).size;
  const evidenceAccepted = [
    {
      type: 'route',
      channel: 'runtime',
      label: `${requestedMode}/${selectedLane}`,
      detail: trimText(backend || routePath, 220),
      status: laneFallback ? 'fallback-selected' : 'selected',
    },
    ...toolEvidence.map((item) => ({
      type: 'tool',
      channel: String(item?.source || 'verified-tool').trim() || 'verified-tool',
      label: trimText(item?.label || item?.type || 'tool', 140),
      detail: trimText(item?.text || item?.target || '', 220),
      status: 'verified',
    })),
    ...retrievalTrace
      .filter((item) => item?.rendered !== false)
      .map((item) => ({
        type: 'retrieval',
        channel: item.channel,
        label: trimText(item.sourceLabel || item.sourceId || item.channel, 140),
        detail: trimText(item.reason || item.sourceId || '', 220),
        status: item.contradictionState === 'tracked' ? 'correction-aware' : 'rendered',
      })),
  ].map(normalizeTraceEvidenceEntry).filter(Boolean).slice(0, 8);
  const evidenceRejected = retrievalTrace
    .filter((item) => item?.rendered === false)
    .map((item) => ({
      type: 'retrieval',
      channel: item.channel,
      label: trimText(item.sourceLabel || item.sourceId || item.channel, 140),
      detail: trimText(item.reason || 'not rendered into prompt context', 220),
      status: 'not-rendered',
    }))
    .concat(writeRequiredUnmet ? [{
      type: 'tool-claim',
      channel: 'verified-tool',
      label: 'Required edit did not land',
      detail: trimText(
        [
          normalizedToolOutcome.failureReason
            ? `Write-required turn stopped without a verified edit (${normalizedToolOutcome.failureReason}).`
            : 'Write-required turn stopped without a verified edit.',
          manualFallbackDebug.used
            ? `Manual fallback ${manualFallbackDebug.lastPlannerStatus || 'used'}${manualFallbackDebug.lastDecisionTool ? ` via ${manualFallbackDebug.lastDecisionTool}` : ''}.`
            : '',
          writeRescueDebug.attempted
            ? `Rescue ${writeRescueDebug.phase || 'write-rescue'} ended as ${writeRescueDebug.status || 'unknown'}.`
            : '',
        ].filter(Boolean).join(' '),
        220,
      ),
      status: 'write-unverified',
    }] : [])
    .map(normalizeTraceEvidenceEntry)
    .filter(Boolean)
    .slice(0, 8);
  return normalizeTraceState({
    laneChoice: {
      requestedMode,
      selectedLane,
      backend,
      route: routePath,
      requestedModel,
      resolvedModel,
      executionPath: normalizeExecutionPath(executionPath, requestedMode === 'shadow' ? 'shadow' : (selectedLane === 'tool' ? 'deterministic-tool' : 'llm-chat')),
      usedFallback,
      laneFallback,
      researchLedgerRendered: researchLedgerRendered === true,
      researchLedgerPromptInjected: researchLedgerRendered === true,
      researchLedgerUpdateStatus: normalizeResearchLedgerUpdate(researchLedgerUpdate).status,
    },
    reasoningPolicy,
    wakeHierarchy: [
      {
        layer: 'stable-facts',
        label: 'Explicit facts stay canonical',
        detail: 'Explicit memory remains Penny\'s authoritative truth source for this turn.',
        status: 'authoritative',
        count: 1,
      },
      {
        layer: 'active-session',
        label: 'Active session context',
        detail: sessionLayer.detail,
        status: sessionLayer.status,
        count: sessionLayer.count,
      },
      {
        layer: 'contradictions',
        label: 'Contradictions / corrections',
        detail: activeContradictions.length
          ? `${activeContradictions.length} tracked contradiction(s) could override stale memory.`
          : 'No tracked contradictions were active for this turn.',
        status: activeContradictions.length ? 'active' : 'clear',
        count: activeContradictions.length,
      },
      {
        layer: 'open-questions',
        label: 'Open questions / loops',
        detail: openQuestions.length
          ? `${openQuestions.length} open loop(s) stayed live for continuity.`
          : 'No open loops were active for this turn.',
        status: openQuestions.length ? 'open' : 'clear',
        count: openQuestions.length,
      },
      {
        layer: 'ongoing-investigations',
        label: 'Ongoing investigations',
        detail: ledgerLayer.detail,
        status: ledgerLayer.status === 'empty' ? 'clear' : ledgerLayer.status,
        count: ledgerLayer.count,
      },
      {
        layer: 'advisory-retrieval',
        label: 'Advisory retrieval hints',
        detail: retrievalTrace.length
          ? `${renderedRetrievalCount} rendered / ${notRenderedRetrievalCount} not rendered across ${channelCount} retrieval channel(s).`
          : 'No retrieval channels were recorded for this turn.',
        status: retrievalTrace.length ? 'present' : 'empty',
        count: retrievalTrace.length,
      },
    ],
    retrievalChannels: retrievalTrace,
    contradictions: activeContradictions.map((item) => ({
      layer: 'contradiction',
      label: trimText(item?.conflictKey || 'correction', 140),
      detail: trimText(item?.newText || item?.oldText || '', 220),
      status: 'active',
      count: 1,
    })),
    openQuestions: openQuestions.map((item) => ({
      layer: 'open-question',
      label: trimText(item?.status || 'open', 140),
      detail: trimText(item?.text || '', 220),
      status: String(item?.status || 'open').trim() || 'open',
      count: 1,
    })),
    ongoingInvestigations: ongoingInvestigations.map((item) => ({
      layer: 'research-ledger',
      label: trimText(item?.topicLabel || item?.topicId || 'investigation', 140),
      detail: trimText(item?.summary || item?.conclusion || item?.question || '', 220),
      status: renderedLedgerIds.has(String(item?.topicId || '').trim())
        ? (String(item?.status || 'advisory').trim() || 'advisory')
        : (candidateLedgerIds.has(String(item?.topicId || '').trim()) && ledgerHoldBackReason
          ? 'held-back'
          : (String(item?.status || 'advisory').trim() || 'advisory')),
      count: Array.isArray(item?.openFollowUps) ? item.openFollowUps.length : 0,
    })),
    evidenceAccepted,
    evidenceRejected,
  });
}

function buildRuntimeArtifact({
  sessionId = 'default',
  requestedMode = 'local',
  selectedLane = 'chat',
  reason = '',
  backend = '',
  executionPath = '',
  usedFallback = false,
  laneFallback = false,
  requestedModel = '',
  resolvedModel = '',
  semanticMemoryReady = false,
  semanticMemoryMode = 'disabled',
  toolsUsed = [],
  toolRecords = [],
  toolEvidenceFacts = [],
  toolOutcome = null,
  retrieval = null,
  archiveContext = null,
  researchLedgerContext = null,
  matchedBooks = [],
  cleanup = null,
  cleanupTransform = null,
  canonicalFactsPresent = false,
  canonicalOverrideActive = false,
  repair = null,
  shadowEnabled = false,
  shadowError = '',
  mood = '',
  routePath = '/api/penny/chat',
  usedAt = '',
  archiveEligible = false,
  epistemics = null,
  synthesis = null,
  performance = null,
  readiness = null,
  reasoningContract = null,
  promptComposition = null,
  promptTruth = null,
  frameBudget = null,
  openLoopPromptBridge = null,
  initiativePromptBridge = null,
  turnStatePromptBridge = null,
  latencyBudget = null,
  researchLedgerRendered = false,
  researchLedgerPromptInjected = false,
  researchLedgerUpdate = null,
} = {}) {
  const safeUsedAt = trimIso(usedAt, new Date().toISOString());
  const normalizedExecutionPath = normalizeExecutionPath(
    executionPath,
    requestedMode === 'shadow'
      ? 'shadow'
      : (selectedLane === 'tool' ? 'deterministic-tool' : 'llm-chat'),
  );
  const normalizedLedgerUpdate = normalizeResearchLedgerUpdate(researchLedgerUpdate);
  const normalizedCleanup = normalizeCleanupInfo(cleanup);
  const normalizedCleanupTransform = normalizeCleanupTransformInfo(
    cleanupTransform || cleanup?.cleanupTransform || deriveCleanupTransformInfoFromCleanup(cleanup),
  );
  const staticEmbeddingShadow = normalizeStaticEmbeddingShadow(retrieval?.staticEmbeddingShadow);
  const normalizedRepair = normalizeRepairInfo(repair);
  const normalizedEpistemics = normalizeEpistemicCaution(epistemics);
  const normalizedSynthesis = normalizeArchiveSynthesis(synthesis);
  const normalizedReasoningContract = normalizeReasoningContract(reasoningContract);
  const normalizedPromptTruth = normalizePromptTruth(promptTruth);
  const normalizedOpenLoopPromptBridge = normalizeOpenLoopPromptBridge(openLoopPromptBridge);
  const normalizedTurnStatePromptBridge = normalizeTurnStatePromptBridge(turnStatePromptBridge);
  const toolEvidenceReceipt = buildToolEvidenceReceipt({
    toolEvidenceFacts,
    toolRecords,
  });
  const toolCostSummary = buildToolCostSummary(toolRecords);
  const normalizedFrameBudget = normalizeFrameBudgetReceipt(frameBudget || buildFrameBudgetForRuntimeArtifact({
    generatedAt: safeUsedAt,
    turnId: sessionId,
    selectedLane,
    executionPath: normalizedExecutionPath,
    performance,
    promptTruth: normalizedPromptTruth,
    staticEmbeddingShadow,
    openLoopPromptBridge: normalizedOpenLoopPromptBridge,
    turnStatePromptBridge: normalizedTurnStatePromptBridge,
  }));
  const effectiveResearchLedgerRendered = deriveResearchLedgerRendered(
    normalizedPromptTruth,
    preferRenderedCompatibilityBoolean(
      researchLedgerRendered,
      researchLedgerPromptInjected,
      false,
    ),
  );
  const toolState = buildToolArtifactState(toolRecords, toolsUsed);
  const normalizedToolOutcome = normalizeToolOutcome(toolOutcome);
  const writeRequiredUnmet = selectedLane === 'tool'
    && normalizedToolOutcome.writeIntentRequired === true
    && normalizedToolOutcome.writeIntentSatisfied === false;
  const retrievalState = buildRetrievalArtifactState(retrieval, matchedBooks);
  const retrievalTrace = buildRetrievalTraceState(
    retrieval,
    matchedBooks,
    researchLedgerContext,
    normalizedPromptTruth,
  );
  const authorityPressure = buildAuthorityPressure({
    sessionId,
    retrievalTrace,
    canonicalFactsPresent: normalizedPromptTruth.canonicalFactsPresent || canonicalFactsPresent === true,
    canonicalOverrideActive: normalizedPromptTruth.canonicalOverrideActive || canonicalOverrideActive === true,
  });
  const approximatePath = buildApproximatePath({
    latencyBudget,
    retrieval,
    readiness,
    usedFallback,
    laneFallback,
  });
  const reasoningPolicy = buildReasoningPolicy({
    latencyBudget,
    selectedLane,
    executionPath: normalizedExecutionPath,
    readiness,
    toolState,
    toolsUsed,
    performance,
    approximatePath,
  });
  const advisoryMerge = buildAdvisoryMergeSummary({
    sessionId,
    retrievalTrace,
  });
  const reasonCodes = uniqueStrings([
    reason,
    retrieval?.reasonCode,
    retrieval?.compression?.reasonCode,
    normalizedToolOutcome.failureReason,
    ...(normalizedRepair?.firstPassGuardCodes || []),
  ], 12);
  const kind = selectedLane === 'tool'
    ? 'tool-turn'
    : requestedMode === 'shadow'
      ? 'shadow-turn'
      : 'chat-turn';
  const authorityReply = writeRequiredUnmet
    ? 'write-required-unmet'
    : toolState.evidence.length
      ? 'verified-tool-evidence'
      : requestedMode === 'shadow'
        ? 'shadow-runtime'
        : 'model-advisory';
  const toolClaims = selectedLane === 'tool'
    ? (writeRequiredUnmet ? 'write-unverified' : 'verified-required')
    : 'n/a';
  const missingWriteTarget = primaryToolArtifactPath(toolState) || 'workspace-file';
  const evidence = [
    {
      type: 'route',
      source: 'runtime',
      label: trimText(reason || 'runtime-route', 80),
      text: trimText(backend || `${requestedMode}:${selectedLane}`, 180),
      target: trimText(routePath, 140),
    },
    ...toolState.evidence,
    ...retrievalState.evidence,
  ].map(normalizeEvidenceEntry).filter(Boolean).slice(0, 12);
  const sideEffects = [
    { type: 'memory-persist', target: 'lastRoute', status: 'verified' },
    ...(writeRequiredUnmet
      ? [{
          type: 'file-write',
          target: missingWriteTarget,
          status: 'missing',
        }]
      : []),
    ...(archiveEligible ? [{ type: 'archive-schedule', target: 'archive-session', status: 'queued' }] : []),
    ...(normalizedLedgerUpdate.status !== 'skipped'
      ? [{
          type: 'research-ledger-update',
          target: normalizedLedgerUpdate.topicLabel || normalizedLedgerUpdate.topicId || 'research-ledger',
          status: normalizedLedgerUpdate.status,
        }]
      : []),
    ...(normalizedRepair?.repairAttempted
      ? [{
          type: 'reply-repair',
          target: normalizedRepair.finalCandidateSource || 'first-pass',
          status: normalizedRepair.repairAccepted ? 'accepted' : 'rejected',
        }]
      : []),
    ...toolState.sideEffects,
  ].map(normalizeSideEffectEntry).filter(Boolean).slice(0, 10);
  const artifacts = [
    ...toolState.artifacts,
    ...retrievalState.artifacts,
  ].map(normalizeArtifactEntry).filter(Boolean).slice(0, 10);
  const trace = buildRuntimeTraceState({
    requestedMode,
    selectedLane,
    backend,
    routePath,
    requestedModel,
    resolvedModel,
    executionPath: normalizedExecutionPath,
    usedFallback,
    laneFallback,
    researchLedgerRendered: effectiveResearchLedgerRendered,
    researchLedgerPromptInjected: effectiveResearchLedgerRendered,
    researchLedgerUpdate: normalizedLedgerUpdate,
    retrievalTrace,
    toolState,
    toolOutcome: normalizedToolOutcome,
    retrieval,
    archiveContext,
    researchLedgerContext,
    promptTruth: normalizedPromptTruth,
    reasoningPolicy,
  });
  const provenance = buildArtifactProvenance({
    retrievalTrace,
    trace,
  });

  return normalizeRuntimeArtifact({
    version: RUNTIME_ARTIFACT_VERSION,
    kind,
    executionPath: normalizedExecutionPath,
    promptTruth: normalizedPromptTruth,
    researchLedgerRendered: effectiveResearchLedgerRendered,
    researchLedgerPromptInjected: effectiveResearchLedgerRendered,
    researchLedgerUpdate: normalizedLedgerUpdate,
    scope: {
      sessionId,
      route: routePath,
      requestedMode,
      selectedLane,
    },
    authority: {
      reply: authorityReply,
      memory: 'explicit-canonical',
      archive: 'advisory',
      toolClaims,
    },
    summary: {
      label: kind,
      text: buildLaneAdvisorySummaryText({
        requestedMode,
        selectedLane,
        executionPath: normalizedExecutionPath,
        readiness,
        toolEvidenceCount: toolState.evidence.length,
        promptTruth: normalizedPromptTruth,
        reasoningPolicy,
        toolOutcome: normalizedToolOutcome,
      }),
      backend,
    },
    context: {
      backend,
      requestedModel,
      resolvedModel,
      executionPath: normalizedExecutionPath,
      semanticMemoryReady,
      semanticMemoryMode,
      usedFallback,
      laneFallback,
      shadowEnabled,
    },
    evidence,
    artifacts,
    toolEvidenceReceipt,
    toolCostSummary,
    ...(staticEmbeddingShadow ? { staticEmbeddingShadow } : {}),
    toolOutcome: normalizedToolOutcome,
    retrievalTrace,
    trace,
    provenance,
    sideEffects,
    reasonCodes,
    epistemics: normalizedEpistemics,
    synthesis: normalizedSynthesis,
    frameBudget: normalizedFrameBudget,
    performance,
    readiness,
    reasoningContract: normalizedReasoningContract,
    modelAdvisory: {
      mood: String(mood || '').trim(),
      cleanup: normalizedCleanup,
      cleanupTransform: normalizedCleanupTransform,
      authorityPressure,
      promptComposition: normalizePromptComposition(promptComposition),
      promptTruth: normalizedPromptTruth,
      openLoopPromptBridge: normalizedOpenLoopPromptBridge,
      initiativePromptBridge: normalizeInitiativePromptBridge(initiativePromptBridge),
      turnStatePromptBridge: normalizedTurnStatePromptBridge,
      reasoningPolicy,
      approximatePath,
      advisoryMerge,
      repair: normalizedRepair,
      shadowError: shadowError ? 'Shadow provider request failed.' : '',
      toolsUsed: Array.isArray(toolsUsed)
        ? toolsUsed.map((item) => ({
            name: String(item?.name || '').trim(),
            label: trimText(item?.label || '', 140),
            ok: item?.ok === true,
          })).slice(0, 8)
        : [],
    },
    timestamps: {
      usedAt: safeUsedAt,
      archivedAt: trimIso(retrieval?.usedAt, ''),
      persistedAt: safeUsedAt,
    },
  });
}

function normalizeRuntimeArtifact(value = {}, defaults = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const fallback = defaults && typeof defaults === 'object' ? defaults : {};
  const scopeRaw = { ...(fallback.scope || {}), ...(raw.scope || {}) };
  const authorityRaw = { ...(fallback.authority || {}), ...(raw.authority || {}) };
  const summaryRaw = { ...(fallback.summary || {}), ...(raw.summary || {}) };
  const contextRaw = { ...(fallback.context || {}), ...(raw.context || {}) };
  const advisoryRaw = { ...(fallback.modelAdvisory || {}), ...(raw.modelAdvisory || {}) };
  const timestampsRaw = { ...(fallback.timestamps || {}), ...(raw.timestamps || {}) };
  const performance = normalizePerformance(raw.performance, fallback.performance);
  const readiness = normalizeReadiness(raw.readiness, fallback.readiness);
  const version = String(raw.version || fallback.version || RUNTIME_ARTIFACT_VERSION).trim() || RUNTIME_ARTIFACT_VERSION;
  const kind = String(raw.kind || fallback.kind || 'chat-turn').trim() || 'chat-turn';
  const promptTruth = normalizePromptTruth(raw.promptTruth || fallback.promptTruth);
  const frameBudget = raw.frameBudget || fallback.frameBudget
    ? normalizeFrameBudgetReceipt(raw.frameBudget || fallback.frameBudget)
    : null;
  const executionPath = normalizeExecutionPath(
    raw.executionPath || fallback.executionPath,
    kind === 'shadow-turn' ? 'shadow' : (kind === 'tool-turn' ? 'deterministic-tool' : 'llm-chat'),
  );
  const researchLedgerRendered = deriveResearchLedgerRendered(
    promptTruth,
    preferRenderedCompatibilityBoolean(
      raw.researchLedgerRendered,
      raw.researchLedgerPromptInjected,
      preferRenderedCompatibilityBoolean(
        fallback.researchLedgerRendered,
        fallback.researchLedgerPromptInjected,
        false,
      ),
    ),
  );
  const researchLedgerUpdate = normalizeResearchLedgerUpdate(raw.researchLedgerUpdate, fallback.researchLedgerUpdate);
  const toolOutcome = normalizeToolOutcome(raw.toolOutcome, fallback.toolOutcome);
  const toolEvidenceReceipt = normalizeToolEvidenceReceipt(raw.toolEvidenceReceipt, fallback.toolEvidenceReceipt);
  const toolCostSummary = normalizeToolCostSummary(raw.toolCostSummary, fallback.toolCostSummary);
  const staticEmbeddingShadow = normalizeStaticEmbeddingShadow(raw.staticEmbeddingShadow || fallback.staticEmbeddingShadow);
  const epistemics = normalizeEpistemicCaution(raw.epistemics || fallback.epistemics);
  const synthesis = normalizeArchiveSynthesis(raw.synthesis || fallback.synthesis);
  const reasoningPolicy = normalizeReasoningPolicy(advisoryRaw.reasoningPolicy, fallback.modelAdvisory?.reasoningPolicy);
  const reasoningContract = normalizeReasoningContract(raw.reasoningContract, fallback.reasoningContract);
  const openLoopPromptBridge = normalizeOpenLoopPromptBridge(advisoryRaw.openLoopPromptBridge, fallback.modelAdvisory?.openLoopPromptBridge);
  const initiativePromptBridge = normalizeInitiativePromptBridge(advisoryRaw.initiativePromptBridge, fallback.modelAdvisory?.initiativePromptBridge);
  const turnStatePromptBridge = normalizeTurnStatePromptBridge(advisoryRaw.turnStatePromptBridge, fallback.modelAdvisory?.turnStatePromptBridge);
  return {
    version,
    kind,
    executionPath,
    promptTruth,
    researchLedgerRendered,
    researchLedgerPromptInjected: researchLedgerRendered,
    researchLedgerUpdate,
    scope: {
      sessionId: String(scopeRaw.sessionId || '').trim() || 'default',
      route: String(scopeRaw.route || '').trim() || '/api/penny/chat',
      requestedMode: String(scopeRaw.requestedMode || '').trim() || 'local',
      selectedLane: String(scopeRaw.selectedLane || '').trim() || 'chat',
    },
    authority: {
      reply: String(authorityRaw.reply || '').trim() || 'model-advisory',
      memory: String(authorityRaw.memory || '').trim() || 'explicit-canonical',
      archive: String(authorityRaw.archive || '').trim() || 'advisory',
      toolClaims: String(authorityRaw.toolClaims || '').trim() || 'n/a',
    },
    summary: {
      label: String(summaryRaw.label || '').trim() || kind,
      text: trimText(summaryRaw.text || '', 220),
      backend: String(summaryRaw.backend || '').trim() || String(contextRaw.backend || '').trim(),
    },
    context: {
      backend: String(contextRaw.backend || '').trim(),
      requestedModel: String(contextRaw.requestedModel || '').trim(),
      resolvedModel: String(contextRaw.resolvedModel || '').trim(),
      executionPath,
      semanticMemoryReady: contextRaw.semanticMemoryReady === true,
      semanticMemoryMode: String(contextRaw.semanticMemoryMode || '').trim() || 'disabled',
      usedFallback: contextRaw.usedFallback === true,
      laneFallback: contextRaw.laneFallback === true,
      shadowEnabled: contextRaw.shadowEnabled === true,
    },
    evidence: (Array.isArray(raw.evidence) ? raw.evidence : fallback.evidence || [])
      .map(normalizeEvidenceEntry)
      .filter(Boolean)
      .slice(0, 12),
    artifacts: (Array.isArray(raw.artifacts) ? raw.artifacts : fallback.artifacts || [])
      .map(normalizeArtifactEntry)
      .filter(Boolean)
      .slice(0, 10),
    toolEvidenceReceipt,
    toolCostSummary,
    ...(staticEmbeddingShadow ? { staticEmbeddingShadow } : {}),
    toolOutcome,
    retrievalTrace: (Array.isArray(raw.retrievalTrace) ? raw.retrievalTrace : fallback.retrievalTrace || [])
      .map(normalizeRetrievalTraceEntry)
      .filter(Boolean)
      .slice(0, 12),
    trace: normalizeTraceState(
      raw.trace || fallback.trace,
      {
        ...(fallback.trace && typeof fallback.trace === 'object' ? fallback.trace : {}),
        reasoningPolicy,
      },
    ),
    provenance: normalizeArtifactProvenance(raw.provenance || fallback.provenance, fallback.provenance),
    sideEffects: (Array.isArray(raw.sideEffects) ? raw.sideEffects : fallback.sideEffects || [])
      .map(normalizeSideEffectEntry)
      .filter(Boolean)
      .slice(0, 10),
    reasonCodes: uniqueStrings(Array.isArray(raw.reasonCodes) ? raw.reasonCodes : fallback.reasonCodes || [], 12),
    epistemics,
    synthesis,
    frameBudget,
    performance,
    readiness,
    reasoningContract,
    modelAdvisory: {
      mood: String(advisoryRaw.mood || '').trim(),
      cleanup: normalizeCleanupInfo(advisoryRaw.cleanup, fallback.modelAdvisory?.cleanup),
      cleanupTransform: normalizeCleanupTransformInfo(advisoryRaw.cleanupTransform, fallback.modelAdvisory?.cleanupTransform),
      authorityPressure: normalizeAuthorityPressure(advisoryRaw.authorityPressure, fallback.modelAdvisory?.authorityPressure),
      promptComposition: normalizePromptComposition(advisoryRaw.promptComposition, fallback.modelAdvisory?.promptComposition),
      promptTruth,
      openLoopPromptBridge,
      initiativePromptBridge,
      turnStatePromptBridge,
      reasoningPolicy,
      approximatePath: normalizeApproximatePath(advisoryRaw.approximatePath, fallback.modelAdvisory?.approximatePath),
      advisoryMerge: normalizeAdvisoryMergeSummary(advisoryRaw.advisoryMerge, fallback.modelAdvisory?.advisoryMerge),
      repair: normalizeRepairInfo(advisoryRaw.repair),
      shadowError: advisoryRaw.shadowError ? 'Shadow provider request failed.' : '',
      toolsUsed: Array.isArray(advisoryRaw.toolsUsed)
        ? advisoryRaw.toolsUsed.map((item) => ({
            name: String(item?.name || '').trim(),
            label: trimText(item?.label || '', 140),
            ok: item?.ok === true,
          })).slice(0, 8)
        : [],
    },
    timestamps: {
      usedAt: trimIso(timestampsRaw.usedAt, new Date().toISOString()),
      archivedAt: trimIso(timestampsRaw.archivedAt, ''),
      persistedAt: trimIso(timestampsRaw.persistedAt, trimIso(timestampsRaw.usedAt, new Date().toISOString())),
    },
  };
}

function normalizeLastRouteInfo(value) {
  if (!value || typeof value !== 'object') return null;
  const selectedLane = String(value.selectedLane || value.localLane || '').trim() || 'chat';
  const requestedMode = String(value.requestedMode || '').trim() || 'local';
  const backend = String(value.backend || '').trim();
  const executionPath = normalizeExecutionPath(
    value.executionPath,
    requestedMode === 'shadow' ? 'shadow' : (selectedLane === 'tool' ? 'deterministic-tool' : 'llm-chat'),
  );
  const promptTruth = normalizePromptTruth(value.promptTruth);
  const researchLedgerRendered = deriveResearchLedgerRendered(
    promptTruth,
    preferRenderedCompatibilityBoolean(
      value.researchLedgerRendered,
      value.researchLedgerPromptInjected,
      false,
    ),
  );
  const researchLedgerUpdate = normalizeResearchLedgerUpdate(value.researchLedgerUpdate);
  const toolOutcome = normalizeToolOutcome(value.toolOutcome);
  const repair = normalizeRepairInfo(value.repair);
  const epistemics = normalizeEpistemicCaution(value.epistemics);
  const synthesis = normalizeArchiveSynthesis(value.synthesis);
  const performance = normalizePerformance(value.performance);
  const readiness = normalizeReadiness(value.readiness);
  const reasoningContract = normalizeReasoningContract(value.reasoningContract);
  const artifact = normalizeRuntimeArtifact(
    value.artifact,
    buildRuntimeArtifact({
      sessionId: value.sessionId || 'default',
      requestedMode,
      selectedLane,
      reason: String(value.reason || '').trim(),
      backend,
      executionPath,
      usedFallback: value.usedFallback === true,
      laneFallback: value.laneFallback === true,
      requestedModel: String(value.requestedModel || '').trim(),
      resolvedModel: String(value.resolvedModel || '').trim(),
      semanticMemoryReady: value.semanticMemoryReady === true,
      semanticMemoryMode: String(value.semanticMemoryMode || '').trim() || 'disabled',
      toolEvidenceFacts: Array.isArray(value.toolEvidenceFacts) ? value.toolEvidenceFacts : [],
      toolOutcome,
      researchLedgerContext: value.researchLedgerContext || null,
      cleanup: value.cleanup || null,
      cleanupTransform: value.cleanupTransform || null,
      canonicalFactsPresent: value.canonicalFactsPresent === true,
      canonicalOverrideActive: value.canonicalOverrideActive === true,
      repair,
      epistemics,
      synthesis,
      performance,
      readiness,
      reasoningContract,
      promptComposition: value.promptComposition || null,
      promptTruth,
      openLoopPromptBridge: value.openLoopPromptBridge || null,
      initiativePromptBridge: value.initiativePromptBridge || null,
      turnStatePromptBridge: value.turnStatePromptBridge || null,
      latencyBudget: value.latencyBudget || null,
      researchLedgerRendered,
      researchLedgerPromptInjected: researchLedgerRendered,
      researchLedgerUpdate,
      usedAt: String(value.usedAt || '').trim() || new Date().toISOString(),
    }),
  );
  return {
    selectedLane,
    requestedMode,
    reason: String(value.reason || '').trim(),
    backend,
    executionPath,
    usedFallback: value.usedFallback === true,
    laneFallback: value.laneFallback === true,
    requestedModel: String(value.requestedModel || '').trim(),
    resolvedModel: String(value.resolvedModel || '').trim(),
    semanticMemoryReady: value.semanticMemoryReady === true,
    semanticMemoryMode: String(value.semanticMemoryMode || '').trim() || 'disabled',
    repair,
    epistemics,
    synthesis,
    performance,
    readiness,
    reasoningContract,
    promptTruth,
    lexiconPromptBridge: value.lexiconPromptBridge || null,
    toolOutcome,
    researchLedgerRendered,
    researchLedgerPromptInjected: researchLedgerRendered,
    researchLedgerUpdate,
    artifact,
    usedAt: trimIso(value.usedAt, new Date().toISOString()),
  };
}

function buildLastRouteInfo({
  sessionId = 'default',
  selectedLane = 'chat',
  requestedMode = 'local',
  reason = '',
  backend = '',
  executionPath = '',
  usedFallback = false,
  laneFallback = false,
  requestedModel = '',
  resolvedModel = '',
  semanticMemoryReady = false,
  semanticMemoryMode = 'disabled',
  toolsUsed = [],
  toolRecords = [],
  toolEvidenceFacts = [],
  toolOutcome = null,
  retrieval = null,
  archiveContext = null,
  researchLedgerContext = null,
  matchedBooks = [],
  cleanup = null,
  cleanupTransform = null,
  canonicalFactsPresent = false,
  canonicalOverrideActive = false,
  repair = null,
  shadowEnabled = false,
  shadowError = '',
  mood = '',
  routePath = '/api/penny/chat',
  usedAt = new Date().toISOString(),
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
} = {}) {
  return normalizeLastRouteInfo({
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
    toolRecords,
    toolEvidenceFacts,
    toolOutcome,
    retrieval,
    matchedBooks,
    cleanup,
    cleanupTransform,
    canonicalFactsPresent,
    canonicalOverrideActive,
    repair,
    shadowEnabled,
    shadowError,
    mood,
    routePath,
    usedAt,
    archiveEligible,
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
    artifact: artifact || buildRuntimeArtifact({
      sessionId,
      requestedMode,
      selectedLane,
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
      toolRecords,
      toolEvidenceFacts,
      toolOutcome,
      retrieval,
      archiveContext,
      researchLedgerContext,
      matchedBooks,
      cleanup,
      cleanupTransform,
      canonicalFactsPresent,
      canonicalOverrideActive,
      repair,
      shadowEnabled,
      shadowError,
      mood,
      routePath,
      usedAt,
      archiveEligible,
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

function buildCombinedMemoryInspector({
  sessionId = 'default',
  explicitMemory = {},
  inspector = {},
  ledger = {},
  books = {},
  lmStudio = {},
  shadowEnabled = false,
} = {}) {
  const matchedBooks = Array.isArray(inspector?.archive?.session?.lastRetrieval?.books)
    ? inspector.archive.session.lastRetrieval.books
    : [];
  const compression = inspector?.archive?.session?.lastRetrieval?.compression || { used: false, reason: '', chapters: [] };
  const inspectorArchiveContext = {
    session: inspector?.archive?.session?.lastRetrieval?.session || [],
    global: inspector?.archive?.session?.lastRetrieval?.global || [],
    activeContradictions: inspector?.archive?.session?.activeContradictions || [],
    openLoops: inspector?.archive?.session?.openLoops || [],
    compression: inspector?.archive?.session?.lastRetrieval?.compression || null,
  };
  const routingBase = explicitMemory?.lastRoute || {
    sessionId,
    selectedLane: explicitMemory?.brainMode === 'shadow' ? 'shadow' : 'chat',
    requestedMode: explicitMemory?.brainMode === 'shadow' ? 'shadow' : 'local',
    reason: '',
    backend: '',
    executionPath: explicitMemory?.brainMode === 'shadow' ? 'shadow' : 'llm-chat',
    usedFallback: false,
    laneFallback: false,
    requestedModel: '',
    resolvedModel: '',
    semanticMemoryReady: inspector?.embeddings?.semanticMemory?.ready === true,
    semanticMemoryMode: inspector?.embeddings?.semanticMemory?.mode || 'disabled',
    usedAt: '',
  };
  const routing = normalizeLastRouteInfo({
    ...routingBase,
    sessionId,
    semanticMemoryReady: routingBase.semanticMemoryReady === true || inspector?.embeddings?.semanticMemory?.ready === true,
    semanticMemoryMode: String(routingBase.semanticMemoryMode || inspector?.embeddings?.semanticMemory?.mode || 'disabled').trim() || 'disabled',
    artifact: routingBase?.artifact || buildRuntimeArtifact({
      sessionId,
      requestedMode: routingBase.requestedMode,
      selectedLane: routingBase.selectedLane,
      reason: routingBase.reason,
      backend: routingBase.backend,
      executionPath: routingBase.executionPath,
      usedFallback: routingBase.usedFallback === true,
      laneFallback: routingBase.laneFallback === true,
      requestedModel: routingBase.requestedModel,
      resolvedModel: routingBase.resolvedModel,
      semanticMemoryReady: routingBase.semanticMemoryReady === true || inspector?.embeddings?.semanticMemory?.ready === true,
      semanticMemoryMode: routingBase.semanticMemoryMode || inspector?.embeddings?.semanticMemory?.mode || 'disabled',
      retrieval: inspector?.archive?.session?.lastRetrieval || null,
      archiveContext: inspectorArchiveContext,
      researchLedgerContext: ledger?.context || null,
      matchedBooks,
      promptTruth: routingBase.promptTruth || routingBase?.artifact?.promptTruth || null,
      repair: routingBase.repair,
      epistemics: routingBase.epistemics,
      synthesis: routingBase.synthesis,
      researchLedgerRendered: routingBase.researchLedgerRendered === true,
      researchLedgerPromptInjected: routingBase.researchLedgerPromptInjected === true,
      researchLedgerUpdate: routingBase.researchLedgerUpdate || null,
      toolOutcome: routingBase.toolOutcome || null,
      shadowEnabled,
      usedAt: routingBase.usedAt,
      routePath: '/api/penny/memory/inspector',
    }),
  });
  const artifact = normalizeRuntimeArtifact(routing.artifact, buildRuntimeArtifact({
    sessionId,
    requestedMode: routing.requestedMode,
    selectedLane: routing.selectedLane,
    reason: routing.reason,
    backend: routing.backend,
    executionPath: routing.executionPath,
    usedFallback: routing.usedFallback === true,
    laneFallback: routing.laneFallback === true,
    requestedModel: routing.requestedModel,
    resolvedModel: routing.resolvedModel,
    semanticMemoryReady: routing.semanticMemoryReady === true,
    semanticMemoryMode: routing.semanticMemoryMode,
    retrieval: inspector?.archive?.session?.lastRetrieval || null,
    archiveContext: inspectorArchiveContext,
    researchLedgerContext: ledger?.context || null,
    matchedBooks,
    promptTruth: routing.promptTruth || routing?.artifact?.promptTruth || null,
    toolOutcome: routing.toolOutcome || routing?.artifact?.toolOutcome || null,
    repair: routing.repair,
    epistemics: routing.epistemics,
    synthesis: routing.synthesis,
    researchLedgerRendered: routing.researchLedgerRendered === true,
    researchLedgerPromptInjected: routing.researchLedgerPromptInjected === true,
    researchLedgerUpdate: routing.researchLedgerUpdate || null,
    shadowEnabled,
    usedAt: routing.usedAt,
    routePath: '/api/penny/memory/inspector',
  }));
  const runtime = {
    readiness: buildRuntimeReadiness({
      lmStudio,
      semanticMemory: inspector?.embeddings?.semanticMemory || {},
    }),
    performance: buildRuntimeStatusPerformance({
      lmStudio,
      semanticMemory: inspector?.embeddings?.semanticMemory || {},
    }),
    runtimeContract: buildStatusRuntimeContractReceipt({
      lmStudio,
      semanticMemory: inspector?.embeddings?.semanticMemory || {},
    }),
  };

  return {
    ...inspector,
    ledger,
    memoryBooks: {
      ...books,
      matchedBooks,
    },
    compression,
    routing: {
      ...routing,
      artifact,
      chatPreferredModel: lmStudio.chatPreferredModel || null,
      toolPreferredModel: lmStudio.toolPreferredModel || null,
      resolvedChatModel: lmStudio.resolvedChatModel || lmStudio.resolvedModel || null,
      resolvedToolModel: lmStudio.resolvedToolModel || null,
      routingMode: lmStudio.routingMode || 'auto',
      shadowEnabled,
    },
    artifact,
    runtime,
  };
}

module.exports = {
  RUNTIME_ARTIFACT_VERSION,
  appendToolEvidenceFact,
  normalizeToolOutcome,
  normalizeRepairInfo,
  normalizePerformance,
  normalizeReadiness,
  buildStatusRuntimeContractReceipt,
  buildRuntimeReadiness,
  buildRuntimeStatusPerformance,
  normalizeRuntimeArtifact,
  normalizeLastRouteInfo,
  buildRuntimeArtifact,
  buildLastRouteInfo,
  buildCombinedMemoryInspector,
};
