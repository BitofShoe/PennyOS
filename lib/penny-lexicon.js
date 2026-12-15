const { writeJsonFileAtomicSync } = require('./penny-atomic-json');

const LEXICON_SCHEMA_VERSION = 1;
const LEXICON_MAX_ENTRIES = 64;
const LEXICON_TEXT_LIMIT = 80;
const LEXICON_SNIPPET_LIMIT = 160;
const LEXICON_OBSERVATIONS_PER_ENTRY = 6;
/** A term becomes renderable only after it proves itself across turns, not from one mention. */
const LEXICON_PROMOTE_MIN_OBSERVATIONS = 2;

const LEXICON_KINDS = Object.freeze({
  NICKNAME: 'nickname',
  TERM: 'term',
  PHRASE: 'phrase',
});

const LEXICON_SUPPORT_STATES = Object.freeze({
  CANDIDATE: 'candidate',
  ACTIVE: 'active',
  RETIRED: 'retired',
});

const LEXICON_REASON_CODES = Object.freeze({
  EXPLICIT_NAMING: 'explicit-naming',
  SELF_COINED_TERM: 'self-coined-term',
  QUOTED_COINAGE: 'quoted-coinage',
  REPEATED_OBSERVATION: 'repeated-observation',
  USER_RETIRED: 'user-retired',
  RENDERED: 'lexicon-rendered',
  ENV_DISABLED: 'env-disabled',
  NO_ACTIVE_ENTRIES: 'no-active-entries',
});

function normalizeText(text = '') {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function normalizeLexiconKey(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dayKeyFromIso(iso = '') {
  const text = String(iso || '');
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
}

function buildLexiconStore() {
  return {
    meta: {
      schemaVersion: LEXICON_SCHEMA_VERSION,
      updatedAt: '',
    },
    entries: [],
  };
}

function normalizeLexiconObservation(raw = {}) {
  const ts = String(raw.ts || '').trim();
  if (!ts) return null;
  return {
    ts,
    sessionId: normalizeText(raw.sessionId).slice(0, 80),
    snippet: normalizeText(raw.snippet).slice(0, LEXICON_SNIPPET_LIMIT),
    reasonCode: normalizeText(raw.reasonCode).slice(0, 40),
  };
}

function normalizeLexiconEntry(raw = {}) {
  const text = normalizeText(raw.text).slice(0, LEXICON_TEXT_LIMIT);
  if (!text) return null;
  const normalizedKey = normalizeLexiconKey(text);
  if (!normalizedKey) return null;
  const kind = Object.values(LEXICON_KINDS).includes(String(raw.kind || ''))
    ? String(raw.kind)
    : LEXICON_KINDS.TERM;
  const supportState = Object.values(LEXICON_SUPPORT_STATES).includes(String(raw.supportState || ''))
    ? String(raw.supportState)
    : LEXICON_SUPPORT_STATES.CANDIDATE;
  const observations = Array.isArray(raw.observations)
    ? raw.observations.map(normalizeLexiconObservation).filter(Boolean).slice(-LEXICON_OBSERVATIONS_PER_ENTRY)
    : [];
  const observationCount = Math.max(
    Number.isFinite(Number(raw.observationCount)) ? Number(raw.observationCount) : 0,
    observations.length,
  );
  return {
    id: normalizeText(raw.id).slice(0, 80) || `lex-${normalizedKey.replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    text,
    normalizedKey,
    supportState,
    observationCount,
    sessions: normalizeTextList(raw.sessions, 12),
    days: normalizeTextList(raw.days, 24),
    observations,
    firstSeenAt: String(raw.firstSeenAt || '').trim(),
    lastSeenAt: String(raw.lastSeenAt || '').trim(),
    retiredAt: String(raw.retiredAt || '').trim(),
  };
}

function normalizeTextList(values = [], limit = 12) {
  if (!Array.isArray(values)) return [];
  const out = [];
  const seen = new Set();
  for (const value of values) {
    const text = normalizeText(value).toLowerCase().slice(0, 80);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeLexiconStore(store = {}) {
  const base = buildLexiconStore();
  const parsed = store && typeof store === 'object' ? store : {};
  base.meta.updatedAt = normalizeText(parsed.meta?.updatedAt || '');
  const seenKeys = new Set();
  base.entries = Array.isArray(parsed.entries)
    ? parsed.entries
        .map(normalizeLexiconEntry)
        .filter(Boolean)
        .filter((entry) => {
          if (seenKeys.has(entry.normalizedKey)) return false;
          seenKeys.add(entry.normalizedKey);
          return true;
        })
        .slice(0, LEXICON_MAX_ENTRIES)
    : [];
  return base;
}

// --- Extraction -------------------------------------------------------------

const QUOTE_PATTERN = /["\u201C\u2018']([^"\u201D\u2019'\n]{2,40})["\u201D\u2019']/g;
const NAMING_PATTERNS = [
  { pattern: /\bcall (?:it|him|her|that|this|me)\s+["\u201C\u2018']?([A-Za-z][A-Za-z0-9' -]{1,38})["\u201D\u2019']?(?=[,.!?;\n]|$)/gi, kind: LEXICON_KINDS.NICKNAME },
  { pattern: /\b(?:what|whats) i (?:call|named)\s+["\u201C\u2018']?([A-Za-z][A-Za-z0-9' -]{1,38})/gi, kind: LEXICON_KINDS.TERM },
  { pattern: /\bmy (?:word|nickname|name) for\s+["\u201C\u2018']?([A-Za-z][A-Za-z0-9' -]{1,38})/gi, kind: LEXICON_KINDS.TERM },
];
const RETIRE_PATTERNS = [
  /\b(?:don't|do not|stop) call(?:ing)? (?:it|him|her|that|this|me)\s+["\u201C\u2018']?([A-Za-z][A-Za-z0-9' -]{1,38})/gi,
  /\bwe're not calling (?:it|that|him|her)\s+["\u201C\u2018']?([A-Za-z][A-Za-z0-9' -]{1,38})/gi,
];

const QUOTE_SENTENCE_ENDERS = /[.!]$/;
const QUOTE_STOPWORDS = new Set(['the', 'and', 'but', 'because', 'so', 'that', 'this', 'with', 'from', 'they', 'them', 'you', 'your', 'it', 'its', 'is', 'was', 'not', 'no', 'yes', 'ok', 'okay', 'hey', 'hello', 'umm', 'hmm', 'lol', 'lmao']);

function looksLikeCoinedQuote(quote = '') {
  const text = normalizeText(quote);
  if (text.length < 2 || text.length > 40) return false;
  if (!/[a-z]/i.test(text)) return false;
  if (QUOTE_SENTENCE_ENDERS.test(text)) return false;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 5) return false;
  if (words.every((word) => QUOTE_STOPWORDS.has(word))) return false;
  return true;
}

function extractLexiconCandidates({ userText = '' } = {}) {
  const text = String(userText || '');
  const candidates = [];
  const seen = new Set();
  const push = (kind, rawText, reasonCode) => {
    const cleaned = normalizeText(String(rawText || ''))
      .replace(/^(?:the|a|an)\s+/i, '')
      .trim();
    const key = normalizeLexiconKey(cleaned);
    if (!cleaned || !key || seen.has(key)) return;
    seen.add(key);
    candidates.push({ kind, text: cleaned.slice(0, LEXICON_TEXT_LIMIT), normalizedKey: key, reasonCode });
  };

  for (const { pattern, kind } of NAMING_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      push(kind, match[1], LEXICON_REASON_CODES.EXPLICIT_NAMING);
    }
  }

  QUOTE_PATTERN.lastIndex = 0;
  let quoteMatch;
  while ((quoteMatch = QUOTE_PATTERN.exec(text)) !== null) {
    if (looksLikeCoinedQuote(quoteMatch[1])) push(LEXICON_KINDS.PHRASE, quoteMatch[1], LEXICON_REASON_CODES.QUOTED_COINAGE);
  }

  return candidates;
}

function extractLexiconRetirements({ userText = '' } = {}) {
  const text = String(userText || '');
  const keys = [];
  for (const pattern of RETIRE_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const key = normalizeLexiconKey(match[1]);
      if (key && !keys.includes(key)) keys.push(key);
    }
  }
  return keys;
}

// --- Turn observation -------------------------------------------------------

function shouldPromote(entry) {
  if (entry.observationCount < LEXICON_PROMOTE_MIN_OBSERVATIONS) return false;
  const distinctSessions = new Set(entry.sessions).size;
  const distinctDays = new Set(entry.days).size;
  return distinctSessions >= 2 || distinctDays >= 2;
}

function observeLexiconTurn(store = {}, {
  userText = '',
  sessionId = 'default',
  nowMs = () => Date.now(),
} = {}) {
  const next = normalizeLexiconStore(store);
  const receipts = [];
  const iso = new Date(nowMs()).toISOString();
  const dayKey = dayKeyFromIso(iso);
  const byKey = new Map(next.entries.map((entry) => [entry.normalizedKey, entry]));
  const preTurnEntries = [...next.entries];
  const retireKeysThisTurn = new Set(extractLexiconRetirements({ userText }));
  const addedKeys = new Set();

  // Reuse pass (Penny session-6 lexicon finish): plain reuse of an existing
  // term across turns must count as an observation, or promotion via
  // repeated observation is unreachable — extraction only sees explicit
  // namings/quotes in the current turn. Entries created by this turn's
  // candidate pass are not in this snapshot, so no double-count there;
  // a re-naming turn that also matches reuse is counted once via countedKeys.
  const normalizedTurn = ` ${normalizeLexiconKey(userText)} `;
  const countedKeys = new Set();
  for (const entry of [...next.entries]) {
    if (entry.supportState === LEXICON_SUPPORT_STATES.RETIRED) continue;
    if (!normalizedTurn.includes(` ${entry.normalizedKey} `)) continue;
    countedKeys.add(entry.normalizedKey);
    entry.observationCount += 1;
    entry.lastSeenAt = iso;
    entry.observations.push({ ts: iso, sessionId: String(sessionId || ''), snippet: normalizeText(userText).slice(0, LEXICON_SNIPPET_LIMIT), reasonCode: LEXICON_REASON_CODES.REPEATED_OBSERVATION });
    if (!entry.sessions.includes(String(sessionId || ''))) entry.sessions.push(String(sessionId || ''));
    if (dayKey && !entry.days.includes(dayKey)) entry.days.push(dayKey);
    if (entry.supportState === LEXICON_SUPPORT_STATES.CANDIDATE && shouldPromote(entry)) {
      entry.supportState = LEXICON_SUPPORT_STATES.ACTIVE;
      receipts.push({ action: 'promoted', key: entry.normalizedKey, reasonCode: LEXICON_REASON_CODES.REPEATED_OBSERVATION });
    } else {
      receipts.push({ action: 'observed', key: entry.normalizedKey, reasonCode: LEXICON_REASON_CODES.REPEATED_OBSERVATION });
    }
  }

  for (const candidate of extractLexiconCandidates({ userText })) {
    // A retirement phrase ("don't call me X anymore") also matches the
    // naming patterns; never create a junk candidate from it.
    if (retireKeysThisTurn.has(candidate.normalizedKey)) continue;
    const existing = byKey.get(candidate.normalizedKey);
    if (existing) {
      if (existing.supportState === LEXICON_SUPPORT_STATES.RETIRED) continue;
      if (!countedKeys.has(candidate.normalizedKey)) {
        existing.observationCount += 1;
        existing.lastSeenAt = iso;
        existing.observations.push({ ts: iso, sessionId: String(sessionId || ''), snippet: normalizeText(userText).slice(0, LEXICON_SNIPPET_LIMIT), reasonCode: candidate.reasonCode });
        if (!existing.sessions.includes(String(sessionId || ''))) existing.sessions.push(String(sessionId || ''));
        if (dayKey && !existing.days.includes(dayKey)) existing.days.push(dayKey);
      }
      if (!countedKeys.has(candidate.normalizedKey) && existing.supportState === LEXICON_SUPPORT_STATES.CANDIDATE && shouldPromote(existing)) {
        existing.supportState = LEXICON_SUPPORT_STATES.ACTIVE;
        receipts.push({ action: 'promoted', key: candidate.normalizedKey, reasonCode: LEXICON_REASON_CODES.REPEATED_OBSERVATION });
      } else if (!countedKeys.has(candidate.normalizedKey)) {
        receipts.push({ action: 'observed', key: candidate.normalizedKey, reasonCode: candidate.reasonCode });
      }
      continue;
    }
    const entry = normalizeLexiconEntry({
      kind: candidate.kind,
      text: candidate.text,
      supportState: LEXICON_SUPPORT_STATES.CANDIDATE,
      observationCount: 1,
      sessions: [String(sessionId || '')],
      days: dayKey ? [dayKey] : [],
      observations: [{ ts: iso, sessionId: String(sessionId || ''), snippet: normalizeText(userText).slice(0, LEXICON_SNIPPET_LIMIT), reasonCode: candidate.reasonCode }],
      firstSeenAt: iso,
      lastSeenAt: iso,
    });
    if (!entry) continue;
    next.entries.push(entry);
    byKey.set(entry.normalizedKey, entry);
    addedKeys.add(entry.normalizedKey);
    receipts.push({ action: 'added', key: entry.normalizedKey, reasonCode: candidate.reasonCode });
  }

  for (const retireKey of retireKeysThisTurn) {
    // Prefer pre-turn entries: a same-turn junk candidate must never be
    // retired in place of the term the user actually used before.
    const existing = preTurnEntries.find((entry) => entry.normalizedKey === retireKey)
      || preTurnEntries.find((entry) => entry.normalizedKey.includes(retireKey) || retireKey.includes(entry.normalizedKey))
      || [...byKey.values()].find((entry) => !addedKeys.has(entry.normalizedKey)
        && (entry.normalizedKey === retireKey || entry.normalizedKey.includes(retireKey) || retireKey.includes(entry.normalizedKey)));
    if (!existing || existing.supportState === LEXICON_SUPPORT_STATES.RETIRED) continue;
    existing.supportState = LEXICON_SUPPORT_STATES.RETIRED;
    existing.retiredAt = iso;
    receipts.push({ action: 'retired', key: existing.normalizedKey, reasonCode: LEXICON_REASON_CODES.USER_RETIRED });
  }

  if (next.entries.length > LEXICON_MAX_ENTRIES) {
    next.entries.sort((left, right) => String(left.lastSeenAt || '').localeCompare(String(right.lastSeenAt || '')));
    const retired = next.entries.filter((entry) => entry.supportState === LEXICON_SUPPORT_STATES.RETIRED);
    const candidates = next.entries.filter((entry) => entry.supportState === LEXICON_SUPPORT_STATES.CANDIDATE);
    const dropCount = next.entries.length - LEXICON_MAX_ENTRIES;
    const dropSet = new Set([...retired, ...candidates].slice(0, dropCount).map((entry) => entry.id));
    next.entries = next.entries.filter((entry) => !dropSet.has(entry.id));
  }

  next.meta.updatedAt = iso;
  return { store: next, receipts };
}

// --- Prompt bridge ----------------------------------------------------------

function estimateTokenCount(text = '') {
  const words = normalizeText(text).split(/\s+/).filter(Boolean).length;
  return Math.ceil(words * 1.4);
}

function selectActiveLexiconEntries(store = {}, limit = 3) {
  const entries = Array.isArray(store?.entries) ? store.entries : [];
  return entries
    .filter((entry) => entry.supportState === LEXICON_SUPPORT_STATES.ACTIVE)
    .sort((left, right) => String(right.lastSeenAt || '').localeCompare(String(left.lastSeenAt || ''))
      || (right.observationCount || 0) - (left.observationCount || 0)
      || left.normalizedKey.localeCompare(right.normalizedKey))
    .slice(0, Math.max(0, limit));
}

const LEXICON_PROMPT_BRIDGE_SCHEMA = 'penny-lexicon-prompt-bridge.v1';

function buildLiveLexiconPromptBridge({
  enabled = false,
  disabledReason = '',
  store = null,
  maxRendered = 3,
  maxTokens = 100,
  now = new Date(),
} = {}) {
  const activeEntries = selectActiveLexiconEntries(store || {}, LEXICON_MAX_ENTRIES);
  const liveEnabled = enabled === true && maxRendered > 0;
  const rendered = [];
  let tokensUsed = 0;
  if (liveEnabled) {
    for (const entry of activeEntries) {
      if (rendered.length >= Math.max(0, maxRendered)) break;
      const fragment = `"${entry.text}"`;
      const nextTokens = tokensUsed + estimateTokenCount(fragment);
      if (rendered.length && nextTokens > maxTokens) break;
      rendered.push({ kind: entry.kind, text: entry.text });
      tokensUsed = nextTokens;
    }
  }
  const liveRendered = liveEnabled && rendered.length > 0;
  const promptText = liveRendered
    ? `Shared language you two built together - use it naturally when it fits, never explain the rule or announce it: ${rendered.map((item) => `"${item.text}"`).join(', ')}.`
    : '';
  return {
    schema: LEXICON_PROMPT_BRIDGE_SCHEMA,
    generatedAt: now instanceof Date ? now.toISOString() : String(now || ''),
    enabled: liveEnabled,
    disabledReason: liveEnabled ? '' : String(disabledReason || (maxRendered <= 0 ? 'max-rendered-0' : LEXICON_REASON_CODES.ENV_DISABLED)),
    livePromptBridge: liveRendered,
    promptTruthExpanded: false,
    promptTruthChannelAdded: false,
    toolEvidenceReceiptChanged: false,
    memoryWrites: false,
    autonomousActions: false,
    maxRendered: Math.max(0, maxRendered),
    maxTokens: Math.max(0, maxTokens),
    promptBridge: {
      renderedCount: liveRendered ? rendered.length : 0,
      candidateCount: activeEntries.length,
      promptText,
      entries: liveRendered ? rendered : [],
    },
    receipts: liveRendered
      ? [{ reasonCode: LEXICON_REASON_CODES.RENDERED, renderedCount: rendered.length }]
      : [{ reasonCode: liveEnabled ? LEXICON_REASON_CODES.NO_ACTIVE_ENTRIES : (disabledReason || LEXICON_REASON_CODES.ENV_DISABLED) }],
    limits: [
      'Shared language is advisory prompt text only; it never writes memory or takes actions.',
      'Only entries promoted by repeated observation render here.',
      'This bridge does not expand PromptTruth or change tool evidence receipts.',
    ],
  };
}

// --- Store API --------------------------------------------------------------

function createLexiconApi({
  fs,
  path,
  LEXICON_FILE = '',
  nowMs = () => Date.now(),
} = {}) {
  if (!fs
    || typeof fs.existsSync !== 'function'
    || typeof fs.readFileSync !== 'function'
    || typeof fs.writeFileSync !== 'function'
    || typeof fs.renameSync !== 'function'
    || typeof fs.unlinkSync !== 'function'
    || typeof fs.mkdirSync !== 'function') {
    throw new TypeError('createLexiconApi requires fs');
  }
  if (!path || typeof path.dirname !== 'function') throw new TypeError('createLexiconApi requires path');

  function ensureFile(filePath = '') {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (fs.existsSync(filePath)) return;
    writeJsonFileAtomicSync({
      fs,
      path,
      filePath,
      value: buildLexiconStore(),
    });
  }

  function readLexiconStore() {
    ensureFile(LEXICON_FILE);
    try {
      return normalizeLexiconStore(JSON.parse(fs.readFileSync(LEXICON_FILE, 'utf8')));
    } catch {
      return normalizeLexiconStore();
    }
  }

  function writeLexiconStore(store = {}) {
    const normalized = normalizeLexiconStore(store);
    normalized.meta.updatedAt = new Date(nowMs()).toISOString();
    writeJsonFileAtomicSync({
      fs,
      path,
      filePath: LEXICON_FILE,
      value: normalized,
    });
    return normalized;
  }

  function observeTurn({
    sessionId = 'default',
    userText = '',
  } = {}) {
    const store = readLexiconStore();
    const result = observeLexiconTurn(store, {
      userText,
      sessionId,
      nowMs,
    });
    writeLexiconStore(result.store);
    return result;
  }

  function getLexiconInspector() {
    const store = readLexiconStore();
    const active = store.entries.filter((entry) => entry.supportState === LEXICON_SUPPORT_STATES.ACTIVE);
    return {
      meta: store.meta,
      count: store.entries.length,
      activeCount: active.length,
      entries: store.entries.slice(0, 12).map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        text: entry.text,
        supportState: entry.supportState,
        observationCount: entry.observationCount,
        lastSeenAt: entry.lastSeenAt,
      })),
    };
  }

  return {
    LEXICON_SCHEMA_VERSION,
    LEXICON_KINDS,
    LEXICON_SUPPORT_STATES,
    LEXICON_REASON_CODES,
    buildLexiconStore,
    normalizeLexiconStore,
    readLexiconStore,
    writeLexiconStore,
    observeTurn,
    getLexiconInspector,
  };
}

module.exports = {
  LEXICON_SCHEMA_VERSION,
  LEXICON_PROMPT_BRIDGE_SCHEMA,
  LEXICON_MAX_ENTRIES,
  LEXICON_KINDS,
  LEXICON_SUPPORT_STATES,
  LEXICON_REASON_CODES,
  buildLexiconStore,
  normalizeLexiconStore,
  extractLexiconCandidates,
  extractLexiconRetirements,
  observeLexiconTurn,
  selectActiveLexiconEntries,
  buildLiveLexiconPromptBridge,
  createLexiconApi,
};