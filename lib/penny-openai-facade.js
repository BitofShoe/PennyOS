const crypto = require('crypto');

const { isLoopbackAddress, normalizeHostName } = require('./penny-api-security');

const PENNY_OPENAI_MODEL_ID = 'penny-agent';
const PENNY_OPENAI_FIDELITY = 'reduced-openai-facade';
const PENNY_OPENAI_WARNINGS = Object.freeze([
  'Penny approvals and memory review are not representable through Chat Completions.',
  'Caller-owned tools and tool-call ownership are refused.',
  'System and developer messages are refused and cannot replace Penny identity or truth policy.',
  'Each request creates one Penny session and turn; Chat Completions does not expose Penny session lifecycle.',
  'A stream reset cannot be represented faithfully and terminates the compatibility stream with an explicit error.',
  'Transport disconnect propagates cancellation; there is no OpenAI-compatible explicit turn-cancel route.',
  'Caller sampling, usage, service-tier, and user-tracking parameters are ignored and listed in Penny extension metadata.',
]);

function enabledEnv(value = '') {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function openAiError(message, { code = 'invalid_request', param = null, type = 'invalid_request_error' } = {}) {
  return { error: { message: String(message || 'The request is invalid.'), type, param, code } };
}

function isJsonRequest(req) {
  const value = String(req?.headers?.['content-type'] || req?.headers?.['Content-Type'] || '').toLowerCase();
  return value.split(';').map((part) => part.trim()).includes('application/json');
}

function textContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (!item || item.type !== 'text' || typeof item.text !== 'string') return '';
    parts.push(item.text);
  }
  return parts.join('\n');
}

function normalizeRequest(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const error = new Error('The request body must be a JSON object.');
    error.code = 'invalid_request_body';
    error.param = null;
    throw error;
  }
  if (payload.model !== PENNY_OPENAI_MODEL_ID) {
    const error = new Error(`Only model '${PENNY_OPENAI_MODEL_ID}' is available.`);
    error.code = 'model_not_found';
    error.param = 'model';
    error.statusCode = 404;
    throw error;
  }
  if (!Array.isArray(payload.messages) || payload.messages.length === 0 || payload.messages.length > 100) {
    const error = new Error('messages must contain between 1 and 100 entries.');
    error.code = 'invalid_messages';
    error.param = 'messages';
    throw error;
  }
  if (payload.stream !== undefined && typeof payload.stream !== 'boolean') {
    const error = new Error('stream must be a boolean.');
    error.code = 'invalid_stream';
    error.param = 'stream';
    throw error;
  }
  if (payload.tools !== undefined || payload.tool_choice !== undefined || payload.parallel_tool_calls !== undefined || payload.function_call !== undefined || payload.functions !== undefined) {
    const error = new Error('Caller-owned tools are not supported by the reduced-fidelity Penny facade. Use Penny ACP or MCP for explicit tool and approval semantics.');
    error.code = 'penny_unsupported_tool_ownership';
    error.param = payload.tools !== undefined ? 'tools' : 'tool_choice';
    throw error;
  }
  if (payload.n !== undefined && Number(payload.n) !== 1) {
    const error = new Error('The Penny facade supports exactly one choice.');
    error.code = 'penny_single_choice_only';
    error.param = 'n';
    throw error;
  }
  if (payload.logprobs || payload.top_logprobs !== undefined) {
    const error = new Error('Log probabilities are not available from the Penny agent facade.');
    error.code = 'penny_logprobs_unsupported';
    error.param = 'logprobs';
    throw error;
  }
  if (payload.response_format !== undefined || payload.modalities !== undefined || payload.audio !== undefined) {
    const error = new Error('Structured response formats and non-text modalities are outside the proven Penny facade subset.');
    error.code = 'penny_response_mode_unsupported';
    error.param = payload.response_format !== undefined ? 'response_format' : (payload.modalities !== undefined ? 'modalities' : 'audio');
    throw error;
  }
  const ignoredParameters = [
    'temperature',
    'top_p',
    'max_tokens',
    'max_completion_tokens',
    'stop',
    'presence_penalty',
    'frequency_penalty',
    'seed',
    'user',
    'service_tier',
    'metadata',
    'stream_options',
  ].filter((key) => payload[key] !== undefined);
  const messages = payload.messages.map((message, index) => {
    const role = String(message?.role || '').trim();
    if (role === 'system' || role === 'developer') {
      const error = new Error('System and developer messages are refused because callers cannot replace Penny identity or truth policy. Put trusted user input in a user message.');
      error.code = 'penny_system_prompt_refused';
      error.param = `messages.${index}.role`;
      throw error;
    }
    if (!['user', 'assistant'].includes(role)) {
      const error = new Error('Only user and assistant text messages are supported.');
      error.code = 'penny_message_role_unsupported';
      error.param = `messages.${index}.role`;
      throw error;
    }
    const content = textContent(message?.content).replace(/\u0000/g, '').slice(0, 65536);
    if (!content.trim()) {
      const error = new Error('Every message must contain text content.');
      error.code = 'penny_text_content_required';
      error.param = `messages.${index}.content`;
      throw error;
    }
    return { role, content };
  });
  if (messages[messages.length - 1].role !== 'user') {
    const error = new Error('The final message must be a trusted user message.');
    error.code = 'penny_latest_user_required';
    error.param = 'messages';
    throw error;
  }
  return { messages, stream: payload.stream === true, ignoredParameters };
}

function modelObject(created = 0) {
  return { id: PENNY_OPENAI_MODEL_ID, object: 'model', created, owned_by: 'pennyos' };
}

function capabilityDocument({ enabled, endpoint = '' } = {}) {
  return {
    schema: 'penny.openai-facade.capabilities.v1',
    enabled: enabled === true,
    model: PENNY_OPENAI_MODEL_ID,
    fidelityTier: PENNY_OPENAI_FIDELITY,
    transport: 'opt-in-loopback-only',
    endpoint,
    routes: ['/v1/models', '/v1/chat/completions', '/v1/penny/capabilities'],
    supported: { text: true, streaming: true, nonStreaming: true, choices: 1, transportDisconnectCancellation: true },
    unsupported: {
      callerOwnedTools: true,
      systemPromptOverride: true,
      approvals: true,
      memoryReview: true,
      streamReset: true,
      sessionLifecycle: true,
      explicitCancellationRoute: true,
      images: true,
      audio: true,
      logprobs: true,
      responseFormats: true,
      callerSamplingControls: true,
      usageMetrics: true,
    },
    warnings: [...PENNY_OPENAI_WARNINGS],
    authority: { conversation: 'penny-session-turn', memory: 'penny-canonical', model: 'penny-runtime', callerInstructions: 'latest-user-only' },
  };
}

function writeSse(res, value) {
  res.write(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);
}

function createPennyOpenAiFacade({
  enabled = false,
  authenticateRequest,
  sessionStore,
  safeReadBody,
  sendJson,
  postJsonLongRunning,
  postJsonSse,
  resolveEndpoint,
  internalAccessToken = '',
  now = () => Date.now(),
  randomId = () => crypto.randomUUID().replace(/-/g, ''),
  logReceipt = (receipt) => console.log(JSON.stringify(receipt)),
} = {}) {
  const isEnabled = enabled === true || enabledEnv(enabled);
  if (typeof sendJson !== 'function') throw new TypeError('createPennyOpenAiFacade requires sendJson');

  function receipt(fields = {}) {
    const value = {
      schema: 'penny.openai-facade.receipt.v1',
      at: new Date(now()).toISOString(),
      fidelityTier: PENNY_OPENAI_FIDELITY,
      ...fields,
    };
    logReceipt?.(value);
    return value;
  }

  function reject(res, statusCode, message, options = {}) {
    sendJson(res, statusCode, openAiError(message, options), { space: 0 });
  }

  function validateBoundary(req) {
    const remote = String(req?.socket?.remoteAddress || '');
    const host = normalizeHostName(req?.headers?.host || '');
    if (!isLoopbackAddress(remote) || !isLoopbackAddress(host)) {
      return { ok: false, statusCode: 403, code: 'penny_loopback_required', error: 'The Penny OpenAI facade accepts loopback connections and loopback Host headers only.' };
    }
    const origin = String(req?.headers?.origin || '').trim();
    if (origin) {
      try {
        if (!isLoopbackAddress(new URL(origin).hostname)) throw new Error('not loopback');
      } catch {
        return { ok: false, statusCode: 403, code: 'penny_origin_rejected', error: 'The Penny OpenAI facade accepts loopback origins only.' };
      }
    }
    const auth = typeof authenticateRequest === 'function' ? authenticateRequest(req, req.method === 'POST' ? 'chat' : 'status') : { ok: false, statusCode: 401, code: 'token_required', error: 'Penny API access token required.' };
    return auth;
  }

  function setPennyHeaders(res, { correlationId = '', sessionId = '' } = {}) {
    res.setHeader('X-Penny-Fidelity', PENNY_OPENAI_FIDELITY);
    res.setHeader('X-Penny-Capabilities', '/v1/penny/capabilities');
    if (correlationId) res.setHeader('X-Penny-Correlation-Id', correlationId);
    if (sessionId) res.setHeader('X-Penny-Session-Id', sessionId);
  }

  async function handleRoute({ req, res, url } = {}) {
    const pathname = String(url?.pathname || '');
    const recognized = pathname === '/v1/models'
      || pathname === `/v1/models/${PENNY_OPENAI_MODEL_ID}`
      || pathname === '/v1/penny/capabilities'
      || pathname === '/v1/chat/completions';
    if (!recognized || !isEnabled) return false;

    const boundary = validateBoundary(req);
    if (!boundary.ok) {
      reject(res, boundary.statusCode || 401, boundary.error, { code: boundary.code, type: 'authentication_error' });
      return true;
    }
    setPennyHeaders(res);
    const created = Math.floor(now() / 1000);
    if (req.method === 'GET' && pathname === '/v1/models') {
      sendJson(res, 200, { object: 'list', data: [modelObject(created)] }, { space: 0 });
      return true;
    }
    if (req.method === 'GET' && pathname === `/v1/models/${PENNY_OPENAI_MODEL_ID}`) {
      sendJson(res, 200, modelObject(created), { space: 0 });
      return true;
    }
    if (req.method === 'GET' && pathname === '/v1/penny/capabilities') {
      sendJson(res, 200, capabilityDocument({ enabled: true, endpoint: String(resolveEndpoint?.() || '') }), { space: 0 });
      return true;
    }
    if (!(req.method === 'POST' && pathname === '/v1/chat/completions')) {
      reject(res, 405, 'Method not allowed.', { code: 'method_not_allowed' });
      return true;
    }
    if (!isJsonRequest(req)) {
      reject(res, 415, 'Chat Completions requires Content-Type: application/json.', { code: 'json_required' });
      return true;
    }

    const correlationId = `oa_${randomId()}`;
    let normalized;
    try {
      const raw = await safeReadBody(req);
      normalized = normalizeRequest(raw ? JSON.parse(raw) : {});
    } catch (error) {
      const statusCode = Number(error?.statusCode) || (error instanceof SyntaxError ? 400 : 400);
      reject(res, statusCode, error instanceof SyntaxError ? 'The request body is not valid JSON.' : error.message, {
        code: error instanceof SyntaxError ? 'invalid_json' : error.code,
        param: error.param ?? null,
      });
      receipt({ correlationId, terminalState: 'refused', code: error instanceof SyntaxError ? 'invalid_json' : String(error?.code || 'invalid_request'), stream: false });
      return true;
    }

    const sessionId = `openai_${randomId()}`;
    const idempotencyKey = `openai_${randomId()}`;
    let createdSession;
    try {
      createdSession = sessionStore.createSession({ id: sessionId, title: 'OpenAI compatibility turn', source: 'openai-facade' });
    } catch (error) {
      reject(res, 500, 'Penny could not create the compatibility session.', { code: 'penny_session_create_failed', type: 'server_error' });
      receipt({ correlationId, sessionId, terminalState: 'error', code: 'penny_session_create_failed', stream: normalized.stream });
      return true;
    }
    setPennyHeaders(res, { correlationId, sessionId });
    const endpoint = String(resolveEndpoint?.() || '').replace(/\/$/, '');
    const canonicalUrl = `${endpoint}/api/penny/sessions/${encodeURIComponent(sessionId)}/turn`;
    const body = {
      messages: normalized.messages,
      stream: normalized.stream,
      expectedRevision: Number(createdSession?.revision || 1),
      idempotencyKey,
      userMessageId: `user_${correlationId}`,
    };
    const headers = {
      Authorization: `Bearer ${internalAccessToken}`,
      'Content-Type': 'application/json',
      'X-Penny-Client': 'openai-facade',
      'X-Correlation-Id': correlationId,
    };
    const abortController = new AbortController();
    let finished = false;
    const abort = () => { if (!finished) abortController.abort('facade-client-disconnected'); };
    req.once?.('aborted', abort);
    res.once?.('close', abort);
    const cleanup = () => {
      finished = true;
      req.removeListener?.('aborted', abort);
      res.removeListener?.('close', abort);
    };

    if (!normalized.stream) {
      try {
        const upstream = await postJsonLongRunning(canonicalUrl, { body, headers, signal: abortController.signal });
        let parsed = null;
        try { parsed = JSON.parse(upstream.bodyText || '{}'); } catch {}
        if (upstream.statusCode < 200 || upstream.statusCode >= 300 || !parsed) {
          const upstreamCode = String(parsed?.error?.code || parsed?.code || 'penny_runtime_error');
          reject(res, upstream.statusCode >= 400 ? upstream.statusCode : 502, String(parsed?.error?.message || parsed?.error || 'Penny could not complete the turn.'), { code: upstreamCode, type: upstream.statusCode >= 500 ? 'server_error' : 'invalid_request_error' });
          receipt({ correlationId, sessionId, terminalState: 'error', code: upstreamCode, stream: false });
          return true;
        }
        const response = {
          id: `chatcmpl-${correlationId}`,
          object: 'chat.completion',
          created,
          model: PENNY_OPENAI_MODEL_ID,
          choices: [{ index: 0, message: { role: 'assistant', content: String(parsed.text || '') }, logprobs: null, finish_reason: 'stop' }],
          penny: {
            fidelityTier: PENNY_OPENAI_FIDELITY,
            sessionId,
            correlationId,
            capabilities: '/v1/penny/capabilities',
            canonicalAuthority: true,
            ignoredParameters: normalized.ignoredParameters,
          },
        };
        sendJson(res, 200, response, { space: 0 });
        receipt({ correlationId, sessionId, terminalState: 'completed', code: 'ok', stream: false });
      } catch (error) {
        if (!abortController.signal.aborted && !res.headersSent) {
          reject(res, 502, 'Penny could not complete the compatibility request.', { code: 'penny_transport_error', type: 'server_error' });
        }
        receipt({ correlationId, sessionId, terminalState: abortController.signal.aborted ? 'cancelled' : 'error', code: abortController.signal.aborted ? 'client_disconnected' : 'penny_transport_error', stream: false });
      } finally {
        cleanup();
      }
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    const chunkBase = { id: `chatcmpl-${correlationId}`, object: 'chat.completion.chunk', created, model: PENNY_OPENAI_MODEL_ID };
    writeSse(res, {
      ...chunkBase,
      choices: [{ index: 0, delta: { role: 'assistant', content: '' }, logprobs: null, finish_reason: null }],
      penny: { fidelityTier: PENNY_OPENAI_FIDELITY, sessionId, correlationId, capabilities: '/v1/penny/capabilities', ignoredParameters: normalized.ignoredParameters },
    });
    let terminalState = 'completed';
    let terminalCode = 'ok';
    let finishSent = false;
    try {
      await postJsonSse(canonicalUrl, {
        body,
        headers,
        signal: abortController.signal,
        provider: 'penny-runtime',
        operation: 'openai-facade-stream',
        onEvent({ event, data }) {
          if (finished || res.destroyed) return;
          if (event === 'message.delta') {
            const content = String(data?.content || data?.text || '');
            if (content) writeSse(res, { ...chunkBase, choices: [{ index: 0, delta: { content }, logprobs: null, finish_reason: null }] });
          } else if (event === 'done') {
            writeSse(res, { ...chunkBase, choices: [{ index: 0, delta: {}, logprobs: null, finish_reason: 'stop' }] });
            finishSent = true;
          } else if (event === 'stream.reset') {
            const error = new Error('Penny stream reset cannot be represented by Chat Completions.');
            error.code = 'penny_stream_reset_unsupported';
            throw error;
          } else if (event === 'error' || event === 'cancelled') {
            const error = new Error(String(data?.error?.message || data?.error || `Penny stream ${event}.`));
            error.code = String(data?.error?.code || data?.code || `penny_stream_${event}`);
            throw error;
          }
        },
      });
      if (!finishSent && !res.destroyed) writeSse(res, { ...chunkBase, choices: [{ index: 0, delta: {}, logprobs: null, finish_reason: 'stop' }] });
    } catch (error) {
      terminalState = abortController.signal.aborted ? 'cancelled' : 'error';
      terminalCode = abortController.signal.aborted ? 'client_disconnected' : String(error?.code || 'penny_stream_error');
      if (!res.destroyed && !abortController.signal.aborted) writeSse(res, openAiError(error.message, { code: terminalCode, type: 'server_error' }));
    } finally {
      if (!res.destroyed && !abortController.signal.aborted) {
        writeSse(res, '[DONE]');
        res.end();
      }
      cleanup();
      receipt({ correlationId, sessionId, terminalState, code: terminalCode, stream: true });
    }
    return true;
  }

  return { enabled: isEnabled, handleRoute, capabilities: () => capabilityDocument({ enabled: isEnabled, endpoint: String(resolveEndpoint?.() || '') }) };
}

module.exports = {
  PENNY_OPENAI_FIDELITY,
  PENNY_OPENAI_MODEL_ID,
  PENNY_OPENAI_WARNINGS,
  capabilityDocument,
  createPennyOpenAiFacade,
  normalizeRequest,
  openAiError,
};
