import { NUDGE_ANSWERS, createShelf, nudgeHeading } from './penny-shelf.mjs';
import { createHearing, createHearingSettings, paintMicButton } from './penny-hearing.mjs';
import {
  fillModelSelectOptions as fillModelSelectOptionsUi,
  updateBackendStatusUi as updateBackendStatusUiHelper,
  updateModelSetupUi as updateModelSetupUiHelper,
  formatLastLane,
  summarizeShellModelConnection,
} from './penny-lmstudio-ui.js';
import {
  createAttachmentUi,
  formatBytes,
  prepareFileAttachment,
  prepareFolderAttachment,
  prepareImageAttachments,
} from './penny-attachments.js';
import {
  DEFAULT_MEMORY,
  STORAGE_KEY,
  buildChatMemoryPayload,
  createSessionId,
  loadStateSnapshot,
  saveStateSnapshot,
} from './penny-storage.js';
import {
  createChatRequestGuard,
  isAbortError,
} from './penny-chat-request-guard.mjs';
import {
  readPublicProviderFailure,
} from './penny-public-errors.mjs';
import {
  createClientStreamReducer,
} from './penny-stream-state.mjs';
import { createPennyPerformance } from './penny-performance.mjs';
import { createDesktopStage } from './penny-desktop-stage.mjs';
import {
  createSharedSessionClient,
} from './penny-shared-session-client.mjs';
import {
  MOOD_THEMES as MOODS,
  CHAT_DECOR_CHIBI as CHAT_DECOR_CHIBI_RUNTIME,
  CHAT_DECOR_TECH as CHAT_DECOR_TECH_RUNTIME,
  DEFAULT_EXPRESSION_PACK_URL as DEFAULT_EXPRESSION_PACK_URL_RUNTIME,
  createDefaultExpressionPack as createDefaultExpressionPackRuntime,
  createExpressionPackRuntime,
  parseMood as parseMoodRuntime,
  normalizeMoodTag as normalizeMoodTagRuntime,
  buildExpressionDecisionRecord,
  stripDraftMood as stripDraftMoodRuntime,
  escapeHtml as escapeHtmlRuntime,
  getMoodAvatarDescriptor as getMoodAvatarDescriptorRuntime,
  getMoodSpriteVariant as getMoodSpriteVariantRuntime,
  getMoodSpriteVariants as getMoodSpriteVariantsRuntime,
  getMoodPresentationProfile as getMoodPresentationProfileRuntime,
  chatDecorSrcs as chatDecorSrcsRuntime,
  buildCompanionFaceHtml as buildCompanionFaceHtmlRuntime,
  bindExpressionImageFallback,
  waitForExpressionImages,
  applyMoodCssVariables,
  syncIdleDecorBounds as syncIdleDecorBoundsRuntime,
} from './penny-expression-runtime.mjs';
import {
  renderTranscriptMessages as renderTranscriptMessagesUi,
  updateStreamingAssistantBubble as updateStreamingAssistantBubbleUi,
  readPennyEventStream as readPennyEventStreamUi,
  updateThinkingText,
  updateWaitingLine,
} from './penny-transcript-ui.mjs';
import { createLiveSticker, createPeek, createStickerPreference, liveSticker, restStickers, toastSticker } from './penny-stickers.mjs';
import { createThinkingControl, createThinkingPreference, waitingLabel } from './penny-thinking-ui.mjs';
import {
  createAmbientChromeRuntime,
} from './penny-ambient-chrome.mjs';
import {
  createRegisteredLayeredMotionController,
  isRegisteredLayeredFeatureEnabled,
  loadRegisteredLayeredMotionPack,
  normalizeRegisteredLayeredMotionMode,
  readRegisteredLayeredMotionMode,
  shouldUseRegisteredLayeredMotion,
  writeRegisteredLayeredMotionMode,
} from './penny-avatar-motion.mjs';
import {
  createAllMoodCompositionController,
  isAllMoodCompositionFeatureEnabled,
  loadAllMoodCompositionPack,
  shouldUseAllMoodComposition,
} from './penny-all-mood-composition.mjs';
import {
  createAllMoodIdleController,
  isAllMoodIdleFeatureEnabled,
  loadAllMoodIdlePack,
  shouldUseAllMoodIdle,
} from './penny-all-mood-idle.mjs';
import {
  createAllMoodMouthVocabularyController,
  isAllMoodMouthVocabularyFeatureEnabled,
  loadAllMoodMouthVocabularyPack,
  shouldUseAllMoodMouthVocabulary,
} from './penny-all-mood-mouth-vocabulary.mjs';
import {
  createAudioAlignedVisemeController,
  isAudioAlignedVisemesFeatureEnabled,
  loadAudioAlignedVisemePack,
  shouldUseAudioAlignedVisemes,
} from './penny-audio-aligned-viseme.mjs';
import {
  createPersonalityMotionController,
  isPersonalityMotionFeatureEnabled,
  loadPersonalityMotionPack,
  shouldUsePersonalityMotion,
} from './penny-personality-motion.mjs';
import {
  createRuntimeVoiceController,
} from './penny-runtime-voice.mjs';
import {
  ensureMemoryInspectorUi as ensureMemoryInspectorUiModule,
  renderMemoryList as renderMemoryListModule,
  renderMemoryInspector as renderMemoryInspectorUi,
  buildBrainModeNote,
} from './penny-memory-panel.mjs';
import { createAppsPanel, createBrowserPanel } from './penny-apps-panel.mjs';
import { changeCard, createChanges } from './penny-changes.mjs';
import { createJobsUi, jobCard } from './penny-jobs.mjs';
import { createPhonePage, createPhonePanel, isPhone } from './penny-phone.mjs';
import { createEnginePanel } from './penny-engine-panel.mjs';
import {
  createApprovalDock,
  createChatHistory,
  createFolderControl,
  createSettingsNav,
  createVoicePicker,
} from './penny-home.mjs';
import { createMiniLink, miniMessage, MINI_KEEPS, notificationText } from './penny-mini-link.mjs';
import { createShellSettings, shellCall } from './penny-shell.mjs';
import {
  renderWorkspaceWritesPanel,
  buildWorkspaceWritesBadgeState,
} from './penny-workspace-writes-panel.mjs';

const state = {
  panel: 'chat',
  messages: [],
  mood: 'calm',
  lastAutoMood: 'calm',
  expressionOverrideMood: '',
  expressionDecision: null,
  presence: 'idle',
  loading: false,
  consolidating: false,
  syncingMemory: false,
  turns: 0,
  backendStatus: null,
  memory: structuredClone(DEFAULT_MEMORY),
  memoryInspector: null,
  workspaceWrites: null,
  sharedSessionRevision: null,
  sharedSessionReady: false,
};

const API_TOKEN_STORAGE_KEY = 'penny:api-token';
let nextMessageOrdinal = 0;

function createMessageId(role = 'message') {
  nextMessageOrdinal += 1;
  return `${role}-${Date.now().toString(36)}-${nextMessageOrdinal.toString(36)}`;
}

const els = {
  chat: document.getElementById('chat'),
  composer: document.getElementById('composer'),
  send: document.getElementById('send'),
  moodPill: document.getElementById('moodPill'),
  presenceValue: document.getElementById('presenceValue'),
  turnsValue: document.getElementById('turnsValue'),
  statusValue: document.getElementById('statusValue'),
  statusValueTop: document.getElementById('statusValueTop'),
  coreFace: document.getElementById('coreFace'),
  mobileCoreFace: document.getElementById('mobileCoreFace'),
  shell: document.getElementById('shell'),
  chatWrap: document.getElementById('chatWrap'),
  cyberDecor: document.querySelector('.cyber-decor'),
  intro: document.getElementById('intro'),
  tabs: Array.from(document.querySelectorAll('.tab')),
  memoryTab: document.querySelector('.tab[data-panel="memory"]'),
  workspaceWritesBadge: document.getElementById('workspaceWritesBadge'),
  views: Array.from(document.querySelectorAll('.view')),
  memoryList: document.getElementById('memoryList'),
  workspaceWritesPanel: document.getElementById('workspaceWritesPanel'),
  nameInput: document.getElementById('nameInput'),
  voiceToggle: document.getElementById('voiceToggle'),
  voiceStatus: document.getElementById('voiceStatus'),
  voiceSetupNote: document.getElementById('voiceSetupNote'),
  voiceBaseUrl: document.getElementById('voiceBaseUrl'),
  voiceModel: document.getElementById('voiceModel'),
  voiceName: document.getElementById('voiceName'),
  voiceOptions: document.getElementById('voiceOptions'),
  voiceGain: document.getElementById('voiceGain'),
  voiceSpeed: document.getElementById('voiceSpeed'),
  saveVoiceSetup: document.getElementById('saveVoiceSetup'),
  refreshVoiceStatus: document.getElementById('refreshVoiceStatus'),
  voiceTest: document.getElementById('voiceTest'),
  voiceStop: document.getElementById('voiceStop'),
  voiceReplay: document.getElementById('voiceReplay'),
  avatarMotionMode: document.getElementById('avatarMotionMode'),
  avatarMotionNote: document.getElementById('avatarMotionNote'),
  expressionOverrideSelect: document.getElementById('expressionOverrideSelect'),
  expressionDecisionNote: document.getElementById('expressionDecisionNote'),
  brainModeShadowRow: document.getElementById('brainModeShadowRow'),
  brainModeShadow: document.getElementById('brainModeShadow'),
  brainModeLocal: document.getElementById('brainModeLocal'),
  brainModeNote: document.getElementById('brainModeNote'),
  firstRunSetupPanel: document.getElementById('firstRunSetupPanel'),
  firstRunSetupSection: document.getElementById('firstRunSetupSection'),
  firstRunUseLocal: document.getElementById('firstRunUseLocal'),
  firstRunUseOpenAi: document.getElementById('firstRunUseOpenAi'),
  backendReachability: document.getElementById('backendReachability'),
  backendModel: document.getElementById('backendModel'),
  backendToolModel: document.getElementById('backendToolModel'),
  backendWebReading: document.getElementById('backendWebReading'),
  backendLastLane: document.getElementById('backendLastLane'),
  modelSetupPanel: document.getElementById('modelSetupPanel'),
  modelSetupStatus: document.getElementById('modelSetupStatus'),
  modelSetupHint: document.getElementById('modelSetupHint'),
  modelSetupEmbedding: document.getElementById('modelSetupEmbedding'),
  modelSetupFallback: document.getElementById('modelSetupFallback'),
  localModelSetupSection: document.getElementById('localModelSetupSection'),
  toolModelSelect: document.getElementById('toolModelSelect'),
  embedModelSelect: document.getElementById('embedModelSelect'),
  saveModelSetup: document.getElementById('saveModelSetup'),
  refreshModelSetup: document.getElementById('refreshModelSetup'),
  providerSetupPanel: document.getElementById('providerSetupPanel'),
  providerStatus: document.getElementById('providerStatus'),
  providerRefresh: document.getElementById('providerRefresh'),
  providerUseLocal: document.getElementById('providerUseLocal'),
  providerShowOpenAi: document.getElementById('providerShowOpenAi'),
  openAiCloudPanel: document.getElementById('openAiCloudPanel'),
  openAiApiKey: document.getElementById('openAiApiKey'),
  openAiChatModel: document.getElementById('openAiChatModel'),
  openAiToolModel: document.getElementById('openAiToolModel'),
  openAiEmbedModel: document.getElementById('openAiEmbedModel'),
  openAiCloudDisclosure: document.getElementById('openAiCloudDisclosure'),
  connectOpenAiProvider: document.getElementById('connectOpenAiProvider'),
  resetLocalProvider: document.getElementById('resetLocalProvider'),
  providerSetupNote: document.getElementById('providerSetupNote'),
  webSettingsPanel: document.getElementById('webSettingsPanel'),
  webSearchToggle: document.getElementById('webSearchToggle'),
  webAnswerMode: document.getElementById('webAnswerMode'),
  saveWebSettings: document.getElementById('saveWebSettings'),
  webSettingsNote: document.getElementById('webSettingsNote'),
  integrationsPanel: document.getElementById('integrationsPanel'),
  integrationsStatus: document.getElementById('integrationsStatus'),
  integrationsRuntime: document.getElementById('integrationsRuntime'),
  integrationsVersions: document.getElementById('integrationsVersions'),
  integrationsPath: document.getElementById('integrationsPath'),
  integrationsAdapters: document.getElementById('integrationsAdapters'),
  integrationsActivity: document.getElementById('integrationsActivity'),
  integrationsPosture: document.getElementById('integrationsPosture'),
  integrationsDiff: document.getElementById('integrationsDiff'),
  refreshIntegrations: document.getElementById('refreshIntegrations'),
  applyIntegrationPath: document.getElementById('applyIntegrationPath'),
  copyIntegrationStatus: document.getElementById('copyIntegrationStatus'),
  copyIntegrationMcp: document.getElementById('copyIntegrationMcp'),
  newChat: document.getElementById('newChat'),
  exportTranscript: document.getElementById('exportTranscript'),
  deleteTranscript: document.getElementById('deleteTranscript'),
  restoreBrowserSnapshot: document.getElementById('restoreBrowserSnapshot'),
  sharedSessionStatus: document.getElementById('sharedSessionStatus'),
  clearMemory: document.getElementById('clearMemory'),
  refreshMemory: document.getElementById('refreshMemory'),
  clearAllMemories: document.getElementById('clearAllMemories'),
  modelSelect: document.getElementById('modelSelect'),
  apiTokenInput: document.getElementById('apiTokenInput'),
  saveApiToken: document.getElementById('saveApiToken'),
  clearApiToken: document.getElementById('clearApiToken'),
  apiTokenStatus: document.getElementById('apiTokenStatus'),
  imageInput: document.getElementById('imageInput'),
  imageBtn: document.getElementById('imageBtn'),
  imagePreview: document.getElementById('imagePreview'),
  imagePreviewList: document.getElementById('imagePreviewList'),
  imagePreviewRemove: document.getElementById('imagePreviewRemove'),
  fileInput: document.getElementById('fileInput'),
  fileBtn: document.getElementById('fileBtn'),
  folderInput: document.getElementById('folderInput'),
  folderBtn: document.getElementById('folderBtn'),
  filePreview: document.getElementById('filePreview'),
  filePreviewName: document.getElementById('filePreviewName'),
  filePreviewMeta: document.getElementById('filePreviewMeta'),
  filePreviewRemove: document.getElementById('filePreviewRemove'),
  composerNotice: document.getElementById('composerNotice'),
  composerDropZone: document.getElementById('composerDropZone'),
  viewTitle: document.getElementById('viewTitle'),
  railVoice: document.getElementById('railVoice'),
};

function ensureMemoryInspectorUi() {
  return ensureMemoryInspectorUiModule(els);
}
function setComposerNotice(text = '', tone = 'muted', source = 'manual') {
  if (!els.composerNotice) return;
  els.composerNotice.textContent = text;
  els.composerNotice.dataset.tone = tone;
  if (text) els.composerNotice.dataset.source = source;
  else delete els.composerNotice.dataset.source;
  els.composerNotice.hidden = !text;
}

function updateModelConnectionNotice(status = state.backendStatus) {
  const summary = summarizeShellModelConnection(status);
  const settingsAction = document.getElementById('openConnectionSettings');
  if (settingsAction) settingsAction.hidden = summary.ready || summary.checking;
  if (!summary.ready && !summary.checking && !enginePanel?.canServe()) {
    setComposerNotice(summary.noticeText, 'warn', 'model-connection');
    return summary;
  }
  if (settingsAction) settingsAction.hidden = true;
  if (els.composerNotice?.dataset.source === 'model-connection') {
    setComposerNotice('', 'muted', 'model-connection');
  }
  return summary;
}

function getApiAccessToken() {
  try {
    return String(localStorage.getItem(API_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function setApiAccessToken(token = '') {
  try {
    const value = String(token || '').trim();
    if (value) localStorage.setItem(API_TOKEN_STORAGE_KEY, value);
    else localStorage.removeItem(API_TOKEN_STORAGE_KEY);
  } catch {}
}

function apiHeaders(headers = {}) {
  const merged = { ...headers };
  const token = getApiAccessToken();
  if (token) merged['X-Penny-Access-Token'] = token;
  return merged;
}

// When Penny's server restarts under an open page, the page's pass is stale. One
// quiet visit to the front page gets a new one, then the request goes again. A
// request refused this way never ran, so repeating it is safe.
let renewingPass = null;
async function apiFetch(url, options = {}) {
  const send = () => fetch(url, { ...options, headers: apiHeaders(options.headers || {}) });
  const response = await send();
  if (response.status !== 401 || getApiAccessToken() || options.signal?.aborted) return response;
  // On the phone a refusal means it was removed on the PC. The page it gets now says so.
  if (isPhone()) { window.location.reload(); return response; }
  renewingPass ||= fetch('/', { cache: 'no-store' }).then(page => page.ok, () => false).finally(() => { setTimeout(() => { renewingPass = null; }, 3000); });
  return await renewingPass ? send() : response;
}

const thinkingPreference = createThinkingPreference();
const stickerPreference = createStickerPreference();
const liveStickers = createLiveSticker();
const liveStickerFor = (message) => (message && stickerPreference.on() ? liveStickers.pick(liveSticker(message)) : null);
const sharedSessionClient = createSharedSessionClient({ apiFetch, storageRef: localStorage, locationRef: window.location });

function renderApiTokenControls() {
  const token = getApiAccessToken();
  if (els.apiTokenInput && els.apiTokenInput.value !== token) els.apiTokenInput.value = token;
  if (els.apiTokenStatus) {
    els.apiTokenStatus.textContent = token
      ? 'Access token saved for this browser.'
      : 'This PC connects by itself. No token needed.';
  }
}
const attachmentUi = createAttachmentUi({ els, setComposerNotice });
const chatRequestGuard = createChatRequestGuard();
let avatarMotionMode = readRegisteredLayeredMotionMode();
const pennyPerformance = createPennyPerformance({
  shell: els.shell,
  windowRef: window,
  canMove: () => avatarMotionMode !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});
let composerEngaged = false;
// The small window beside the clock, once it is listening.
let miniLink = null;
let miniHearing = 'off';
let shelf = null;
const runtimeVoice = createRuntimeVoiceController({
  els,
  apiFetch,
  audioAlignedVisemesEnabled: isAudioAlignedVisemesFeatureEnabled(window),
  onPlaybackEvent(event) {
    pennyPerformance.voice(event, runtimeVoice.getLayeredMotionPlaybackBridge()?.start);
    miniLink?.voice(event);
    desktopStage?.voice(event);
    forwardVoicePlaybackToLayeredMotion(event);
  },
});
const desktopStage = createDesktopStage({
  getVoicePlayback: () => runtimeVoice.getLayeredMotionPlaybackBridge(),
  getMotionMode: () => avatarMotionMode,
  onKeepsake: (thing) => { if (!shelf?.openThing(thing)) switchPanel('shelf'); },
});

function removeTrailingStreamingAssistantDraft() {
  const last = state.messages[state.messages.length - 1];
  if (last?.role === 'assistant' && last?.streaming) {
    state.messages.pop();
  }
}

function cancelActiveChatRequest({ removeStreamingDraft = false, clearLoading = true } = {}) {
  const canceledRequestId = chatRequestGuard.cancel();
  if (canceledRequestId !== null) phonePage?.stop();
  approvalDock?.clear();
  runtimeVoice.stop();
  pennyPerformance.cancel();
  composerEngaged = false;
  if (removeStreamingDraft) removeTrailingStreamingAssistantDraft();
  if (clearLoading) state.loading = false;
  if (canceledRequestId !== null && state.sharedSessionReady) {
    window.setTimeout(() => { void initializeSharedSessions(); }, 75);
  }
  return canceledRequestId !== null;
}

function parseMood(text, fallbackMood = '') {
  return parseMoodRuntime(text, fallbackMood);
}

function normalizeMoodTag(value = '') {
  return normalizeMoodTagRuntime(value, MOODS);
}

function stripDraftMood(text) {
  return stripDraftMoodRuntime(text);
}

function escapeHtml(text) {
  return escapeHtmlRuntime(text);
}

function inferExpressionSource(rawText = '', metaMood = '') {
  if (normalizeMoodTag(metaMood)) return 'artifact-meta';
  return /\[MOOD:(\w+)\]/i.test(String(rawText || '')) ? 'reply-tag' : 'state-fallback';
}

function renderExpressionDecisionUi() {
  if (els.expressionOverrideSelect) {
    els.expressionOverrideSelect.value = normalizeMoodTag(state.expressionOverrideMood) || '';
  }
  if (!els.expressionDecisionNote) return;
  const decision = state.expressionDecision && typeof state.expressionDecision === 'object'
    ? state.expressionDecision
    : buildExpressionDecisionRecord({
        mood: state.mood,
        decisionSource: 'state-fallback',
        decisionReason: 'No expression decision has been recorded yet.',
        manualOverride: normalizeMoodTag(state.expressionOverrideMood),
        persistedMood: state.mood,
      });
  const sourceLabelMap = {
    'artifact-meta': 'artifact meta',
    'reply-tag': 'reply mood tag',
    'state-fallback': 'state fallback',
    'manual-override': 'manual lock',
    'manual-clear': 'manual clear',
    'error-fallback': 'error fallback',
    'session-reset': 'session reset',
    'restored-state': 'restored state',
  };
  const sourceLabel = sourceLabelMap[decision.decisionSource] || decision.decisionSource || 'state fallback';
  const autoMood = normalizeMoodTag(state.lastAutoMood) || 'calm';
  const overrideText = decision.manualOverride
    ? ` Locked to ${decision.manualOverride}; auto mood was ${autoMood}.`
    : '';
  els.expressionDecisionNote.textContent = state.expressionOverrideMood ? `Pinned to ${decision.mood}.` : `Right now: ${decision.mood}. Her face follows the conversation.`;
  els.expressionDecisionNote.title = `${sourceLabel}. ${decision.decisionReason}${overrideText}`.trim();
}

function applyExpressionDecision({
  autoMood = '',
  decisionSource = 'state-fallback',
  decisionReason = '',
} = {}) {
  const normalizedAutoMood = normalizeMoodTag(autoMood) || 'calm';
  const manualOverride = normalizeMoodTag(state.expressionOverrideMood);
  const finalMood = manualOverride || normalizedAutoMood;
  const finalSource = manualOverride ? 'manual-override' : decisionSource;
  const finalReason = manualOverride
    ? `Manual override pinned Penny to ${manualOverride}.`
    : (decisionReason || `Auto mood resolved to ${normalizedAutoMood}.`);
  if (state.mood !== finalMood && !runtimeVoice.isFollowing()) runtimeVoice.stop();
  state.lastAutoMood = normalizedAutoMood;
  state.mood = finalMood;
  state.expressionDecision = buildExpressionDecisionRecord({
    mood: finalMood,
    decisionSource: finalSource,
    decisionReason: finalReason,
    manualOverride,
    persistedMood: finalMood,
  });
  renderExpressionDecisionUi();
}

let activeExpressionPack = createDefaultExpressionPackRuntime();
let activeLayeredMotionPack = null;
let activeAllMoodCompositionPack = null;
let activeAllMoodIdlePack = null;
let activeAllMoodMouthVocabularyPack = null;
let activeAudioAlignedVisemePack = null;
let activePersonalityMotionPack = null;
const layeredMotionControllers = new Map();

function voiceDiagnosticsSnapshot(event = {}) {
  const root = els.coreFace?.querySelector?.('.penny-registered-layered') || null;
  const diagnostics = root?.__pennyLayeredMotionController?.getDiagnostics?.() || {};
  const playback = runtimeVoice.getPlaybackDiagnostics?.() || {};
  return {
    event: {
      type: String(event.type || ''),
      generationId: Number.isInteger(event.generationId) ? event.generationId : null,
    },
    runtime: {
      active: playback.active === true,
      playbackUnlocked: playback.playbackUnlocked === true,
      nativeEnabled: playback.nativeEnabled === true,
      nativePreparing: playback.nativePreparing === true,
      nativeActive: playback.nativeActive === true,
      generationId: Number.isInteger(playback.generationId) ? playback.generationId : null,
      timeline: playback.timeline || null,
      events: Array.isArray(playback.events) ? playback.events.map(({ type, generationId, atMs }) => ({ type, generationId, atMs })) : [],
    },
    avatar: {
      compositionMode: root?.dataset?.compositionMode || '',
      layeredState: root?.dataset?.layeredState || '',
      layeredReady: root?.dataset?.layeredReady === '1',
      audioAlignedVisemes: root?.dataset?.audioAlignedVisemes === '1',
      nativeMouthPose: root?.dataset?.nativeMouthPose || '',
      nativeMouthSource: root?.dataset?.nativeMouthSource || '',
      fallbackReason: root?.dataset?.layeredFallbackReason || '',
      avatarMotionMode,
      vesselFit: document.documentElement.dataset.vesselFit || '',
      viewportWidth: window.innerWidth,
      reducedMotion: prefersReducedMotion(),
      controller: {
        nativeActive: diagnostics.nativeActive === true,
        running: diagnostics.running === true,
        mediaClockFallbackActive: diagnostics.mediaClockFallbackActive === true,
        pose: diagnostics.pose || '',
        renderedPose: diagnostics.renderedPose || '',
        eventTypes: Array.isArray(diagnostics.events) ? diagnostics.events.map((item) => item?.type) : [],
      },
    },
  };
}

function publishVoiceDiagnostics(event = {}) {
  const type = String(event.type || '');
  if (!['start', 'native-timeline-ready', 'native-fallback', 'unavailable', 'ended', 'error', 'request-error', 'speak-skipped', 'stop'].includes(type)) return;
  // This is intentionally local-only and carries no spoken text, audio, URLs,
  // or provider credentials. It gives support a receipt from the real WebView2
  // path when DevTools is unavailable in a consumer build.
  void apiFetch('/api/penny/voice/diagnostics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(voiceDiagnosticsSnapshot(event)),
  }).catch(() => {});
}

function forwardVoicePlaybackToLayeredMotion(event = {}) {
  for (const controller of layeredMotionControllers.values()) controller?.setVoicePlayback?.(event);
  publishVoiceDiagnostics(event);
}
const expressionPackRuntime = createExpressionPackRuntime({
  fetchImpl: (...args) => fetch(...args),
  manifestUrl: DEFAULT_EXPRESSION_PACK_URL_RUNTIME,
  defaultPack: activeExpressionPack,
  preloadTimeoutMs: 1700,
});

async function loadExpressionPackManifest() {
  activeExpressionPack = await expressionPackRuntime.load();
  return activeExpressionPack;
}

async function loadLayeredMotionPackIfEnabled() {
  activeLayeredMotionPack = null;
  if (!isRegisteredLayeredFeatureEnabled(window)) return null;
  try {
    activeLayeredMotionPack = await loadRegisteredLayeredMotionPack({ fetchFn: (...args) => fetch(...args) });
  } catch {
    activeLayeredMotionPack = null;
  }
  return activeLayeredMotionPack;
}

async function loadAllMoodCompositionPackIfEnabled() {
  activeAllMoodCompositionPack = null;
  if (!isAllMoodCompositionFeatureEnabled(window) && !isAudioAlignedVisemesFeatureEnabled(window)) return null;
  try { activeAllMoodCompositionPack = await loadAllMoodCompositionPack({ fetchFn: (...args) => fetch(...args) }); } catch {}
  return activeAllMoodCompositionPack;
}

async function loadAllMoodIdlePackIfEnabled() {
  activeAllMoodIdlePack = null;
  if ((!isAllMoodIdleFeatureEnabled(window) && !isAllMoodMouthVocabularyFeatureEnabled(window) && !isAudioAlignedVisemesFeatureEnabled(window)) || !activeAllMoodCompositionPack) return null;
  try { activeAllMoodIdlePack = await loadAllMoodIdlePack({ fetchFn: (...args) => fetch(...args), compositionPack: activeAllMoodCompositionPack }); } catch {}
  return activeAllMoodIdlePack;
}

async function loadAllMoodMouthVocabularyPackIfEnabled() {
  activeAllMoodMouthVocabularyPack = null;
  if (!isAllMoodMouthVocabularyFeatureEnabled(window) && !isAudioAlignedVisemesFeatureEnabled(window)) return null;
  if (!activeAllMoodCompositionPack || !activeAllMoodIdlePack) return null;
  try { activeAllMoodMouthVocabularyPack = await loadAllMoodMouthVocabularyPack({ fetchFn: (...args) => fetch(...args), compositionPack: activeAllMoodCompositionPack, idlePack: activeAllMoodIdlePack }); } catch {}
  return activeAllMoodMouthVocabularyPack;
}

async function loadPersonalityMotionPackIfEnabled() {
  activePersonalityMotionPack = null;
  if (!isPersonalityMotionFeatureEnabled(window) || !activeAllMoodCompositionPack) return null;
  try { activePersonalityMotionPack = await loadPersonalityMotionPack({ fetchFn: (...args) => fetch(...args), compositionPack: activeAllMoodCompositionPack }); } catch {}
  return activePersonalityMotionPack;
}

async function loadAudioAlignedVisemePackIfEnabled() {
  activeAudioAlignedVisemePack = null;
  if (!isAudioAlignedVisemesFeatureEnabled(window)) return null;
  try { activeAudioAlignedVisemePack = await loadAudioAlignedVisemePack({ fetchFn: (...args) => fetch(...args) }); } catch {}
  return activeAudioAlignedVisemePack;
}

function appendMessageDecor(item, decorSeed, role) {
  const wrap = document.createElement('div');
  wrap.className = 'msg-decor';
  wrap.setAttribute('aria-hidden', 'true');
  for (const src of chatDecorSrcsRuntime(decorSeed, role, CHAT_DECOR_CHIBI_RUNTIME, CHAT_DECOR_TECH_RUNTIME)) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.className = 'msg-decor-img';
    img.draggable = false;
    wrap.appendChild(img);
  }
  item.appendChild(wrap);
}

function getCurrentMoodPresentationProfile(mood) {
  const variantCount = getMoodSpriteVariantsRuntime(activeExpressionPack, mood).length;
  return getMoodPresentationProfileRuntime({
    mood,
    intensity: getIntensity(),
    previousMood: _lastRenderedMood,
    variantCount,
    cycleSeed: state.turns,
  });
}

function companionFaceHtml(mood, profile = null, layeredMotionPack = null) {
  const presentationProfile = profile || getCurrentMoodPresentationProfile(mood);
  return buildCompanionFaceHtmlRuntime({
    pack: activeExpressionPack,
    mood,
    variantIndex: presentationProfile.variantIndex,
    presentationProfile,
    layeredMotionPack,
    escapeHtmlFn: escapeHtml,
  });
}

function applyCompanionArtFallback(container) {
  if (!container) return;
  for (const img of Array.from(container.querySelectorAll('[data-fallback-src]'))) {
    bindExpressionImageFallback(img);
  }
}

function applyCompanionArtFallbacks(containers = []) {
  for (const container of containers) applyCompanionArtFallback(container);
}

function destroyLayeredMotionControllers(containers = []) {
  for (const container of containers) {
    const controller = layeredMotionControllers.get(container);
    controller?.destroy?.();
    layeredMotionControllers.delete(container);
    const root = container?.querySelector?.('.penny-registered-layered');
    if (root) delete root.__pennyLayeredMotionController;
  }
}

function resyncLayeredMotionVoicePlayback() {
  const bridge = runtimeVoice.getLayeredMotionPlaybackBridge?.();
  if (!bridge?.start) return;
  forwardVoicePlaybackToLayeredMotion(bridge.start);
  if (bridge.timelineReady) forwardVoicePlaybackToLayeredMotion(bridge.timelineReady);
}

function attachLayeredMotionControllers(containers = []) {
  for (const container of containers) {
    const root = container?.querySelector?.('.penny-registered-layered');
    if (!root) continue;
    if (!activeLayeredMotionPack && !activeAllMoodCompositionPack && !['all-mood-rest', 'all-mood-idle', 'all-mood-mouth-vocabulary'].includes(root.dataset.compositionMode)) {
      root.dataset.layeredState = 'fallback';
      root.dataset.layeredFallbackReason = 'motion-pack-unavailable';
      continue;
    }
    try {
      const baseController = root.dataset.compositionMode === 'all-mood-mouth-vocabulary'
        ? createAllMoodMouthVocabularyController(root, {
          windowRef: window,
          documentRef: document,
          compositionPack: activeAllMoodCompositionPack,
          idlePack: activeAllMoodIdlePack,
          mouthVocabularyPack: activeAllMoodMouthVocabularyPack,
          motionMode: avatarMotionMode,
          onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; },
        })
        : root.dataset.compositionMode === 'all-mood-idle'
        ? createAllMoodIdleController(root, {
          windowRef: window,
          documentRef: document,
          compositionPack: activeAllMoodCompositionPack,
          idlePack: activeAllMoodIdlePack,
          motionMode: avatarMotionMode,
          onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; },
        })
        : root.dataset.compositionMode === 'all-mood-rest'
          ? createAllMoodCompositionController(root, { onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; } })
          : createRegisteredLayeredMotionController(root, {
        windowRef: window,
        documentRef: document,
        motionPack: activeLayeredMotionPack,
        motionMode: avatarMotionMode,
          onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; },
          });
      const nativeEnabled = shouldUseAudioAlignedVisemes({
        windowRef: window,
        documentRef: document,
        compositionPack: activeAllMoodCompositionPack,
        idlePack: activeAllMoodIdlePack,
        mouthVocabularyPack: activeAllMoodMouthVocabularyPack,
        audioAlignedVisemePack: activeAudioAlignedVisemePack,
        mood: root.dataset.compositionMood || '',
        motionMode: avatarMotionMode,
      });
      const controller = nativeEnabled && baseController
        ? createAudioAlignedVisemeController(root, {
          windowRef: window,
          documentRef: document,
          audioAlignedVisemePack: activeAudioAlignedVisemePack,
          baseController,
          onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; },
        }) || baseController
        : baseController;
      const personalityEnabled = shouldUsePersonalityMotion({
        windowRef: window,
        documentRef: document,
        compositionPack: activeAllMoodCompositionPack,
        personalityPack: activePersonalityMotionPack,
        mood: root.dataset.compositionMood || '',
        motionMode: avatarMotionMode,
      });
      const decoratedController = personalityEnabled && controller
        ? createPersonalityMotionController(root, {
          windowRef: window,
          documentRef: document,
          compositionPack: activeAllMoodCompositionPack,
          personalityPack: activePersonalityMotionPack,
          baseController: controller,
          motionMode: avatarMotionMode,
          onFallback: (reason) => { root.dataset.layeredFallbackReason = reason; },
        }) || controller
        : controller;
      if (!decoratedController) {
        root.dataset.layeredState = 'fallback';
        root.dataset.layeredFallbackReason ||= 'controller-precondition';
        continue;
      }
      root.dataset.personalityMotion = personalityEnabled ? '1' : '0';
      root.__pennyLayeredMotionController = decoratedController;
      layeredMotionControllers.set(container, decoratedController);
    } catch (error) {
      root.dataset.layeredState = 'fallback';
      root.dataset.layeredFallbackReason = `controller-error:${error?.message || 'unknown'}`;
    }
  }
  resyncLayeredMotionVoicePlayback();
}

const ambientChrome = createAmbientChromeRuntime({
  windowRef: window,
  documentRef: document,
  composerEl: els.composer,
  emojiBtnEl: document.getElementById('emojiBtn'),
  emojiPickerEl: document.getElementById('emojiPicker'),
  emojiGridEl: document.getElementById('emojiGrid'),
  bootOverlayEl: document.getElementById('bootOverlay'),
  coreEl: document.querySelector('.core'),
  particleCanvasEl: document.getElementById('particleCanvas'),
  randomFn: () => Math.random(),
  scaleFn: () => (INTENSITY_SCALES[getIntensity()] || 1) * (_lastPresentationProfile?.scaleBoost || 1),
  moodPaletteFn: () => MOODS[state.mood] || MOODS.calm,
});

function updateBrainModeUi(meta = null) {
  const mode = state.memory.brainMode === 'shadow' ? 'shadow' : 'local';
  if (els.brainModeShadow) els.brainModeShadow.checked = mode === 'shadow';
  if (els.brainModeLocal) els.brainModeLocal.checked = mode === 'local';
  if (els.backendLastLane) els.backendLastLane.textContent = formatLastLane(meta);
  if (!els.brainModeNote) return;
  els.brainModeNote.textContent = buildBrainModeNote({ mode, meta, status: state.backendStatus });
}
let _lastSpriteKey = '';
let _spriteTimer = null;
let _lastRenderedMood = '';
let _lastPresentationProfile = null;
let _spriteTransitionGeneration = 0;

const INTENSITY_SCALES = [1, 1.3, 1.6];

function getIntensity() {
  return Math.min(2, Math.floor(state.turns / 4));
}

function applyIntensityClass() {
  const core = document.querySelector('.core');
  if (!core) return;
  const level = getIntensity();
  core.classList.remove('intensity-0', 'intensity-1', 'intensity-2');
  core.classList.add(`intensity-${level}`);
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
}

function triggerGlitch(profile = null) {
  if (prefersReducedMotion()) return;
  const core = document.querySelector('.core');
  if (!core) return;
  core.classList.add('mood-glitch');
  if (ambientChrome.particleBurst) ambientChrome.particleBurst(profile?.burstCount || 20);
  setTimeout(() => core.classList.remove('mood-glitch'), Number(profile?.glitchMs || 320));
}

function renderSprite(mood, palette) {
  const containers = [els.coreFace, els.mobileCoreFace].filter(Boolean);
  if (!containers.length) return;
  const intensity = getIntensity();
  const profile = getCurrentMoodPresentationProfile(mood);
  const variant = getMoodSpriteVariantRuntime(activeExpressionPack, mood, profile.variantIndex);
  const useAllMoodComposition = shouldUseAllMoodComposition({
    windowRef: window,
    documentRef: document,
    compositionPack: activeAllMoodCompositionPack,
    mood,
  });
  const useAllMoodIdle = shouldUseAllMoodIdle({
    windowRef: window,
    documentRef: document,
    compositionPack: activeAllMoodCompositionPack,
    idlePack: activeAllMoodIdlePack,
    mood,
    motionMode: avatarMotionMode,
  });
  const useAudioAlignedVisemes = shouldUseAudioAlignedVisemes({
    windowRef: window,
    documentRef: document,
    compositionPack: activeAllMoodCompositionPack,
    idlePack: activeAllMoodIdlePack,
    mouthVocabularyPack: activeAllMoodMouthVocabularyPack,
    audioAlignedVisemePack: activeAudioAlignedVisemePack,
    mood,
    motionMode: avatarMotionMode,
  });
  const usePersonalityMotion = shouldUsePersonalityMotion({
    windowRef: window,
    documentRef: document,
    compositionPack: activeAllMoodCompositionPack,
    personalityPack: activePersonalityMotionPack,
    mood,
    motionMode: avatarMotionMode,
  });
  const useAllMoodMouthVocabulary = useAudioAlignedVisemes || shouldUseAllMoodMouthVocabulary({
    windowRef: window,
    documentRef: document,
    compositionPack: activeAllMoodCompositionPack,
    idlePack: activeAllMoodIdlePack,
    mouthVocabularyPack: activeAllMoodMouthVocabularyPack,
    mood,
    motionMode: avatarMotionMode,
  });
  const useLayeredCore = useAllMoodMouthVocabulary || useAllMoodIdle || useAllMoodComposition || shouldUseRegisteredLayeredMotion({
    windowRef: window,
    documentRef: document,
    motionPack: activeLayeredMotionPack,
    mood,
    motionMode: avatarMotionMode,
  });
  const spriteKey = `${mood}:${intensity}:${profile.variantIndex}:${profile.closeUp ? 'close' : 'wide'}:${variant?.src || 'default'}:${avatarMotionMode}:${usePersonalityMotion ? 'personality-motion' : useAudioAlignedVisemes ? 'audio-aligned-visemes' : useAllMoodMouthVocabulary ? 'mouth-vocabulary' : useAllMoodIdle ? 'idle' : useLayeredCore ? 'layered' : 'static'}`;
  const hasMissingSprite = containers.some((container) => !container.querySelector('.penny-display'));
  if (spriteKey === _lastSpriteKey && !hasMissingSprite) return;
  const transitionGeneration = ++_spriteTransitionGeneration;

  const htmlForContainer = (container) => companionFaceHtml(
    mood,
    profile,
    useLayeredCore && container === els.coreFace ? (useAllMoodComposition ? activeAllMoodCompositionPack : activeLayeredMotionPack) : null,
  );
  const isFirstRender = hasMissingSprite;
  const reducedMotion = prefersReducedMotion();
  const fadeOutMs = reducedMotion ? 0 : Number(profile.fadeOutMs || 100);
  const swapDelayMs = reducedMotion ? 0 : Number(profile.swapDelayMs || 110);
  const fadeInMs = reducedMotion ? 0 : Number(profile.fadeInMs || 180);
  const settleMs = reducedMotion ? 0 : Number(profile.settleMs || 200);

  if (isFirstRender) {
    for (const container of containers) {
      destroyLayeredMotionControllers([container]);
      container.innerHTML = htmlForContainer(container);
      if ((useAllMoodIdle || useAllMoodMouthVocabulary) && container === els.coreFace) {
        const root = container.querySelector('.penny-registered-layered');
        if (root) { root.dataset.compositionMode = useAllMoodMouthVocabulary ? 'all-mood-mouth-vocabulary' : 'all-mood-idle'; root.dataset.compositionMood = mood; root.dataset.audioAlignedVisemes = useAudioAlignedVisemes ? '1' : '0'; root.dataset.personalityMotion = usePersonalityMotion ? '1' : '0'; }
      }
      container.style.transition = '';
      container.style.opacity = '1';
    }
    applyCompanionArtFallbacks(containers);
    attachLayeredMotionControllers(containers);
    _lastSpriteKey = spriteKey;
    _lastRenderedMood = mood;
    _lastPresentationProfile = profile;
    applyIntensityClass();
    return;
  }

  triggerGlitch(profile);

  if (_spriteTimer) { clearTimeout(_spriteTimer); _spriteTimer = null; }

  for (const container of containers) {
    container.style.transition = `opacity ${fadeOutMs}ms ease-out`;
    container.style.opacity = '0.04';
  }

  _spriteTimer = setTimeout(() => {
    if (transitionGeneration !== _spriteTransitionGeneration) return;
    for (const container of containers) {
      destroyLayeredMotionControllers([container]);
      container.innerHTML = htmlForContainer(container);
      if ((useAllMoodIdle || useAllMoodMouthVocabulary) && container === els.coreFace) {
        const root = container.querySelector('.penny-registered-layered');
        if (root) { root.dataset.compositionMode = useAllMoodMouthVocabulary ? 'all-mood-mouth-vocabulary' : 'all-mood-idle'; root.dataset.compositionMood = mood; root.dataset.audioAlignedVisemes = useAudioAlignedVisemes ? '1' : '0'; root.dataset.personalityMotion = usePersonalityMotion ? '1' : '0'; }
      }
    }
    applyCompanionArtFallbacks(containers);
    attachLayeredMotionControllers(containers);
    applyIntensityClass();
    for (const container of containers) {
      container.style.transition = `opacity ${fadeInMs}ms ease-in`;
      container.style.opacity = '1';
    }
    _lastPresentationProfile = profile;
    _spriteTimer = setTimeout(() => {
      if (transitionGeneration !== _spriteTransitionGeneration) return;
      for (const container of containers) {
        container.style.transition = '';
      }
      _spriteTimer = null;
    }, settleMs);
    _lastSpriteKey = spriteKey;
    _lastRenderedMood = mood;
  }, swapDelayMs);
}

function updateTheme() {
  const palette = applyMoodCssVariables(document.documentElement, state.mood, MOODS);
  els.moodPill.textContent = state.loading
    ? (state.presence === 'tooling' ? 'working' : 'thinking')
    : (state.presence === 'error' ? 'idle' : palette.label);
  els.presenceValue.textContent = state.presence;
  els.turnsValue.textContent = String(state.turns);
  const modelSummary = summarizeShellModelConnection(state.backendStatus);
  const localStatus = state.backendStatus?.lmStudio;
  const activeModel = localStatus?.resolvedChatModel || localStatus?.resolvedModel;
  const statusText = state.loading ? 'processing' : state.consolidating ? 'saving memory' : state.syncingMemory ? 'syncing memory' : modelSummary.statusText;
  els.statusValue.textContent = statusText;
  const engineSummary = enginePanel?.summary();
  els.statusValueTop.textContent = engineSummary?.state === 'loading' ? `loading ${engineSummary.label}`
    : modelSummary.ready && activeModel ? activeModel
      : enginePanel?.canServe() ? 'resting' : statusText;
  els.statusValueTop.title = els.statusValueTop.textContent === 'resting' ? 'Resting. Her model wakes up when you write to her.' : els.statusValueTop.textContent;
  els.shell.dataset.connection = modelSummary.checking ? 'checking' : modelSummary.ready ? 'ready' : 'offline';
  const stopTurn = document.getElementById('stopTurn');
  if (stopTurn) stopTurn.hidden = !state.loading;
  renderSprite(state.mood, palette);
  els.shell.dataset.mood = state.mood;
  els.shell.dataset.expressionPack = activeExpressionPack.id || 'default';
  renderExpressionDecisionUi();
}

function updateBackendStatusUi(status = null) {
  updateBackendStatusUiHelper({ els, state, status });
  if (els.brainModeShadowRow) {
    els.brainModeShadowRow.hidden = status?.shadowEnabled !== true;
    els.brainModeShadowRow.closest('.mode-block').hidden = els.brainModeShadowRow.hidden;
  }
  updateModelConnectionNotice(status);
  updateTheme();
}

function updateModelSetupUi(status = null) {
  const setup = updateModelSetupUiHelper({ els, status });
  const url = document.getElementById('localEndpointUrl');
  const backend = document.getElementById('localEndpointBackend');
  const model = document.getElementById('localEndpointModel');
  if (url && !url.value && setup.localEndpointBase) {
    url.value = setup.localEndpointBase;
    backend.value = setup.localLlmBackend;
    model.placeholder = setup.selectedChatModel || 'Exact model ID from the server';
  }
  return setup;
}

function pennyAvatarDescriptor(mood = state.mood) {
  return getMoodAvatarDescriptorRuntime(activeExpressionPack, mood);
}

function pennyAvatarSrc(mood = state.mood) {
  return pennyAvatarDescriptor(mood).src;
}

function syncStaticCyberDecorBounds() {
  return syncIdleDecorBoundsRuntime(els.cyberDecor, els.chatWrap || els.chat?.parentElement);
}

function queueStaticCyberDecorBoundsSync() {
  if (window.requestAnimationFrame) {
    window.requestAnimationFrame(() => syncStaticCyberDecorBounds());
    return;
  }
  syncStaticCyberDecorBounds();
}

const fileChanges = createChanges({
  apiFetch,
  getSession: () => state.memory?.sessionId || '',
  getMessages: () => state.messages,
  redraw: () => { if (!state.loading) renderMessages(); },
  say: (text, tone) => setComposerNotice(text, tone, 'changes'),
});

const jobsUi = createJobsUi({
  apiFetch,
  getSession: () => state.memory?.sessionId || '',
  getMessages: () => state.messages,
  redraw: () => { if (!state.loading) renderMessages(); },
  say: (text, tone) => setComposerNotice(text, tone, 'jobs'),
  send: (text) => sendMessage({ text }),
});

function renderMessages({ forceStickToLatest = false } = {}) {
  miniLink?.publish();
  renderTranscriptMessagesUi({
    chatEl: els.chat,
    introEl: els.intro,
    cyberDecorEl: els.cyberDecor,
    chatWrapEl: els.chatWrap || els.chat?.parentElement,
    messages: state.messages,
    loading: state.loading,
    stateMood: state.mood,
    avatarSrcForMood: pennyAvatarSrc,
    avatarDescriptorForMood: pennyAvatarDescriptor,
    appendMessageDecor,
    formatBytesFn: formatBytes,
    escapeHtmlFn: escapeHtml,
    forceStickToLatest,
    showThinking: thinkingPreference.shown(),
    liveStickerFor,
    restStickersFor: (messages) => (stickerPreference.on() ? restStickers(messages) : []),
    changeCardFor: (doc, set) => changeCard(doc, set, fileChanges.move),
    jobCardFor: (doc, job) => jobCard(doc, job, state.loading ? {} : jobsUi),
  });
  fileChanges.follow(state.loading);
  jobsUi.follow(state.loading);
  applyCompanionArtFallback(els.chat);
  queueStaticCyberDecorBoundsSync();
}

// Says what she is doing until the first words arrive.
let waitingTimer = 0;
function setWaiting(message, status) {
  const label = waitingLabel(status);
  if (message.waiting?.label !== label) {
    message.waiting = { label, since: Date.now(), stage: status?.stage || '' };
    miniLink?.publish();
    void shellCall('shell_busy', { label });
  }
  window.clearInterval(waitingTimer);
  waitingTimer = window.setInterval(() => {
    if (!message.streaming) { window.clearInterval(waitingTimer); return; }
    updateWaitingLine(els.chat, message.waiting, liveStickerFor(message));
  }, 1000);
}

function updateStreamingAssistantBubble(text = '') {
  miniLink?.publish();
  updateStreamingAssistantBubbleUi({
    chatEl: els.chat,
    waiting: state.messages.at(-1)?.waiting,
    sticker: text ? null : liveStickerFor(state.messages.at(-1)),
    text,
    chatWrapEl: els.chatWrap || els.chat?.parentElement,
    stripDraftMoodFn: stripDraftMood,
    escapeHtmlFn: escapeHtml,
  });
  queueStaticCyberDecorBoundsSync();
}

async function readPennyEventStream(response, handlers = {}) {
  return readPennyEventStreamUi(response, handlers);
}

function renderMemory() {
  ensureMemoryInspectorUi();
  renderMemoryListModule({ els, memory: state.memory, inspector: state.memoryInspector, escapeHtmlFn: escapeHtml });
  renderWorkspaceWritesPanel({ panelEl: els.workspaceWritesPanel, payload: state.workspaceWrites || {}, escapeHtmlFn: escapeHtml });
  updateWorkspaceWritesBadge(state.workspaceWrites || {});
  runtimeVoice.setEnabled(state.memory.voiceOn === true);
  renderMemoryInspector();
  updateBrainModeUi();
}

function renderAvatarMotionSettings() {
  avatarMotionMode = normalizeRegisteredLayeredMotionMode(avatarMotionMode);
  document.documentElement.dataset.avatarMotionMode = avatarMotionMode;
  if (els.avatarMotionMode) els.avatarMotionMode.value = avatarMotionMode;
  if (!els.avatarMotionNote) return;
  if (prefersReducedMotion()) {
    els.avatarMotionNote.textContent = 'System reduced-motion is active, so Penny keeps the registered avatar still.';
    return;
  }
  if (avatarMotionMode === 'off') {
    els.avatarMotionNote.textContent = 'Avatar motion is off. Penny keeps the approved static composite.';
    return;
  }
  if (activeAllMoodIdlePack && isAllMoodIdleFeatureEnabled(window)) {
    els.avatarMotionNote.textContent = avatarMotionMode === 'subtle'
      ? 'Subtle keeps her calmer: smaller movements, no wandering around.'
      : 'Full lets her move, gesture, walk to her console and take coffee breaks.';
    return;
  }
  if (avatarMotionMode === 'subtle') {
    els.avatarMotionNote.textContent = 'Subtle keeps her calmer: smaller movements, no wandering around.';
    return;
  }
  els.avatarMotionNote.textContent = 'Full lets her move, gesture, walk to her console and take coffee breaks.';
}

function setAvatarMotionMode(value) {
  if (avatarMotionMode !== value) runtimeVoice.stop();
  avatarMotionMode = writeRegisteredLayeredMotionMode(value);
  renderAvatarMotionSettings();
  _lastSpriteKey = '';
  updateTheme();
  return avatarMotionMode;
}

function renderMemoryInspector() {
  renderMemoryInspectorUi({ els, inspector: state.memoryInspector, escapeHtmlFn: escapeHtml });
}

function saveState() {
  saveStateSnapshot(state);
}

function loadState() {
  const snapshot = loadStateSnapshot();
  if (!snapshot) return;
  state.memory = snapshot.memory;
  state.messages = snapshot.messages;
  state.lastAutoMood = normalizeMoodTag(snapshot.lastAutoMood) || normalizeMoodTag(snapshot.mood) || 'calm';
  state.expressionOverrideMood = normalizeMoodTag(snapshot.expressionOverrideMood) || '';
  state.mood = state.expressionOverrideMood || normalizeMoodTag(snapshot.mood) || 'calm';
  state.expressionDecision = snapshot.expressionDecision && typeof snapshot.expressionDecision === 'object'
    ? buildExpressionDecisionRecord(snapshot.expressionDecision)
    : buildExpressionDecisionRecord({
        mood: state.mood,
        decisionSource: state.expressionOverrideMood ? 'manual-override' : 'restored-state',
        decisionReason: state.expressionOverrideMood
          ? `Restored manual override ${state.expressionOverrideMood} from local state.`
          : `Restored ${state.mood} from local state.`,
        manualOverride: state.expressionOverrideMood,
        persistedMood: state.mood,
      });
  state.turns = Number(snapshot.turns || state.messages.filter(m => m.role === 'assistant').length || 0);
  state.presence = state.messages.length ? 'present' : 'idle';
}

async function initializeSharedSessions() {
  renderSharedSessionControls();
  if (!sharedSessionClient.isEnabled()) { folderControl?.set(null); return null; }
  try {
    const result = await sharedSessionClient.bootstrap({
      sessionId: state.memory.sessionId,
      messages: state.messages,
      title: state.messages[0]?.content ? String(state.messages[0].content).slice(0, 80) : 'Browser chat',
      sourceKey: STORAGE_KEY,
    });
    if (!result.session) return null;
    state.memory = { ...state.memory, sessionId: result.session.id };
    state.messages = result.session.messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      ...(message.mood ? { mood: message.mood } : {}),
      ...(Array.isArray(message.toolsUsed) ? { toolsUsed: message.toolsUsed } : {}),
      ...(message.thinking?.text ? { thinking: { text: message.thinking.text } } : {}),
      ...(message.attachment?.imageCount ? { hadImage: true, imageCount: message.attachment.imageCount } : {}),
      ...(message.attachment?.hadTextFile ? { fileMeta: { name: message.attachment.fileName || 'attached text file' } } : {}),
    }));
    state.sharedSessionRevision = Number(result.session.revision);
    state.sharedSessionReady = true;
    folderControl?.set(result.session.authority);
    state.turns = state.messages.filter((message) => message.role === 'assistant').length;
    state.presence = state.messages.length ? 'present' : 'idle';
    renderMessages();
    renderMemory();
    updateTheme();
    saveState();
    renderSharedSessionControls();
    return result;
  } catch (error) {
    state.sharedSessionReady = false;
    renderSharedSessionControls();
    setComposerNotice(error?.message || 'Shared chat history could not be loaded; this browser is still using its local snapshot.', 'warn', 'shared-session');
    return null;
  }
}

function renderSharedSessionControls() {
  const enabled = sharedSessionClient.isEnabled();
  const migration = sharedSessionClient.migrationStatus();
  if (els.exportTranscript) els.exportTranscript.disabled = !(enabled && state.sharedSessionReady);
  if (els.deleteTranscript) els.deleteTranscript.disabled = !(enabled && state.sharedSessionReady);
  if (els.restoreBrowserSnapshot) els.restoreBrowserSnapshot.hidden = !(migration?.reversible === true);
  if (els.sharedSessionStatus) {
    els.sharedSessionStatus.textContent = enabled
      ? (state.sharedSessionReady
        ? `Chats are saved on this PC and shared with the terminal. Deleting a chat does not delete remembered facts.`
        : 'Waiting for Penny’s chat history.')
      : 'Chat history is off for this browser.';
  }
}

async function exportVisibleTranscript() {
  const payload = await sharedSessionClient.exportSession(state.memory.sessionId);
  if (!payload) throw new Error('Shared chat export is unavailable.');
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `penny-chat-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

async function deleteVisibleTranscriptOnly() {
  const result = await sharedSessionClient.purgeTranscript({ sessionId: state.memory.sessionId, revision: state.sharedSessionRevision });
  if (!result?.session) throw new Error('Shared transcript deletion is unavailable.');
  state.messages = [];
  state.turns = 0;
  state.sharedSessionRevision = Number(result.session.revision);
  state.sharedSessionReady = true;
  state.presence = 'idle';
  renderMessages();
  renderMemory();
  updateTheme();
  saveState();
  renderSharedSessionControls();
  setComposerNotice('Visible chat deleted. Remembered facts and archive data were not changed.', 'muted', 'shared-session');
}

function applyDebugSpriteOverrides() {
  try {
    const params = new URLSearchParams(window.location.search);
    const debugMood = params.get('debugMood');
    const debugTurns = params.get('debugTurns');
    const vesselFit = String(params.get('vesselFit') || '').toUpperCase();
    if (debugMood && MOODS[debugMood]) state.mood = debugMood;
    if (debugTurns !== null && debugTurns !== '') state.turns = Number(debugTurns) || 0;
    if (['A', 'B', 'C', 'D'].includes(vesselFit)) {
      document.documentElement.dataset.vesselFit = vesselFit;
    }
    if (params.get('debugIdle') === '1') {
      state.messages = [];
      state.presence = 'idle';
    }
  } catch {}
}

const VIEW_TITLES = { chat: 'Chat', chats: 'History', memory: 'Memory', shelf: 'Shelf', settings: 'Settings' };

function switchPanel(panel, { section = '' } = {}) {
  state.panel = panel;
  for (const tab of els.tabs) {
    const active = tab.dataset.panel === panel;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  }
  if (els.shell) els.shell.dataset.pennyView = panel;
  if (els.viewTitle) els.viewTitle.textContent = VIEW_TITLES[panel] || 'Penny';
  desktopStage?.showView(panel);
  if (panel === 'chats') void chatHistory?.refresh();
  if (panel === 'shelf') void shelf?.refresh();
  if (section) settingsNav?.show(section);
  enginePanel?.setVisible(panel === 'settings' && settingsNav?.current() === 'models');
  appsPanel?.setVisible(panel === 'settings' && settingsNav?.current() === 'apps');
  browserPanel?.setVisible(panel === 'settings' && settingsNav?.current() === 'web');
  for (const view of els.views) view.classList.toggle('active', view.dataset.view === panel);
  if (panel === 'memory') {
    loadMemoryInspector({ quiet: true });
    loadWorkspaceWrites({ quiet: true });
  }
  if (panel === 'settings') {
    loadBackendStatus();
    refreshRuntimeVoiceStatus();
    refreshIntegrations({ quiet: true });
  }
  if (panel === 'chat') queueStaticCyberDecorBoundsSync();
}

function maybeSpeak(text) {
  if (!state.memory.voiceOn) return;
  runtimeVoice.speak(text);
}

function applyMemory(memory, options = {}) {
  if (!memory) return;
  const previousVoiceOn = state.memory.voiceOn === true;
  state.memory = {
    ...state.memory,
    ...memory,
    memories: Array.isArray(memory.memories) ? memory.memories : state.memory.memories,
  };
  if (options.preserveVoiceOn === true && previousVoiceOn) {
    state.memory.voiceOn = true;
  }
  if (state.memory.brainMode !== 'local' && state.memory.brainMode !== 'shadow') state.memory.brainMode = 'local';
}
function reportMemoryIssue(action, error) {
  const detail = error?.message || String(error || 'unknown memory error');
  console.warn(`[penny memory] ${action}: ${detail}`);
}

async function memoryRequest(method, body, query = '') {
  const res = await apiFetch(`/api/penny/memory${query}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`Memory request failed: ${res.status}`);
  return res.json();
}

async function memoryInspectorRequest(pathname, method = 'GET', body = null) {
  const res = await apiFetch(pathname, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Memory inspector request failed: ${res.status}`);
  return res.json();
}

async function workspaceWritesRequest(pathname = '/api/penny/workspace-writes', method = 'GET', body = null) {
  const res = await apiFetch(pathname, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Workspace write request failed: ${res.status}`);
  return res.json();
}

async function loadWorkspaceWrites(options = {}) {
  try {
    const data = await workspaceWritesRequest();
    state.workspaceWrites = data;
    renderWorkspaceWritesPanel({ panelEl: els.workspaceWritesPanel, payload: state.workspaceWrites, escapeHtmlFn: escapeHtml });
    updateWorkspaceWritesBadge(state.workspaceWrites);
  } catch (error) {
    state.workspaceWrites = { pending: [], count: 0, error: error?.message || String(error || 'unknown error') };
    renderWorkspaceWritesPanel({ panelEl: els.workspaceWritesPanel, payload: state.workspaceWrites, escapeHtmlFn: escapeHtml });
    updateWorkspaceWritesBadge(state.workspaceWrites);
    if (!options.quiet) reportMemoryIssue('workspace edits load failed', error);
  }
}

function updateWorkspaceWritesBadge(payload = {}) {
  const badge = buildWorkspaceWritesBadgeState(payload);
  if (!els.workspaceWritesBadge) return badge;
  els.workspaceWritesBadge.hidden = !badge.visible;
  els.workspaceWritesBadge.textContent = badge.label;
  els.workspaceWritesBadge.title = badge.title;
  els.workspaceWritesBadge.setAttribute('aria-label', badge.title || 'No workspace edits awaiting approval');
  els.memoryTab?.classList.toggle('has-badge', badge.visible);
  return badge;
}

async function reviewWorkspaceWrite(id = '', action = '') {
  const normalizedAction = String(action || '').trim().toLowerCase();
  if (normalizedAction !== 'approve' && normalizedAction !== 'deny') return;
  const data = await workspaceWritesRequest(`/api/penny/workspace-writes/${normalizedAction}`, 'POST', { id });
  if (normalizedAction === 'approve') pennyPerformance.approved(data.write);
  await loadWorkspaceWrites();
}

async function loadMemoryInspector(options = {}) {
  ensureMemoryInspectorUi();
  try {
    const data = await memoryInspectorRequest(`/api/penny/memory/inspector?sessionId=${encodeURIComponent(state.memory.sessionId)}`);
    state.memoryInspector = data.inspector || null;
    renderMemoryListModule({ els, memory: state.memory, inspector: state.memoryInspector, escapeHtmlFn: escapeHtml });
    renderMemoryInspector();
  } catch (error) {
    if (!options.quiet) reportMemoryIssue('inspector load failed', error);
  }
}

async function reviewMemoryPromotion(queueId, action) {
  const data = await memoryInspectorRequest('/api/penny/memory/review', 'POST', {
    sessionId: state.memory.sessionId,
    queueId,
    action,
  });
  applyMemory(data.memory);
  state.memoryInspector = data.inspector || state.memoryInspector;
  renderMemory();
  saveState();
}

async function purgeMemoryScopes(payload = {}) {
  const data = await memoryInspectorRequest('/api/penny/memory/purge', 'POST', {
    sessionId: state.memory.sessionId,
    ...payload,
  });
  applyMemory(data.memory);
  state.memoryInspector = data.inspector || state.memoryInspector;
  renderMemory();
  saveState();
}

async function exportRememberedFacts() {
  const res = await apiFetch(`/api/penny/memory/export?sessionId=${encodeURIComponent(state.memory.sessionId)}`);
  if (!res.ok) throw new Error(`Memory export request failed: ${res.status}`);
  const data = await res.json();
  const payload = data.export || data;
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `penny-remembered-facts-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

async function syncMemoryToDisk() {
  state.syncingMemory = true; updateTheme();
  try {
    const data = await memoryRequest('POST', { sessionId: state.memory.sessionId, memory: buildChatMemoryPayload(state.memory) });
    applyMemory(data.memory); renderMemory(); saveState();
    await loadMemoryInspector({ quiet: true });
  } catch (error) {
    reportMemoryIssue('sync failed', error);
  } finally { state.syncingMemory = false; updateTheme(); }
}

async function loadDurableMemory() {
  state.syncingMemory = true; updateTheme();
  try {
    const res = await apiFetch(`/api/penny/memory?sessionId=${encodeURIComponent(state.memory.sessionId)}`);
    if (!res.ok) throw new Error('load failed');
    const data = await res.json();
    applyMemory(data.memory); renderMemory(); saveState();
    await loadMemoryInspector({ quiet: true });
  } catch (error) {
    reportMemoryIssue('load failed', error);
  } finally { state.syncingMemory = false; updateTheme(); }
}

async function patchMemory(patch) {
  state.syncingMemory = true; updateTheme();
  try {
    const data = await memoryRequest('PATCH', { sessionId: state.memory.sessionId, patch });
    applyMemory(data.memory); renderMemory(); saveState();
    await loadMemoryInspector({ quiet: true });
  } catch (error) {
    reportMemoryIssue('patch failed', error);
  } finally { state.syncingMemory = false; updateTheme(); }
}

async function loadBackendStatus() {
  try {
    const res = await apiFetch('/api/penny/status');
    if (!res.ok) throw new Error(`Status failed: ${res.status}`);
    const data = await res.json();
    updateBackendStatusUi(data);
    await loadAvailableModels(data);
    await refreshProviderStatus({ quiet: true });
    await refreshWebSettings({ quiet: true });
    if (!data.shadowEnabled && state.memory.brainMode === 'shadow') {
      state.memory.brainMode = 'local';
      renderMemory();
      saveState();
      if (!state.syncingMemory) {
        await syncMemoryToDisk();
      }
    }
  } catch {
    const offlineStatus = { reachable: false, error: 'Unable to reach Penny status route.' };
    updateBackendStatusUi(offlineStatus);
    updateModelSetupUi({ lmStudio: offlineStatus });
  }
}

let integrationPathPlan = null;

function renderIntegrations(data = null) {
  if (!els.integrationsPanel) return;
  const cliReady = data?.cli?.available === true;
  const onPath = data?.cli?.onPath === true;
  const adapters = Array.isArray(data?.adapters) ? data.adapters : [];
  const enabledAdapters = adapters.filter((adapter) => adapter.enabled).map((adapter) => adapter.id);
  integrationPathPlan = data?.pathPlan && typeof data.pathPlan === 'object' ? data.pathPlan : null;
  els.integrationsPanel.className = `setup-card setup-${cliReady ? 'ready' : 'needs-setup'}`;
  if (els.integrationsStatus) {
    els.integrationsStatus.textContent = cliReady
      ? 'Type “penny” in a terminal to talk to her there.'
      : 'The terminal command is not part of this copy of Penny. The installed app has it.';
  }
  if (els.integrationsRuntime) els.integrationsRuntime.textContent = `${data?.runtime?.endpoint || 'unavailable'}${data?.runtime?.bind === 'loopback-only' ? ', this PC only' : ', shared on your network'}`;
  if (els.integrationsVersions) els.integrationsVersions.textContent = `${data?.cli?.version || 'unavailable'} / v${data?.protocolVersion || 'unknown'}`;
  if (els.integrationsPath) els.integrationsPath.textContent = cliReady ? (onPath ? 'enabled · current user' : 'not enabled') : 'unavailable';
  if (els.integrationsAdapters) els.integrationsAdapters.textContent = enabledAdapters.length ? enabledAdapters.join(', ') : 'none available';
  if (els.integrationsActivity) els.integrationsActivity.textContent = `${data?.activity?.visibleSessions || 0} chats, ${data?.activity?.activeClients || 0} connected`;
  if (els.integrationsPosture) {
    const idle = Number.parseInt(data?.runtime?.idlePolicy, 10);
    els.integrationsPosture.textContent = Number.isFinite(idle) ? `she rests after ${Math.round(idle / 60)} minutes` : 'she stays on until you close her';
  }
  if (els.applyIntegrationPath) {
    const action = integrationPathPlan?.action || '';
    els.applyIntegrationPath.disabled = !action;
    els.applyIntegrationPath.textContent = action === 'disable' ? 'Disable CLI on PATH' : 'Enable CLI on PATH';
    els.applyIntegrationPath.classList.toggle('danger', action === 'disable');
  }
  if (els.integrationsDiff) {
    const operation = integrationPathPlan?.diff?.operation;
    els.integrationsDiff.textContent = operation
      ? `This would ${operation.replaceAll('-', ' ')} for your Windows account only. Nothing else is touched.`
      : 'Nothing to change here.';
    els.integrationsDiff.dataset.tone = operation ? 'muted' : 'warn';
  }
}

async function refreshIntegrations({ quiet = false } = {}) {
  if (!els.integrationsPanel) return null;
  try {
    const res = await apiFetch('/api/penny/integrations');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Integrations status failed: ${res.status}`);
    renderIntegrations(data);
    return data;
  } catch (error) {
    integrationPathPlan = null;
    if (els.applyIntegrationPath) els.applyIntegrationPath.disabled = true;
    if (!quiet && els.integrationsDiff) {
      els.integrationsDiff.textContent = error?.message || 'Integrations status could not be loaded.';
      els.integrationsDiff.dataset.tone = 'warn';
    }
    return null;
  }
}

async function applyIntegrationPathPlan() {
  const plan = integrationPathPlan;
  if (!plan?.action || !plan?.confirmationToken || !els.applyIntegrationPath) return;
  els.applyIntegrationPath.disabled = true;
  if (els.integrationsDiff) els.integrationsDiff.textContent = `Applying reviewed current-user PATH ${plan.action}...`;
  try {
    const res = await apiFetch('/api/penny/integrations/path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: plan.action, confirmationToken: plan.confirmationToken }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `PATH ${plan.action} failed: ${res.status}`);
    if (els.integrationsDiff) {
      els.integrationsDiff.textContent = `${plan.action === 'enable' ? 'Enabled' : 'Disabled'} CLI PATH access. Memory and app data were preserved.`;
      els.integrationsDiff.dataset.tone = 'muted';
    }
    await refreshIntegrations({ quiet: true });
  } catch (error) {
    if (els.integrationsDiff) {
      els.integrationsDiff.textContent = error?.message || 'PATH change failed.';
      els.integrationsDiff.dataset.tone = 'warn';
    }
    await refreshIntegrations({ quiet: true });
  }
}

async function copyIntegrationCommand(command) {
  try {
    await navigator.clipboard.writeText(command);
    if (els.integrationsDiff) {
      els.integrationsDiff.textContent = `Copied: ${command}`;
      els.integrationsDiff.dataset.tone = 'muted';
    }
  } catch {
    if (els.integrationsDiff) {
      els.integrationsDiff.textContent = `Copy this command: ${command}`;
      els.integrationsDiff.dataset.tone = 'warn';
    }
  }
}

function setProviderSetupNote(text = '', tone = 'muted') {
  if (!els.providerSetupNote) return;
  els.providerSetupNote.textContent = text;
  els.providerSetupNote.dataset.tone = tone;
}

function setOpenAiCloudPanelVisible(visible = true) {
  if (els.openAiCloudPanel) els.openAiCloudPanel.hidden = visible !== true;
}

function focusLocalModelSetup() {
  setOpenAiCloudPanelVisible(false);
  settingsNav?.show('models');
  els.localModelSetupSection?.scrollIntoView?.({ block: 'start' });
  els.localModelSetupSection?.focus({ preventScroll: true });
}

async function saveLocalEndpoint(event) {
  const button = event.currentTarget;
  const note = document.getElementById('localEndpointNote');
  const baseUrl = document.getElementById('localEndpointUrl').value.trim();
  const chatModel = document.getElementById('localEndpointModel').value.trim();
  const backend = document.getElementById('localEndpointBackend').value;
  if (!baseUrl || !chatModel) {
    note.textContent = 'Enter the API base URL and the server’s exact model ID.';
    return;
  }
  button.disabled = true;
  note.textContent = 'Checking the local server…';
  try {
    const response = await apiFetch('/api/penny/provider/local/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl, chatModel, backend, transport: 'chat' }),
    });
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw new Error(result.error || 'Unable to save this connection.');
    note.textContent = 'Connection saved. The new address takes effect after the Penny runtime restarts.';
  } catch (error) {
    note.textContent = error?.message || 'Unable to reach the local server.';
  } finally {
    button.disabled = false;
  }
}

function setProviderBusy(busy = false) {
  if (els.connectOpenAiProvider) els.connectOpenAiProvider.disabled = busy;
  if (els.resetLocalProvider) els.resetLocalProvider.disabled = busy;
  if (els.providerUseLocal) els.providerUseLocal.disabled = busy;
  if (els.providerRefresh) els.providerRefresh.disabled = busy;
}

function renderProviderStatus(status = null) {
  if (!els.providerStatus && !els.providerSetupPanel) return;
  const activeProvider = String(status?.activeProvider || 'local');
  const pendingProvider = String(status?.pendingProvider || status?.pending?.provider || '');
  const isCloudActive = activeProvider === 'openai-cloud';
  const hasPending = !!pendingProvider;
  if (els.firstRunSetupPanel) {
    const localModelReady = summarizeShellModelConnection(state.backendStatus).ready === true;
    const hideFirstRun = isCloudActive || hasPending || localModelReady;
    els.firstRunSetupPanel.hidden = hideFirstRun;
    if (els.firstRunSetupSection) els.firstRunSetupSection.hidden = hideFirstRun;
  }
  if (els.providerSetupPanel) {
    els.providerSetupPanel.dataset.severity = hasPending ? 'needs-setup' : 'ready';
    els.providerSetupPanel.className = `setup-card setup-${hasPending ? 'needs-setup' : 'ready'}`;
  }
  if (els.providerStatus) {
    if (hasPending) {
      els.providerStatus.textContent = pendingProvider === 'local'
        ? 'Local model setup saved. Close and reopen PennyOS to switch back.'
        : 'OpenAI API setup saved. Close and reopen PennyOS to use it.';
    } else if (isCloudActive) {
      els.providerStatus.textContent = 'Using OpenAI API. Not private/local.';
    } else {
      els.providerStatus.textContent = 'Using local model path. Cloud is off.';
    }
  }
  if (isCloudActive || pendingProvider === 'openai-cloud') {
    setOpenAiCloudPanelVisible(true);
  }
  const cloudDefaults = status?.cloudDefaults || {};
  if (els.openAiChatModel && !els.openAiChatModel.value) {
    els.openAiChatModel.value = status?.chatModel || cloudDefaults.chat || '';
  }
  if (els.openAiToolModel && !els.openAiToolModel.value) {
    els.openAiToolModel.value = status?.toolModel || cloudDefaults.tool || status?.chatModel || cloudDefaults.chat || '';
  }
  if (els.openAiEmbedModel && !els.openAiEmbedModel.value) {
    els.openAiEmbedModel.value = status?.embedModel || cloudDefaults.embed || '';
  }
  const preview = status?.apiKeyPreview || status?.pending?.apiKeyPreview || '';
  if (hasPending) {
    setProviderSetupNote(status?.restartHint || 'Provider setup saved. Close and reopen PennyOS for this to take effect.', 'warn');
  } else if (isCloudActive) {
    setProviderSetupNote(`OpenAI API is active${preview ? ` with key ${preview}` : ''}. Prompts/context may leave this computer.`, 'warn');
  } else {
    setProviderSetupNote('Local-first mode is active. The OpenAI API remains off unless you save it here.', 'muted');
  }
}

async function refreshProviderStatus({ quiet = false } = {}) {
  if (!els.providerStatus && !els.providerSetupPanel) return null;
  try {
    const res = await apiFetch('/api/penny/provider/status');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Provider status failed: ${res.status}`);
    renderProviderStatus(data);
    return data;
  } catch (error) {
    if (!quiet) setProviderSetupNote(error?.message || 'Provider status failed.', 'warn');
    return null;
  }
}

function renderWebSettings(status = null) {
  if (!els.webSettingsPanel) return;
  const pending = status?.pending && typeof status.pending === 'object' ? status.pending : null;
  const enabled = pending ? pending.enabled === true : status?.enabled === true;
  const answerMode = String(pending?.answerMode || status?.answerMode || 'model') === 'direct' ? 'direct' : 'model';
  if (els.webSearchToggle) els.webSearchToggle.checked = enabled;
  if (els.webAnswerMode) {
    els.webAnswerMode.value = answerMode;
    els.webAnswerMode.disabled = !enabled;
  }
  els.webSettingsPanel.className = `setup-card setup-${enabled ? 'ready' : 'needs-setup'}`;
  if (!els.webSettingsNote) return;
  if (status?.restartRequired) {
    els.webSettingsNote.textContent = status.restartHint || 'Saved. Close and reopen PennyOS to apply web access changes.';
    els.webSettingsNote.dataset.tone = 'warn';
  } else if (!enabled) {
    els.webSettingsNote.textContent = 'Web access is off. Penny stays local unless you enable and save it here.';
    els.webSettingsNote.dataset.tone = 'muted';
  } else {
    els.webSettingsNote.textContent = answerMode === 'direct'
      ? 'Web access is on with fast deterministic result lists.'
      : 'She can use the web.';
    els.webSettingsNote.dataset.tone = 'muted';
  }
}

function renderSearchService(search = {}) {
  const input = document.getElementById('tavilyKey');
  if (!input) return;
  const on = search.service === 'tavily';
  input.value = '';
  input.placeholder = on ? 'Key saved' : 'tvly-...';
  document.getElementById('removeTavilyKey').hidden = !on;
  const count = Number.isFinite(search.used) ? ` ${search.used}${Number.isFinite(search.limit) ? ` of ${search.limit}` : ''} searches used this month.` : '';
  const note = document.getElementById('tavilyNote');
  note.textContent = !on ? '' : search.note ? `${search.note} Using DuckDuckGo meanwhile.` : `She searches with Tavily.${count}`;
  note.dataset.tone = search.note ? 'warn' : 'muted';
}

async function saveTavilyKeyFromControls(value) {
  const note = document.getElementById('tavilyNote');
  const buttons = [document.getElementById('saveTavilyKey'), document.getElementById('removeTavilyKey')];
  for (const button of buttons) button.disabled = true;
  note.dataset.tone = 'muted';
  note.textContent = value ? 'Asking Tavily...' : 'Removing the key...';
  try {
    const res = await apiFetch('/api/penny/web-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tavilyKey: value }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'The key could not be saved.');
    renderSearchService(data.search);
  } catch (error) {
    note.dataset.tone = 'warn';
    note.textContent = error?.message || 'The key could not be saved.';
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

async function refreshWebSettings({ quiet = false } = {}) {
  if (!els.webSettingsPanel) return null;
  try {
    const res = await apiFetch('/api/penny/web-settings');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Web settings failed: ${res.status}`);
    renderWebSettings(data);
    if (!document.getElementById('tavilyKey')?.value) renderSearchService(data.search);
    return data;
  } catch (error) {
    if (!quiet && els.webSettingsNote) {
      els.webSettingsNote.textContent = error?.message || 'Web settings could not be loaded.';
      els.webSettingsNote.dataset.tone = 'warn';
    }
    return null;
  }
}

async function saveWebSettingsFromControls() {
  if (!els.saveWebSettings) return;
  els.saveWebSettings.disabled = true;
  if (els.webSettingsNote) {
    els.webSettingsNote.textContent = 'Saving web settings...';
    els.webSettingsNote.dataset.tone = 'muted';
  }
  try {
    const res = await apiFetch('/api/penny/web-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: els.webSearchToggle?.checked === true,
        answerMode: els.webAnswerMode?.value || 'model',
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Web settings save failed: ${res.status}`);
    renderWebSettings(data);
  } catch (error) {
    if (els.webSettingsNote) {
      els.webSettingsNote.textContent = error?.message || 'Web settings could not be saved.';
      els.webSettingsNote.dataset.tone = 'warn';
    }
  } finally {
    els.saveWebSettings.disabled = false;
  }
}

async function connectOpenAiProviderFromControls() {
  if (!els.connectOpenAiProvider) return;
  const payload = {
    apiKey: els.openAiApiKey?.value || '',
    chatModel: els.openAiChatModel?.value || '',
    toolModel: els.openAiToolModel?.value || els.openAiChatModel?.value || '',
    embedModel: els.openAiEmbedModel?.value || '',
    acceptCloudDisclosure: els.openAiCloudDisclosure?.checked === true,
  };
  if (!String(payload.apiKey || '').trim()) {
    setProviderSetupNote('Paste an OpenAI Platform API key first.', 'warn');
    els.openAiApiKey?.focus();
    return;
  }
  if (!payload.acceptCloudDisclosure) {
    setProviderSetupNote('Check the cloud disclosure before saving OpenAI setup.', 'warn');
    return;
  }
  setProviderBusy(true);
  setProviderSetupNote('Checking OpenAI key and saving provider setup...', 'muted');
  try {
    const res = await apiFetch('/api/penny/provider/openai/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `OpenAI setup failed: ${res.status}`);
    if (els.openAiApiKey) els.openAiApiKey.value = '';
    renderProviderStatus(data);
  } catch (error) {
    setProviderSetupNote(error?.message || 'OpenAI setup failed.', 'warn');
  } finally {
    setProviderBusy(false);
  }
}

async function resetLocalProviderFromControls() {
  setProviderBusy(true);
  setProviderSetupNote('Saving local LM Studio defaults...', 'muted');
  try {
    const res = await apiFetch('/api/penny/provider/local/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Local reset failed: ${res.status}`);
    if (els.openAiApiKey) els.openAiApiKey.value = '';
    renderProviderStatus(data);
  } catch (error) {
    setProviderSetupNote(error?.message || 'Local reset failed.', 'warn');
  } finally {
    setProviderBusy(false);
  }
}

async function refreshRuntimeVoiceStatus() {
  showVoiceStatus(await runtimeVoice.refreshStatus());
}

function showVoiceStatus(status) {
  runtimeVoice.setEnabled(state.memory.voiceOn === true);
  voicePicker?.render(status);
  renderRailVoice();
}

function renderRailVoice() {
  if (!els.railVoice) return;
  els.railVoice.setAttribute('aria-pressed', String(state.memory.voiceOn === true && !els.voiceToggle?.disabled));
  els.railVoice.title = els.voiceToggle?.disabled ? 'Set up a voice' : (state.memory.voiceOn === true ? 'Stop reading replies aloud' : 'Read replies aloud');
}

async function loadAvailableModels(preloadedStatus = null) {
  if (!els.modelSelect) return;
  try {
    const data = preloadedStatus || await (async () => {
      const res = await apiFetch('/api/penny/lmstudio/status');
      if (!res.ok) return null;
      return res.json();
    })();
    if (!data) return;
    const lmData = data.lmStudio || data;
    const statusForUi = data.lmStudio ? data : { ...data, lmStudio: lmData };
    const viewModel = updateModelSetupUi(statusForUi);
    const models = Array.isArray(viewModel.chatModels) ? viewModel.chatModels : [];
    if (!models.length) {
      els.modelSelect.innerHTML = '<option value="">no models loaded</option>';
    } else {
      const selected = viewModel.selectedChatModel || models[0];
      fillModelSelectOptionsUi(els.modelSelect, models, selected);
    }
    if (els.toolModelSelect) {
      const toolModels = Array.isArray(viewModel.toolModels) ? viewModel.toolModels : [];
      if (!toolModels.length) {
        els.toolModelSelect.innerHTML = '<option value="">no models loaded</option>';
      } else {
        const selectedTool = viewModel.selectedToolModel || toolModels[0];
        fillModelSelectOptionsUi(els.toolModelSelect, toolModels, selectedTool);
      }
    }
    if (els.embedModelSelect) {
      const embedModels = Array.isArray(viewModel.embeddingModels) ? viewModel.embeddingModels : [];
      if (!embedModels.length) {
        els.embedModelSelect.innerHTML = '<option value="">basic memory search</option>';
      } else {
        fillModelSelectOptionsUi(els.embedModelSelect, embedModels, viewModel.selectedEmbedModel || embedModels[0]);
      }
    }
  } catch {}
}

async function saveModelSetupFromControls() {
  const chatModel = els.modelSelect?.value || '';
  const toolModel = els.toolModelSelect?.value || '';
  const embedModel = els.embedModelSelect?.value || '';
  const payload = {
    disableModelFallback: els.modelSetupFallback ? !els.modelSetupFallback.checked : false,
  };
  if (chatModel) payload.chatModel = chatModel;
  if (toolModel) payload.toolModel = toolModel;
  if (embedModel) payload.embedModel = embedModel;
  if (!payload.chatModel && !payload.toolModel && !Object.prototype.hasOwnProperty.call(payload, 'disableModelFallback')) return;
  try {
    const res = await apiFetch('/api/penny/lmstudio/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Model setup failed: ${res.status}`);
    if (data.resolvedChatModel && els.backendModel) els.backendModel.textContent = data.resolvedChatModel;
    if (data.resolvedToolModel && els.backendToolModel) els.backendToolModel.textContent = data.resolvedToolModel;
    if (els.backendLastLane) els.backendLastLane.textContent = 'pending';
    await loadBackendStatus();
  } catch (error) {
    console.warn(`[penny model setup] ${error?.message || error}`);
  }
}

els.modelSelect?.addEventListener('change', saveModelSetupFromControls);
els.toolModelSelect?.addEventListener('change', saveModelSetupFromControls);
els.embedModelSelect?.addEventListener('change', saveModelSetupFromControls);
els.modelSetupFallback?.addEventListener('change', saveModelSetupFromControls);
els.saveModelSetup?.addEventListener('click', saveModelSetupFromControls);
els.refreshModelSetup?.addEventListener('click', () => loadBackendStatus());
els.providerRefresh?.addEventListener('click', () => refreshProviderStatus());
document.getElementById('saveTavilyKey')?.addEventListener('click', () => {
  const input = document.getElementById('tavilyKey');
  if (!input.value.trim()) { input.focus(); return; }
  void saveTavilyKeyFromControls(input.value.trim());
});
document.getElementById('tavilyKey')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') document.getElementById('saveTavilyKey').click(); });
document.getElementById('removeTavilyKey')?.addEventListener('click', () => { void saveTavilyKeyFromControls(''); });
els.webSearchToggle?.addEventListener('change', () => {
  if (els.webAnswerMode) els.webAnswerMode.disabled = !els.webSearchToggle.checked;
});
els.saveWebSettings?.addEventListener('click', saveWebSettingsFromControls);
els.refreshIntegrations?.addEventListener('click', () => refreshIntegrations());
els.applyIntegrationPath?.addEventListener('click', applyIntegrationPathPlan);
els.copyIntegrationStatus?.addEventListener('click', () => copyIntegrationCommand('penny status'));
els.copyIntegrationMcp?.addEventListener('click', () => copyIntegrationCommand('penny mcp-config cursor'));
els.providerShowOpenAi?.addEventListener('click', () => {
  setOpenAiCloudPanelVisible(true);
  setProviderSetupNote('Paste an OpenAI Platform API key, confirm the warning, then save. Reopen PennyOS after it succeeds.', 'muted');
  els.openAiApiKey?.focus();
});
els.providerUseLocal?.addEventListener('click', () => {
  focusLocalModelSetup();
});
els.firstRunUseLocal?.addEventListener('click', () => {
  focusLocalModelSetup();
});
els.firstRunUseOpenAi?.addEventListener('click', () => {
  settingsNav?.show('cloud');
  setOpenAiCloudPanelVisible(true);
  setProviderSetupNote('Paste an OpenAI Platform API key, confirm the warning, then save. Reopen PennyOS after it succeeds.', 'muted');
  els.openAiCloudPanel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  els.openAiApiKey?.focus();
});
els.connectOpenAiProvider?.addEventListener('click', connectOpenAiProviderFromControls);
els.resetLocalProvider?.addEventListener('click', resetLocalProviderFromControls);
els.saveVoiceSetup?.addEventListener('click', async () => {
  try {
    await runtimeVoice.saveConfig();
    runtimeVoice.setEnabled(state.memory.voiceOn === true);
  } catch (error) {
    console.warn(`[penny voice] ${error?.message || error}`);
  }
});
els.refreshVoiceStatus?.addEventListener('click', refreshRuntimeVoiceStatus);
els.voiceTest?.addEventListener('click', () => runtimeVoice.testSpeak());
els.voiceStop?.addEventListener('click', () => runtimeVoice.stop());
els.voiceReplay?.addEventListener('click', () => runtimeVoice.replay());

async function consolidateMemory() {
  if (state.consolidating) return;
  state.consolidating = true; updateTheme();
  try {
    const res = await apiFetch('/api/penny/consolidate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: state.memory.sessionId, messages: serializeMessagesForApi(8), memories: buildChatMemoryPayload(state.memory) }) });
    if (!res.ok) throw new Error('Consolidation failed');
    const data = await res.json();
    applyMemory(data.memory); renderMemory(); saveState();
    await loadMemoryInspector({ quiet: true });
  } catch (error) {
    reportMemoryIssue('consolidation failed', error);
  } finally { state.consolidating = false; updateTheme(); }
}

function serializeMessagesForApi(limit = 200) {
  return state.messages
    .filter(msg => !msg.streaming)
    .slice(-limit)
    .map(msg => ({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: String(msg.content || ''),
    }));
}

function settleSteps(message) {
  for (const step of message.steps || []) if (step.state === 'running') step.state = 'failed';
}

// `request.text` is a message from the small window. What is half written here stays here.
async function sendMessage(request) {
  const fromMini = typeof request?.text === 'string';
  const userText = fromMini ? request.text : els.composer.value.trim();
  const pendingImages = fromMini ? [] : attachmentUi.getPendingImages();
  const pendingFile = fromMini ? null : attachmentUi.getPendingFile();
  if (!userText) {
    if (pendingImages.length || pendingFile) setComposerNotice('Add a short prompt so Penny knows what to do with the attachment.', 'warn');
    return;
  }
  const connection = summarizeShellModelConnection(state.backendStatus);
  if (!connection.ready && !connection.checking && !enginePanel?.canServe()) {
    await loadBackendStatus();
    if (!summarizeShellModelConnection(state.backendStatus).ready || (!fromMini && els.composer.value.trim() !== userText)) return;
  }
  runtimeVoice.stop();
  if (state.memory.voiceOn === true && runtimeVoice.isEnabled()) void runtimeVoice.primePlayback();
  const { requestId, signal, replacedRequestId } = chatRequestGuard.start();
  composerEngaged = false;
  pennyPerformance.start(requestId);
  if (els.composerNotice?.dataset.source === 'turn-stopped') setComposerNotice();
  if (replacedRequestId !== null) {
    removeTrailingStreamingAssistantDraft();
  }
  const imageData = pendingImages.map(image => image?.dataUrl).filter(Boolean);
  const fileData = pendingFile ? { ...pendingFile } : null;
  const msgObj = { id: createMessageId('user'), role: 'user', content: userText };
  if (imageData.length) msgObj.images = imageData;
  if (fileData) msgObj.file = { name: fileData.name, size: fileData.size, lineCount: fileData.lineCount, type: fileData.type };
  state.messages.push(msgObj);
  const assistantDraft = { id: createMessageId('assistant'), role: 'assistant', content: '', streaming: true, toolsUsed: [], mood: 'thinking' };
  liveStickers.clear();
  setWaiting(assistantDraft, { stage: 'accepted' });
  state.messages.push(assistantDraft);
  if (fromMini) request.accepted?.();
  else {
    els.composer.value = '';
    els.composer.dispatchEvent(new Event('input', { bubbles: true }));
    attachmentUi.clearPendingAttachments();
  }
  state.loading = true; state.presence = 'thinking'; renderMessages({ forceStickToLatest: true }); updateTheme(); saveState();
  let turnId = '';
  try {
    const body = { sessionId: state.memory.sessionId, messages: serializeMessagesForApi(), memories: buildChatMemoryPayload(state.memory), stream: true, thinking: thinkingPreference.level(), showThinking: thinkingPreference.shown(), capabilities: { shellApproval: true } };
    if (imageData.length) body.images = imageData;
    if (fileData) body.file = fileData;
    const sharedTurn = state.sharedSessionReady
      ? sharedSessionClient.prepareTurn({ sessionId: state.memory.sessionId, revision: state.sharedSessionRevision, body })
      : null;
    if (sharedTurn) phonePage?.started(state.memory.sessionId, sharedTurn.turnId);
    turnId = sharedTurn?.turnId || '';
    const res = await apiFetch(sharedTurn?.endpoint || '/api/penny/chat?stream=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(sharedTurn?.headers || {}) },
      body: JSON.stringify(sharedTurn?.body || body),
      signal,
    });
    if (!chatRequestGuard.isActive(requestId)) return;
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};
      if (!chatRequestGuard.isActive(requestId)) return;
      const publicFailure = readPublicProviderFailure(data);
      updateBrainModeUi(data.meta || {
        requestedMode: state.memory.brainMode,
        usedFallback: false,
        shadowError: publicFailure.message,
      });
      throw new Error(publicFailure.message);
    }
    let streamedText = '';
    let finalData = null;
    const streamReducer = createClientStreamReducer();
    await readPennyEventStream(res, {
      onEvent(event, data) {
        if (!chatRequestGuard.isActive(requestId)) return;
        const transition = streamReducer.apply(event, data);
        if (!transition.changed) return;
        if (event === 'stream.reset') {
          pennyPerformance.reset(requestId);
          runtimeVoice.followAgain(requestId);
          streamedText = '';
          const last = state.messages[state.messages.length - 1];
          if (last?.role === 'assistant' && last?.streaming) {
            last.content = '';
            delete last.toolStatus;
            // A restarted answer keeps the steps that led to it.
          }
          state.presence = 'thinking';
          updateStreamingAssistantBubble('');
          updateTheme();
          return;
        }
        if (event === 'job') {
          const last = state.messages[state.messages.length - 1];
          if (last?.streaming && data?.job) { last.job = data.job; renderMessages(); }
          return;
        }
        if (event === 'approval.shell') {
          approvalDock?.ask(data);
          return;
        }
        if (event === 'status') {
          const last = state.messages[state.messages.length - 1];
          if (data?.stage === 'narration' && data.label && last?.streaming) {
            (last.steps ||= []).push({ kind: 'note', text: String(data.label) });
            renderMessages();
          } else if (last?.streaming && !last.content) {
            setWaiting(last, data);
            updateWaitingLine(els.chat, last.waiting, liveStickerFor(last));
          }
          state.presence = data?.label || state.presence;
          updateTheme();
          return;
        }
        if (event === 'thinking.delta') {
          const last = state.messages[state.messages.length - 1];
          if (!last?.streaming) return;
          const thinking = (last.thinking ||= { text: '', startedAt: Date.now(), ms: 0 });
          thinking.text += String(data?.content || '');
          thinking.ms = Date.now() - thinking.startedAt;
          if (!updateThinkingText(els.chat, thinking.text)) renderMessages();
          return;
        }
        if (event === 'message.delta') {
          const firstWords = !streamedText;
          streamedText = transition.text;
          const last = state.messages[state.messages.length - 1];
          if (firstWords && last?.streaming && last.thinking) { last.content = stripDraftMood(streamedText); renderMessages(); }
          if (last?.role === 'assistant' && last?.streaming) last.content = stripDraftMood(streamedText);
          updateStreamingAssistantBubble(streamedText);
          if (state.memory.voiceOn === true) runtimeVoice.follow(requestId, stripDraftMood(streamedText));
          return;
        }
        if (event === 'tool') {
          pennyPerformance.tool(requestId, data);
          const last = state.messages[state.messages.length - 1];
          if (last?.role === 'assistant' && last?.streaming) {
            const steps = (last.steps ||= []);
            const key = data?.callId || `${data?.name}:${data?.label}`;
            const known = steps.findLast?.((step) => step.key === key && step.state === 'running');
            const text = data?.label || `using ${data?.name || 'a tool'}`;
            if (known) Object.assign(known, { text, state: data?.ok === false ? 'failed' : 'done' });
            else steps.push({ kind: 'tool', key, name: String(data?.name || ''), text, state: data?.state === 'running' ? 'running' : (data?.ok === false ? 'failed' : 'done') });
          }
          state.presence = data?.state === 'running' ? 'tooling' : state.presence;
          renderMessages();
          updateTheme();
          return;
        }
        if (event === 'done') {
          finalData = data;
          return;
        }
        if (event === 'cancelled') throw new DOMException('Turn cancelled', 'AbortError');
        if (event === 'error') {
          if (data?.session && sharedSessionClient.acceptServerSession(data.session)) {
            state.sharedSessionRevision = Number(data.session.revision);
            state.sharedSessionReady = true;
            renderSharedSessionControls();
          }
          throw new Error(readPublicProviderFailure(data, {
            fallbackMessage: 'Penny could not complete that streaming request.',
          }).message);
        }
      },
    });
    if (!chatRequestGuard.isActive(requestId)) return;
    if (!finalData) throw new Error('Stream ended without a final Penny payload.');
    pennyPerformance.complete(requestId, finalData.meta);
    const parsed = parseMood(finalData.text || streamedText || 'Something glitched.', finalData.meta?.mood || '');
    const last = state.messages[state.messages.length - 1];
    if (last?.role === 'assistant') {
      last.content = parsed.text;
      last.mood = parsed.mood;
      last.toolsUsed = Array.isArray(finalData.meta?.toolsUsed) ? finalData.meta.toolsUsed : [];
      delete last.toolStatus;
      delete last.waiting;
      delete last.streaming;
      settleSteps(last);
    } else {
      state.messages.push({ id: createMessageId('assistant'), role: 'assistant', content: parsed.text, mood: parsed.mood, toolsUsed: Array.isArray(finalData.meta?.toolsUsed) ? finalData.meta.toolsUsed : [] });
    }
    applyExpressionDecision({
      autoMood: parsed.mood,
      decisionSource: inferExpressionSource(finalData.text || streamedText || '', finalData.meta?.mood || ''),
      decisionReason: `Reply mood resolved to ${parsed.mood} from Penny's latest response.`,
    });
    desktopStage?.reply(userText);
    miniLink?.act(userText);
    void shellCall('shell_notify', { title: 'Penny', body: notificationText(parsed.text), sticker: toastSticker('reply', parsed.mood) });
    const shouldSpeakAfterReply = state.memory.voiceOn === true && runtimeVoice.isEnabled();
    state.presence = 'present';
    state.turns = finalData.meta?.turns || state.turns + 1;
    if (finalData.session && sharedSessionClient.acceptServerSession(finalData.session)) {
      state.sharedSessionRevision = Number(finalData.session.revision);
      state.sharedSessionReady = true;
      renderSharedSessionControls();
    }
    applyMemory(finalData.memory, { preserveVoiceOn: shouldSpeakAfterReply });
    if (finalData.meta?.responseLimit?.hit === true) {
      setComposerNotice('Penny ran out of room for that answer. Ask her to continue.', 'warn', 'response-limit');
    } else if (els.composerNotice?.dataset.source === 'response-limit') {
      setComposerNotice('', 'muted', 'response-limit');
    }
    if (shouldSpeakAfterReply) runtimeVoice.follow(requestId, parsed.text, { done: true });
    else maybeSpeak(parsed.text);
    updateBrainModeUi(finalData.meta || null);
    window.setTimeout(() => { loadMemoryInspector({ quiet: true }); }, 150);
  } catch (error) {
    if (!chatRequestGuard.isActive(requestId)) return;
    if (isAbortError(error)) {
      pennyPerformance.cancel();
      removeTrailingStreamingAssistantDraft();
      state.presence = state.messages.length ? 'present' : 'idle';
      return;
    }
    if (phonePage && turnId && await phonePage.catchUp({ sessionId: state.memory.sessionId, turnId, active: () => chatRequestGuard.isActive(requestId) })) {
      pennyPerformance.cancel();
      runtimeVoice.follow(requestId, null, { done: true });
      return;
    }
    if (!chatRequestGuard.isActive(requestId)) return;
    pennyPerformance.fail(requestId);
    runtimeVoice.follow(requestId, null, { done: true });
    const modelSummary = summarizeShellModelConnection(state.backendStatus);
    if (!modelSummary.ready && !modelSummary.checking) {
      setComposerNotice(modelSummary.noticeText, 'warn', 'model-connection');
    }
    const failure = !modelSummary.ready && !modelSummary.checking
      ? modelSummary.noticeText
      : (error?.message || 'The model connection ended before Penny could reply.');
    const last = state.messages[state.messages.length - 1];
    if (last?.role === 'assistant' && last.streaming) {
      last.content = failure;
      last.broke = true;
      settleSteps(last);
      delete last.toolStatus;
      delete last.streaming;
    } else {
      state.messages.push({ id: createMessageId('assistant'), role: 'assistant', content: failure, broke: true });
    }
    state.presence = 'error';
    void shellCall('shell_notify', { title: 'Penny could not finish', body: notificationText(failure), sticker: toastSticker('broke') });
  } finally {
    if (!chatRequestGuard.finish(requestId)) return;
    void shellCall('shell_busy', { label: '' });
    approvalDock?.clear();
    state.loading = false; renderMessages(); renderMemory(); updateTheme(); saveState(); if (!fromMini) els.composer.focus();
    loadBackendStatus();
  }
}

ensureMemoryInspectorUi();
for (const tab of els.tabs) tab.addEventListener('click', () => switchPanel(tab.dataset.panel));
window.addEventListener('resize', queueStaticCyberDecorBoundsSync);
els.send.addEventListener('click', sendMessage);
document.getElementById('stopTurn')?.addEventListener('click', () => {
  if (!cancelActiveChatRequest({ removeStreamingDraft: true })) return;
  state.presence = 'idle';
  setComposerNotice('Turn stopped.', 'muted', 'turn-stopped');
  renderMessages();
  updateTheme();
  saveState();
  els.composer.focus();
});
document.getElementById('openConnectionSettings')?.addEventListener('click', () => {
  switchPanel('settings');
  focusLocalModelSetup();
  const server = document.getElementById('localEndpointSettings');
  if (server && state.backendStatus?.lmStudio?.reachable !== true) server.open = true;
});
document.getElementById('saveLocalEndpoint')?.addEventListener('click', saveLocalEndpoint);

async function attachImageFiles(files) {
  const selected = Array.from(files || []).filter(Boolean);
  if (!selected.length) return;
  try {
    const pending = attachmentUi.getPendingImages();
    const prepared = await prepareImageAttachments(selected, {
      existingCount: pending.length,
      existingBytes: pending.reduce((total, image) => total + Number(image?.bytes || 0), 0),
    });
    attachmentUi.attachImages(prepared, { append: true });
  } catch (error) {
    setComposerNotice(error?.message || 'Image prep failed. Try a smaller batch.', 'error');
  }
}

async function attachTextFile(file) {
  if (!file) return;
  try {
    attachmentUi.attachFile(await prepareFileAttachment(file));
  } catch (error) {
    attachmentUi.clearPendingFile({ keepNotice: true });
    setComposerNotice(error?.message || 'File prep failed. Try a smaller text/code file.', 'error');
  }
}

async function attachTextFolder(files) {
  const selected = Array.from(files || []).filter(Boolean);
  if (!selected.length) return;
  try {
    attachmentUi.attachFile(await prepareFolderAttachment(selected));
  } catch (error) {
    attachmentUi.clearPendingFile({ keepNotice: true });
    setComposerNotice(error?.message || 'Folder prep failed. Pick a few smaller text/code files.', 'error');
  }
}

async function handleComposerDrop(files) {
  const selected = Array.from(files || []).filter(Boolean);
  const images = selected.filter(file => String(file?.type || '').startsWith('image/'));
  const textFiles = selected.filter(file => !String(file?.type || '').startsWith('image/'));
  if (!images.length && !textFiles.length) {
    setComposerNotice('Drop images or text/code files here. Pasted paths are not uploads.', 'warn');
    return;
  }
  if (images.length) await attachImageFiles(images);
  if (textFiles.length === 1) await attachTextFile(textFiles[0]);
  if (textFiles.length > 1) await attachTextFolder(textFiles);
}

if (els.imageBtn) els.imageBtn.addEventListener('click', () => els.imageInput?.click());
if (els.imageInput) els.imageInput.addEventListener('change', async () => {
  await attachImageFiles(els.imageInput.files);
  els.imageInput.value = '';
});
if (els.imagePreviewRemove) els.imagePreviewRemove.addEventListener('click', () => attachmentUi.clearPendingImages());
if (els.fileBtn) els.fileBtn.addEventListener('click', () => els.fileInput?.click());
if (els.fileInput) els.fileInput.addEventListener('change', async () => {
  await attachTextFile(els.fileInput.files?.[0]);
  els.fileInput.value = '';
});
if (els.folderBtn) els.folderBtn.addEventListener('click', () => els.folderInput?.click());
if (els.folderInput) els.folderInput.addEventListener('change', async () => {
  await attachTextFolder(els.folderInput.files);
  els.folderInput.value = '';
});
if (els.filePreviewRemove) els.filePreviewRemove.addEventListener('click', () => attachmentUi.clearPendingFile());
if (els.composerDropZone) {
  let dragDepth = 0;
  const dragContainsFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  els.composerDropZone.addEventListener('dragenter', (event) => {
    if (!dragContainsFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    els.composerDropZone.classList.add('is-dragging-files');
  });
  els.composerDropZone.addEventListener('dragover', (event) => {
    if (!dragContainsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  els.composerDropZone.addEventListener('dragleave', (event) => {
    if (!dragContainsFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.composerDropZone.classList.remove('is-dragging-files');
  });
  els.composerDropZone.addEventListener('drop', async (event) => {
    if (!dragContainsFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    els.composerDropZone.classList.remove('is-dragging-files');
    await handleComposerDrop(event.dataTransfer?.files);
  });
}
els.composer.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } });
function engageComposer(event) {
  if (!event.isTrusted || composerEngaged) return;
  composerEngaged = true;
  runtimeVoice.stop();
  pennyPerformance.attention();
}
els.composer.addEventListener('pointerdown', engageComposer);
els.composer.addEventListener('input', engageComposer);
els.composer.addEventListener('focus', () => {
  els.shell?.classList.add('is-composing');
  document.querySelector('.core')?.classList.add('is-composing');
});
els.composer.addEventListener('blur', () => {
  composerEngaged = false;
  els.shell?.classList.remove('is-composing');
  document.querySelector('.core')?.classList.remove('is-composing');
});
els.nameInput.addEventListener('change', async () => { state.memory.userName = els.nameInput.value.trim(); saveState(); renderMemory(); await patchMemory({ userName: state.memory.userName }); });
els.voiceToggle.addEventListener('change', async () => {
  state.memory.voiceOn = runtimeVoice.setEnabled(els.voiceToggle.checked);
  if (state.memory.voiceOn === true) void runtimeVoice.primePlayback();
  saveState();
  renderMemory();
  await syncMemoryToDisk();
});
els.avatarMotionMode?.addEventListener('change', () => {
  setAvatarMotionMode(els.avatarMotionMode.value);
});
els.expressionOverrideSelect?.addEventListener('change', () => {
  state.expressionOverrideMood = normalizeMoodTag(els.expressionOverrideSelect.value) || '';
  const autoMood = normalizeMoodTag(state.lastAutoMood) || 'calm';
  applyExpressionDecision({
    autoMood,
    decisionSource: state.expressionOverrideMood ? 'manual-override' : 'manual-clear',
    decisionReason: state.expressionOverrideMood
      ? `Manual override changed to ${state.expressionOverrideMood}.`
      : 'Manual override cleared; Penny returned to the last auto mood.',
  });
  updateTheme();
  saveState();
});
els.brainModeShadow?.addEventListener('change', async () => {
  if (!els.brainModeShadow.checked) return;
  state.memory.brainMode = 'shadow';
  saveState();
  renderMemory();
  await syncMemoryToDisk();
});
els.brainModeLocal?.addEventListener('change', async () => {
  if (!els.brainModeLocal.checked) return;
  state.memory.brainMode = 'local';
  saveState();
  renderMemory();
  await syncMemoryToDisk();
});
els.saveApiToken?.addEventListener('click', () => {
  setApiAccessToken(els.apiTokenInput?.value || '');
  renderApiTokenControls();
  loadBackendStatus();
});
els.clearApiToken?.addEventListener('click', () => {
  setApiAccessToken('');
  renderApiTokenControls();
  loadBackendStatus();
});
els.refreshMemory.addEventListener('click', loadDurableMemory);
els.clearAllMemories?.addEventListener('click', async () => { await patchMemory({ memories: [], factsRevision: state.memory.factsRevision }); });
els.memoryInspectorToolbar?.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  try {
    if (button.id === 'refreshMemoryInspector') {
      await loadMemoryInspector();
      return;
    }
    if (button.id === 'purgeSessionArchive') {
      await purgeMemoryScopes({ clearSessionArchive: true });
      return;
    }
    if (button.id === 'purgeGlobalArchive') {
      await purgeMemoryScopes({ clearGlobalArchive: true });
      return;
    }
    if (button.id === 'purgeEmbeddings') {
      await purgeMemoryScopes({ clearEmbeddings: true });
    }
  } catch (error) {
    reportMemoryIssue('inspector purge failed', error);
  }
});
els.memoryInspectorPanel?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-review-action]');
  if (!button) return;
  try {
    await reviewMemoryPromotion(button.dataset.reviewId, button.dataset.reviewAction);
  } catch (error) {
    reportMemoryIssue('memory review failed', error);
  }
});
els.memoryList?.addEventListener('click', async (event) => {
  const exportButton = event.target.closest('#exportRememberedFacts');
  if (exportButton) {
    try {
      await exportRememberedFacts();
    } catch (error) {
      reportMemoryIssue('memory export failed', error);
    }
    return;
  }
  const reviewButton = event.target.closest('button[data-review-action]');
  if (reviewButton) {
    try {
      await reviewMemoryPromotion(reviewButton.dataset.reviewId, reviewButton.dataset.reviewAction);
    } catch (error) {
      reportMemoryIssue('memory review failed', error);
    }
    return;
  }
  const button = event.target.closest('.memory-remove'); if (!button || button.dataset.kind !== 'memory') return;
  const index = Number(button.dataset.index); const memories = [...(state.memory.memories || [])]; memories.splice(index, 1); await patchMemory({ memories, factsRevision: state.memory.factsRevision });
});
els.workspaceWritesPanel?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-workspace-write-action]');
  if (!button) return;
  try {
    await reviewWorkspaceWrite(button.dataset.workspaceWriteId, button.dataset.workspaceWriteAction);
  } catch (error) {
    reportMemoryIssue('workspace edit review failed', error);
  }
});
els.exportTranscript?.addEventListener('click', async () => {
  try {
    await exportVisibleTranscript();
  } catch (error) {
    setComposerNotice(error?.message || 'Visible chat export failed.', 'warn', 'shared-session');
  }
});
els.deleteTranscript?.addEventListener('click', async () => {
  const confirmed = window.confirm('Delete only this visible transcript? Remembered facts and archive data will stay untouched.');
  if (!confirmed) return;
  try {
    await deleteVisibleTranscriptOnly();
  } catch (error) {
    setComposerNotice(error?.message || 'Visible transcript deletion failed.', 'warn', 'shared-session');
  }
});
els.restoreBrowserSnapshot?.addEventListener('click', () => {
  const confirmed = window.confirm('Restore the pre-migration browser chat and turn shared history off for this browser?');
  if (!confirmed) return;
  if (sharedSessionClient.restoreLegacyBackup({ sourceKey: STORAGE_KEY })) window.location.reload();
});
els.newChat?.addEventListener('click', async () => {
  cancelActiveChatRequest();
  switchPanel('chat');
  const folder = folderControl?.get()?.cwd || '';
  const freshSessionId = createSessionId();
  state.memory = { ...state.memory, sessionId: freshSessionId };
  state.messages = [];
  state.turns = 0;
  applyExpressionDecision({
    autoMood: 'calm',
    decisionSource: 'session-reset',
    decisionReason: 'New chat reset the auto mood to calm.',
  });
  state.presence = 'idle';
  renderMessages();
  renderMemory();
  updateTheme();
  saveState();
  if (sharedSessionClient.isEnabled()) {
    try {
      const session = await sharedSessionClient.createSession({ sessionId: freshSessionId, title: 'New chat', cwd: folder });
      state.sharedSessionRevision = Number(session?.revision);
      state.sharedSessionReady = !!session;
      folderControl?.set(session?.authority);
      renderSharedSessionControls();
    } catch (error) {
      state.sharedSessionReady = false;
      renderSharedSessionControls();
      setComposerNotice(error?.message || 'The new shared chat could not be created.', 'warn', 'shared-session');
    }
  }
  await syncMemoryToDisk();
  els.composer.focus();
});
els.clearMemory?.addEventListener('click', async () => {
  cancelActiveChatRequest();
  localStorage.removeItem(STORAGE_KEY);
  const freshSessionId = createSessionId();
  state.memory = { ...structuredClone(DEFAULT_MEMORY), sessionId: freshSessionId };
  state.messages = [];
  state.turns = 0;
  state.expressionOverrideMood = '';
  applyExpressionDecision({
    autoMood: 'calm',
    decisionSource: 'session-reset',
    decisionReason: 'Resetting the local shell reset the expression shell to calm.',
  });
  state.presence = 'idle';
  renderMessages(); renderMemory(); updateTheme(); saveState();
  if (sharedSessionClient.isEnabled()) {
    try {
      const session = await sharedSessionClient.createSession({ sessionId: freshSessionId, title: 'New chat' });
      state.sharedSessionRevision = Number(session?.revision);
      state.sharedSessionReady = !!session;
      folderControl?.set(session?.authority);
      renderSharedSessionControls();
    } catch (error) {
      state.sharedSessionReady = false;
      renderSharedSessionControls();
      setComposerNotice(error?.message || 'The new shared chat could not be created.', 'warn', 'shared-session');
    }
  }
  await syncMemoryToDisk();
});

loadState();

const chatHistory = createChatHistory({
  apiFetch,
  activeId: () => state.memory.sessionId,
  onOpen: openSavedChat,
  onDeleted: (id) => { if (id === state.memory.sessionId) els.newChat?.click(); },
  onError: (error) => setComposerNotice(error?.message || 'Chat history could not be loaded.', 'warn', 'shared-session'),
});
const folderControl = createFolderControl({
  apiFetch,
  getSession: () => (state.sharedSessionReady ? { id: state.memory.sessionId, revision: state.sharedSessionRevision } : null),
  setRevision(session) {
    if (sharedSessionClient.acceptServerSession(session)) state.sharedSessionRevision = Number(session.revision);
  },
  recentFolders: () => chatHistory?.folders() || [],
});
const approvalDock = createApprovalDock({
  apiFetch,
  sticking: () => stickerPreference.on(),
  sessionId: () => state.memory.sessionId,
  onAsk: (request) => {
    miniLink?.publish();
    if (!request) return;
    switchPanel('chat'); state.presence = 'waiting for you'; updateTheme();
    void shellCall('shell_notify', { title: 'Penny needs your OK', body: `To run: ${request.command || 'a command'}`, sticker: toastSticker('ask') });
  },
});
const appsPanel = createAppsPanel({ apiFetch });
const browserPanel = createBrowserPanel({ apiFetch });
const enginePanel = createEnginePanel({ apiFetch, onModelChanged: () => { void loadBackendStatus(); thinkingControl?.render(); } });
const thinkingControl = createThinkingControl({
  preference: thinkingPreference,
  modelThinks: () => enginePanel?.summary()?.thinks ?? null,
  levelUses: () => enginePanel?.summary()?.thinkingUses ?? null,
  onChange: () => renderMessages(),
});
const stickerBox = document.getElementById('stickersOn');
if (stickerBox) {
  stickerBox.checked = stickerPreference.on();
  stickerBox.addEventListener('change', () => { stickerPreference.set(stickerBox.checked); renderMessages(); });
}
createPeek({ host: document.getElementById('composerDropZone'), allowed: () => stickerPreference.on() && !state.loading && state.messages.length > 0
  && state.panel === 'chat' && !document.hidden && els.shell?.dataset.pennyStage !== 'open' });
const phonePanel = createPhonePanel({ apiFetch });
const phonePage = createPhonePage({ apiFetch, approvalDock, reload: () => initializeSharedSessions() });
const settingsNav = createSettingsNav({
  onSection: (key) => {
    enginePanel?.setVisible(state.panel === 'settings' && key === 'models');
    appsPanel?.setVisible(state.panel === 'settings' && key === 'apps');
    browserPanel?.setVisible(state.panel === 'settings' && key === 'web');
    if (key === 'phone') void phonePanel?.refresh();
  },
});
const voicePicker = createVoicePicker({
  apiFetch,
  onStatus: (status) => showVoiceStatus(runtimeVoice.setStatus(status)),
  preview: (voice) => runtimeVoice.testSpeak(`Hey. ${voice.label} here. This is what I would sound like.`),
});

async function openSavedChat(id) {
  if (id === state.memory.sessionId) { switchPanel('chat'); return; }
  cancelActiveChatRequest();
  state.memory = { ...state.memory, sessionId: id };
  state.messages = [];
  switchPanel('chat');
  await initializeSharedSessions();
  renderMessages({ forceStickToLatest: true });
}

const hearingSettings = createHearingSettings({ apiFetch, onReady: () => setComposerNotice('Penny can hear you now. Press the microphone and talk.', 'muted', 'hearing') });
const micButton = document.getElementById('micBtn');
function writeDown(text) {
  els.composer.value = [els.composer.value.trimEnd(), text].filter(Boolean).join(' ');
  els.composer.dispatchEvent(new Event('input', { bubbles: true }));
  els.composer.focus();
}
const hearing = createHearing({
  apiFetch,
  isSpeaking: () => els.shell?.dataset.pennySpeaking === '1',
  isVoiceOn: () => state.memory.voiceOn === true,
  onMaybe: (on) => runtimeVoice.lower(on),
  onStart() { runtimeVoice.stop(); pennyPerformance.attention(); if (els.composerNotice?.dataset.source === 'hearing') setComposerNotice(); },
  onSaid(text, { send }) {
    if (send) {
      let taken = false;
      void sendMessage({ text, accepted: () => { taken = true; } }).finally(() => { if (!taken) writeDown(text); });
      return;
    }
    writeDown(text);
  },
  notify: (text, tone = 'muted') => setComposerNotice(text, tone, 'hearing'),
  onMissing() { void hearingSettings.refresh(); switchPanel('settings', { section: 'voice' }); document.getElementById('hearingPanel')?.scrollIntoView({ block: 'center' }); },
  onState(now) { paintMicButton(micButton, now); if (now.state !== miniHearing) { miniHearing = now.state; miniLink?.publish(); } },
});
micButton?.addEventListener('click', () => hearing.press());

// What she brings up by herself: a bubble, a Windows notification, and her voice if it is on.
shelf = createShelf({
  apiFetch,
  changes: fileChanges,
  onRoom: (room) => desktopStage?.keepsakes(room),
  openChat: openSavedChat,
  onError: (error) => setComposerNotice(error?.message || 'That did not work.', 'warn', 'shelf'),
  onNudges: () => miniLink?.publish(),
  onNew(nudge) {
    void shellCall('shell_notify', { title: nudgeHeading(nudge), body: notificationText(nudge.say), sticker: toastSticker(nudge.kind) });
    pennyPerformance.attention();
    const quiet = !state.loading && ['off', 'listening'].includes(miniHearing) && els.shell?.dataset.pennySpeaking !== '1';
    if (quiet && state.memory.voiceOn === true && runtimeVoice.isEnabled()) void runtimeVoice.speak(nudge.say);
  },
});

miniLink = createMiniLink({
  snapshot() {
    const connection = summarizeShellModelConnection(state.backendStatus);
    const request = approvalDock?.pending();
    return {
      messages: state.messages.slice(-MINI_KEEPS).map((message) => miniMessage(message, stripDraftMood)),
      loading: state.loading, mood: els.shell?.dataset.mood || state.mood || 'calm',
      reaction: els.shell?.dataset.pennyReaction || 'idle', speaking: els.shell?.dataset.pennySpeaking === '1', work: els.shell?.dataset.pennyWork || '',
      motion: avatarMotionMode,
      ready: connection.ready || connection.checking || enginePanel?.canServe() === true,
      nudge: (([first]) => (first ? { id: first.id, heading: nudgeHeading(first), say: first.say, answers: NUDGE_ANSWERS[first.kind] || NUDGE_ANSWERS.missed } : null))(shelf?.nudges() || []),
      hearing: miniHearing, voiceOn: state.memory.voiceOn === true, voiceReady: els.voiceToggle?.disabled === false,
      approval: request ? { id: request.id, app: request.kind === 'app', title: request.title || '', command: String(request.command || ''), detail: [request.reason, request.cwd ? `In ${request.cwd}` : ''].filter(Boolean).join('. ') } : null,
    };
  },
  actions: {
    async send(text, accepted) {
      if (state.loading) return 'She is still answering.';
      let taken = false;
      await sendMessage({ text, accepted: () => { taken = true; accepted(); } });
      return taken ? '' : 'Pick a model in PennyOS first.';
    },
    stop: () => document.getElementById('stopTurn')?.click(),
    fresh: () => els.newChat?.click(),
    voice(on) { if (els.voiceToggle && !els.voiceToggle.disabled && els.voiceToggle.checked !== on) els.railVoice?.click(); miniLink.publish(); },
    nudge: (id, choice) => shelf?.answer(id, choice),
    listen() { void hearing.press(); },
    typing() { runtimeVoice.stop(); pennyPerformance.attention(); },
    answer: (id, decision) => approvalDock?.answer(id, decision),
    hello() {
      const playback = runtimeVoice.getLayeredMotionPlaybackBridge?.();
      if (playback?.start?.audio) miniLink.voice(playback.start);
      if (playback?.timelineReady) miniLink.voice(playback.timelineReady);
    },
  },
});
if (els.shell) new MutationObserver(() => miniLink.publish()).observe(els.shell, { attributes: true, attributeFilter: ['data-penny-reaction', 'data-penny-speaking', 'data-penny-work', 'data-mood'] });
createShellSettings();

document.getElementById('modelChip')?.addEventListener('click', () => switchPanel('settings', { section: 'models' }));
els.railVoice?.addEventListener('click', () => {
  if (els.voiceToggle?.disabled) { switchPanel('settings', { section: 'voice' }); return; }
  els.voiceToggle.click();
  renderRailVoice();
});

// Opened on the phone while she is still at it: her answer comes when it is ready.
async function waitForRunningAnswer() {
  const sessionId = state.memory.sessionId;
  const turnId = !state.loading && await phonePage.running(sessionId);
  if (!turnId || state.loading) return;
  const { requestId } = chatRequestGuard.start();
  const active = () => chatRequestGuard.isActive(requestId);
  const draft = { id: createMessageId('assistant'), role: 'assistant', content: '', streaming: true, toolsUsed: [], mood: 'thinking' };
  setWaiting(draft, { stage: 'accepted' });
  state.messages.push(draft);
  state.loading = true; state.presence = 'thinking'; renderMessages({ forceStickToLatest: true }); updateTheme();
  phonePage.started(sessionId, turnId);
  const there = await phonePage.catchUp({ sessionId, turnId, active });
  if (!chatRequestGuard.finish(requestId)) return;
  if (!there) await initializeSharedSessions();
  approvalDock?.clear();
  state.loading = false; state.presence = 'present'; renderMessages(); updateTheme(); saveState();
}
// The same chat may have gone on somewhere else: on the phone, here, or in the terminal.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || state.loading || !state.sharedSessionReady) return;
  const id = state.memory.sessionId;
  const newer = await sharedSessionClient.revisionOf(id).catch(() => null);
  if (newer === null || state.loading || state.memory.sessionId !== id || newer === state.sharedSessionRevision) return;
  await initializeSharedSessions();
  if (phonePage) void waitForRunningAnswer();
});
void initializeSharedSessions().then(() => { if (phonePage) return waitForRunningAnswer(); return null; });
void chatHistory?.refresh();
applyDebugSpriteOverrides();
renderMessages();
renderMemory();
renderAvatarMotionSettings();
updateTheme();
updateBrainModeUi();
renderApiTokenControls();
loadDurableMemory();
loadWorkspaceWrites({ quiet: true });
loadBackendStatus();
void apiFetch('/api/penny/runtime/manifest').then(async (response) => {
  if (!response.ok || (await response.json()).runtime?.managed !== true) return;
  // An open desktop view still owns the runtime between turns.
  window.setInterval(() => {
    void apiFetch('/api/penny/runtime/manifest').catch(() => {});
  }, 60_000);
}).catch(() => {});
refreshRuntimeVoiceStatus();
refreshIntegrations({ quiet: true });
async function initializeExpressionPack() {
  try {
    await loadExpressionPackManifest();
    await loadLayeredMotionPackIfEnabled();
    await loadAllMoodCompositionPackIfEnabled();
    await loadAllMoodIdlePackIfEnabled();
    await loadAllMoodMouthVocabularyPackIfEnabled();
    await loadAudioAlignedVisemePackIfEnabled();
    await loadPersonalityMotionPackIfEnabled();
    _lastSpriteKey = '';
    _lastRenderedMood = '';
    _lastPresentationProfile = null;
    for (const container of [els.coreFace, els.mobileCoreFace].filter(Boolean)) {
      destroyLayeredMotionControllers([container]);
      container.replaceChildren();
    }
    if (!state.loading) renderMessages();
    updateTheme();
    const faceReady = await waitForExpressionImages(
      [els.coreFace, els.mobileCoreFace].filter(Boolean),
      { timeoutMs: 250 },
    );
    const expressionStatus = expressionPackRuntime.status;
    const registeredReady = expressionStatus.manifestLoaded
      && activeExpressionPack.id === 'penny-2d25d-eight-mood-v1.4'
      && expressionStatus.calmReady
      && faceReady;
    document.documentElement.dataset.expressionReady = registeredReady
      ? 'registered'
      : (faceReady ? 'legacy-fallback' : 'degraded');
  } catch {
    document.documentElement.dataset.expressionReady = 'degraded';
  } finally {
    document.documentElement.classList.remove('expression-loading');
  }
}

initializeExpressionPack();

const pennyDebug = (mood, turns) => {
  if (mood && MOODS[mood] && state.mood !== mood) runtimeVoice.stop();
  if (mood && MOODS[mood]) state.mood = mood;
  if (turns !== undefined) state.turns = Number(turns) || 0;
  _lastSpriteKey = '';
  _lastRenderedMood = '';
  _lastPresentationProfile = null;
  if (!state.loading) renderMessages();
  updateTheme();
};
pennyDebug.setAvatarMotionMode = (mode) => setAvatarMotionMode(mode);
pennyDebug.playVoiceFixture = async (value = 'Deterministic local browser voice fixture.') => {
  runtimeVoice.setStatus({ ready: true, reachable: true, config: { voice: 'qa_fixture' } });
  return runtimeVoice.testSpeak(value);
};
pennyDebug.stopVoiceFixture = () => runtimeVoice.stop();
pennyDebug.replayVoiceFixture = () => runtimeVoice.replay();
pennyDebug.triggerVoiceFixtureError = () => runtimeVoice.debugTriggerActiveAudioError();
Object.defineProperties(pennyDebug, {
  expressionStatus: {
    enumerable: true,
    get: () => expressionPackRuntime.status,
  },
  expressionPack: {
    enumerable: true,
    get: () => activeExpressionPack.id || 'default',
  },
  expressionTransitionGeneration: {
    enumerable: true,
    get: () => _spriteTransitionGeneration,
  },
  avatarMotionMode: {
    enumerable: true,
    get: () => avatarMotionMode,
  },
  voicePlaybackDiagnostics: {
    enumerable: true,
    get: () => runtimeVoice.getPlaybackDiagnostics(),
  },
});
window.__pennyDebug = pennyDebug;
