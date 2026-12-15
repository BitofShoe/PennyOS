const {
  extractLmStudioResponseLimitTelemetry,
  normalizeLmStudioResponseLimitTelemetry,
  recordLmStudioResponseLimitTelemetry,
} = require('./penny-lmstudio-response-limit');
const {
  createProviderError,
  isContextLimitResponse,
  isProviderError,
  toProviderError,
} = require('./penny-provider-errors');
const {
  createBoundedTextAccumulator,
  createStreamEventForwarder,
} = require('./penny-stream-state');
const {
  recordReasoningObservation,
  recordReasoningRequest,
} = require('./penny-reasoning-contract');

function finiteNumberOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function buildLmStudioChatSamplingWatch({
  temperature = 1.0,
  topP = 0.95,
  topK = 64,
} = {}) {
  return {
    temperature: finiteNumberOrNull(temperature),
    topP: finiteNumberOrNull(topP),
    topK: finiteNumberOrNull(topK),
  };
}

function normalizeLmStudioTransportForWatch(value = '') {
  const transport = String(value || '').trim().toLowerCase();
  if (transport === 'stateful-chat') return 'stateful-chat';
  if (transport === 'chat-completions') return 'chat-completions';
  if (transport === 'responses') return 'responses';
  if (/^(stateful|native|native-chat)$/i.test(transport)) return 'stateful-chat';
  if (/^(chat|chat-completion)$/i.test(transport)) return 'chat-completions';
  return 'unknown';
}

function isOpenAiCloudBase(value = '') {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

function createLmStudioTransportApi({
  withLmStudioLaneModel,
  getLmStudioConnectionStatus,
  pickLmStudioNativeModelId,
  shouldPreferLmStudioChatCompletions,
  postJsonLongRunning,
  postJsonSse,
  buildLmStudioPrompt,
  buildLmStudioMessages,
  buildLmStudioStatefulInput,
  buildLmStudioLeanSystemPrompt,
  hashText,
  normalizeLmStudioThread,
  clearLmStudioThread,
  bindAbortSignal,
  collectLmStudioResponsesStrings,
  collectLmStudioStatefulChatStrings,
  extractPennyFromPlanningBlob,
  extractPennyFromReasoning,
  coercePennyVisibleReply,
  classifyVisibleReplyDecision,
  textFromChatMessage,
  textValueFromField,
  collectTextParts,
  looksOnlyLikeCoT,
  isMissingLmStudioThreadError,
  lmStudioStageLabel,
  LOCAL_LLM_TRANSPORT,
  ALLOW_RAW_REASONING_FALLBACK,
  RESPONSES_THEN_CHAT_FALLBACK,
  LOCAL_LLM_BACKEND = 'lm_studio',
  LMSTUDIO_BASE,
  LMSTUDIO_NATIVE_BASE,
  LMSTUDIO_API_KEY,
  LMSTUDIO_TIMEOUT_MS,
  LMSTUDIO_MAX_OUTPUT_TOKENS,
  LMSTUDIO_CHAT_TEMPERATURE = 1.0,
  LMSTUDIO_CHAT_TOP_P = 0.95,
  LMSTUDIO_CHAT_TOP_K = 64,
  LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
  reportLmStudioReasoning,
} = {}) {
  if (typeof withLmStudioLaneModel !== 'function') throw new TypeError('createLmStudioTransportApi requires withLmStudioLaneModel');
  if (typeof getLmStudioConnectionStatus !== 'function') throw new TypeError('createLmStudioTransportApi requires getLmStudioConnectionStatus');
  if (typeof pickLmStudioNativeModelId !== 'function') throw new TypeError('createLmStudioTransportApi requires pickLmStudioNativeModelId');
  if (typeof shouldPreferLmStudioChatCompletions !== 'function') throw new TypeError('createLmStudioTransportApi requires shouldPreferLmStudioChatCompletions');
  if (typeof postJsonLongRunning !== 'function') throw new TypeError('createLmStudioTransportApi requires postJsonLongRunning');
  if (typeof postJsonSse !== 'function') throw new TypeError('createLmStudioTransportApi requires postJsonSse');
  if (typeof buildLmStudioPrompt !== 'function') throw new TypeError('createLmStudioTransportApi requires buildLmStudioPrompt');
  if (typeof buildLmStudioMessages !== 'function') throw new TypeError('createLmStudioTransportApi requires buildLmStudioMessages');
  if (typeof buildLmStudioStatefulInput !== 'function') throw new TypeError('createLmStudioTransportApi requires buildLmStudioStatefulInput');
  if (typeof buildLmStudioLeanSystemPrompt !== 'function') throw new TypeError('createLmStudioTransportApi requires buildLmStudioLeanSystemPrompt');
  if (typeof hashText !== 'function') throw new TypeError('createLmStudioTransportApi requires hashText');
  if (typeof normalizeLmStudioThread !== 'function') throw new TypeError('createLmStudioTransportApi requires normalizeLmStudioThread');
  if (typeof clearLmStudioThread !== 'function') throw new TypeError('createLmStudioTransportApi requires clearLmStudioThread');
  if (typeof bindAbortSignal !== 'function') throw new TypeError('createLmStudioTransportApi requires bindAbortSignal');
  if (typeof collectLmStudioResponsesStrings !== 'function') throw new TypeError('createLmStudioTransportApi requires collectLmStudioResponsesStrings');
  if (typeof collectLmStudioStatefulChatStrings !== 'function') throw new TypeError('createLmStudioTransportApi requires collectLmStudioStatefulChatStrings');
  if (typeof extractPennyFromPlanningBlob !== 'function') throw new TypeError('createLmStudioTransportApi requires extractPennyFromPlanningBlob');
  if (typeof extractPennyFromReasoning !== 'function') throw new TypeError('createLmStudioTransportApi requires extractPennyFromReasoning');
  if (typeof coercePennyVisibleReply !== 'function') throw new TypeError('createLmStudioTransportApi requires coercePennyVisibleReply');
  if (typeof classifyVisibleReplyDecision !== 'function') throw new TypeError('createLmStudioTransportApi requires classifyVisibleReplyDecision');
  if (typeof textFromChatMessage !== 'function') throw new TypeError('createLmStudioTransportApi requires textFromChatMessage');
  if (typeof textValueFromField !== 'function') throw new TypeError('createLmStudioTransportApi requires textValueFromField');
  if (typeof collectTextParts !== 'function') throw new TypeError('createLmStudioTransportApi requires collectTextParts');
  if (typeof looksOnlyLikeCoT !== 'function') throw new TypeError('createLmStudioTransportApi requires looksOnlyLikeCoT');
  if (typeof isMissingLmStudioThreadError !== 'function') throw new TypeError('createLmStudioTransportApi requires isMissingLmStudioThreadError');
  if (typeof lmStudioStageLabel !== 'function') throw new TypeError('createLmStudioTransportApi requires lmStudioStageLabel');

  function maybeReportReasoning({ transport = '', lane = 'chat', model = '', reasoningText = '' } = {}) {
    const text = String(reasoningText || '').trim();
    if (!text || typeof reportLmStudioReasoning !== 'function') return;
    try {
      reportLmStudioReasoning({ transport, lane, model, reasoningText: text });
    } catch {}
  }

  function providerError(code, operation, options = {}) {
    return createProviderError({
      code,
      provider: LOCAL_LLM_BACKEND || 'lm_studio',
      operation,
      ...options,
    });
  }

  function normalizeProviderFailure(error, operation) {
    if (isProviderError(error)) return error;
    return toProviderError(error, {
      provider: LOCAL_LLM_BACKEND || 'lm_studio',
      operation,
    });
  }

  function classifyUpstreamReason(bodyText = '', { mayBeMissingThread = false } = {}) {
    const probe = { message: String(bodyText || '') };
    if (mayBeMissingThread && isMissingLmStudioThreadError(probe)) return 'missing_thread';
    if (/\b(model does not exist|model .*not found|unknown model|no such model)\b/i.test(probe.message)) {
      return 'missing_model';
    }
    return '';
  }

  function finalizeReasoningStream(accumulator, laneRuntime) {
    const snapshot = accumulator.snapshot();
    if (laneRuntime && typeof laneRuntime === 'object') {
      laneRuntime.reasoningStream = {
        capturedChars: snapshot.capturedChars,
        totalChars: snapshot.totalChars,
        truncated: snapshot.truncated,
      };
    }
    return snapshot.text;
  }

  function appendFinalReasoningSnapshot(accumulator, value = '') {
    const text = String(value || '');
    if (!text) return;
    const snapshot = accumulator.snapshot();
    if (snapshot.totalChars === text.length && text.startsWith(snapshot.text)) return;
    if (!snapshot.truncated && text.startsWith(snapshot.text)) {
      accumulator.append(text.slice(snapshot.text.length));
      return;
    }
    if (!snapshot.truncated && snapshot.text.startsWith(text)) return;
    accumulator.append(text);
  }

  function resetStreamForRetry(onEvent, reason = 'transport-retry') {
    onEvent?.({ type: 'stream.reset', reason });
  }

  function beginReasoningReceipt(laneRuntime, transport) {
    recordReasoningRequest(laneRuntime, {
      state: 'not-requested',
      source: `${transport}-request-payload`,
      control: 'omitted',
    });
  }

  function finishReasoningReceipt(laneRuntime, transport, {
    reasoningChars = null,
    reasoningTokens = null,
    truncated = false,
  } = {}) {
    recordReasoningObservation(laneRuntime, {
      responseCompleted: true,
      source: `${transport}-response`,
      signal: Number(reasoningChars) > 0
        ? 'reasoning-content'
        : (Number(reasoningTokens) > 0 ? 'reasoning-tokens' : 'none'),
      reasoningChars,
      reasoningTokens,
      truncated,
    });
  }

  function buildChatSamplingFields() {
    const backend = String(LOCAL_LLM_BACKEND || '').trim().toLowerCase();
    const omitLocalOnlySampling = isOpenAiCloudBase(LMSTUDIO_BASE) || backend === 'openai_cloud';
    const sampling = buildLmStudioChatSamplingWatch({
      temperature: LMSTUDIO_CHAT_TEMPERATURE,
      topP: LMSTUDIO_CHAT_TOP_P,
      topK: LMSTUDIO_CHAT_TOP_K,
    });
    return {
      ...(sampling.temperature !== null ? { temperature: sampling.temperature } : {}),
      ...(sampling.topP !== null ? { top_p: sampling.topP } : {}),
      ...(!omitLocalOnlySampling && sampling.topK !== null ? { top_k: sampling.topK } : {}),
    };
  }

  function normalizeCleanupDecision(decision = {}, overrides = {}) {
    const raw = decision && typeof decision === 'object' ? decision : {};
    const text = String(Object.prototype.hasOwnProperty.call(overrides, 'text') ? overrides.text : raw.text || '').trim();
    return {
      text,
      reasonCode: String(overrides.reasonCode || raw.reasonCode || 'none').trim() || 'none',
      cleanupApplied: overrides.cleanupApplied === true || raw.cleanupApplied === true,
      materialChange: overrides.materialChange === true || raw.materialChange === true,
      reconstructedReply: overrides.reconstructedReply === true || raw.reconstructedReply === true,
      usedReasoningFallback: overrides.usedReasoningFallback === true || raw.usedReasoningFallback === true,
      cleanupTransform: raw.cleanupTransform && typeof raw.cleanupTransform === 'object'
        ? { ...raw.cleanupTransform }
        : null,
    };
  }

  function recordLaneCleanup(laneRuntime, decision = {}) {
    const cleanup = normalizeCleanupDecision(decision);
    if (laneRuntime && typeof laneRuntime === 'object') {
      laneRuntime.cleanup = {
        reasonCode: cleanup.reasonCode,
        cleanupApplied: cleanup.cleanupApplied,
        materialChange: cleanup.materialChange,
        reconstructedReply: cleanup.reconstructedReply,
        usedReasoningFallback: cleanup.usedReasoningFallback,
      };
      laneRuntime.cleanupTransform = cleanup.cleanupTransform && typeof cleanup.cleanupTransform === 'object'
        ? { ...cleanup.cleanupTransform }
        : null;
    }
    return cleanup;
  }

  function salvageVisibleReplyDecision({ visibleText = '', reasoningText = '' } = {}) {
    const visibleDecision = normalizeCleanupDecision(classifyVisibleReplyDecision(String(visibleText || '').trim()));
    if (visibleDecision.text && !looksOnlyLikeCoT(visibleDecision.text)) {
      return visibleDecision;
    }
    if (ALLOW_RAW_REASONING_FALLBACK && reasoningText) {
      let fromReasoning = extractPennyFromReasoning(reasoningText);
      if (!fromReasoning) fromReasoning = extractPennyFromPlanningBlob(reasoningText);
      if (fromReasoning) {
        return normalizeCleanupDecision(classifyVisibleReplyDecision(fromReasoning), {
          cleanupApplied: true,
          materialChange: true,
          reconstructedReply: true,
          usedReasoningFallback: true,
        });
      }
      if (!visibleDecision.text) {
        return normalizeCleanupDecision({
          text: String(reasoningText || '').trim(),
          reasonCode: 'raw_reasoning_fallback',
        }, {
          cleanupApplied: true,
          materialChange: true,
          reconstructedReply: true,
          usedReasoningFallback: true,
        });
      }
    }
    return visibleDecision;
  }

  function salvageVisibleReply({ visibleText = '', reasoningText = '' } = {}) {
    return salvageVisibleReplyDecision({ visibleText, reasoningText }).text;
  }

  function stripTrailingMoodTag(text = '') {
    return String(text || '').replace(/\s*\[MOOD:\w+\]\s*$/i, '').trim();
  }

  function shouldPreferStreamedVisibleReply(streamedCandidate = '', finalizedCandidate = '') {
    const streamedBare = stripTrailingMoodTag(streamedCandidate);
    const finalizedBare = stripTrailingMoodTag(finalizedCandidate);
    if (!streamedBare || !finalizedBare) return false;
    if (looksOnlyLikeCoT(streamedBare)) return false;
    const streamedLength = streamedBare.length;
    const finalizedLength = finalizedBare.length;
    if (streamedLength < 180) return false;
    if ((streamedLength - finalizedLength) < 120) return false;
    return finalizedLength <= Math.floor(streamedLength * 0.72);
  }

  function chooseFinalStreamReplyDecision({ streamedVisibleText = '', finalizedVisibleText = '', reasoningText = '' } = {}) {
    const streamedDecision = normalizeCleanupDecision(classifyVisibleReplyDecision(String(streamedVisibleText || '').trim()));
    const finalizedDecision = salvageVisibleReplyDecision({ visibleText: finalizedVisibleText, reasoningText });
    if (!finalizedDecision.text) return streamedDecision;
    if (!streamedDecision.text) return finalizedDecision;
    return shouldPreferStreamedVisibleReply(streamedDecision.text, finalizedDecision.text)
      ? streamedDecision
      : finalizedDecision;
  }

  function chooseFinalStreamReply({ streamedVisibleText = '', finalizedVisibleText = '', reasoningText = '' } = {}) {
    return chooseFinalStreamReplyDecision({ streamedVisibleText, finalizedVisibleText, reasoningText }).text;
  }

  function resolveChatMessageVisibleReplyDecision(message = {}) {
    const msg = message && typeof message === 'object' ? message : {};
    const visibleText = textValueFromField(msg.content, 'visible') || String(msg.content ?? '').trim();
    const reasoningText = [
      textValueFromField(msg.reasoning_content, 'reasoning') || String(msg.reasoning_content ?? '').trim(),
      textValueFromField(msg.reasoning, 'reasoning') || String(msg.reasoning ?? '').trim(),
    ].filter(Boolean).join('\n').trim();
    return salvageVisibleReplyDecision({ visibleText, reasoningText });
  }

  async function runLmStudioResponsesApi({ userText, messages, memories, file, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    return withLmStudioLaneModel(lane, async (model) => {
      beginReasoningReceipt(laneRuntime, 'responses');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      try {
        const payload = {
          model,
          input: buildLmStudioPrompt({ userText, messages, memories, file, latencyBudget }),
          ...buildChatSamplingFields(),
          max_output_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
          stream: false,
        };
        const response = await postJsonLongRunning(`${LMSTUDIO_BASE}/responses`, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const bodyText = response.bodyText;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw providerError('provider_upstream_error', 'responses', {
            upstreamStatus: response.statusCode,
            reasonCode: classifyUpstreamReason(bodyText),
          });
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          throw providerError('provider_invalid_response', 'responses');
        }
        const { outputText, reasoningText } = collectLmStudioResponsesStrings(parsed);
        finishReasoningReceipt(laneRuntime, 'responses', {
          reasoningChars: reasoningText.length,
        });
        maybeReportReasoning({ transport: 'responses', lane, model, reasoningText });
        const primary = salvageVisibleReplyDecision({ visibleText: outputText, reasoningText });
        if (!primary.text && RESPONSES_THEN_CHAT_FALLBACK) {
          return runLmStudioChatCompletionsApi({ userText, messages, memories, file, abortSignal, lane, laneRuntime });
        }
        if (!primary.text) {
          throw providerError('provider_no_visible_text', 'responses');
        }
        recordLaneCleanup(laneRuntime, primary);
        return primary.text;
      } catch (error) {
        throw normalizeProviderFailure(error, 'responses');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function runLmStudioStatefulChatApi({ userText, messages, memories, image, file, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    return withLmStudioLaneModel(lane, async (model, status) => {
      beginReasoningReceipt(laneRuntime, 'native-stateful');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      const nativeModel = pickLmStudioNativeModelId(model, status);
      const systemPrompt = buildLmStudioLeanSystemPrompt({ memories, latencyBudget });
      const systemPromptHash = hashText(systemPrompt);
      const existingThread = normalizeLmStudioThread(memories?.lmStudioThread);
      const canContinue = !!(
        existingThread
        && existingThread.responseId
        && existingThread.model === nativeModel
        && existingThread.systemPromptHash === systemPromptHash
      );
      try {
        const payload = {
          model: nativeModel,
          input: buildLmStudioStatefulInput({ userText, messages, memories, image, file, hasThread: canContinue, latencyBudget }),
          ...buildChatSamplingFields(),
          max_output_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
          stream: false,
        };
        if (canContinue) payload.previous_response_id = existingThread.responseId;
        else payload.system_prompt = systemPrompt;

        const response = await postJsonLongRunning(`${LMSTUDIO_NATIVE_BASE}/chat`, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const bodyText = response.bodyText;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw providerError('provider_upstream_error', 'stateful-chat', {
            upstreamStatus: response.statusCode,
            reasonCode: classifyUpstreamReason(bodyText, { mayBeMissingThread: canContinue }),
          });
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          throw providerError('provider_invalid_response', 'stateful-chat');
        }

        const { responseId, outputText, reasoningText } = collectLmStudioStatefulChatStrings(parsed);
        finishReasoningReceipt(laneRuntime, 'native-stateful', {
          reasoningChars: reasoningText.length,
        });
        maybeReportReasoning({ transport: 'native-stateful', lane, model: nativeModel, reasoningText });
        const primary = salvageVisibleReplyDecision({ visibleText: outputText, reasoningText });
        if (!primary.text) {
          throw providerError('provider_no_visible_text', 'stateful-chat');
        }

        if (responseId && memories && typeof memories === 'object') {
          memories.lmStudioThread = {
            responseId,
            model: nativeModel,
            systemPromptHash,
            updatedAt: new Date().toISOString(),
          };
          if (laneRuntime && typeof laneRuntime === 'object') {
            laneRuntime.resolvedModel = nativeModel;
          }
        }
        recordLaneCleanup(laneRuntime, primary);
        return primary.text;
      } catch (error) {
        if (canContinue && isMissingLmStudioThreadError(error)) {
          if (memories && typeof memories === 'object') memories.lmStudioThread = null;
          return runLmStudioStatefulChatApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime });
        }
        throw normalizeProviderFailure(error, 'stateful-chat');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function streamLmStudioStatefulChatApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    return withLmStudioLaneModel(lane, async (model, status) => {
      beginReasoningReceipt(laneRuntime, 'native-stateful-stream');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      const nativeModel = pickLmStudioNativeModelId(model, status);
      const systemPrompt = buildLmStudioLeanSystemPrompt({ memories, latencyBudget });
      const systemPromptHash = hashText(systemPrompt);
      const existingThread = normalizeLmStudioThread(memories?.lmStudioThread);
      const canContinue = !!(
        existingThread
        && existingThread.responseId
        && existingThread.model === nativeModel
        && existingThread.systemPromptHash === systemPromptHash
      );

      bindAbortSignal(controller, abortSignal);

      try {
        const payload = {
          model: nativeModel,
          input: buildLmStudioStatefulInput({ userText, messages, memories, image, file, hasThread: canContinue, latencyBudget }),
          ...buildChatSamplingFields(),
          max_output_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
          stream: true,
        };
        if (canContinue) payload.previous_response_id = existingThread.responseId;
        else payload.system_prompt = systemPrompt;

        let visibleText = '';
        let streamedVisibleText = '';
        const reasoningAccumulator = createBoundedTextAccumulator();
        let responseId = '';
        const emit = createStreamEventForwarder(onEvent);

        await postJsonSse(`${LMSTUDIO_NATIVE_BASE}/chat`, {
          provider: LOCAL_LLM_BACKEND || 'lm_studio',
          operation: 'stateful-chat-stream',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
          onEvent: ({ event, data }) => {
            if (event === 'message.delta') {
              const chunk = typeof data?.content === 'string' ? data.content : '';
              if (chunk) {
                visibleText += chunk;
                streamedVisibleText += chunk;
                emit({ type: 'message.delta', content: chunk, text: visibleText });
              }
              return;
            }
            if (event === 'reasoning.delta') {
              const chunk = typeof data?.content === 'string' ? data.content : '';
              if (chunk) reasoningAccumulator.append(chunk);
              emit({ type: 'status', stage: 'thinking', label: 'thinking' });
              return;
            }
            if (event === 'chat.end') {
              const result = data?.result && typeof data.result === 'object' ? data.result : data;
              const collected = collectLmStudioStatefulChatStrings(result);
              responseId = collected.responseId || responseId;
              if (collected.outputText) visibleText = collected.outputText;
              appendFinalReasoningSnapshot(reasoningAccumulator, collected.reasoningText);
              return;
            }
            if (event === 'error') {
              const detail = typeof data?.error === 'string'
                ? data.error
                : typeof data?.message === 'string'
                  ? data.message
                  : JSON.stringify(data);
              throw providerError('provider_stream_error', 'stateful-chat-stream');
            }
            const label = lmStudioStageLabel(event);
            if (label) emit({ type: 'status', stage: event, label });
          },
        });

        const reasoningText = finalizeReasoningStream(reasoningAccumulator, laneRuntime);
        finishReasoningReceipt(laneRuntime, 'native-stateful-stream', {
          reasoningChars: laneRuntime?.reasoningStream?.totalChars ?? reasoningText.length,
          truncated: laneRuntime?.reasoningStream?.truncated === true,
        });
        const primary = chooseFinalStreamReplyDecision({
          streamedVisibleText,
          finalizedVisibleText: visibleText,
          reasoningText,
        });
        maybeReportReasoning({ transport: 'native-stateful-stream', lane, model: nativeModel, reasoningText });
        if (!primary.text) throw providerError('provider_no_visible_text', 'stateful-chat-stream');

        if (responseId && memories && typeof memories === 'object') {
          memories.lmStudioThread = {
            responseId,
            model: nativeModel,
            systemPromptHash,
            updatedAt: new Date().toISOString(),
          };
          if (laneRuntime && typeof laneRuntime === 'object') {
            laneRuntime.resolvedModel = nativeModel;
          }
        }
        recordLaneCleanup(laneRuntime, primary);
        return primary.text;
      } catch (error) {
        if (error?.name === 'AbortError' && abortSignal?.aborted) throw error;
        if (canContinue && isMissingLmStudioThreadError(error)) {
          if (memories && typeof memories === 'object') memories.lmStudioThread = null;
          resetStreamForRetry(onEvent, 'stale-thread-retry');
          return streamLmStudioStatefulChatApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime });
        }
        throw normalizeProviderFailure(error, 'stateful-chat-stream');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function streamLmStudioResponsesApi({ userText, messages, memories, file, onEvent, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    return withLmStudioLaneModel(lane, async (model) => {
      beginReasoningReceipt(laneRuntime, 'responses-stream');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);

      try {
        const payload = {
          model,
          input: buildLmStudioPrompt({ userText, messages, memories, file, latencyBudget }),
          ...buildChatSamplingFields(),
          max_output_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
          stream: true,
        };

        let visibleText = '';
        let streamedVisibleText = '';
        const reasoningAccumulator = createBoundedTextAccumulator();
        let finalResponse = null;
        let replyStarted = false;
        const emit = createStreamEventForwarder(onEvent);

        await postJsonSse(`${LMSTUDIO_BASE}/responses`, {
          provider: LOCAL_LLM_BACKEND || 'lm_studio',
          operation: 'responses-stream',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
          onEvent: ({ event, data }) => {
            const type = event !== 'message'
              ? event
              : typeof data?.type === 'string'
                ? data.type
                : '';

            if (type === 'response.output_text.delta') {
              const chunk = typeof data?.delta === 'string' ? data.delta : '';
              if (chunk) {
                visibleText += chunk;
                streamedVisibleText += chunk;
                if (!replyStarted) {
                  replyStarted = true;
                  emit({ type: 'status', stage: 'message.start', label: 'replying' });
                }
                emit({ type: 'message.delta', content: chunk, text: visibleText });
              }
              return;
            }

            if (/^response\.(reasoning|reasoning_summary|summary).*\.delta$/i.test(type)) {
              const chunk = typeof data?.delta === 'string'
                ? data.delta
                : typeof data?.text === 'string'
                  ? data.text
                  : '';
              if (chunk) reasoningAccumulator.append(chunk);
              emit({ type: 'status', stage: 'thinking', label: 'thinking' });
              return;
            }

            if (type === 'response.completed') {
              finalResponse = data?.response && typeof data.response === 'object' ? data.response : data;
              const collected = collectLmStudioResponsesStrings(finalResponse);
              if (collected.outputText) visibleText = collected.outputText;
              appendFinalReasoningSnapshot(reasoningAccumulator, collected.reasoningText);
              return;
            }

            if (type === 'response.in_progress' || type === 'response.created') {
              emit({ type: 'status', stage: type, label: 'thinking' });
              return;
            }

            if (type === 'response.output_item.added' || type === 'response.content_part.added') {
              emit({ type: 'status', stage: type, label: 'replying' });
              return;
            }

            if (type === 'response.failed' || type === 'error') {
              const detail = typeof data?.error === 'string'
                ? data.error
                : typeof data?.message === 'string'
                  ? data.message
                  : JSON.stringify(data);
              throw providerError('provider_stream_error', 'responses-stream');
            }
          },
        });

        const reasoningText = finalizeReasoningStream(reasoningAccumulator, laneRuntime);
        finishReasoningReceipt(laneRuntime, 'responses-stream', {
          reasoningChars: laneRuntime?.reasoningStream?.totalChars ?? reasoningText.length,
          truncated: laneRuntime?.reasoningStream?.truncated === true,
        });
        let primary = chooseFinalStreamReplyDecision({
          streamedVisibleText,
          finalizedVisibleText: visibleText,
          reasoningText,
        });
        maybeReportReasoning({ transport: 'responses-stream', lane, model, reasoningText });
        if (!primary.text && finalResponse) {
          const collected = collectLmStudioResponsesStrings(finalResponse);
          primary = chooseFinalStreamReplyDecision({
            streamedVisibleText,
            finalizedVisibleText: collected.outputText,
            reasoningText: collected.reasoningText,
          });
          maybeReportReasoning({ transport: 'responses-stream-final', lane, model, reasoningText: collected.reasoningText });
        }
        if (!primary.text && RESPONSES_THEN_CHAT_FALLBACK) {
          resetStreamForRetry(onEvent);
          return streamLmStudioChatCompletionsApi({ userText, messages, memories, file, onEvent, abortSignal, lane, laneRuntime });
        }
        if (!primary.text) {
          throw providerError('provider_no_visible_text', 'responses-stream');
        }
        recordLaneCleanup(laneRuntime, primary);
        return primary.text;
      } catch (error) {
        if (error?.name === 'AbortError' && abortSignal?.aborted) throw error;
        throw normalizeProviderFailure(error, 'responses-stream');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function streamLmStudioChatCompletionsApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    return withLmStudioLaneModel(lane, async (model) => {
      beginReasoningReceipt(laneRuntime, 'chat-completions-stream');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);

      try {
        const payload = {
          model,
          messages: buildLmStudioMessages({ userText, messages, memories, image, file, latencyBudget }),
          ...buildChatSamplingFields(),
          max_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
          stream: true,
        };

        let visibleText = '';
        const reasoningAccumulator = createBoundedTextAccumulator();
        let finishReason = '';
        let usage = null;
        let replyStarted = false;
        const emit = createStreamEventForwarder(onEvent);

        await postJsonSse(`${LMSTUDIO_BASE}/chat/completions`, {
          provider: LOCAL_LLM_BACKEND || 'lm_studio',
          operation: 'chat-completions-stream',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${LMSTUDIO_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
          onEvent: ({ event, data }) => {
            if (event === 'error') {
              const detail = typeof data?.error === 'string'
                ? data.error
                : typeof data?.error?.message === 'string'
                  ? data.error.message
                  : typeof data?.message === 'string'
                    ? data.message
                    : JSON.stringify(data);
              throw providerError('provider_stream_error', 'chat-completions-stream');
            }
            if (typeof data === 'string') {
              if (data === '[DONE]') return;
              if (data) throw providerError('provider_stream_error', 'chat-completions-stream');
              return;
            }

            const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
            if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
              finishReason = choice.finish_reason;
            }
            if (data?.usage && typeof data.usage === 'object') usage = data.usage;
            const delta = choice?.delta && typeof choice.delta === 'object' ? choice.delta : {};
            const contentChunk = typeof delta.content === 'string'
              ? delta.content
              : Array.isArray(delta.content)
                ? collectTextParts(delta.content, 'visible', []).join('')
                : '';
            const reasoningChunk = [
              textValueFromField(delta.reasoning_content, 'reasoning') || String(delta.reasoning_content ?? '').trim(),
              textValueFromField(delta.reasoning, 'reasoning') || String(delta.reasoning ?? '').trim(),
            ].filter(Boolean).join('\n').trim();

            if (reasoningChunk) {
              reasoningAccumulator.append(reasoningChunk);
              emit({ type: 'status', stage: 'thinking', label: 'thinking' });
            }

            if (contentChunk) {
              visibleText += contentChunk;
              if (!replyStarted) {
                replyStarted = true;
                emit({ type: 'status', stage: 'message.start', label: 'replying' });
              }
              emit({ type: 'message.delta', content: contentChunk, text: visibleText });
            }
          },
        });

        const reasoningText = finalizeReasoningStream(reasoningAccumulator, laneRuntime);
        const primary = salvageVisibleReplyDecision({ visibleText, reasoningText });
        maybeReportReasoning({ transport: 'chat-completions-stream', lane, model, reasoningText });
        if (!primary.text) throw providerError('provider_no_visible_text', 'chat-completions-stream');
        clearLmStudioThread(memories);
        recordLaneCleanup(laneRuntime, primary);
        recordLmStudioResponseLimitTelemetry(laneRuntime, normalizeLmStudioResponseLimitTelemetry({
          finishReason,
          usage,
          payload,
          source: 'chat-completions-stream',
          lane,
        }));
        finishReasoningReceipt(laneRuntime, 'chat-completions-stream', {
          reasoningChars: laneRuntime?.reasoningStream?.totalChars ?? reasoningText.length,
          reasoningTokens: laneRuntime?.responseLimit?.reasoningTokens ?? null,
          truncated: laneRuntime?.reasoningStream?.truncated === true,
        });
        return primary.text;
      } catch (error) {
        if (error?.name === 'AbortError' && abortSignal?.aborted) throw error;
        throw normalizeProviderFailure(error, 'chat-completions-stream');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function runLmStudioChatCompletionsApi({
    userText,
    messages,
    memories,
    image,
    file,
    abortSignal,
    lane = 'chat',
    laneRuntime,
    latencyBudget = null,
    preserveThread = false,
  }) {
    return withLmStudioLaneModel(lane, async (model) => {
      beginReasoningReceipt(laneRuntime, 'chat-completions');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS);
      bindAbortSignal(controller, abortSignal);
      try {
        const payload = {
          model,
          messages: buildLmStudioMessages({ userText, messages, memories, image, file, latencyBudget }),
          ...buildChatSamplingFields(),
          max_tokens: Math.min(
            LMSTUDIO_MAX_OUTPUT_TOKENS,
            LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS,
            Number(latencyBudget?.maxOutputTokens || LMSTUDIO_CHAT_MAX_OUTPUT_TOKENS),
          ),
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
          throw providerError(code, 'chat-completions', {
            upstreamStatus: response.statusCode,
          });
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          throw providerError('provider_invalid_response', 'chat-completions');
        }
        const msg = parsed?.choices?.[0]?.message;
        const reasoningText = [
          textValueFromField(msg?.reasoning_content, 'reasoning') || String(msg?.reasoning_content ?? '').trim(),
          textValueFromField(msg?.reasoning, 'reasoning') || String(msg?.reasoning ?? '').trim(),
        ].filter(Boolean).join('\n').trim();
        let decision = resolveChatMessageVisibleReplyDecision(msg);
        if (!decision.text) {
          const delta = parsed?.choices?.[0]?.delta;
          decision = resolveChatMessageVisibleReplyDecision(
            typeof delta === 'object' ? { content: delta?.content, reasoning_content: delta?.reasoning_content } : {},
          );
        }
        maybeReportReasoning({ transport: 'chat-completions', lane, model, reasoningText });
        if (!decision.text) throw providerError('provider_no_visible_text', 'chat-completions');
        if (!preserveThread) clearLmStudioThread(memories);
        recordLaneCleanup(laneRuntime, decision);
        recordLmStudioResponseLimitTelemetry(laneRuntime, extractLmStudioResponseLimitTelemetry({
          parsed,
          payload,
          source: 'chat-completions',
          lane,
        }));
        finishReasoningReceipt(laneRuntime, 'chat-completions', {
          reasoningChars: reasoningText.length,
          reasoningTokens: laneRuntime?.responseLimit?.reasoningTokens ?? null,
        });
        return decision.text.trim();
      } catch (error) {
        throw normalizeProviderFailure(error, 'chat-completions');
      } finally {
        clearTimeout(timer);
      }
    }, laneRuntime);
  }

  async function runLmStudioLocal({ userText, messages, memories, image, file, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    const transport = LOCAL_LLM_TRANSPORT;
    if (transport === 'stateful' || transport === 'native' || transport === 'native-chat' || transport === 'stateful-chat') {
      return runLmStudioStatefulChatApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'chat') {
      return runLmStudioChatCompletionsApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'responses') {
      if (image) return runLmStudioChatCompletionsApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
      return runLmStudioResponsesApi({ userText, messages, memories, file, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'auto') {
      const status = await getLmStudioConnectionStatus();
      const preferredModel = lane === 'tool'
        ? String(status?.resolvedToolModel || status?.toolCandidateModels?.[0] || '').trim()
        : String(status?.resolvedChatModel || status?.candidateModels?.[0] || '').trim();
      if (preferredModel && shouldPreferLmStudioChatCompletions(preferredModel, status)) {
        return runLmStudioChatCompletionsApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
      }
    }
    try {
      return await runLmStudioStatefulChatApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
    } catch (error) {
      const code = error?.upstreamStatus || error?.statusCode;
      const msg = String(error?.message || '');
      if (error?.name === 'AbortError' || error?.code === 'provider_timeout' || /timed out/i.test(msg)) throw error;
      if (
        code === 404
        || error?.code === 'provider_upstream_error'
        || error?.code === 'provider_no_visible_text'
        || /404/.test(msg)
        || /not found/i.test(msg)
        || /No assistant text from LM Studio stateful chat/i.test(msg)
        || /LM Studio stateful chat error/i.test(msg)
      ) {
        clearLmStudioThread(memories);
        try {
          return await runLmStudioChatCompletionsApi({ userText, messages, memories, image, file, abortSignal, lane, laneRuntime, latencyBudget });
        } catch (chatError) {
          const chatCode = chatError?.upstreamStatus || chatError?.statusCode;
          const chatMsg = String(chatError?.message || '');
          if (chatCode === 404 || /404/.test(chatMsg) || /not found/i.test(chatMsg)) {
            if (image) {
              throw new Error('LM Studio /responses fallback cannot carry vision attachments. Use native chat or chat/completions with a vision-capable model.');
            }
            return runLmStudioResponsesApi({ userText, messages, memories, file, abortSignal, lane, laneRuntime, latencyBudget });
          }
          throw chatError;
        }
      }
      throw error;
    }
  }

  async function streamLmStudioLocal({ userText, messages, memories, image, file, onEvent, abortSignal, lane = 'chat', laneRuntime, latencyBudget = null }) {
    const transport = LOCAL_LLM_TRANSPORT;
    if (transport === 'stateful' || transport === 'native' || transport === 'native-chat' || transport === 'stateful-chat') {
      return streamLmStudioStatefulChatApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'chat') {
      return streamLmStudioChatCompletionsApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'responses') {
      if (image) return streamLmStudioChatCompletionsApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
      return streamLmStudioResponsesApi({ userText, messages, memories, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
    }
    if (transport === 'auto') {
      const status = await getLmStudioConnectionStatus();
      const preferredModel = lane === 'tool'
        ? String(status?.resolvedToolModel || status?.toolCandidateModels?.[0] || '').trim()
        : String(status?.resolvedChatModel || status?.candidateModels?.[0] || '').trim();
      if (preferredModel && shouldPreferLmStudioChatCompletions(preferredModel, status)) {
        return streamLmStudioChatCompletionsApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
      }
    }
    try {
      return await streamLmStudioStatefulChatApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
    } catch (error) {
      const code = error?.upstreamStatus || error?.statusCode;
      const msg = String(error?.message || '');
      if (error?.name === 'AbortError' || error?.code === 'provider_timeout' || /timed out/i.test(msg)) throw error;
      if (
        code === 404
        || error?.code === 'provider_no_visible_text'
        || error?.code === 'provider_stream_error'
        || /404/.test(msg)
        || /not found/i.test(msg)
        || /No assistant text from LM Studio stateful chat stream/i.test(msg)
        || /LM Studio stateful chat stream error/i.test(msg)
      ) {
        clearLmStudioThread(memories);
        resetStreamForRetry(onEvent);
        try {
          return await streamLmStudioChatCompletionsApi({ userText, messages, memories, image, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
        } catch (chatError) {
          const chatCode = chatError?.upstreamStatus || chatError?.statusCode;
          const chatMsg = String(chatError?.message || '');
          if (chatCode === 404 || /404/.test(chatMsg) || /not found/i.test(chatMsg)) {
            if (image) {
              throw new Error('LM Studio /responses fallback cannot carry vision attachments. Use native chat or chat/completions with a vision-capable model.');
            }
            resetStreamForRetry(onEvent);
            return streamLmStudioResponsesApi({ userText, messages, memories, file, onEvent, abortSignal, lane, laneRuntime, latencyBudget });
          }
          throw chatError;
        }
      }
      throw error;
    }
  }

  return {
    runLmStudioResponsesApi,
    runLmStudioStatefulChatApi,
    streamLmStudioStatefulChatApi,
    streamLmStudioResponsesApi,
    streamLmStudioChatCompletionsApi,
    runLmStudioChatCompletionsApi,
    runLmStudioLocal,
    streamLmStudioLocal,
  };
}

module.exports = {
  createLmStudioTransportApi,
  buildLmStudioChatSamplingWatch,
  isOpenAiCloudBase,
  normalizeLmStudioTransportForWatch,
};
