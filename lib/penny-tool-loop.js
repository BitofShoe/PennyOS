const {
  buildToolCostHintForToolName,
  buildToolCostHintFromDescriptor,
} = require('./penny-tool-registry');
const {
  buildSearchOnlyExactClaimGuidance,
  buildSearchToReadHandoffGuidance,
  findSearchOnlyExactClaimIssues,
} = require('./penny-tool-evidence-guards');
const {
  extractLmStudioResponseLimitTelemetry,
  recordLmStudioResponseLimitTelemetry,
} = require('./penny-lmstudio-response-limit');
const {
  buildOpenAiChatCompatibilityFields,
} = require('./penny-openai-compat');
const {
  defaultContextTokenBudget,
  trimMessagesToTokenBudget,
} = require('./penny-context-budget');
const { buildToolContextPayload } = require('./penny-tool-context');
const {
  recordReasoningObservation,
  recordReasoningRequest,
} = require('./penny-reasoning-contract');
const {
  createProviderError,
  isContextLimitResponse,
} = require('./penny-provider-errors');
const { buildToolEventOutput } = require('./penny-tool-event-output');

const WRITE_TOOL_NAMES = new Set([
  'write_project_file',
  'replace_in_project_file',
  'insert_in_project_file',
]);

const READ_ONLY_TOOL_NAMES = new Set([
  'get_runtime_status', 'list_project_files', 'read_project_file',
  'read_project_file_around_match', 'search_project_text', 'read_recent_logs',
  'get_git_status', 'read_git_diff', 'search_web', 'read_web_page',
]);

const PARALLEL_WORKSPACE_READS = new Set([
  'list_project_files', 'read_project_file', 'read_project_file_around_match',
]);
const MAX_PARALLEL_WORKSPACE_READS = 4;

function isReadOnlyTurn(userText) {
  return /(?:^|[.!?]\s+|\n|\band\s+)(?:read[ -]only(?: please)?|no file writes|leave (?:the )?files alone|do not (?:edit|change|modify) (?:any|the) files)(?:[.!?]|$)/i
    .test(String(userText || '').trim());
}

function readOnlyToolResult(name) {
  return {
    ok: false,
    label: `Skipped ${name} for a read-only request`,
    data: { error: 'This request uses read-only tools. Choose a read or search tool.' },
  };
}

function isAppliedWorkspaceWriteResult(result = {}) {
  if (!result || result.ok !== true) return false;
  const data = result.data && typeof result.data === 'object' ? result.data : {};
  if (data.pendingApproval === true || data.applied === false) return false;
  if (data.applied === true || data.directWrite === true || data.approved === true) return true;
  return data.applied == null && data.pendingApproval == null;
}

const PROJECT_PATH_EXTENSIONS = 'js|cjs|mjs|json|md|txt|html|css|svg|ps1|log';
const QUOTED_PROJECT_PATH_PATTERNS = [
  new RegExp("`([^`\\n]+\\.(?:" + PROJECT_PATH_EXTENSIONS + "))`", 'i'),
  new RegExp("\"([^\"\\n]+\\.(?:" + PROJECT_PATH_EXTENSIONS + "))\"", 'i'),
  new RegExp("'([^'\\n]+\\.(?:" + PROJECT_PATH_EXTENSIONS + "))'", 'i'),
];
const RELAXED_UNQUOTED_PROJECT_PATH_PATTERN = new RegExp(
  "(?:^|[\\s`\"(])((?!(?:open|read|inspect|check|show|search|find|look|inside|into|in|from|tell|please|add|append|write|rewrite|update|change)\\b)(?:[a-z0-9_.'()\\-]+(?: [a-z0-9_.'()\\-]+)*[\\\\/])+[a-z0-9_.'()\\-]+(?: [a-z0-9_.'()\\-]+)*\\.(?:"
    + PROJECT_PATH_EXTENSIONS + "))(?=$|[\\s`\")?!,:;.])",
  'i',
);
const UNQUOTED_PROJECT_PATH_PATTERN = new RegExp(
  "(?:^|[\\s`\"'(])([a-z0-9_./\\\\-]+\\.(?:" + PROJECT_PATH_EXTENSIONS + "))(?=$|[\\s`\"')?!,:;.])",
  'i',
);

function extractExplicitProjectPath(text = '') {
  const raw = String(text || '');
  for (const pattern of QUOTED_PROJECT_PATH_PATTERNS) {
    const match = raw.match(pattern);
    const candidate = String(match?.[1] || '').trim();
    if (candidate) return candidate;
  }
  const relaxedMatch = raw.match(RELAXED_UNQUOTED_PROJECT_PATH_PATTERN);
  if (relaxedMatch?.[1]) return relaxedMatch[1].trim().replace(/\\/g, '/');
  const match = raw.match(UNQUOTED_PROJECT_PATH_PATTERN);
  return match ? match[1].trim().replace(/\\/g, '/') : '';
}

function cleanProjectFolderCandidate(value = '') {
  return String(value || '')
    .trim()
    .replace(/\s+\b(folder|directory)\b$/i, '')
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/g, '')
    .replace(/[\\]+/g, '/')
    .replace(/^\.?\//, '')
    .trim();
}

function isLikelyProjectFolderPath(value = '') {
  const candidate = cleanProjectFolderCandidate(value);
  const lower = candidate.toLowerCase();
  if (!candidate) return false;
  if (extractExplicitProjectPath(candidate)) return false;
  if ([
    'repo',
    'the repo',
    'repository',
    'the repository',
    'project',
    'the project',
    'folder',
    'the folder',
    'directory',
    'the directory',
    'here',
    'there',
  ].includes(lower)) {
    return false;
  }
  return /[\\/]/.test(candidate)
    || /\b(playground|docs?|memory|lib|public|scripts|data|tmp|output|test|tests)\b/i.test(candidate);
}

function extractExplicitProjectFolder(text = '') {
  const raw = String(text || '');
  const patterns = [
    /\binside\s+`([^`\n]+)`(?=\s*,?\s+(?:create|make|write|add|append|put)\b)/i,
    /\binside\s+"([^"\n]+)"(?=\s*,?\s+(?:create|make|write|add|append|put)\b)/i,
    /\binside\s+'([^'\n]+)'(?=\s*,?\s+(?:create|make|write|add|append|put)\b)/i,
    /\binside\s+([^,\n]+?)(?=\s*,?\s+(?:create|make|write|add|append|put)\b)/i,
    /\bin\s+([^,\n]+?)\s+(?:folder|directory)\b(?=\s*,?\s+(?:create|make|write|add|append|put)\b|\s*$)/i,
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    const candidate = cleanProjectFolderCandidate(match?.[1] || '');
    if (isLikelyProjectFolderPath(candidate)) {
      return normalizeProjectLikePath(candidate);
    }
  }
  return '';
}

function inferRequestedNewFileExtension(text = '') {
  const lower = String(text || '').toLowerCase();
  if (/\bmarkdown\b|\b\.md\b|\bmd file\b/.test(lower)) return 'md';
  if (/\bjson\b|\b\.json\b/.test(lower)) return 'json';
  if (/\bhtml\b|\b\.html\b/.test(lower)) return 'html';
  if (/\bcss\b|\b\.css\b/.test(lower)) return 'css';
  if (/\bsvg\b|\b\.svg\b/.test(lower)) return 'svg';
  if (/\b(?:text|txt)\b|\b\.txt\b/.test(lower)) return 'txt';
  return 'md';
}

function analyzeWorkspaceWriteIntent(userText = '', toolRecords = []) {
  const raw = String(userText || '');
  const lower = raw.toLowerCase();
  if (isReadOnlyTurn(raw) || /\b(do not edit|don't edit|dont edit|without editing|do not change|don't change|dont change)\b/i.test(lower)) {
    return {
      required: false,
      targetType: 'none',
      exactPath: '',
      folderPath: '',
      preferredExtension: '',
      examplePath: '',
    };
  }
  const editVerb = /\b(add|append|insert|write|rewrite|edit|update|change|replace|remove|delete|rename|modify|create)\b/i.test(lower);
  if (!editVerb) {
    return {
      required: false,
      targetType: 'none',
      exactPath: '',
      folderPath: '',
      preferredExtension: '',
      examplePath: '',
    };
  }

  const explicitPath = normalizeProjectLikePath(extractExplicitProjectPath(raw) || lastToolPath(toolRecords));
  if (explicitPath && /\b(file|line|lines|content|contents|text|path|into|inside|in)\b/i.test(lower)) {
    return {
      required: true,
      targetType: 'file',
      exactPath: explicitPath,
      folderPath: '',
      preferredExtension: '',
      examplePath: explicitPath,
    };
  }

  const folderPath = extractExplicitProjectFolder(raw);
  const wantsNewFile = /\b(create|make|write)\b/i.test(lower)
    && /\b(?:new|one)\b[\s\S]{0,40}\b(?:markdown|md|text|txt|json|html|css|svg)?\s*file\b/i.test(lower);
  if (folderPath && wantsNewFile) {
    const preferredExtension = inferRequestedNewFileExtension(raw);
    const exampleBase = preferredExtension === 'md' ? 'whispers' : 'penny-note';
    return {
      required: true,
      targetType: 'new-file-in-folder',
      exactPath: '',
      folderPath,
      preferredExtension,
      examplePath: normalizeProjectLikePath(`${folderPath}/${exampleBase}.${preferredExtension}`),
    };
  }

  return {
    required: false,
    targetType: 'none',
    exactPath: '',
    folderPath: '',
    preferredExtension: '',
    examplePath: '',
  };
}

function requiresConfirmedWorkspaceWrite(userText = '', toolRecords = []) {
  return analyzeWorkspaceWriteIntent(userText, toolRecords).required === true;
}

function isPathInsideRequestedFolder(candidatePath = '', folderPath = '') {
  const candidate = normalizeProjectLikePath(candidatePath);
  const folder = normalizeProjectLikePath(folderPath);
  if (!candidate || !folder) return false;
  const candidateLower = candidate.toLowerCase();
  const folderLower = folder.toLowerCase();
  return candidateLower.startsWith(`${folderLower}/`) && candidateLower !== folderLower;
}

function buildMissingWorkspaceWriteError() {
  const error = new Error('Tool loop required a confirmed workspace write before final reply.');
  error.code = 'tool_loop_missing_workspace_write';
  return error;
}

function lastToolPath(toolRecords = []) {
  const records = Array.isArray(toolRecords) ? [...toolRecords].reverse() : [];
  for (const record of records) {
    const pathValue = String(record?.result?.data?.path || record?.args?.path || '').trim();
    if (pathValue) return pathValue;
  }
  return '';
}

function trimToolDebugText(value = '', limit = 240) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 3)).trimEnd()}...`;
}

function createToolDebugState(seed = null) {
  const base = seed && typeof seed === 'object' ? seed : {};
  const manualFallback = base.manualFallback && typeof base.manualFallback === 'object' ? base.manualFallback : {};
  const writeRescue = base.writeRescue && typeof base.writeRescue === 'object' ? base.writeRescue : {};
  return {
    manualFallback: {
      used: manualFallback.used === true,
      reasonCode: String(manualFallback.reasonCode || '').trim(),
      reason: trimToolDebugText(manualFallback.reason || '', 180),
      lastPlannerStatus: String(manualFallback.lastPlannerStatus || '').trim(),
      lastDecisionKind: String(manualFallback.lastDecisionKind || '').trim(),
      lastDecisionTool: String(manualFallback.lastDecisionTool || '').trim(),
      lastDecisionError: trimToolDebugText(manualFallback.lastDecisionError || '', 180),
      lastAssistantText: trimToolDebugText(manualFallback.lastAssistantText || '', 240),
      invalidReplyCount: Number.isFinite(Number(manualFallback.invalidReplyCount)) ? Math.max(0, Math.round(Number(manualFallback.invalidReplyCount))) : 0,
      emptyReplyCount: Number.isFinite(Number(manualFallback.emptyReplyCount)) ? Math.max(0, Math.round(Number(manualFallback.emptyReplyCount))) : 0,
    },
    writeRescue: {
      attempted: writeRescue.attempted === true,
      phase: String(writeRescue.phase || '').trim(),
      status: String(writeRescue.status || '').trim(),
      responseStatusCode: Number.isFinite(Number(writeRescue.responseStatusCode)) ? Math.round(Number(writeRescue.responseStatusCode)) : 0,
      decisionKind: String(writeRescue.decisionKind || '').trim(),
      tool: String(writeRescue.tool || '').trim(),
      argsPath: normalizeProjectLikePath(writeRescue.argsPath || ''),
      parseError: trimToolDebugText(writeRescue.parseError || '', 180),
      assistantText: trimToolDebugText(writeRescue.assistantText || '', 240),
      responseBody: trimToolDebugText(writeRescue.responseBody || '', 240),
    },
  };
}

function toolDebugHasSignal(debug = null) {
  const state = debug && typeof debug === 'object' ? debug : {};
  const manualFallback = state.manualFallback && typeof state.manualFallback === 'object' ? state.manualFallback : {};
  const writeRescue = state.writeRescue && typeof state.writeRescue === 'object' ? state.writeRescue : {};
  return manualFallback.used === true
    || Number(manualFallback.invalidReplyCount || 0) > 0
    || Number(manualFallback.emptyReplyCount || 0) > 0
    || !!String(manualFallback.lastPlannerStatus || '').trim()
    || writeRescue.attempted === true
    || !!String(writeRescue.status || '').trim();
}

function updateWriteRescueDebug(debugState = null, patch = {}) {
  if (!debugState || typeof debugState !== 'object') return;
  const state = createToolDebugState(debugState);
  debugState.manualFallback = state.manualFallback;
  debugState.writeRescue = {
    ...state.writeRescue,
    ...patch,
  };
}

function updateManualFallbackDebug(debugState = null, patch = {}) {
  if (!debugState || typeof debugState !== 'object') return;
  const state = createToolDebugState(debugState);
  debugState.writeRescue = state.writeRescue;
  debugState.manualFallback = {
    ...state.manualFallback,
    ...patch,
  };
}

function buildToolOutcome({ userText = '', editedPaths = new Set(), failureReason = '', interrupted = false, debug = null } = {}) {
  const writeIntentRequired = requiresConfirmedWorkspaceWrite(userText);
  const confirmedWriteCount = editedPaths instanceof Set ? editedPaths.size : 0;
  const writeIntentSatisfied = !writeIntentRequired || confirmedWriteCount > 0;
  const debugState = createToolDebugState(debug);
  return {
    writeIntentRequired,
    writeIntentSatisfied,
    confirmedWriteCount,
    failureReason: writeIntentSatisfied ? '' : String(failureReason || 'write-required-unmet').trim(),
    ...(interrupted ? { interrupted: true } : {}),
    debug: toolDebugHasSignal(debugState) ? debugState : null,
  };
}

// Build the first-class thinking block persisted in the raw session transcript.
// Reasoning is NEVER canonical memory, PromptTruth, evidence, an approval receipt,
// a log body, an error payload, or Penny's visible final answer. It is stored
// exactly as the provider returned it (text or summary + opaque provider state).
function buildPersistedThinking(accumulated = {}) {
  const text = String(accumulated?.text || '').trim();
  const summary = String(accumulated?.summary || '').trim();
  const provider = String(accumulated?.provider || '').trim();
  const providerState = accumulated?.providerState || null;
  if (!text && !summary && !providerState) return null;
  const thinking = { visibleByDefault: false };
  if (text) thinking.text = text.slice(0, 500000);
  if (summary) thinking.summary = summary.slice(0, 100000);
  if (provider) thinking.provider = provider.slice(0, 40);
  if (providerState && typeof providerState === 'object') {
    thinking.providerState = providerState;
  }
  return thinking;
}

function buildWriteRequiredFailureText({ userText = '', toolRecords = [] } = {}) {
  const writeIntent = analyzeWorkspaceWriteIntent(userText, toolRecords);
  const pathLabel = writeIntent.targetType === 'new-file-in-folder'
    ? `a new file inside ${writeIntent.folderPath || 'that folder'}`
    : writeIntent.exactPath || extractExplicitProjectPath(userText) || lastToolPath(toolRecords) || 'that file';
  return `i inspected ${pathLabel}, but i did not complete a verified edit, so i'm not going to pretend i did. no write landed, no fake victory lap.\n[MOOD:annoyed]`;
}

function successfulToolNames(toolRecords = []) {
  const names = [];
  for (const record of Array.isArray(toolRecords) ? toolRecords : []) {
    const name = String(record?.name || '').trim();
    if (name && record?.result?.ok === true) names.push(name);
  }
  return new Set(names);
}

function hasAnyTool(toolNames = new Set(), candidates = []) {
  return candidates.some((name) => toolNames.has(name));
}

function hasReceiptClaimNegation(text = '', actionPattern = '(?:read|edit|write|test|commit|push|hash|run|ran|pass|passed)') {
  const source = String(text || '');
  return new RegExp(`\\b(?:didn't|did not|haven't|have not|couldn't|could not|can't|cannot|won't|will not|not|no|never)\\b[\\s\\S]{0,90}\\b${actionPattern}\\b`, 'i').test(source)
    || new RegExp(`\\b${actionPattern}\\b[\\s\\S]{0,70}\\b(?:failed|missing|unverified|unknown|not checked|not run|not available)\\b`, 'i').test(source);
}

function claimsReadAction(text = '') {
  const source = String(text || '');
  if (hasReceiptClaimNegation(source, '(?:read|opened|inspected|checked)')) return false;
  return /\bi\s+(?:read|opened|inspected|checked)\b[\s\S]{0,140}\b(?:the file|that file|repo|project|readme\.md|package\.json|[a-z0-9_.'() -]+[\\/][a-z0-9_.'() -]+\.(?:js|cjs|mjs|json|md|txt|html|css|svg|ps1|log)|[a-z0-9_.-]+\.(?:js|cjs|mjs|json|md|txt|html|css|svg|ps1|log))\b/i.test(source);
}

function claimsWriteAction(text = '') {
  const source = String(text || '');
  if (hasReceiptClaimNegation(source, '(?:edit|edited|change|changed|update|updated|write|wrote|append|appended|insert|inserted|create|created)')) return false;
  return /\bi\s+(?:edited|changed|updated|wrote|appended|inserted|created)\b[\s\S]{0,160}\b(?:the file|that file|repo|project|readme\.md|package\.json|[a-z0-9_.'() -]+[\\/][a-z0-9_.'() -]+\.(?:js|cjs|mjs|json|md|txt|html|css|svg|ps1|log)|[a-z0-9_.-]+\.(?:js|cjs|mjs|json|md|txt|html|css|svg|ps1|log))\b/i.test(source)
    || /\b(?:edit|change|update|write|append|insert|create)\s+(?:is\s+)?(?:done|finished|landed|shipped)\b/i.test(source);
}

function claimsTestPassAction(text = '') {
  const source = String(text || '');
  if (hasReceiptClaimNegation(source, '(?:run|ran|test|tested|npm\\s+test|pass|passed)')) return false;
  return /\b(?:i\s+)?(?:ran|run|tested|checked)\b[\s\S]{0,80}\bnpm\s+test\b[\s\S]{0,80}\b(?:pass(?:ed|es)?|green|clean|ok|succeeded)\b/i.test(source)
    || /\bnpm\s+test\b[\s\S]{0,80}\b(?:pass(?:ed|es)?|green|clean|ok|succeeded)\b/i.test(source)
    || /\btests?\b[\s\S]{0,80}\b(?:pass(?:ed|es)?|green|clean|succeeded)\b/i.test(source);
}

function claimsCommitPushAction(text = '') {
  const source = String(text || '');
  if (hasReceiptClaimNegation(source, '(?:commit|committed|push|pushed|hash)')) return false;
  return /\bi\s+(?:committed|pushed)\b/i.test(source)
    || /\bcommitted\s+and\s+pushed\b/i.test(source)
    || /\bcommit\s+hash\s+(?:is|was|:)\s*[0-9a-f]{6,40}\b/i.test(source)
    || /\bhash\s+(?:is|was|:)\s*[0-9a-f]{6,40}\b/i.test(source);
}

function findUnsupportedReceiptClaims(text = '', toolRecords = []) {
  const toolNames = successfulToolNames(toolRecords);
  const claims = [];
  if (claimsReadAction(text) && !hasAnyTool(toolNames, [
    'read_project_file',
    'read_project_file_around_match',
    'search_project_text',
    'list_project_files',
    'read_recent_logs',
    'read_web_page',
  ])) {
    claims.push('read-without-receipt');
  }
  if (claimsWriteAction(text) && !hasAnyTool(toolNames, [...WRITE_TOOL_NAMES])) {
    claims.push('write-without-receipt');
  }
  if (claimsTestPassAction(text)) {
    claims.push('test-pass-without-receipt');
  }
  if (claimsCommitPushAction(text)) {
    claims.push('git-action-without-receipt');
  }
  return claims;
}

function buildUnsupportedReceiptClaimGuidance(claims = []) {
  const reason = Array.isArray(claims) && claims.length ? claims.join(', ') : 'action-without-receipt';
  return [
    `Your draft claimed a tool/repo action without a matching successful receipt in this turn (${reason}).`,
    'Return a corrected final answer. If the read, edit, test, commit, or push did not actually happen in the tool trail, say it is not checked or not done.',
    'Do not report npm test as passed, an edit as landed, or a commit/push hash unless the available tool/git receipt proves that exact action.',
  ].join('\n');
}

function cleanOpenEndedWriteDraft(text = '') {
  let cleaned = String(text || '').trim();
  cleaned = cleaned.replace(/^```[a-z0-9_-]*\r?\n?/i, '').replace(/\r?\n?```$/i, '').trim();
  cleaned = cleaned.replace(/\s*\[MOOD:\w+\]\s*$/gi, '').trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"'))
    || (cleaned.startsWith("'") && cleaned.endsWith("'"))
    || (cleaned.startsWith('`') && cleaned.endsWith('`'))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/\r\n/g, '\n');
  const stripLeadingScaffolding = (value = '') => {
    let next = String(value || '').trim();
    for (let pass = 0; pass < 3; pass += 1) {
      const prior = next;
      next = next
        .replace(/^(?:markdown|md)\s*[:.-]\s*/i, '')
        .replace(/^(?:what i can do is provide(?: the)? exact prose you want to add|what i can do is give you(?: the)? exact prose you want to add|here(?:'s| is) the exact prose you want to add|the exact prose you want to add)\s*:\s*/i, '')
        .replace(/^(?:i can add|i can write|i can provide)\s+(?:the\s+)?(?:exact\s+)?(?:prose|text|paragraph)\s*(?:you (?:want|asked for))?\s*:\s*/i, '')
        .trim();
      if (next === prior) break;
    }
    return next;
  };
  cleaned = stripLeadingScaffolding(cleaned);
  const stripMetaSentences = (value = '') => {
    const sentences = String(value || '').match(/[^.!?]+[.!?]?/g) || [];
    const filtered = sentences
      .map((sentence) => String(sentence || '').trim())
      .filter(Boolean)
      .filter((sentence) => !/\b(?:i cannot|i can't|i won't|i didn't|can't actually|cannot actually|you(?:'ll| will) have to|copy-?paste|paste it yourself|raw and ready to paste|didn't change anything|can't access your files|cannot access your files|cannot open or edit files|can't open or edit files)\b/i.test(sentence))
      .filter((sentence) => !/\b(?:what i can do is provide|what i can do is give you|here(?:'s| is) the exact prose|the exact prose you want to add)\b/i.test(sentence))
      .filter((sentence) => !/\b(?:i added|i wrote|i appended|i updated)\b[\s\S]{0,120}\b(?:file|penny's playground|\.md|\.txt|\.json|tone)\b/i.test(sentence));
    return stripLeadingScaffolding(filtered.length ? filtered.join(' ').trim() : String(value || '').trim());
  };
  const hasRefusalScaffolding = /\b(?:i cannot|i can't|i won't|i didn't|can't actually|cannot actually)\b[\s\S]{0,160}\b(?:edit|write|change|append|access|reach)\b[\s\S]{0,120}\b(?:file|filesystem|disk)\b/i.test(cleaned)
    || /\b(?:you(?:'ll| will) have to|copy-?paste|paste it yourself|raw and ready to paste)\b/i.test(cleaned);
  if (!hasRefusalScaffolding) return stripMetaSentences(cleaned);

  const cueMatch = cleaned.match(/(?:here is(?: the)? text(?: you wanted)?(?:, raw and ready to paste)?\s*:|use this text\s*:|write this\s*:|text to add\s*:)\s*([\s\S]+)/i);
  let candidate = cueMatch?.[1] ? String(cueMatch[1]).trim() : cleaned;
  candidate = candidate
    .replace(/^\s*>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripMetaSentences(candidate);
}

function looksLikeMetaWriteDraft(text = '') {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!cleaned) return true;
  return /\b(?:tell me|let me know|confirm)\b.{0,80}\b(?:current state|current contents|what(?:'s| is) in the file|want me to|proceed)\b/.test(cleaned)
    || /\b(?:current state|current contents|what(?:'s| is) in the file|confirm you want me to)\b/.test(cleaned)
    || /\b(?:copy-?paste|paste it yourself|do the work yourself|to apply this|append the above block|updated file content|verify the change afterward)\b/.test(cleaned)
    || /^(?:markdown|md)\s*[:.-]\s*/.test(cleaned)
    || /\b(?:what i can do is provide|what i can do is give you|here(?:'s| is) the exact prose|the exact prose you want to add)\b/.test(cleaned)
    || /\b(?:can't|cannot|won't|don't)\b.{0,60}\b(?:edit|write|append|access|reach)\b/.test(cleaned);
}

function parseCountWord(token = '') {
  const lower = String(token || '').trim().toLowerCase();
  const map = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  if (map[lower]) return map[lower];
  const numeric = Number.parseInt(lower, 10);
  return Number.isFinite(numeric) ? numeric : 0;
}

function countDraftSentences(text = '') {
  return (String(text || '').match(/[^.!?]+[.!?]+/g) || []).length;
}

function countDraftParagraphs(text = '') {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  return paragraphs.length || (String(text || '').trim() ? 1 : 0);
}

function extractDraftShapeRequirements(userText = '') {
  const lower = String(userText || '').toLowerCase();
  const requirements = {
    sentenceMin: 0,
    sentenceMax: 0,
    paragraphMin: 0,
    paragraphMax: 0,
  };
  const sentenceRange = lower.match(/\b([a-z0-9]+)\s*-\s*([a-z0-9]+)\s+sentences?\b/);
  if (sentenceRange) {
    requirements.sentenceMin = parseCountWord(sentenceRange[1]);
    requirements.sentenceMax = parseCountWord(sentenceRange[2]);
  } else {
    const exactSentences = lower.match(/\bexactly\s+([a-z0-9]+)\s+sentences?\b/);
    if (exactSentences) {
      const count = parseCountWord(exactSentences[1]);
      requirements.sentenceMin = count;
      requirements.sentenceMax = count;
    } else if (/\bone sentence only\b/.test(lower)) {
      requirements.sentenceMin = 1;
      requirements.sentenceMax = 1;
    }
  }
  if (/\bexactly one paragraph\b|\bone short paragraph\b|\bone paragraph\b/.test(lower)) {
    requirements.paragraphMin = 1;
    requirements.paragraphMax = 1;
  }
  return requirements;
}

function analyzeDraftShape(text = '', userText = '') {
  const requirements = extractDraftShapeRequirements(userText);
  const sentenceCount = countDraftSentences(text);
  const paragraphCount = countDraftParagraphs(text);
  if (requirements.sentenceMin && sentenceCount < requirements.sentenceMin) {
    return { ok: false, reason: 'sentence-underflow', sentenceCount, paragraphCount, requirements };
  }
  if (requirements.sentenceMax && sentenceCount > requirements.sentenceMax) {
    return { ok: false, reason: 'sentence-overflow', sentenceCount, paragraphCount, requirements };
  }
  if (requirements.paragraphMin && paragraphCount < requirements.paragraphMin) {
    return { ok: false, reason: 'paragraph-underflow', sentenceCount, paragraphCount, requirements };
  }
  if (requirements.paragraphMax && paragraphCount > requirements.paragraphMax) {
    return { ok: false, reason: 'paragraph-overflow', sentenceCount, paragraphCount, requirements };
  }
  return { ok: true, reason: '', sentenceCount, paragraphCount, requirements };
}

function describeDraftShapeRequirement(analysis = {}) {
  const requirements = analysis?.requirements && typeof analysis.requirements === 'object'
    ? analysis.requirements
    : {};
  const parts = [];
  if (requirements.sentenceMin && requirements.sentenceMax) {
    if (requirements.sentenceMin === requirements.sentenceMax) {
      parts.push(`exactly ${requirements.sentenceMin} sentence${requirements.sentenceMin === 1 ? '' : 's'}`);
    } else {
      parts.push(`${requirements.sentenceMin}-${requirements.sentenceMax} sentences`);
    }
  }
  if (requirements.paragraphMin && requirements.paragraphMax) {
    if (requirements.paragraphMin === requirements.paragraphMax) {
      parts.push(`exactly ${requirements.paragraphMin} paragraph${requirements.paragraphMin === 1 ? '' : 's'}`);
    } else {
      parts.push(`${requirements.paragraphMin}-${requirements.paragraphMax} paragraphs`);
    }
  }
  return parts.join(' and ');
}

function buildWriteRequiredGuidance({ userText = '', toolRecords = [], plannerMode = false } = {}) {
  const writeIntent = analyzeWorkspaceWriteIntent(userText, toolRecords);
  const pathLabel = writeIntent.exactPath || 'target-file.txt';
  const quotedPath = JSON.stringify(pathLabel);
  const insertExample = plannerMode
    ? `{"kind":"tool","tool":"insert_in_project_file","args":{"path":${quotedPath},"text":"your new line","position":"end","lineAware":true}}`
    : `{"name":"insert_in_project_file","arguments":{"path":${quotedPath},"text":"your new line","position":"end","lineAware":true}}`;
  const replaceExample = plannerMode
    ? `{"kind":"tool","tool":"replace_in_project_file","args":{"path":${quotedPath},"find":"old text","replace":"new text"}}`
    : `{"name":"replace_in_project_file","arguments":{"path":${quotedPath},"find":"old text","replace":"new text"}}`;
  const writeExample = plannerMode
    ? `{"kind":"tool","tool":"write_project_file","args":{"path":${JSON.stringify(writeIntent.examplePath || pathLabel)},"content":"full file contents"}}`
    : `{"name":"write_project_file","arguments":{"path":${JSON.stringify(writeIntent.examplePath || pathLabel)},"content":"full file contents"}}`;
  if (writeIntent.targetType === 'new-file-in-folder') {
    return [
      'This request explicitly requires a real workspace write before any final reply.',
      `Target folder: ${writeIntent.folderPath || 'target-folder'}`,
      `Choose one concrete repo-relative filename inside that folder and use ${writeExample}`,
      `The created file should end with .${writeIntent.preferredExtension || 'md'}.`,
      'Do not stop at listing or reading the folder.',
      plannerMode
        ? 'Do not return kind "final" until one write tool succeeds.'
        : 'Do not answer with plain final text until one write tool succeeds.',
    ].join('\n');
  }
  return [
    'This request explicitly requires a real workspace write before any final reply.',
    `Target path: ${pathLabel}`,
    `If the user wants a short appended line, use ${insertExample}`,
    `If the user wants an exact substitution, use ${replaceExample}`,
    `If the user truly asked for a full rewrite, use ${writeExample}`,
    'Do not stop at read_project_file.',
    plannerMode
      ? 'Do not return kind "final" until one write tool succeeds.'
      : 'Do not answer with plain final text until one write tool succeeds.',
  ].join('\n');
}

function buildWriteExampleSnippet({ userText = '', toolRecords = [], plannerMode = false } = {}) {
  const guidance = buildWriteRequiredGuidance({ userText, toolRecords, plannerMode });
  const lines = guidance.split('\n');
  if (lines[2]) {
    return lines[2]
      .replace(/^If the user wants a short appended line, use /, '')
      .replace(/^Choose one concrete repo-relative filename inside that folder and use /, '')
      .trim();
  }
  return '';
}

function normalizeProjectLikePath(value = '') {
  return String(value || '').trim().replace(/\\/g, '/');
}

function listWriteRescueSourceToolRecordEntries(toolRecords = []) {
  const records = Array.isArray(toolRecords) ? toolRecords : [];
  const startIndex = Math.max(0, records.length - 3);
  return records.slice(startIndex).map((record, offset) => ({
    record,
    toolRecordIndex: startIndex + offset,
  }));
}

function buildWriteRescueContext(toolRecords = []) {
  const recentEntries = listWriteRescueSourceToolRecordEntries(toolRecords);
  if (!recentEntries.length) return 'No verified tool results yet.';
  return recentEntries.map(({ record }) => {
    const name = String(record?.name || 'unknown_tool').trim() || 'unknown_tool';
    const data = record?.result?.data;
    const summary = typeof data === 'string'
      ? data
      : JSON.stringify(data || {});
    return `- ${name}: ${String(summary || '').slice(0, 700)}`;
  }).join('\n');
}

function buildQueuedToolEvidenceFact({
  path = '',
  promptVisibility = '',
  nonPromptUse = '',
  renderForm = '',
  modelHop = '',
  toolRecordIndex = -1,
  toolRecordIndexes = null,
} = {}) {
  const normalizedToolRecordIndexes = Array.isArray(toolRecordIndexes)
    ? [...new Set(toolRecordIndexes.filter((index) => Number.isInteger(index) && index >= 0))]
    : (Number.isInteger(toolRecordIndex) && toolRecordIndex >= 0 ? [toolRecordIndex] : []);
  if (!normalizedToolRecordIndexes.length) return null;
  return {
    path: String(path || '').trim(),
    promptVisibility: String(promptVisibility || '').trim(),
    nonPromptUse: String(nonPromptUse || '').trim(),
    renderForm: String(renderForm || '').trim(),
    modelHop: String(modelHop || '').trim(),
    toolRecordIndexes: normalizedToolRecordIndexes,
  };
}

function queuePromptVisibleToolEvidenceFact(
  pendingToolEvidenceFacts = null,
  shape = {},
  toolRecordIndex = -1,
) {
  if (!Array.isArray(pendingToolEvidenceFacts)) return;
  const fact = buildQueuedToolEvidenceFact({
    ...shape,
    toolRecordIndex,
  });
  if (fact) pendingToolEvidenceFacts.push(fact);
}

function flushPendingToolEvidenceFacts(
  toolEvidenceFacts = null,
  pendingToolEvidenceFacts = null,
) {
  if (!Array.isArray(toolEvidenceFacts) || !Array.isArray(pendingToolEvidenceFacts) || !pendingToolEvidenceFacts.length) {
    return;
  }
  toolEvidenceFacts.push(...pendingToolEvidenceFacts);
  pendingToolEvidenceFacts.length = 0;
}

function buildToolRecord({ name = '', args = {}, result = null, getToolCapabilityDescriptor = null } = {}) {
  const toolName = String(name || '').trim();
  const descriptor = typeof getToolCapabilityDescriptor === 'function'
    ? getToolCapabilityDescriptor(toolName)
    : null;
  const toolCostHint = buildToolCostHintFromDescriptor(descriptor)
    || buildToolCostHintForToolName(toolName);
  const record = { name, args, result };
  if (toolCostHint) record.toolCostHint = toolCostHint;
  return record;
}

function normalizeChatTemplateMessageOrder(messages = []) {
  let sawConversationMessage = false;
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (!message || typeof message !== 'object') return message;
    if (message.role === 'system' && sawConversationMessage) {
      return {
        ...message,
        role: 'user',
        content: `Tool-loop controller note:\n${String(message.content || '')}`,
      };
    }
    if (message.role !== 'system') sawConversationMessage = true;
    return message;
  });
}

function createLmStudioToolLoopApi({
  withLmStudioLaneModel,
  postJsonLongRunning,
  executePennyTool,
  getToolCapabilityDescriptor,
  parseToolArguments,
  sanitizeToolMessages,
  clearLmStudioThread,
  bindAbortSignal,
  textFromChatMessage,
  buildLmStudioToolSystemPrompt,
  PENNY_TOOL_DEFINITIONS,
  composeToolRecordFallback,
  LMSTUDIO_BASE,
  LOCAL_LLM_BACKEND = 'local',
  LMSTUDIO_API_KEY,
  LMSTUDIO_TIMEOUT_MS,
  LMSTUDIO_TOOL_TEMPERATURE,
  LMSTUDIO_TOOL_MAX_OUTPUT_TOKENS,
  LMSTUDIO_TOOL_REASONING_EFFORT = '',
  LMSTUDIO_TOOL_PLANNER_MAX_OUTPUT_TOKENS,
  LMSTUDIO_TOOL_SUMMARY_TEMPERATURE,
  LMSTUDIO_TOOL_SUMMARY_MAX_OUTPUT_TOKENS,
  MAX_TOOL_STEPS,
  TOOL_DIRECT_HISTORY_LIMIT,
  contextBudgetForRequest = defaultContextTokenBudget,
} = {}) {
  if (typeof withLmStudioLaneModel !== 'function') throw new TypeError('createLmStudioToolLoopApi requires withLmStudioLaneModel');
  if (typeof postJsonLongRunning !== 'function') throw new TypeError('createLmStudioToolLoopApi requires postJsonLongRunning');
  if (typeof executePennyTool !== 'function') throw new TypeError('createLmStudioToolLoopApi requires executePennyTool');
  if (typeof parseToolArguments !== 'function') throw new TypeError('createLmStudioToolLoopApi requires parseToolArguments');
  if (typeof sanitizeToolMessages !== 'function') throw new TypeError('createLmStudioToolLoopApi requires sanitizeToolMessages');
  if (typeof clearLmStudioThread !== 'function') throw new TypeError('createLmStudioToolLoopApi requires clearLmStudioThread');
  if (typeof bindAbortSignal !== 'function') throw new TypeError('createLmStudioToolLoopApi requires bindAbortSignal');
  if (typeof textFromChatMessage !== 'function') throw new TypeError('createLmStudioToolLoopApi requires textFromChatMessage');
  if (typeof buildLmStudioToolSystemPrompt !== 'function') throw new TypeError('createLmStudioToolLoopApi requires buildLmStudioToolSystemPrompt');
  if (!Array.isArray(PENNY_TOOL_DEFINITIONS)) throw new TypeError('createLmStudioToolLoopApi requires PENNY_TOOL_DEFINITIONS');
  if (typeof composeToolRecordFallback !== 'function') throw new TypeError('createLmStudioToolLoopApi requires composeToolRecordFallback');
  if (typeof contextBudgetForRequest !== 'function') throw new TypeError('createLmStudioToolLoopApi requires contextBudgetForRequest');

  function providerError(code, operation, options = {}) {
    return createProviderError({
      code,
      provider: LOCAL_LLM_BACKEND || 'local',
      operation,
      ...options,
    });
  }

  function contextLimitedToolResult({ userText, toolsUsed, toolRecords, toolEvidenceFacts, editedPaths, toolDebug }) {
    const recorded = (composeToolRecordFallback(toolRecords) || '').replace(/\s*\[MOOD:[^\]]+\]\s*$/i, '');
    const interruption = 'i hit the model’s context limit after those tool steps. there’s still work open.';
    return {
      text: [recorded, interruption, '[MOOD:focused]'].filter(Boolean).join('\n\n'),
      toolsUsed,
      toolRecords,
      toolEvidenceFacts,
      toolOutcome: buildToolOutcome({ userText, editedPaths, failureReason: 'context-budget-exhausted', interrupted: true, debug: toolDebug }),
      skipSemanticRender: true,
    };
  }

  function beginToolReasoningReceipt(laneRuntime, source, reasoningEffort = '') {
    recordReasoningRequest(laneRuntime, {
      state: reasoningEffort === 'none' ? 'disabled' : 'not-requested',
      source: `${source}-request-payload`,
      control: reasoningEffort === 'none' ? 'reasoning_effort:none' : 'omitted',
    });
  }

  function observeToolReasoningReceipt(laneRuntime, parsed, source) {
    if (!laneRuntime || typeof laneRuntime !== 'object') return;
    const message = parsed?.choices?.[0]?.message || {};
    const reasoningChars = [
      typeof message.reasoning_content === 'string' ? message.reasoning_content : '',
      typeof message.reasoning === 'string' ? message.reasoning : '',
    ].filter(Boolean).join('\n').length;
    const reasoningTokens = Number(
      parsed?.usage?.completion_tokens_details?.reasoning_tokens
      ?? parsed?.usage?.output_tokens_details?.reasoning_tokens
      ?? parsed?.usage?.reasoning_tokens,
    );
    const alreadyObserved = laneRuntime.reasoningContract?.observed?.state === 'reasoning-observed';
    if (alreadyObserved && !(reasoningChars > 0 || reasoningTokens > 0)) return;
    recordReasoningObservation(laneRuntime, {
      responseCompleted: true,
      source: `${source}-response`,
      signal: reasoningChars > 0 ? 'reasoning-content' : (reasoningTokens > 0 ? 'reasoning-tokens' : 'none'),
      reasoningChars,
      reasoningTokens: Number.isFinite(reasoningTokens) ? reasoningTokens : null,
    });
  }

  async function attemptWriteRequiredRescue({
    model,
    controller,
    userText,
    toolsUsed,
    toolRecords,
    toolEvidenceFacts = [],
    editedPaths,
    autoCheckedSyntaxPaths,
    autoCheckedGitStatusRef,
    onToolEvent,
    debugState = null,
    phase = 'native',
    laneRuntime = null,
  }) {
    const writeIntent = analyzeWorkspaceWriteIntent(userText, toolRecords);
    if (!writeIntent.required) return null;
    const exactPath = writeIntent.exactPath;
    const folderPath = writeIntent.folderPath;
    const pathLabel = exactPath || folderPath;
    if (!pathLabel) return null;
    const writeRescueSourceToolRecordIndexes = listWriteRescueSourceToolRecordEntries(toolRecords)
      .map((entry) => entry.toolRecordIndex);
    updateWriteRescueDebug(debugState, {
      attempted: true,
      phase,
      status: 'started',
      argsPath: pathLabel,
    });
    onToolEvent?.({ type: 'status', stage: 'write-rescue', label: 'rescuing the edit step' });
    const rescuePayload = {
      model,
      messages: [
        {
          role: 'system',
          content: [
            'Write rescue mode:',
            'The tool loop inspected the file but stalled before issuing a real write tool.',
            'You must answer with exactly one JSON object and no markdown.',
            'Schema: {"tool":"insert_in_project_file","args":{"path":"file","text":"new text","position":"end","lineAware":true}}',
            `Allowed tools: ${[...WRITE_TOOL_NAMES].join(', ')}`,
            buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: true }),
            'Do not choose any read tool. Do not explain yourself. Output one write tool call only.',
          ].join('\n'),
        },
        {
          role: 'system',
          content: `Verified tool context:\n${buildWriteRescueContext(toolRecords)}`,
        },
        {
          role: 'user',
          content: String(userText || '').trim(),
        },
      ],
      temperature: LMSTUDIO_TOOL_TEMPERATURE,
      max_tokens: LMSTUDIO_TOOL_PLANNER_MAX_OUTPUT_TOKENS,
      stream: false,
    };
    const rescueResponse = await postJsonLongRunning(`${LMSTUDIO_BASE}/chat/completions`, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
      },
      body: JSON.stringify(rescuePayload),
      signal: controller.signal,
    });
    const writeRescueFact = buildQueuedToolEvidenceFact({
      path: 'write_rescue',
      promptVisibility: 'prompt_visible',
      nonPromptUse: 'none',
      renderForm: 'summarized_write_rescue',
      modelHop: 'single',
      toolRecordIndexes: writeRescueSourceToolRecordIndexes,
    });
    if (writeRescueFact && Array.isArray(toolEvidenceFacts)) {
      toolEvidenceFacts.push(writeRescueFact);
    }
    if (rescueResponse.statusCode < 200 || rescueResponse.statusCode >= 300) {
      updateWriteRescueDebug(debugState, {
        status: 'http-error',
        responseStatusCode: rescueResponse.statusCode,
        responseBody: '',
      });
      return null;
    }
    let parsed;
    try {
      parsed = JSON.parse(rescueResponse.bodyText);
      observeToolReasoningReceipt(laneRuntime, parsed, 'write-rescue');
    } catch {
      updateWriteRescueDebug(debugState, {
        status: 'response-invalid-json',
        responseStatusCode: rescueResponse.statusCode,
        responseBody: '',
      });
      return null;
    }
    const assistantText = textFromChatMessage(parsed?.choices?.[0]?.message || {});
    if (!assistantText) {
      updateWriteRescueDebug(debugState, {
        status: 'empty-assistant-text',
        responseStatusCode: rescueResponse.statusCode,
      });
      return null;
    }
    const rescueDecision = parsePlannerDecision(assistantText);
    if (!rescueDecision.ok) {
      updateWriteRescueDebug(debugState, {
        status: 'planner-invalid',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        parseError: rescueDecision.error,
      });
      return null;
    }
    if (rescueDecision.kind !== 'tool') {
      updateWriteRescueDebug(debugState, {
        status: 'non-tool-decision',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
      });
      return null;
    }
    const rescueTool = String(rescueDecision.tool || '').trim();
    if (!WRITE_TOOL_NAMES.has(rescueTool)) {
      updateWriteRescueDebug(debugState, {
        status: 'non-write-tool',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
        tool: rescueTool,
      });
      return null;
    }
    const rescueArgs = rescueDecision.args && typeof rescueDecision.args === 'object'
      ? { ...rescueDecision.args }
      : {};
    if (!normalizeProjectLikePath(rescueArgs.path) && exactPath) {
      rescueArgs.path = exactPath;
    }
    const rescuePath = normalizeProjectLikePath(rescueArgs.path);
    const folderTargetedCreate = writeIntent.targetType === 'new-file-in-folder';
    if (folderTargetedCreate && rescueTool !== 'write_project_file') {
      updateWriteRescueDebug(debugState, {
        status: 'non-create-tool',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
        tool: rescueTool,
        argsPath: rescueArgs.path,
      });
      return null;
    }
    if (exactPath && rescuePath !== exactPath) {
      updateWriteRescueDebug(debugState, {
        status: 'path-mismatch',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
        tool: rescueTool,
        argsPath: rescueArgs.path,
      });
      return null;
    }
    if (folderTargetedCreate) {
      if (!rescuePath) {
        updateWriteRescueDebug(debugState, {
          status: 'missing-create-path',
          responseStatusCode: rescueResponse.statusCode,
          assistantText,
          decisionKind: rescueDecision.kind,
          tool: rescueTool,
          argsPath: rescueArgs.path,
        });
        return null;
      }
      if (!isPathInsideRequestedFolder(rescuePath, folderPath)) {
        updateWriteRescueDebug(debugState, {
          status: 'path-outside-folder',
          responseStatusCode: rescueResponse.statusCode,
          assistantText,
          decisionKind: rescueDecision.kind,
          tool: rescueTool,
          argsPath: rescueArgs.path,
        });
        return null;
      }
      const requiredExtension = String(writeIntent.preferredExtension || '').trim().toLowerCase();
      if (requiredExtension && !rescuePath.toLowerCase().endsWith(`.${requiredExtension}`)) {
        updateWriteRescueDebug(debugState, {
          status: 'extension-mismatch',
          responseStatusCode: rescueResponse.statusCode,
          assistantText,
          decisionKind: rescueDecision.kind,
          tool: rescueTool,
          argsPath: rescueArgs.path,
        });
        return null;
      }
    }
    if (rescueTool === 'insert_in_project_file') {
      if (!String(rescueArgs.position || '').trim()) rescueArgs.position = 'end';
      if ((rescueArgs.position === 'start' || rescueArgs.position === 'end') && !Object.prototype.hasOwnProperty.call(rescueArgs, 'lineAware')) {
        rescueArgs.lineAware = true;
      }
      if (!String(rescueArgs.text || '').trim()) {
        updateWriteRescueDebug(debugState, {
          status: 'missing-insert-text',
          responseStatusCode: rescueResponse.statusCode,
          assistantText,
          decisionKind: rescueDecision.kind,
          tool: rescueTool,
          argsPath: rescueArgs.path,
        });
        return null;
      }
    }
    if (rescueTool === 'replace_in_project_file') {
      if (!String(rescueArgs.find || '').trim() || !String(rescueArgs.replace || '').trim()) {
        updateWriteRescueDebug(debugState, {
          status: 'missing-replace-fields',
          responseStatusCode: rescueResponse.statusCode,
          assistantText,
          decisionKind: rescueDecision.kind,
          tool: rescueTool,
          argsPath: rescueArgs.path,
        });
        return null;
      }
    }
    if (rescueTool === 'write_project_file' && !String(rescueArgs.content || '').trim()) {
      updateWriteRescueDebug(debugState, {
        status: 'missing-write-content',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
        tool: rescueTool,
        argsPath: rescueArgs.path,
      });
      return null;
    }

    onToolEvent?.({ type: 'tool', state: 'running', name: rescueTool, label: `using ${rescueTool}` });
    const rescueResult = await executePennyTool(rescueTool, rescueArgs);
    toolsUsed.push({ name: rescueTool, ok: rescueResult.ok, label: rescueResult.label });
    toolRecords.push(buildToolRecord({ name: rescueTool, args: rescueArgs, result: rescueResult, getToolCapabilityDescriptor }));
    onToolEvent?.({ type: 'tool', state: 'done', name: rescueTool, label: rescueResult.label, ok: rescueResult.ok, ...(buildToolEventOutput(rescueTool, rescueResult) ? { output: buildToolEventOutput(rescueTool, rescueResult) } : {}) });
    if (!rescueResult.ok || !rescueResult.data?.path) {
      updateWriteRescueDebug(debugState, {
        status: 'tool-error',
        responseStatusCode: rescueResponse.statusCode,
        assistantText,
        decisionKind: rescueDecision.kind,
        tool: rescueTool,
        argsPath: rescueArgs.path,
        parseError: rescueResult.label,
      });
      return null;
    }
    updateWriteRescueDebug(debugState, {
      status: 'executed',
      responseStatusCode: rescueResponse.statusCode,
      assistantText,
      decisionKind: rescueDecision.kind,
      tool: rescueTool,
      argsPath: rescueResult.data.path || rescueArgs.path,
      parseError: '',
      responseBody: '',
    });
    editedPaths.add(rescueResult.data.path);

    const pendingChecks = [];
    for (const relPath of editedPaths) {
      if (/\.(?:js|cjs|mjs)$/i.test(relPath) && !autoCheckedSyntaxPaths.has(relPath)) {
        pendingChecks.push({ name: 'run_node_check', args: { path: relPath } });
      }
    }
    if (editedPaths.size && autoCheckedGitStatusRef.value !== true) {
      pendingChecks.push({ name: 'get_git_status', args: {} });
    }
    for (const pending of pendingChecks) {
      onToolEvent?.({ type: 'tool', state: 'running', name: pending.name, label: `using ${pending.name}` });
      const result = await executePennyTool(pending.name, pending.args || {});
      toolsUsed.push({ name: pending.name, ok: result.ok, label: result.label });
      toolRecords.push(buildToolRecord({ name: pending.name, args: pending.args || {}, result, getToolCapabilityDescriptor }));
      onToolEvent?.({ type: 'tool', state: 'done', name: pending.name, label: result.label, ok: result.ok, ...(buildToolEventOutput(pending.name, result) ? { output: buildToolEventOutput(pending.name, result) } : {}) });
      if (pending.name === 'run_node_check' && result.data?.path) autoCheckedSyntaxPaths.add(result.data.path);
      if (pending.name === 'get_git_status') autoCheckedGitStatusRef.value = true;
    }

    return {
      text: composeToolRecordFallback(toolRecords)
        || `i landed the edit in ${normalizeProjectLikePath(rescueResult.data.path || rescueArgs.path || pathLabel)} and i'm not pretending otherwise.\n[MOOD:smug]`,
      toolsUsed,
      toolRecords,
      toolEvidenceFacts,
      toolOutcome: buildToolOutcome({ userText, editedPaths, debug: debugState }),
    };
  }

  async function runLmStudioToolContextAnswer({ userText, messages, memories, toolName, toolData, abortSignal, laneRuntime }) {
    return withLmStudioLaneModel('tool', async (model) => {
      beginToolReasoningReceipt(laneRuntime, 'direct-tool-assist');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      clearLmStudioThread(memories);
      try {
        const contextMessages = [
          { role: 'system', content: buildLmStudioToolSystemPrompt({ memories, userText }) },
          {
            role: 'system',
            content: `Verified live context for this reply:\nTool: ${toolName}\n${JSON.stringify(toolData, null, 2)}\nUse this concrete context in your answer. Stay recognizably Penny while being technically precise. If it still is not enough, say what else you would inspect next.`,
          },
          ...sanitizeToolMessages(messages, TOOL_DIRECT_HISTORY_LIMIT),
        ];
        if (!contextMessages.some(msg => msg.role === 'user' && msg.content === userText)) {
          contextMessages.push({ role: 'user', content: userText });
        }
        const payload = {
          model,
          messages: contextMessages,
          temperature: LMSTUDIO_TOOL_SUMMARY_TEMPERATURE,
          max_tokens: LMSTUDIO_TOOL_SUMMARY_MAX_OUTPUT_TOKENS,
          stream: false,
        };
        const response = await postJsonLongRunning(`${LMSTUDIO_BASE}/chat/completions`, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const bodyText = response.bodyText;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw providerError('provider_upstream_error', 'direct-tool-assist', {
            upstreamStatus: response.statusCode,
          });
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
          observeToolReasoningReceipt(laneRuntime, parsed, 'direct-tool-assist');
        } catch {
          throw providerError('provider_invalid_response', 'direct-tool-assist');
        }
        const message = parsed?.choices?.[0]?.message;
        const text = textFromChatMessage(message);
        if (!text) throw providerError('provider_no_visible_text', 'direct-tool-assist');
        clearLmStudioThread(memories);
        return text.trim();
      } catch (error) {
        if (error?.name === 'AbortError') throw providerError('provider_timeout', 'direct-tool-assist');
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function draftOpenEndedWriteText({ userText, messages, memories, path = '', mode = 'direct_open_ended_append', abortSignal, laneRuntime = null }) {
    return withLmStudioLaneModel('tool', async (model) => {
      beginToolReasoningReceipt(laneRuntime, 'open-ended-write');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      clearLmStudioThread(memories);
      try {
        const draftMessages = [
          {
            role: 'system',
            content: [
              'You are drafting final prose that a separate tool will insert into a local repo file.',
              'Return only the prose content to write.',
              'Do not mention tools, files, editing, verification, applying changes, access limits, confirmation, or next steps.',
              'Do not ask questions.',
              'Sound like Penny: warm, sharp, observant, natural, and a little bratty when the prompt invites it.',
            ].join('\n'),
          },
          {
            role: 'system',
            content: [
              'Open-ended file writing mode:',
              `Target path: ${path || 'target-file.md'}`,
              mode === 'direct_open_ended_write'
                ? 'Return only the full file contents that should be written.'
                : 'Return only the new text that should be appended to the target file.',
              'You are allowed to draft repo-local file content for Penny\'s tool layer.',
              'Do not say you cannot edit files or access the filesystem; the tool layer handles the actual write after your draft.',
              'No markdown fences.',
              'No mood tags.',
              'No tool JSON.',
              'No explanations about editing.',
              'Honor the user\'s requested tone, topic, sentence count, and paragraph count.',
              'Stay recognizably Penny when the user asked for your own voice.',
              'Keep it bounded and immediately usable as file content.',
            ].join('\n'),
          },
          ...sanitizeToolMessages(messages, TOOL_DIRECT_HISTORY_LIMIT),
        ];
        if (!draftMessages.some(msg => msg.role === 'user' && msg.content === userText)) {
          draftMessages.push({ role: 'user', content: userText });
        }
        async function requestDraftText(messagesForDraft, label = 'open-ended write draft') {
          const payload = {
            model,
            messages: messagesForDraft,
            temperature: LMSTUDIO_TOOL_SUMMARY_TEMPERATURE,
            max_tokens: LMSTUDIO_TOOL_SUMMARY_MAX_OUTPUT_TOKENS,
            stream: false,
          };
          const response = await postJsonLongRunning(`${LMSTUDIO_BASE}/chat/completions`, {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          const bodyText = response.bodyText;
          if (response.statusCode < 200 || response.statusCode >= 300) {
            throw providerError('provider_upstream_error', 'open-ended-write', {
              upstreamStatus: response.statusCode,
            });
          }
          let parsed;
          try {
            parsed = JSON.parse(bodyText);
            observeToolReasoningReceipt(laneRuntime, parsed, 'open-ended-write');
          } catch {
            throw providerError('provider_invalid_response', 'open-ended-write');
          }
          const message = parsed?.choices?.[0]?.message;
          const text = cleanOpenEndedWriteDraft(textFromChatMessage(message));
          if (!text) throw providerError('provider_no_visible_text', 'open-ended-write');
          return text;
        }

        let text = await requestDraftText(draftMessages);
        let shapeAnalysis = analyzeDraftShape(text, userText);
        if (looksLikeMetaWriteDraft(text) || !shapeAnalysis.ok) {
          const shapeRequirement = describeDraftShapeRequirement(shapeAnalysis);
          const retryMessages = [
            ...draftMessages,
            {
              role: 'system',
              content: [
                looksLikeMetaWriteDraft(text)
                  ? 'The previous draft was invalid because it asked for more context, talked about file access, or included draft scaffolding.'
                  : `The previous draft violated the requested shape: it returned ${shapeAnalysis.sentenceCount} sentence(s) across ${shapeAnalysis.paragraphCount} paragraph(s) instead of ${shapeRequirement || 'the requested shape'}.`,
                'The file already exists when you are appending, and the user already gave permission for bounded file content.',
                'Do not ask questions. Do not mention access limits. Do not give instructions back to the user.',
                shapeRequirement
                  ? `Return only ${shapeRequirement} of final prose that is immediately usable as file content.`
                  : 'Choose a topic yourself and return only the final prose to write now.',
              ].join('\n'),
            },
          ];
          text = await requestDraftText(retryMessages, 'open-ended write retry');
          shapeAnalysis = analyzeDraftShape(text, userText);
        }
        if (looksLikeMetaWriteDraft(text)) {
          throw new Error(`Open-ended write draft stayed meta instead of producing usable file text for ${path || 'that file'}.`);
        }
        if (!shapeAnalysis.ok) {
          throw new Error(`Open-ended write draft violated requested shape (${shapeAnalysis.reason}) for ${path || 'that file'}.`);
        }
        clearLmStudioThread(memories);
        return text;
      } catch (error) {
        if (error?.name === 'AbortError') throw providerError('provider_timeout', 'open-ended-write');
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function runLmStudioToolLoop({ userText, messages, memories, onToolEvent, abortSignal, laneRuntime }) {
    const readOnly = isReadOnlyTurn(userText);
    const toolDefinitions = readOnly
      ? PENNY_TOOL_DEFINITIONS.filter(({ function: tool }) => READ_ONLY_TOOL_NAMES.has(tool?.name))
      : PENNY_TOOL_DEFINITIONS;
    return withLmStudioLaneModel('tool', async (model) => {
      const compatibilityFields = buildOpenAiChatCompatibilityFields({
        baseUrl: LMSTUDIO_BASE,
        model,
        hasFunctionTools: true,
      });
      if (LOCAL_LLM_BACKEND === 'lm_studio' && LMSTUDIO_TOOL_REASONING_EFFORT === 'none') {
        compatibilityFields.reasoning_effort = 'none';
      }
      beginToolReasoningReceipt(laneRuntime, 'tool-loop', compatibilityFields.reasoning_effort);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      clearLmStudioThread(memories);

      const toolMessages = [
        { role: 'system', content: buildLmStudioToolSystemPrompt({ memories, userText }) },
        {
          role: 'system',
          content: [
            'Tool-use playbook for Penny:',
            '- You are still Penny while doing engineering work. Keep the same voice and chemistry; do not turn into a dry generic assistant.',
            '- Use tools whenever the user wants code inspection, debugging, edits, verification, repo status, current web info, or a summary of changes.',
            '- If the user is trying to find a folder or file name, use list_project_files with a recursive pattern. search_project_text is for contents inside text files.',
            '- Project tools are repo-root bounded, with explicit configured aliases like obsidian-vault/... when present. They ignore generated or heavy folders like .git, node_modules, output, tmp, and logs by default.',
            '- If the right file is unknown, start with list_project_files or search_project_text.',
            '- When you already know several independent files to inspect, issue their read_project_file calls together. Use a later step for calls that depend on what the reads reveal.',
            '- search_project_text returns concrete path/line/text hits. When exact file names, function names, or code mechanics matter, read a promising hit with read_project_file_around_match or read_project_file before finalizing.',
            '- Read before editing unless the user gave an exact snippet and file path.',
            '- Prefer replace_in_project_file for surgical edits. Use write_project_file for new files or intentional full rewrites.',
            '- When the user asks to add or append a line to a known file, prefer insert_in_project_file with position "end" and lineAware true.',
            `- Example write tool call: ${buildWriteExampleSnippet({ userText, plannerMode: false })}`,
            '- If the user names a folder but wants you to choose the filename, pick one concrete repo-relative or configured-alias path inside that folder and create it with write_project_file before you answer.',
            '- After code edits, verify with run_node_check for changed .js/.cjs/.mjs files and use git tools to confirm what changed.',
            '- If a file is attached in the user message, treat that attachment as real source material, but remember tools only operate on repo files.',
            '- In the final reply, say what you inspected, what you changed, and whether checks passed.',
            '- Never invent tool results, fake a file edit, or claim a verification step that did not happen.',
            '- Never claim a read, edit, test, commit, push, or commit hash unless the successful tool trail in this turn proves that exact action.',
          ].join('\n'),
        },
        ...sanitizeToolMessages(messages),
      ];
      if (!toolMessages.some(msg => msg.role === 'user' && msg.content === userText)) {
        toolMessages.push({ role: 'user', content: userText });
      }

      const toolsUsed = [];
      const toolRecords = [];
      const toolEvidenceFacts = [];
      const pendingToolEvidenceFacts = [];
      const editedPaths = new Set();
      const toolDebug = createToolDebugState();
      const autoCheckedSyntaxPaths = new Set();
      const accumulatedReasoning = { text: '', summary: '', provider: '', providerState: null };
      const writeRequiredBeforeFinal = requiresConfirmedWorkspaceWrite(userText);
      const writeIntent = analyzeWorkspaceWriteIntent(userText);
      const autoCheckedGitStatusRef = { value: false };
      if (writeIntent.targetType === 'new-file-in-folder') {
        toolMessages.push({
          role: 'system',
          content: buildWriteRequiredGuidance({ userText, plannerMode: false }),
        });
      }
      try {
        for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
          onToolEvent?.({ type: 'status', stage: step === 0 ? 'planning' : 'tool-followup', label: step === 0 ? 'planning tool move' : 'working the next step' });
          flushPendingToolEvidenceFacts(toolEvidenceFacts, pendingToolEvidenceFacts);
          const payload = {
            model,
            // Context gate: long tool chains accumulate results; llama.cpp
            // hard-fails past n_ctx, so trim oldest non-system turns per send.
            // This is an explicit EMERGENCY trim — it only runs when JIT
            // compaction was unavailable (or already exhausted); it is always
            // logged so drops are never silent.
            ...buildToolContextPayload(toolMessages, defaultContextTokenBudget(), 'tool-step', userText, model),
            ...compatibilityFields,
            tools: toolDefinitions,
            tool_choice: 'auto',
            temperature: LMSTUDIO_TOOL_TEMPERATURE,
            max_tokens: LMSTUDIO_TOOL_MAX_OUTPUT_TOKENS,
            stream: false,
          };
          const response = await postJsonLongRunning(`${LMSTUDIO_BASE}/chat/completions`, {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          const bodyText = response.bodyText;
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const code = isContextLimitResponse(response.statusCode, bodyText)
              ? 'context_budget_exhausted' : 'provider_upstream_error';
            throw providerError(code, 'tool-call', {
              upstreamStatus: response.statusCode,
            });
          }
          let parsed;
          try {
            parsed = JSON.parse(bodyText);
            observeToolReasoningReceipt(laneRuntime, parsed, 'tool-loop');
          } catch {
            throw providerError('provider_invalid_response', 'tool-call');
          }
          const observedMessage = parsed?.choices?.[0]?.message || {};
          if (typeof observedMessage.reasoning_content === 'string' && observedMessage.reasoning_content) {
            accumulatedReasoning.text = accumulatedReasoning.text
              ? `${accumulatedReasoning.text}\n${observedMessage.reasoning_content}`
              : observedMessage.reasoning_content;
          }
          if (observedMessage.reasoning && typeof observedMessage.reasoning === 'object') {
            if (typeof observedMessage.reasoning.summary === 'string' && observedMessage.reasoning.summary) {
              accumulatedReasoning.summary = observedMessage.reasoning.summary;
            }
            if (typeof observedMessage.reasoning.text === 'string' && observedMessage.reasoning.text) {
              accumulatedReasoning.text = accumulatedReasoning.text
                ? `${accumulatedReasoning.text}\n${observedMessage.reasoning.text}`
                : observedMessage.reasoning.text;
            }
            if (observedMessage.reasoning.provider) accumulatedReasoning.provider = String(observedMessage.reasoning.provider);
            if ('id' in observedMessage.reasoning || 'signature' in observedMessage.reasoning || 'encrypted_content' in observedMessage.reasoning) {
              accumulatedReasoning.providerState = observedMessage.reasoning;
            }
          }
          recordLmStudioResponseLimitTelemetry(laneRuntime, extractLmStudioResponseLimitTelemetry({
            parsed,
            payload,
            source: 'tool-loop',
            lane: 'tool',
            step,
          }));
          const message = parsed?.choices?.[0]?.message || {};
          const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
          if (!toolCalls.length) {
            const text = textFromChatMessage(message);
            const pendingChecks = [];
            for (const relPath of editedPaths) {
              if (!/\.(?:js|cjs|mjs)$/i.test(relPath) || autoCheckedSyntaxPaths.has(relPath)) continue;
              pendingChecks.push({ name: 'run_node_check', args: { path: relPath } });
            }
            if (editedPaths.size && !autoCheckedGitStatusRef.value) {
              pendingChecks.push({ name: 'get_git_status', args: {} });
            }
            if (pendingChecks.length) {
              onToolEvent?.({ type: 'status', stage: 'verifying', label: 'verifying the edit' });
              toolMessages.push({
                role: 'assistant',
                content: typeof message.content === 'string' ? message.content : (text || ''),
              });
              for (const pending of pendingChecks) {
                onToolEvent?.({ type: 'tool', state: 'running', name: pending.name, label: `using ${pending.name}` });
                const result = await executePennyTool(pending.name, pending.args || {});
                toolsUsed.push({ name: pending.name, ok: result.ok, label: result.label });
                toolRecords.push(buildToolRecord({ name: pending.name, args: pending.args || {}, result, getToolCapabilityDescriptor }));
                onToolEvent?.({ type: 'tool', state: 'done', name: pending.name, label: result.label, ok: result.ok, ...(buildToolEventOutput(pending.name, result) ? { output: buildToolEventOutput(pending.name, result) } : {}) });
                if (pending.name === 'run_node_check' && result.data?.path) autoCheckedSyntaxPaths.add(result.data.path);
                if (pending.name === 'get_git_status') autoCheckedGitStatusRef.value = true;
                queuePromptVisibleToolEvidenceFact(
                  pendingToolEvidenceFacts,
                  {
                    path: 'native_tool_loop',
                    promptVisibility: 'prompt_visible',
                    nonPromptUse: 'none',
                    renderForm: 'auto_verification_json',
                    modelHop: 'multi',
                  },
                  toolRecords.length - 1,
                );
                toolMessages.push({
                  role: 'system',
                  content: `Automatic verification result from ${pending.name}:\n${JSON.stringify(result.data, null, 2)}`,
                });
              }
              toolMessages.push({
                role: 'system',
                content: "Automatic verification ran after your code edits. Update your final reply to include those verified outcomes in Penny's normal voice.",
              });
              continue;
            }
            if (!text) {
              toolMessages.push({
                role: 'system',
                content: toolsUsed.length
                  ? 'You just produced an empty reply. Answer again now using the verified tool results already in the conversation. Do not leave the assistant content blank.'
                  : "You just produced an empty reply. Try again now. Because this is a tool-enabled coding turn, either call the tool you need or answer in Penny's normal voice with concrete next-step reasoning.",
              });
              if (writeRequiredBeforeFinal && !editedPaths.size) {
                toolMessages.push({
                  role: 'system',
                  content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: false }),
                });
              }
              continue;
            }
            if (writeRequiredBeforeFinal && !editedPaths.size) {
              const rescued = await attemptWriteRequiredRescue({
                model,
                controller,
                userText,
                toolsUsed,
                toolRecords,
                toolEvidenceFacts,
                editedPaths,
                autoCheckedSyntaxPaths,
                autoCheckedGitStatusRef,
                onToolEvent,
                debugState: toolDebug,
                phase: 'native',
                laneRuntime,
              });
              if (rescued) return rescued;
              const error = buildMissingWorkspaceWriteError();
              error.toolOutcomeDebug = toolDebug;
              throw error;
            }
            const searchOnlyExactClaimIssues = findSearchOnlyExactClaimIssues({ text, userText, toolRecords });
            if (searchOnlyExactClaimIssues.length) {
              toolMessages.push({
                role: 'assistant',
                content: typeof message.content === 'string' ? message.content : text,
              });
              toolMessages.push({
                role: 'system',
                content: buildSearchOnlyExactClaimGuidance(searchOnlyExactClaimIssues),
              });
              continue;
            }
            const unsupportedReceiptClaims = findUnsupportedReceiptClaims(text, toolRecords);
            if (unsupportedReceiptClaims.length) {
              toolMessages.push({
                role: 'assistant',
                content: typeof message.content === 'string' ? message.content : text,
              });
              toolMessages.push({
                role: 'system',
                content: buildUnsupportedReceiptClaimGuidance(unsupportedReceiptClaims),
              });
              continue;
            }
            return {
              text: text.trim(),
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              toolOutcome: buildToolOutcome({ userText, editedPaths, debug: toolDebug }),
              reasoning: buildPersistedThinking(accumulatedReasoning),
            };
          }

          const assistantMessage = {
            role: 'assistant',
            content: typeof message.content === 'string' ? message.content : '',
            tool_calls: toolCalls.map(call => ({
              id: call.id,
              type: call.type || 'function',
              function: {
                name: call?.function?.name || '',
                arguments: typeof call?.function?.arguments === 'string'
                  ? call.function.arguments
                  : JSON.stringify(call?.function?.arguments || {}),
              },
            })),
          };

          // Reasoning continuity: OpenAI-compatible local models return
          // `reasoning_content` on the assistant message. We MUST preserve it on
          // the serialized assistant tool-call turn so the model can continue from
          // where its reasoning left off, instead of restarting thinking after every
          // tool result. Provider-native reasoning items/signatures/redacted blocks
          // are preserved separately and byte-exactly when present.
          if (typeof message.reasoning_content === 'string' && message.reasoning_content) {
            assistantMessage.reasoning_content = message.reasoning_content;
          }
          if (message.reasoning && typeof message.reasoning === 'object') {
            if (typeof message.reasoning.summary === 'string' && message.reasoning.summary) {
              assistantMessage.reasoning = { ...(assistantMessage.reasoning || {}), summary: message.reasoning.summary };
            }
            if (message.reasoning.id !== undefined) {
              assistantMessage.reasoning = { ...(assistantMessage.reasoning || {}), id: message.reasoning.id };
            }
            if (message.reasoning.signature !== undefined) {
              assistantMessage.reasoning = { ...(assistantMessage.reasoning || {}), signature: message.reasoning.signature };
            }
            if (message.reasoning.encrypted_content !== undefined) {
              assistantMessage.reasoning = { ...(assistantMessage.reasoning || {}), encrypted_content: message.reasoning.encrypted_content };
            }
          }

          toolMessages.push(assistantMessage);

          const preparedCalls = toolCalls.map(call => ({
            call,
            name: String(call?.function?.name || '').trim(),
            parsedArgs: parseToolArguments(call?.function?.arguments),
          }));
          const followupGuidance = [];
          const executeCall = async ({ call, name, parsedArgs }) => {
            if (!parsedArgs.ok) {
              return { call, name, args: {}, result: {
                ok: false,
                label: `tool args invalid for ${name || 'unknown tool'}`,
                data: { error: parsedArgs.error },
              } };
            }
            const args = parsedArgs.value;
            onToolEvent?.({ type: 'tool', state: 'running', name, callId: call.id, label: `using ${name}` });
            const result = readOnly && !READ_ONLY_TOOL_NAMES.has(name)
              ? readOnlyToolResult(name)
              : await executePennyTool(name, args);
            return { call, name, args, result };
          };
          const recordCall = ({ call, name, args, result }) => {
            toolsUsed.push({ name, ok: result.ok, label: result.label });
            toolRecords.push(buildToolRecord({ name, args, result, getToolCapabilityDescriptor }));
            const output = buildToolEventOutput(name, result);
            onToolEvent?.({ type: 'tool', state: 'done', name, callId: call.id, label: result.label, ok: result.ok, ...(output ? { output } : {}) });
            if (WRITE_TOOL_NAMES.has(name) && isAppliedWorkspaceWriteResult(result) && result.data?.path) {
              editedPaths.add(result.data.path);
            }
            if (name === 'run_node_check' && result.data?.path) {
              autoCheckedSyntaxPaths.add(result.data.path);
            }
            if (name === 'get_git_status') autoCheckedGitStatusRef.value = true;
            queuePromptVisibleToolEvidenceFact(
              pendingToolEvidenceFacts,
              {
                path: 'native_tool_loop',
                promptVisibility: 'prompt_visible',
                nonPromptUse: 'none',
                renderForm: 'raw_json',
                modelHop: 'multi',
              },
              toolRecords.length - 1,
            );
            toolMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: JSON.stringify(result.data),
            });
            const searchHandoffGuidance = name === 'search_project_text' && result.ok
              ? buildSearchToReadHandoffGuidance(result.data)
              : '';
            if (searchHandoffGuidance) followupGuidance.push(searchHandoffGuidance);
          };
          for (let start = 0; start < preparedCalls.length;) {
            if (controller.signal.aborted) throw new DOMException('Tool request aborted', 'AbortError');
            let end = start + 1;
            if (PARALLEL_WORKSPACE_READS.has(preparedCalls[start].name)) {
              while (end < preparedCalls.length && end - start < MAX_PARALLEL_WORKSPACE_READS
                && PARALLEL_WORKSPACE_READS.has(preparedCalls[end].name)) end += 1;
            }
            const results = await Promise.all(preparedCalls.slice(start, end).map(executeCall));
            results.forEach(recordCall);
            start = end;
          }
          toolMessages.push(...followupGuidance.map(content => ({ role: 'system', content })));
          if (writeRequiredBeforeFinal && !editedPaths.size) {
            toolMessages.push({
              role: 'system',
              content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: false }),
            });
          }
        }
        if (toolRecords.length) {
          if (writeRequiredBeforeFinal && !editedPaths.size) {
            const rescued = await attemptWriteRequiredRescue({
              model,
              controller,
              userText,
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              editedPaths,
              autoCheckedSyntaxPaths,
              autoCheckedGitStatusRef,
              onToolEvent,
              debugState: toolDebug,
              phase: 'native',
              laneRuntime,
            });
            if (rescued) return rescued;
            return {
              text: buildWriteRequiredFailureText({ userText, toolRecords }),
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              toolOutcome: buildToolOutcome({ userText, editedPaths, failureReason: 'write-required-unmet', debug: toolDebug }),
              skipSemanticRender: true,
              reasoning: buildPersistedThinking(accumulatedReasoning),
            };
          }
          const fallbackText = composeToolRecordFallback(toolRecords)
            || "i did the tool work, but the reply brain chewed through its loop budget before it could say something normal.\n[MOOD:annoyed]";
          return {
            text: fallbackText,
            toolsUsed,
            toolRecords,
            toolEvidenceFacts,
            toolOutcome: buildToolOutcome({ userText, editedPaths, debug: toolDebug }),
            reasoning: buildPersistedThinking(accumulatedReasoning),
          };
        }
        throw new Error(`Penny hit the tool-use loop limit (${MAX_TOOL_STEPS}) before finishing the reply.`);
      } catch (error) {
        if (error?.name === 'AbortError') throw providerError('provider_timeout', 'tool-call');
        if (error?.code === 'context_budget_exhausted' && toolRecords.length) {
          return contextLimitedToolResult({ userText, toolsUsed, toolRecords, toolEvidenceFacts, editedPaths, toolDebug });
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  function parsePlannerDecision(text = '') {
    const parsed = parseToolArguments(text);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
      return { ok: false, error: parsed.error || 'Planner reply was not valid JSON.' };
    }
    const rawKind = String(parsed.value.kind || '').trim().toLowerCase();
    const impliedKind = rawKind
      || (parsed.value.tool || parsed.value.name ? 'tool' : '')
      || (parsed.value.text ? 'final' : '');
    const kind = impliedKind;
    if (kind === 'tool') {
      const tool = String(parsed.value.tool || parsed.value.name || '').trim();
      if (!tool) return { ok: false, error: 'Planner JSON was missing `tool`.' };
      let args = {};
      if (parsed.value.args && typeof parsed.value.args === 'object') {
        args = parsed.value.args;
      } else if (parsed.value.arguments && typeof parsed.value.arguments === 'object') {
        args = parsed.value.arguments;
      } else if (typeof parsed.value.arguments === 'string') {
        const parsedArguments = parseToolArguments(parsed.value.arguments);
        if (!parsedArguments.ok || !parsedArguments.value || typeof parsedArguments.value !== 'object') {
          return { ok: false, error: 'Planner JSON `arguments` field was not valid JSON.' };
        }
        args = parsedArguments.value;
      }
      return { ok: true, kind, tool, args };
    }
    if (kind === 'final') {
      const finalText = String(parsed.value.text || '').trim();
      if (!finalText) return { ok: false, error: 'Planner JSON was missing `text` for the final reply.' };
      return { ok: true, kind, text: finalText };
    }
    return { ok: false, error: 'Planner JSON must use kind "tool" or "final".' };
  }

  function shouldFallbackToManualToolLoop(error) {
    if (error?.code === 'tool_loop_missing_workspace_write') return true;
    const message = String(error?.message || '');
    return /No assistant text from tool-enabled chat\/completions/i.test(message)
      || /confirmed workspace write before final reply/i.test(message)
      || /tool-use loop limit/i.test(message);
  }

  async function runLmStudioManualToolLoop({ userText, messages, memories, onToolEvent, abortSignal, laneRuntime, fallbackDebug = null }) {
    const readOnly = isReadOnlyTurn(userText);
    const toolDefinitions = readOnly
      ? PENNY_TOOL_DEFINITIONS.filter(({ function: tool }) => READ_ONLY_TOOL_NAMES.has(tool?.name))
      : PENNY_TOOL_DEFINITIONS;
    return withLmStudioLaneModel('tool', async (model) => {
      beginToolReasoningReceipt(laneRuntime, 'manual-tool-loop');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      clearLmStudioThread(memories);

      const plannerMessages = [
        { role: 'system', content: buildLmStudioToolSystemPrompt({ memories, userText }) },
        {
          role: 'system',
          content: [
            'Manual tool planner mode:',
            '- Native function calling was flaky, so you must choose your next action with JSON only.',
            '- Reply with exactly one JSON object and no markdown.',
            '- Tool step schema: {"kind":"tool","tool":"read_project_file","args":{"path":"server.js"}}',
            `- Example write step: ${buildWriteExampleSnippet({ userText, plannerMode: true })}`,
            '- Final step schema: {"kind":"final","text":"your normal Penny reply ending with one mood tag"}',
            `- Valid tool names: ${toolDefinitions.map(item => item.function.name).join(', ')}`,
            '- Use one tool at a time.',
            '- Inspect before editing. Prefer targeted replacements over full rewrites.',
            '- If the user names a folder but wants you to choose the filename, choose one concrete repo-relative or configured-alias file path inside that folder and create it with write_project_file before returning kind "final".',
            '- search_project_text returns concrete path/line/text hits. When exact file names, function names, or code mechanics matter, read a promising hit with read_project_file_around_match or read_project_file before returning kind "final".',
            '- For live/current information, use search_web first and read_web_page only if you need to inspect a result page.',
            '- After code edits, verify before returning kind final.',
            '- Stay recognizably Penny in the final text, but keep the technical facts exact.',
            '- Never claim a read, edit, test, commit, push, or commit hash unless the successful tool trail in this turn proves that exact action.',
          ].join('\n'),
        },
        ...sanitizeToolMessages(messages),
      ];
      if (!plannerMessages.some(msg => msg.role === 'user' && msg.content === userText)) {
        plannerMessages.push({ role: 'user', content: userText });
      }

      const toolsUsed = [];
      const toolRecords = [];
      const toolEvidenceFacts = [];
      const pendingToolEvidenceFacts = [];
      const editedPaths = new Set();
      const toolDebug = createToolDebugState(fallbackDebug);
      updateManualFallbackDebug(toolDebug, {
        used: true,
        reasonCode: String(toolDebug?.manualFallback?.reasonCode || '').trim(),
        reason: trimToolDebugText(toolDebug?.manualFallback?.reason || '', 180),
      });
      const autoCheckedSyntaxPaths = new Set();
      const accumulatedReasoning = { text: '', summary: '', provider: '', providerState: null };
      const writeRequiredBeforeFinal = requiresConfirmedWorkspaceWrite(userText);
      const writeIntent = analyzeWorkspaceWriteIntent(userText);
      const autoCheckedGitStatusRef = { value: false };
      if (writeIntent.targetType === 'new-file-in-folder') {
        plannerMessages.push({
          role: 'system',
          content: buildWriteRequiredGuidance({ userText, plannerMode: true }),
        });
      }

      try {
        for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
          onToolEvent?.({ type: 'status', stage: step === 0 ? 'planning' : 'tool-followup', label: step === 0 ? 'planning tool move' : 'working the next step' });
          flushPendingToolEvidenceFacts(toolEvidenceFacts, pendingToolEvidenceFacts);
          const payload = {
            model,
            ...buildToolContextPayload(plannerMessages, defaultContextTokenBudget(), 'tool-planner', userText, model),
            temperature: LMSTUDIO_TOOL_TEMPERATURE,
            max_tokens: LMSTUDIO_TOOL_PLANNER_MAX_OUTPUT_TOKENS,
            stream: false,
            response_format: { type: 'json_object' },
          };
          const response = await postJsonLongRunning(`${LMSTUDIO_BASE}/chat/completions`, {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          const bodyText = response.bodyText;
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const code = isContextLimitResponse(response.statusCode, bodyText)
              ? 'context_budget_exhausted' : 'provider_upstream_error';
            throw providerError(code, 'manual-planner', {
              upstreamStatus: response.statusCode,
            });
          }
          let parsed;
          try {
            parsed = JSON.parse(bodyText);
            observeToolReasoningReceipt(laneRuntime, parsed, 'manual-tool-loop');
          } catch {
            throw providerError('provider_invalid_response', 'manual-planner');
          }
          const observedManualMessage = parsed?.choices?.[0]?.message || {};
          if (typeof observedManualMessage.reasoning_content === 'string' && observedManualMessage.reasoning_content) {
            accumulatedReasoning.text = accumulatedReasoning.text
              ? `${accumulatedReasoning.text}\n${observedManualMessage.reasoning_content}`
              : observedManualMessage.reasoning_content;
          }
          if (observedManualMessage.reasoning && typeof observedManualMessage.reasoning === 'object') {
            if (typeof observedManualMessage.reasoning.summary === 'string' && observedManualMessage.reasoning.summary) {
              accumulatedReasoning.summary = observedManualMessage.reasoning.summary;
            }
            if (observedManualMessage.reasoning.provider) accumulatedReasoning.provider = String(observedManualMessage.reasoning.provider);
            if ('id' in observedManualMessage.reasoning || 'signature' in observedManualMessage.reasoning || 'encrypted_content' in observedManualMessage.reasoning) {
              accumulatedReasoning.providerState = observedManualMessage.reasoning;
            }
          }
          recordLmStudioResponseLimitTelemetry(laneRuntime, extractLmStudioResponseLimitTelemetry({
            parsed,
            payload,
            source: 'manual-tool-loop',
            lane: 'tool',
            step,
          }));
          const message = parsed?.choices?.[0]?.message || {};
          const assistantText = textFromChatMessage(message);
          if (!assistantText) {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'empty-reply',
              emptyReplyCount: Number(toolDebug?.manualFallback?.emptyReplyCount || 0) + 1,
            });
            plannerMessages.push({
              role: 'system',
              content: 'Your previous response was empty. Reply again with exactly one JSON object and no markdown.',
            });
            if (writeRequiredBeforeFinal && !editedPaths.size) {
              plannerMessages.push({
                role: 'system',
                content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: true }),
              });
            }
            continue;
          }

          const decision = parsePlannerDecision(assistantText);
          if (!decision.ok) {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'invalid-planner-json',
              lastDecisionKind: '',
              lastDecisionTool: '',
              lastDecisionError: decision.error,
              lastAssistantText: assistantText,
              invalidReplyCount: Number(toolDebug?.manualFallback?.invalidReplyCount || 0) + 1,
            });
            plannerMessages.push({ role: 'assistant', content: assistantText });
            plannerMessages.push({
              role: 'system',
              content: `That was not valid planner JSON. ${decision.error} Reply again with exactly one JSON object and no markdown.`,
            });
            if (writeRequiredBeforeFinal && !editedPaths.size) {
              plannerMessages.push({
                role: 'system',
                content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: true }),
              });
            }
            continue;
          }

          if (decision.kind === 'tool') {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'tool',
              lastDecisionKind: decision.kind,
              lastDecisionTool: decision.tool,
              lastDecisionError: '',
              lastAssistantText: assistantText,
            });
            plannerMessages.push({ role: 'assistant', content: assistantText });
            onToolEvent?.({ type: 'tool', state: 'running', name: decision.tool, label: `using ${decision.tool}` });
            const result = readOnly && !READ_ONLY_TOOL_NAMES.has(decision.tool)
              ? readOnlyToolResult(decision.tool)
              : await executePennyTool(decision.tool, decision.args || {});
            toolsUsed.push({ name: decision.tool, ok: result.ok, label: result.label });
            toolRecords.push(buildToolRecord({ name: decision.tool, args: decision.args || {}, result, getToolCapabilityDescriptor }));
            onToolEvent?.({ type: 'tool', state: 'done', name: decision.tool, label: result.label, ok: result.ok, ...(buildToolEventOutput(decision.tool, result) ? { output: buildToolEventOutput(decision.tool, result) } : {}) });
            if (WRITE_TOOL_NAMES.has(decision.tool) && isAppliedWorkspaceWriteResult(result) && result.data?.path) {
              editedPaths.add(result.data.path);
            }
            if (decision.tool === 'run_node_check' && result.data?.path) {
              autoCheckedSyntaxPaths.add(result.data.path);
            }
            if (decision.tool === 'get_git_status') autoCheckedGitStatusRef.value = true;
            queuePromptVisibleToolEvidenceFact(
              pendingToolEvidenceFacts,
              {
                path: 'manual_tool_loop',
                promptVisibility: 'prompt_visible',
                nonPromptUse: 'none',
                renderForm: 'raw_json',
                modelHop: 'multi',
              },
              toolRecords.length - 1,
            );
            plannerMessages.push({
              role: 'system',
              content: `Tool result from ${decision.tool}:\n${JSON.stringify(result.data, null, 2)}`,
            });
            const searchHandoffGuidance = decision.tool === 'search_project_text' && result.ok
              ? buildSearchToReadHandoffGuidance(result.data)
              : '';
            if (searchHandoffGuidance) {
              plannerMessages.push({
                role: 'system',
                content: searchHandoffGuidance,
              });
            }
            if (writeRequiredBeforeFinal && !editedPaths.size) {
              plannerMessages.push({
                role: 'system',
                content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: true }),
              });
            }
            continue;
          }

          if (writeRequiredBeforeFinal && !editedPaths.size) {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'final-before-write',
              lastDecisionKind: decision.kind,
              lastDecisionTool: '',
              lastDecisionError: '',
              lastAssistantText: assistantText,
            });
            const rescued = await attemptWriteRequiredRescue({
              model,
              controller,
              userText,
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              editedPaths,
              autoCheckedSyntaxPaths,
              autoCheckedGitStatusRef,
              onToolEvent,
              debugState: toolDebug,
              phase: 'manual',
              laneRuntime,
            });
            if (rescued) return rescued;
            plannerMessages.push({ role: 'assistant', content: assistantText });
            plannerMessages.push({
              role: 'system',
              content: buildWriteRequiredGuidance({ userText, toolRecords, plannerMode: true }),
            });
            continue;
          }

          const pendingChecks = [];
          for (const relPath of editedPaths) {
            if (!/\.(?:js|cjs|mjs)$/i.test(relPath) || autoCheckedSyntaxPaths.has(relPath)) continue;
            pendingChecks.push({ name: 'run_node_check', args: { path: relPath } });
          }
          if (editedPaths.size && !autoCheckedGitStatusRef.value) {
            pendingChecks.push({ name: 'get_git_status', args: {} });
          }
          if (pendingChecks.length) {
            onToolEvent?.({ type: 'status', stage: 'verifying', label: 'verifying the edit' });
            plannerMessages.push({ role: 'assistant', content: assistantText });
            for (const pending of pendingChecks) {
              onToolEvent?.({ type: 'tool', state: 'running', name: pending.name, label: `using ${pending.name}` });
              const result = await executePennyTool(pending.name, pending.args || {});
              toolsUsed.push({ name: pending.name, ok: result.ok, label: result.label });
              toolRecords.push(buildToolRecord({ name: pending.name, args: pending.args || {}, result, getToolCapabilityDescriptor }));
              onToolEvent?.({ type: 'tool', state: 'done', name: pending.name, label: result.label, ok: result.ok, ...(buildToolEventOutput(pending.name, result) ? { output: buildToolEventOutput(pending.name, result) } : {}) });
              if (pending.name === 'run_node_check' && result.data?.path) autoCheckedSyntaxPaths.add(result.data.path);
              if (pending.name === 'get_git_status') autoCheckedGitStatusRef.value = true;
              queuePromptVisibleToolEvidenceFact(
                pendingToolEvidenceFacts,
                {
                  path: 'manual_tool_loop',
                  promptVisibility: 'prompt_visible',
                  nonPromptUse: 'none',
                  renderForm: 'auto_verification_json',
                  modelHop: 'multi',
                },
                toolRecords.length - 1,
              );
              plannerMessages.push({
                role: 'system',
                content: `Automatic verification result from ${pending.name}:\n${JSON.stringify(result.data, null, 2)}`,
              });
            }
            plannerMessages.push({
              role: 'system',
              content: `Automatic verification ran after your code edits. Reply again with kind "final" and include those verified outcomes in Penny's normal voice.`,
            });
            continue;
          }

          const searchOnlyExactClaimIssues = findSearchOnlyExactClaimIssues({ text: decision.text || '', userText, toolRecords });
          if (searchOnlyExactClaimIssues.length) {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'search-only-exact-claim',
              lastDecisionKind: decision.kind,
              lastDecisionTool: '',
              lastDecisionError: searchOnlyExactClaimIssues.map((issue) => issue.path).join(','),
              lastAssistantText: assistantText,
            });
            plannerMessages.push({ role: 'assistant', content: assistantText });
            plannerMessages.push({
              role: 'system',
              content: buildSearchOnlyExactClaimGuidance(searchOnlyExactClaimIssues),
            });
            continue;
          }

          const unsupportedReceiptClaims = findUnsupportedReceiptClaims(decision.text || '', toolRecords);
          if (unsupportedReceiptClaims.length) {
            updateManualFallbackDebug(toolDebug, {
              lastPlannerStatus: 'receipt-claim-without-receipt',
              lastDecisionKind: decision.kind,
              lastDecisionTool: '',
              lastDecisionError: unsupportedReceiptClaims.join(','),
              lastAssistantText: assistantText,
            });
            plannerMessages.push({ role: 'assistant', content: assistantText });
            plannerMessages.push({
              role: 'system',
              content: buildUnsupportedReceiptClaimGuidance(unsupportedReceiptClaims),
            });
            continue;
          }

          updateManualFallbackDebug(toolDebug, {
            lastPlannerStatus: 'final',
            lastDecisionKind: decision.kind,
            lastDecisionTool: '',
            lastDecisionError: '',
            lastAssistantText: assistantText,
          });
          return {
            text: decision.text.trim(),
            toolsUsed,
            toolRecords,
            toolEvidenceFacts,
            toolOutcome: buildToolOutcome({ userText, editedPaths, debug: toolDebug }),
          };
        }
        if (toolRecords.length) {
          if (writeRequiredBeforeFinal && !editedPaths.size) {
            const rescued = await attemptWriteRequiredRescue({
              model,
              controller,
              userText,
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              editedPaths,
              autoCheckedSyntaxPaths,
              autoCheckedGitStatusRef,
              onToolEvent,
              debugState: toolDebug,
              phase: 'manual',
              laneRuntime,
            });
            if (rescued) return rescued;
            return {
              text: buildWriteRequiredFailureText({ userText, toolRecords }),
              toolsUsed,
              toolRecords,
              toolEvidenceFacts,
              toolOutcome: buildToolOutcome({ userText, editedPaths, failureReason: 'write-required-unmet', debug: toolDebug }),
              skipSemanticRender: true,
              reasoning: buildPersistedThinking(accumulatedReasoning),
            };
          }
          const fallbackText = composeToolRecordFallback(toolRecords)
            || "i did the tool work, but the reply brain chewed through its loop budget before it could say something normal.\n[MOOD:annoyed]";
          return {
            text: fallbackText,
            toolsUsed,
            toolRecords,
            toolEvidenceFacts,
            toolOutcome: buildToolOutcome({ userText, editedPaths, debug: toolDebug }),
            reasoning: buildPersistedThinking(accumulatedReasoning),
          };
        }
        const manualFallback = toolDebug?.manualFallback && typeof toolDebug.manualFallback === 'object'
          ? toolDebug.manualFallback
          : {};
        const details = [];
        if (manualFallback.lastPlannerStatus) details.push(`last planner status: ${manualFallback.lastPlannerStatus}`);
        if (manualFallback.invalidReplyCount) details.push(`invalid planner replies: ${manualFallback.invalidReplyCount}`);
        if (manualFallback.emptyReplyCount) details.push(`empty planner replies: ${manualFallback.emptyReplyCount}`);
        const error = new Error([
          `Penny manual tool loop hit the limit (${MAX_TOOL_STEPS}) before finishing the reply.`,
          details.length ? details.join('; ') : '',
        ].filter(Boolean).join(' '));
        error.code = 'manual_tool_loop_limit';
        error.toolOutcomeDebug = toolDebug;
        throw error;
      } catch (error) {
        if (error?.name === 'AbortError') throw providerError('provider_timeout', 'manual-planner');
        if (error?.code === 'context_budget_exhausted' && toolRecords.length) {
          return contextLimitedToolResult({ userText, toolsUsed, toolRecords, toolEvidenceFacts, editedPaths, toolDebug });
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  return {
    draftOpenEndedWriteText,
    runLmStudioToolContextAnswer,
    runLmStudioToolLoop,
    parsePlannerDecision,
    shouldFallbackToManualToolLoop,
    runLmStudioManualToolLoop,
  };
}

module.exports = {
  createLmStudioToolLoopApi,
  normalizeChatTemplateMessageOrder,
};
