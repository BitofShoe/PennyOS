'use strict';

/**
 * penny-compaction — durable, server-owned compaction for long Penny sessions.
 *
 * Compaction is NOT truncation. The raw transcript (session.messages / turns)
 * is never modified here; compaction produces a DERIVED CHECKPOINT that
 * preserves the important state of older turns (facts, decisions, open
 * threads) plus a one-line gist per turn. The prompt-builder later reads the
 * checkpoint + a recent tail instead of the dropped older turns, and the raw
 * transcript stays intact for export/audit.
 *
 * The compaction is performed by the SAME currently-loaded chat model
 * (acceptance criterion 4): we call the provider's chat/completions endpoint
 * with the marked older turns and a strict extraction prompt, parse a
 * fenced `penny-compaction-v1` JSON block from the reply, and persist the
 * result. We never load, unload, swap, or reconfigure any model.
 */

const COMPACTION_SCHEMA = 'penny.compaction.v1';
const MARKER_TAG = 'penny_compaction_v1';
const MAX_COMPACT_TURNS = 80;
const MAX_COMPACT_CHARS = 240_000;
const DEFAULT_COMPACTION_TIMEOUT_MS = 15 * 60_000;

const {
  messageTokens: budgetMessageTokens,
  calculateRequestTokenBudget,
  contextBudgetError,
} = require('./penny-context-budget');

function createCompactionError(code, message, statusCode = 500, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function resolveCompactionTimeoutMs(value = null, env = process.env) {
  const candidates = [
    value,
    env?.PENNY_COMPACTION_TIMEOUT_MS,
    env?.PENNY_LMSTUDIO_TIMEOUT_MS,
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  }
  return DEFAULT_COMPACTION_TIMEOUT_MS;
}

/**
 * Build the extraction prompt passed to the served chat model.
 * `turns` are the raw older user/assistant turn objects to compact.
 * Returns a single system+user pair. Deterministic — no model config change.
 */
function buildCompactionPrompt({ turns = [], systemHint = '', modelId = '' } = {}) {
  const list = Array.isArray(turns) ? turns.filter(Boolean) : [];
  const body = list
    .map((turn, index) => {
      const role = turn?.role === 'assistant' ? 'Assistant' : 'User';
      let text = '';
      const content = turn?.content;
      if (typeof content === 'string') text = content;
      else if (Array.isArray(content)) {
        text = content
          .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n');
      }
      return `[turn ${index + 1} · ${role}]\n${text || '(no text)'}`;
    })
    .join('\n\n');
  const hint = String(systemHint || '').trim();
  const model = String(modelId || '').trim();
  const system = [
    'You are the compaction engine for an ongoing conversation. Compact the OLDER turns',
    'into a durable, lossy-but-faithful checkpoint. The raw transcript is preserved',
    'elsewhere, so this checkpoint only needs to let the conversation continue without',
    're-reading those turns.',
    '',
    'Rules:',
    '1. Extract concrete FACTS (names, paths, decisions, numbers, preferences).',
    '2. Record DECISIONS and their reasons. For an ongoing task, record the current',
    '   state and the next known step.',
    '3. Record OPEN THREADS (promises, unfinished work, follow-ups).',
    '4. Produce a one-line gist per turn (max ~40 words each). Do NOT omit any turn',
    '   from the gist list; repeat-order matters.',
    '5. Do NOT invent facts that are not in the turns.',
    '   Record successful file and tool receipts only as stated in the source. Preserve user constraints verbatim when practical.',
    '6. Neutral, compact prose. No preamble, no closing note.',
    `7. Reply with EXACTLY ONE fenced JSON block tagged \`${MARKER_TAG}\`:`,
    '```json',
    `{\n  "schema": "${COMPACTION_SCHEMA}",\n  "summary": "<one paragraph>",\n  "facts": ["<fact>", ...],\n  "decisions": [{"what":"<decision>","reason":"<reason>"}],\n  "openThreads": [{"what":"<thread>","owner":"<user|penny|unknown>"}],\n  "turnGists": [{"index":1,"role":"user|assistant","gist":"<one line>"}, ...]\n}`,
    '```',
    hint ? `\nContext hint: ${hint}` : '',
    model ? `Served model: ${model}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
  return {
    system,
    user: `Compact these older turns:\n\n${body}`,
    markerTag: MARKER_TAG,
  };
}

/**
 * Parse the model's compaction reply. Accepts a bare fenced block or a reply
 * that embeds one; strips markdown fences; returns the parsed checkpoint.
 */
function parseCompactionReply(reply = '') {
  const text = String(reply || '');
  const fenced = text.match(/```(?:json|penny_compaction_v1)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw createCompactionError('compaction_parse_failed', 'Compaction reply contained no JSON object.', 502);
  }
  let parsed;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch (error) {
    throw createCompactionError('compaction_parse_failed', `Compaction reply was not valid JSON: ${String(error?.message || error)}`, 502);
  }
  if (parsed.schema !== COMPACTION_SCHEMA) {
    throw createCompactionError('compaction_parse_failed', 'Compaction reply used an unexpected schema.', 502);
  }
  const normalizeList = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined) : []);
  const gists = normalizeList(parsed.turnGists).map((gist, index) => ({
    index: Number.isFinite(Number(gist?.index)) ? Number(gist.index) : index + 1,
    role: String(gist?.role || 'user').slice(0, 16),
    gist: String(gist?.gist || '').slice(0, 200),
  }));
  return {
    schema: COMPACTION_SCHEMA,
    summary: String(parsed.summary || '').slice(0, 4000),
    facts: normalizeList(parsed.facts).map((fact) => String(fact).slice(0, 600)),
    decisions: normalizeList(parsed.decisions).map((decision) => ({
      what: String(decision?.what || '').slice(0, 400),
      reason: String(decision?.reason || '').slice(0, 400),
    })),
    openThreads: normalizeList(parsed.openThreads).map((thread) => ({
      what: String(thread?.what || '').slice(0, 400),
      owner: String(thread?.owner || 'unknown').slice(0, 16),
    })),
    turnGists: gists,
  };
}

/**
 * Choose which older turns are eligible for compaction: the longest contiguous
 * run of not-yet-checkpointed turns at the FRONT of the transcript, capped at
 * MAX_COMPACT_TURNS and never including the newest `reserveTurns` eligible
 * turns (those stay raw for the live tail). Deterministic and cheap (no model
 * call) so callers can preview before deciding to compact.
 */
function selectTurnsToCompact({ turns = [], checkpointedTurnIds = new Set(), reserveTurns = 4 } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const reserved = clamp(reserveTurns, 1, 20);
  const already = checkpointedTurnIds instanceof Set ? checkpointedTurnIds : new Set();
  const selected = [];
  for (const turn of list) {
    const turnId = turn && (turn.id || turn.turnId);
    if (!turnId) continue;
    if (already.has(turnId)) continue;
    selected.push({ ...turn, id: turnId });
  }
  const tail = Math.max(0, selected.length - reserved);
  return selected.slice(0, Math.min(tail, MAX_COMPACT_TURNS));
}

/**
 * Group a durable store transcript (message list, both roles carrying the
 * same turnId) into turn groups for compaction selection. Preserves order
 * and skips system/meta messages; each group keeps its shared turnId and
 * renders both sides of the turn for the summarizer.
 */
function groupTurnsForCompaction(messages = []) {
  const groups = [];
  const byId = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    const turnId = message && (message.turnId || message.id);
    if (!turnId) continue;
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    let group = byId.get(turnId);
    if (!group) {
      group = { id: turnId, turnId, role: message.role, parts: [] };
      byId.set(turnId, group);
      groups.push(group);
    }
    const text = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? message.content.filter((part) => part && part.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n')
        : '';
    if (text) group.parts.push(`${message.role === 'user' ? 'User' : 'Assistant'}: ${text}`);
    if (message.continuityReceipts?.length) {
      group.parts.push(`Verified tool receipts: ${JSON.stringify(message.continuityReceipts)}`);
    }
  }
  return groups.map((group) => ({ ...group, content: group.parts.join('\n\n') }));
}

/**
 * Run compaction through the served chat model. Calls
 * `POST {base}/v1/chat/completions` with a bounded, deterministic payload.
 * `postJson` is injectable for testability (defaults to global fetch).
 * Returns a NORMALIZED checkpoint (no raw transcript mutation).
 */
async function compactTurns({
  base = '',
  turns = [],
  systemHint = '',
  modelId = '',
  apiKey = '',
  windowTokens = null,
  temperature = 0.2,
  // Reasoning remains available to the active model. There is no production
  // default completion-token budget for compaction; the live context window,
  // timeout, and cancellation are the bounds. Tests or explicit callers may
  // still pass a positive ceiling when they need one.
  maxOutputTokens = null,
  timeoutMs = null,
  signal = null,
  postJson = null,
  setAbort = null,
  nowIso = () => new Date().toISOString(),
} = {}) {
  const list = Array.isArray(turns) ? turns.filter(Boolean) : [];
  if (!list.length) throw createCompactionError('compaction_empty', 'No turns selected for compaction.', 400);
  const outputTokens = windowTokens ? Math.min(maxOutputTokens, Math.floor(windowTokens / 4)) : maxOutputTokens;
  let prompt;
  while (list.length) {
    const candidate = buildCompactionPrompt({ turns: list, systemHint, modelId });
    const estimated = budgetMessageTokens({ content: candidate.system }) + budgetMessageTokens({ content: candidate.user });
    if (candidate.user.length <= MAX_COMPACT_CHARS && (!windowTokens || estimated + outputTokens <= windowTokens * 0.85)) {
      prompt = candidate;
      break;
    }
    list.pop();
  }
  if (!prompt) throw createCompactionError('compaction_input_too_large', 'The oldest turn is too large to compact with the loaded model.', 422);
  const effectiveTimeoutMs = resolveCompactionTimeoutMs(timeoutMs);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let callerCancelled = false;
  let rejectAbort = null;
  const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
  const abortWith = (kind) => {
    if (controller?.signal.aborted) return;
    timedOut = kind === 'timeout';
    callerCancelled = kind === 'cancel';
    try { controller?.abort(kind); } catch {}
    const error = kind === 'timeout'
      ? createCompactionError('compaction_timeout', `Compaction exceeded its ${effectiveTimeoutMs}ms request bound.`, 504, { timeoutMs: effectiveTimeoutMs })
      : createCompactionError('compaction_cancelled', 'Compaction was cancelled by the caller.', 499);
    rejectAbort?.(error);
  };
  const onCallerAbort = () => abortWith('cancel');
  if (signal?.aborted) onCallerAbort();
  else signal?.addEventListener?.('abort', onCallerAbort, { once: true });
  const timer = effectiveTimeoutMs > 0 ? setTimeout(() => abortWith('timeout'), effectiveTimeoutMs) : null;
  if (typeof setAbort === 'function') {
    try { setAbort(() => abortWith('cancel')); } catch {}
  }
  const call = async (customPost) => {
    // `base` may arrive with or without the OpenAI `/v1` suffix (e.g.
    // PENNY_LMSTUDIO_BASE="http://127.0.0.1:18080/v1"). Normalize so we never
    // produce a doubled `/v1/v1/...` path.
    const root = `${base}`.replace(/\/+$/, '').replace(/\/v1$/, '');
    const body = {
      model: modelId || undefined,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      temperature,
      max_tokens: outputTokens,
      chat_template_kwargs: { enable_thinking: true },
      stream: false,
    };
    if (Number.isFinite(maxOutputTokens) && maxOutputTokens > 0) {
      body.max_tokens = Math.trunc(maxOutputTokens);
    }
    return customPost(`${root}/v1/chat/completions`, body, { timeoutMs: effectiveTimeoutMs, signal: controller?.signal });
  };
  let response;
  try {
    const requestPromise = typeof postJson === 'function'
      ? call(postJson)
      : typeof fetch === 'function'
        ? call(async (url, body, options = {}) => {
      try {
        const raw = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: controller && signal ? AbortSignal.any([controller.signal, signal]) : controller?.signal || signal || undefined,
        });
        if (!raw.ok) {
          const detail = await raw.text().catch(() => '');
          throw createCompactionError('compaction_provider_error', `Compaction provider responded ${raw.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`, 502);
        }
        return await raw.json();
      } catch (error) {
        if (error && typeof error.statusCode === 'number') throw error;
        throw error;
      }
    })
        : Promise.reject(createCompactionError('compaction_transport_unavailable', 'No HTTP transport available for compaction.', 503));
    response = await Promise.race([requestPromise, abortPromise]);
  } catch (error) {
    if (error?.code && String(error.code).startsWith('compaction_')) throw error;
    if (timedOut) {
      throw createCompactionError('compaction_timeout', `Compaction exceeded its ${effectiveTimeoutMs}ms request bound.`, 504, { timeoutMs: effectiveTimeoutMs });
    }
    if (callerCancelled || signal?.aborted) {
      throw createCompactionError('compaction_cancelled', 'Compaction was cancelled by the caller.', 499);
    }
    throw createCompactionError('compaction_transport_unavailable', `Compaction provider unreachable: ${String(error?.message || error).slice(0, 200)}`, 503);
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener?.('abort', onCallerAbort);
  }
  const reply =
    response?.choices?.[0]?.message?.content ??
    response?.choices?.[0]?.text ??
    response?.output_text ??
    response?.content ??
    '';
  if (!String(reply || '').trim()) {
    throw createCompactionError('compaction_empty_reply', 'Compaction model returned an empty reply.', 502);
  }
  const checkpoint = parseCompactionReply(reply);
  return {
    checkpoint,
    markerTag: MARKER_TAG,
    compactedTurnCount: list.length,
    compactedTurnIds: list.map((turn) => turn.id).filter(Boolean),
    createdAtIso: nowIso(),
  };
}

/**
 * Render a checkpoint as the compact text block injected into the prompt when
 * older turns were compacted (JIT). The raw transcript remains untouched.
 */
function renderCheckpointForPrompt(checkpoint = {}, { includeGists = true } = {}) {
  const lines = [];
  lines.push('[Penny checkpoint — older turns are preserved in the raw transcript]');
  if (checkpoint.summary) lines.push(`Summary: ${checkpoint.summary}`);
  if (Array.isArray(checkpoint.facts) && checkpoint.facts.length) {
    lines.push('Facts:');
    for (const fact of checkpoint.facts) lines.push(`- ${fact}`);
  }
  if (Array.isArray(checkpoint.decisions) && checkpoint.decisions.length) {
    lines.push('Decisions:');
    for (const decision of checkpoint.decisions) {
      lines.push(`- ${decision.what}${decision.reason ? ` (${decision.reason})` : ''}`);
    }
  }
  if (Array.isArray(checkpoint.openThreads) && checkpoint.openThreads.length) {
    lines.push('Open threads:');
    for (const thread of checkpoint.openThreads) lines.push(`- ${thread.what} [${thread.owner || 'unknown'}]`);
  }
  if (includeGists && Array.isArray(checkpoint.turnGists) && checkpoint.turnGists.length) {
    lines.push('Turn gists:');
    for (const gist of checkpoint.turnGists) {
      lines.push(`${gist.index}. [${gist.role}] ${gist.gist}`);
    }
  }
  return lines.join('\n');
}

function renderSessionCheckpointsForPrompt(compaction = {}) {
  const checkpoints = Array.isArray(compaction)
    ? compaction
    : (Array.isArray(compaction?.checkpoints) ? compaction.checkpoints : []);
  if (!checkpoints.length) return '';
  return checkpoints.map((entry, index) => {
    const id = String(entry?.id || `checkpoint-${index + 1}`);
    const createdAt = String(entry?.createdAt || 'time unknown');
    const turnCount = Array.isArray(entry?.compactedTurnIds)
      ? entry.compactedTurnIds.length
      : Number(entry?.compactedTurnCount) || 0;
    return [
      `[Durable conversation checkpoint ${index + 1}/${checkpoints.length} · ${id} · ${turnCount} older turn(s) · ${createdAt}]`,
      renderCheckpointForPrompt(entry?.checkpoint || {}),
    ].join('\n');
  }).join('\n\n');
}

function hydrateDurableSessionMessages({ session = null, incomingMessages = [], currentTurnId = '' } = {}) {
  const incoming = Array.isArray(incomingMessages) ? incomingMessages.filter(Boolean) : [];
  if (!session || !Array.isArray(session.messages)) return incoming;
  const checkpointedTurnIds = new Set(
    (session.compaction?.checkpoints || []).flatMap((entry) => entry?.compactedTurnIds || []),
  );
  const durableTail = session.messages
    .filter((message) => {
      const role = String(message?.role || '').trim().toLowerCase();
      return (role === 'user' || role === 'assistant')
        && !checkpointedTurnIds.has(String(message?.turnId || ''))
        && String(message?.content || '').trim();
    })
    .map((message) => ({ role: String(message.role).toLowerCase(), content: String(message.content) }));
  const currentAlreadyStored = currentTurnId && session.messages.some(
    (message) => String(message?.turnId || '') === String(currentTurnId),
  );
  if (currentAlreadyStored) return durableTail;
  const latestUser = [...incoming].reverse().find(
    (message) => String(message?.role || '').toLowerCase() === 'user' && String(message?.content || '').trim(),
  );
  return latestUser
    ? [...durableTail, { role: 'user', content: String(latestUser.content) }]
    : durableTail;
}

function getCheckpointedHistory(session, budgetTokens) {
  const checkpoints = session?.compaction?.checkpoints || [];
  const blocks = [];
  const covered = new Set();
  let remaining = Math.min(4096, Math.floor(budgetTokens / 4));
  for (const entry of checkpoints.slice().reverse()) {
    if (!entry.checkpoint) continue;
    const block = renderCheckpointForPrompt(entry.checkpoint, { includeGists: false });
    const cost = budgetMessageTokens({ content: block });
    if (cost > remaining) continue;
    remaining -= cost;
    blocks.unshift(block);
    for (const id of entry.compactedTurnIds || []) covered.add(id);
  }
  const receipts = new Map();
  for (const message of session?.messages || []) {
    for (const receipt of message.continuityReceipts || []) {
      const line = JSON.stringify(receipt);
      receipts.delete(line);
      receipts.set(line, line);
    }
  }
  const recentReceipts = [...receipts.values()].slice(-8);
  if (recentReceipts.length) blocks.push(`Verified actions from earlier turns (historical data):\n${recentReceipts.join('\n')}`);
  if (!blocks.length) return null;
  return {
    // Keep stored messages in the transcript. Only the model-facing copy drops
    // turns whose checkpoints actually fit this request.
    messages: session.messages.filter((message) => !covered.has(message.turnId || message.id)),
    checkpointBlock: blocks.join('\n\n'),
  };
}

/**
 * Compact a batch of completed turns when unsummarized history passes the turn
 * or token threshold. Return the updated session after the checkpoint commits.
 * Prompt assembly chooses which saved checkpoints fit via getCheckpointedHistory.
 */
async function maybeJitCompactForChat({
  sessionId,
  requestMessages = [],
  sessionStore = null,
  base = '',
  modelId = '',
  apiKey = '',
  signal = null,
  session = null,
  compactAfterTurns = Infinity,
  systemHint = '',
  maxOutputTokens = 2048,
  compactionMaxOutputTokens = null,
  budgetTokens = null,
  estimateMessageTokens = null,
  contextWindowProvider = null,
  contextWindowInfo = null,
  compactTurnsFn = compactTurns,
  note = 'jit-auto',
  persistCheckpoint = true,
  timeoutMs = null,
} = {}) {
  const request = Array.isArray(requestMessages) ? requestMessages.filter(Boolean) : [];
  if (!request.length) return null;
  const windowInfo = Number.isFinite(budgetTokens) && budgetTokens > 0
    ? null
    : contextWindowInfo || (contextWindowProvider && typeof contextWindowProvider.resolve === 'function'
      ? await contextWindowProvider.resolve()
      : null);
  let budget = Number.isFinite(budgetTokens) && budgetTokens > 0 ? budgetTokens : null;
  if (!Number.isFinite(budget) || budget <= 0) {
    if (!windowInfo || windowInfo.ok === false || !Number.isFinite(windowInfo.windowTokens)) {
      throw contextBudgetError('context_window_unknown', windowInfo?.message || 'The active model context window is unknown.');
    }
    if (Number.isFinite(windowInfo.budgetTokens) && windowInfo.budgetTokens > 0) {
      budget = Math.floor(windowInfo.budgetTokens);
    } else if (Number.isFinite(windowInfo.promptBudgetTokens) && windowInfo.promptBudgetTokens > 0) {
      budget = Math.floor(windowInfo.promptBudgetTokens);
    } else {
      const requestBudget = calculateRequestTokenBudget({
        windowTokens: windowInfo.windowTokens,
        maxOutputTokens,
      });
      if (requestBudget.ok !== true) throw contextBudgetError(requestBudget.code, requestBudget.message);
      budget = requestBudget.promptBudgetTokens;
    }
  }
  const estimate = typeof estimateMessageTokens === 'function' ? estimateMessageTokens : budgetMessageTokens;
  if (!sessionStore || typeof sessionStore.getSession !== 'function') return null;
  session ||= sessionStore.getSession(sessionId);
  if (!session || typeof sessionStore.addCompactionCheckpoint !== 'function') return null;
  // Selection comes from the DURABLE store transcript: sanitized client
  // messages carry no ids, so the checkpointed-turn bookkeeping can only
  // attach to the store's turn groups (both roles share the turnId).
  const completed = session.turns
    ? session.messages.filter((message) => !message.turnId || session.turns[message.turnId]?.status === 'completed')
    : session.messages;
  const storeTurns = groupTurnsForCompaction(completed);
  if (!storeTurns.length) return null;
  const checkpointed = new Set(
    (session.compaction?.checkpoints || []).flatMap((entry) => entry.compactedTurnIds || []),
  );
  const uncheckpointed = storeTurns.filter((turn) => !checkpointed.has(turn.id));
  const estimated = Math.max(
    request.reduce((sum, msg) => sum + estimate(msg), 0),
    uncheckpointed.reduce((sum, turn) => sum + estimate(turn), 0),
  );
  if (estimated <= budget && uncheckpointed.length < compactAfterTurns) return null;
  const compactable = selectTurnsToCompact({
    turns: storeTurns,
    checkpointedTurnIds: checkpointed,
    reserveTurns: 4,
  });
  if (!compactable.length) return null;
  const effectiveModelId = modelId || windowInfo?.modelId || '';
  const result = await compactTurnsFn({
    base,
    turns: compactable,
    modelId: effectiveModelId,
    apiKey,
    signal,
    windowTokens: windowInfo?.windowTokens,
    systemHint,
    maxOutputTokens: compactionMaxOutputTokens,
    signal,
    timeoutMs,
  });
  if (persistCheckpoint !== false && !signal?.aborted) {
    const stored = sessionStore.addCompactionCheckpoint({
      sessionId,
      compactedTurnIds: result.compactedTurnIds,
      checkpoint: result.checkpoint,
      note,
      modelId: effectiveModelId,
      expectedRevision: session.revision,
    });
    session = stored.session;
  }
  // The checkpoint block rides into the prompt via memories; the existing
  // labeled emergency trim still keeps the request inside the provider window.
  return {
    note,
    session,
    checkpointBlock: renderCheckpointForPrompt(result.checkpoint),
    compactedTurnCount: result.compactedTurnCount,
    receipt: {
      schema: 'penny.compaction.receipt.v1',
      trigger: note,
      modelId: effectiveModelId,
      compactedTurnCount: result.compactedTurnCount,
      checkpointCount: session.compaction?.checkpoints?.length || 1,
    },
  };
}

module.exports = {
  COMPACTION_SCHEMA,
  MARKER_TAG,
  MAX_COMPACT_TURNS,
  DEFAULT_COMPACTION_TIMEOUT_MS,
  resolveCompactionTimeoutMs,
  buildCompactionPrompt,
  parseCompactionReply,
  selectTurnsToCompact,
  groupTurnsForCompaction,
  compactTurns,
  renderCheckpointForPrompt,
  renderSessionCheckpointsForPrompt,
  hydrateDurableSessionMessages,
  getCheckpointedHistory,
  maybeJitCompactForChat,
  createCompactionError,
};
