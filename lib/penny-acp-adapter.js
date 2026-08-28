'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');

const ACP_PROTOCOL_VERSION = 1;
const MAX_JSON_LINE_BYTES = 1024 * 1024;
const MAX_PROMPT_CHARS = 1024 * 1024;
const MAX_STREAM_BYTES = 16 * 1024 * 1024;

class AcpRequestError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'AcpRequestError';
    this.code = code;
    this.data = data;
  }
}

function invalid(message, data) {
  return new AcpRequestError(-32602, message, data);
}

function normalizeEndpoint(value) {
  const endpoint = new URL(String(value || ''));
  if (endpoint.protocol !== 'http:' || endpoint.username || endpoint.password || !['127.0.0.1', '::1', '[::1]', 'localhost'].includes(endpoint.hostname)) {
    throw new Error('Penny ACP only connects to an explicit loopback HTTP runtime.');
  }
  if (!['', '/'].includes(endpoint.pathname)) throw new Error('Penny ACP endpoint must not contain a path.');
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');
  endpoint.search = '';
  endpoint.hash = '';
  return endpoint.toString().replace(/\/$/, '');
}

function isAbsoluteDirectory(value) {
  return typeof value === 'string' && path.isAbsolute(value);
}

function requireSessionId(value) {
  const id = String(value || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)) throw invalid('sessionId is invalid.');
  return id;
}

function modeState() {
  return {
    currentModeId: 'local',
    availableModes: [{
      id: 'local',
      name: 'Local Penny',
      description: 'PennyOS local-first conversation through the shared runtime.',
    }],
  };
}

function pennyMeta(extra = {}) {
  return {
    pennyos: {
      protocol: 'penny.client.v1',
      boundary: 'loopback-shared-runtime',
      filesystemAuthority: 'none',
      terminalAuthority: 'none',
      ...extra,
    },
  };
}

function publicHttpError(status, payload) {
  const source = payload?.error && typeof payload.error === 'object' ? payload.error : payload;
  const code = String(source?.code || `http_${status}`);
  const message = String(source?.message || payload?.error || `Penny returned HTTP ${status}.`);
  return new AcpRequestError(-32000, message, { pennyCode: code, httpStatus: status, retryable: source?.retryable === true });
}

class PennyAcpAdapter {
  constructor({ endpoint, token, cwd = process.cwd(), productVersion = '0.0.0', timeoutMs = 1_800_000, withApprovalToken } = {}) {
    this.endpoint = normalizeEndpoint(endpoint);
    this.token = String(token || '');
    if (!this.token) throw new Error('Penny ACP requires a scoped client token.');
    this.defaultCwd = path.resolve(cwd);
    this.productVersion = String(productVersion || '0.0.0');
    this.timeoutMs = Math.max(1_000, Number(timeoutMs) || 1_800_000);
    this.withApprovalToken = withApprovalToken;
    this.initialized = false;
    this.sessions = new Map();
    this.active = new Map();
    this.notify = async () => {};
    this.requestClient = async () => { throw new Error('ACP client requests are unavailable.'); };
  }

  bindPeer({ notify, request }) {
    this.notify = notify;
    this.requestClient = request;
  }

  async http(method, route, body, { token = this.token, signal, turnId, accept = 'application/json' } = {}) {
    const headers = {
      Accept: accept,
      Authorization: `Bearer ${token}`,
      'X-Penny-Protocol-Version': 'penny.client.v1',
    };
    if (turnId) headers['X-Penny-Turn-Id'] = turnId;
    let encoded;
    if (body !== undefined) {
      encoded = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${this.endpoint}${route}`, { method, headers, body: encoded, signal });
    const protocol = response.headers.get('x-penny-protocol-version');
    if (protocol && protocol !== 'penny.client.v1') {
      throw new AcpRequestError(-32000, `Penny runtime protocol ${protocol} is not supported.`, { pennyCode: 'runtime_protocol_incompatible' });
    }
    return response;
  }

  async json(method, route, body, options) {
    const response = await this.http(method, route, body, options);
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) throw publicHttpError(response.status, payload);
    return payload;
  }

  assertSessionSetup(params, { requireId = false } = {}) {
    if (!isAbsoluteDirectory(params?.cwd)) throw invalid('cwd must be an absolute path.');
    if (requireId) requireSessionId(params?.sessionId);
    if (Array.isArray(params?.additionalDirectories) && params.additionalDirectories.length) {
      throw invalid('Penny ACP does not advertise additional workspace directories.');
    }
    if (Array.isArray(params?.mcpServers) && params.mcpServers.length) {
      throw invalid('Penny ACP does not advertise MCP server delegation.');
    }
  }

  rememberSession(id, cwd) {
    this.sessions.set(id, { cwd: path.resolve(cwd), mode: 'local' });
  }

  async initialize(params = {}) {
    if (!Number.isInteger(params.protocolVersion)) throw invalid('protocolVersion must be an integer.');
    this.initialized = true;
    return {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
        sessionCapabilities: { list: {}, resume: {}, close: {} },
      },
      agentInfo: { name: 'pennyos', title: 'PennyOS', version: this.productVersion },
      _meta: pennyMeta({ acpSchema: 'stable-v1', requestedProtocolVersion: params.protocolVersion }),
    };
  }

  requireInitialized() {
    if (!this.initialized) throw new AcpRequestError(-32600, 'initialize must complete before other ACP methods.');
  }

  async newSession(params = {}) {
    this.assertSessionSetup(params);
    const id = `acp_${crypto.randomUUID().replace(/-/g, '')}`;
    const payload = await this.json('POST', '/api/penny/sessions', { sessionId: id, source: 'penny-acp', cwd: path.resolve(params.cwd) });
    const sessionId = requireSessionId(payload?.session?.id || id);
    this.rememberSession(sessionId, params.cwd);
    return { sessionId, modes: modeState(), _meta: pennyMeta({ revision: payload?.session?.revision || 1 }) };
  }

  async getSession(sessionId) {
    const id = requireSessionId(sessionId);
    const payload = await this.json('GET', `/api/penny/sessions/${encodeURIComponent(id)}`);
    return payload?.session;
  }

  async replaySession(sessionId, session) {
    for (const message of Array.isArray(session?.messages) ? session.messages : []) {
      const text = String(message?.content || '');
      if (!text) continue;
      const sessionUpdate = message.role === 'assistant' ? 'agent_message_chunk' : 'user_message_chunk';
      await this.notify('session/update', {
        sessionId,
        update: { sessionUpdate, content: { type: 'text', text }, _meta: pennyMeta({ replay: true, messageId: message.id || '' }) },
      });
    }
  }

  async loadSession(params = {}) {
    this.assertSessionSetup(params, { requireId: true });
    const session = await this.getSession(params.sessionId);
    if (session?.cwd && path.resolve(session.cwd) !== path.resolve(params.cwd)) throw invalid('cwd does not match the stored session working directory.');
    this.rememberSession(params.sessionId, params.cwd);
    await this.replaySession(params.sessionId, session);
    return { modes: modeState(), _meta: pennyMeta({ revision: session?.revision || 0, replayed: true }) };
  }

  async resumeSession(params = {}) {
    this.assertSessionSetup(params, { requireId: true });
    const session = await this.getSession(params.sessionId);
    if (session?.cwd && path.resolve(session.cwd) !== path.resolve(params.cwd)) throw invalid('cwd does not match the stored session working directory.');
    this.rememberSession(params.sessionId, params.cwd);
    return { modes: modeState(), _meta: pennyMeta({ revision: session?.revision || 0, replayed: false }) };
  }

  async listSessions(params = {}) {
    if (params.cursor) throw invalid('Penny ACP session/list does not expose pagination cursors.');
    if (params.cwd != null && !isAbsoluteDirectory(params.cwd)) throw invalid('cwd must be an absolute path.');
    const payload = await this.json('GET', '/api/penny/sessions?limit=100');
    const requestedCwd = params.cwd ? path.resolve(params.cwd) : '';
    const sessions = (Array.isArray(payload?.sessions) ? payload.sessions : []).map((session) => {
      const remembered = this.sessions.get(session.id);
      const cwd = session.cwd || remembered?.cwd || this.defaultCwd;
      return {
        sessionId: session.id,
        cwd,
        title: session.title || null,
        updatedAt: session.updatedAt || null,
        _meta: pennyMeta({ revision: session.revision || 0, cwdSource: remembered ? 'connection' : 'adapter-default' }),
      };
    }).filter((session) => !requestedCwd || path.resolve(session.cwd) === requestedCwd);
    return { sessions, _meta: pennyMeta({ maximumReturned: 100 }) };
  }

  async closeSession(params = {}) {
    const sessionId = requireSessionId(params.sessionId);
    await this.cancel({ sessionId, reason: 'session-close' });
    this.sessions.delete(sessionId);
    return { _meta: pennyMeta({ transcriptDeleted: false }) };
  }

  async setMode(params = {}) {
    const sessionId = requireSessionId(params.sessionId);
    if (params.modeId !== 'local') throw invalid('Penny ACP only advertises the local mode.');
    const current = this.sessions.get(sessionId);
    if (!current) await this.getSession(sessionId);
    this.sessions.set(sessionId, { ...(current || { cwd: this.defaultCwd }), mode: 'local' });
    await this.notify('session/update', { sessionId, update: { sessionUpdate: 'current_mode_update', currentModeId: 'local' } });
    return {};
  }

  promptText(blocks) {
    if (!Array.isArray(blocks) || !blocks.length) throw invalid('prompt must contain at least one content block.');
    const parts = [];
    for (const block of blocks) {
      if (block?.type === 'text') parts.push(String(block.text || ''));
      else if (block?.type === 'resource_link') {
        const uri = String(block.uri || '').trim();
        const name = String(block.name || block.title || 'linked resource').replace(/\s+/g, ' ').trim();
        if (!uri || /[\u0000-\u001f\u007f]/.test(uri)) throw invalid('resource_link blocks require a valid URI without control characters.');
        try { new URL(uri); } catch { throw invalid('resource_link blocks require an absolute URI.'); }
        parts.push(`[Linked resource supplied by the ACP client; Penny did not fetch it: ${name} (${uri})]`);
      } else {
        throw invalid(`Content block type ${String(block?.type || 'unknown')} is not supported by the advertised Penny ACP capabilities.`);
      }
    }
    const text = parts.join('\n\n').trim();
    if (!text) throw invalid('prompt text is empty.');
    if (text.length > MAX_PROMPT_CHARS) throw invalid(`prompt exceeds ${MAX_PROMPT_CHARS} characters.`);
    return text;
  }

  async pendingWrites() {
    const payload = await this.json('GET', '/api/penny/workspace-writes');
    return Array.isArray(payload?.pending) ? payload.pending : [];
  }

  toolKind(name) {
    if (/search/i.test(name)) return 'search';
    if (/read|inspect|list|status/i.test(name)) return 'read';
    if (/write|replace|insert|edit/i.test(name)) return 'edit';
    if (/run|check|execute/i.test(name)) return 'execute';
    return 'other';
  }

  async handleToolEvent(sessionId, event, toolCalls) {
    const name = String(event.name || 'penny_tool');
    if (event.state === 'running') {
      const toolCallId = `tool_${crypto.randomUUID().replace(/-/g, '')}`;
      const record = { toolCallId, name };
      toolCalls.push(record);
      await this.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'tool_call', toolCallId, name, title: String(event.label || `Using ${name}`),
          kind: this.toolKind(name), status: 'in_progress', _meta: pennyMeta({ source: 'penny-runtime-stream' }),
        },
      });
      return;
    }
    const record = [...toolCalls].reverse().find((item) => item.name === name && !item.done);
    if (!record) return;
    record.done = true;
    // Tool-card slice: forward the bounded `output` the tool loop attached
    // (whitelisted tools only, e.g. run_shell stdout/stderr/exit) so clients
    // render real command results on the card. Absent = event bytes identical
    // to pre-slice for every other tool.
    const cardOutput = event.output && typeof event.output === 'object' ? event.output : null;
    await this.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call_update', toolCallId: record.toolCallId,
        status: event.ok === false ? 'failed' : 'completed', title: String(event.label || name),
        rawOutput: { ok: event.ok !== false, ...(cardOutput ? { output: cardOutput } : {}) }, _meta: pennyMeta({ source: 'penny-runtime-stream' }),
      },
    });
  }

  async parseEventStream(response, onEvent) {
    if (!response.ok) {
      let payload;
      try { payload = await response.json(); } catch { payload = null; }
      throw publicHttpError(response.status, payload);
    }
    if (!response.body) throw new AcpRequestError(-32000, 'Penny returned no event stream.', { pennyCode: 'stream_missing' });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let bytes = 0;
    const consume = async (frame) => {
      let event = 'message';
      const data = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (!data.length) return;
      let payload;
      try { payload = JSON.parse(data.join('\n')); } catch { throw new AcpRequestError(-32000, 'Penny returned malformed stream JSON.', { pennyCode: 'invalid_stream_event' }); }
      await onEvent(event, payload);
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_STREAM_BYTES) throw new AcpRequestError(-32000, 'Penny stream exceeded the ACP safety limit.', { pennyCode: 'stream_too_large' });
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        await consume(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await consume(buffer);
  }

  async resolvePendingWrite(sessionId, pending) {
    const toolCallId = `write_${pending.id}`;
    await this.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call', toolCallId, name: pending.operation || 'workspace_write',
        title: pending.summary || `Review workspace write for ${pending.path}`,
        kind: 'edit', status: 'pending', rawInput: {
          pendingWriteId: pending.id, path: pending.path, operation: pending.operation,
          bytes: pending.bytes, patch: pending.patch,
        }, _meta: pennyMeta({ approvalBoundary: 'explicit-client-permission' }),
      },
    });
    const response = await this.requestClient('session/request_permission', {
      sessionId,
      toolCall: {
        toolCallId, name: pending.operation || 'workspace_write',
        title: pending.summary || `Review workspace write for ${pending.path}`,
        kind: 'edit', status: 'pending', rawInput: { pendingWriteId: pending.id, path: pending.path, patch: pending.patch },
      },
      options: [
        { optionId: 'allow_once', name: 'Apply this staged write once', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'Reject and discard this staged write', kind: 'reject_once' },
      ],
      _meta: pennyMeta({ credentialScope: 'workspace-approve', directWrite: false }),
    });
    const selected = response?.outcome?.outcome === 'selected' ? response.outcome.optionId : '';
    if (!['allow_once', 'reject_once'].includes(selected)) {
      await this.notify('session/update', { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: { applied: false, pendingRetained: true, reason: 'permission-cancelled' } } });
      return;
    }
    if (typeof this.withApprovalToken !== 'function') throw new AcpRequestError(-32000, 'Workspace approval credential broker is unavailable.', { pennyCode: 'approval_broker_unavailable' });
    const action = selected === 'allow_once' ? 'approve' : 'deny';
    const result = await this.withApprovalToken((token) => this.json('POST', `/api/penny/workspace-writes/${action}`, { id: pending.id }, { token }));
    await this.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call_update', toolCallId,
        status: selected === 'allow_once' ? 'completed' : 'failed',
        rawOutput: { applied: selected === 'allow_once', denied: selected === 'reject_once', write: result?.write || null },
        _meta: pennyMeta({ oneTimeCredentialRevoked: true }),
      },
    });
  }

  async resolveShellApproval(sessionId, pending) {
    // The runtime parked a run_shell ask and is blocking the turn stream
    // until /api/penny/shell-approvals/resolve settles it. Render the ask as
    // an ACP permission request; map the selection to a resolve decision.
    const toolCallId = `shell_${pending.id}`;
    const command = String(pending.command || '');
    const suggestedPrefix = String(pending.suggestedPrefix || '').trim()
      || command.trim().split(/\s+/).slice(0, 2).join(' ');
    await this.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call', toolCallId, name: 'run_shell',
        title: `Run shell command: ${command}`,
        kind: 'execute', status: 'pending',
        rawInput: { approvalId: pending.id, command, cwd: pending.cwd || null, risk: pending.risk || 'plain', reason: pending.reason || '', suggestedPrefix },
        _meta: pennyMeta({ approvalBoundary: 'explicit-client-permission' }),
      },
    });
    const options = [
      { optionId: 'shell_once', name: `Run this command once: ${command}`, kind: 'allow_once' },
    ];
    if (suggestedPrefix) {
      options.push({ optionId: 'shell_session', name: `Always allow "${suggestedPrefix} …" this session`, kind: 'allow_always' });
    }
    options.push({ optionId: 'shell_deny', name: 'Deny — do not run', kind: 'reject_once' });
    let selected = '';
    let decision = 'deny';
    try {
      const response = await this.requestClient('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId, name: 'run_shell',
          title: `Run shell command: ${command}`,
          kind: 'execute', status: 'pending',
          rawInput: { command, cwd: pending.cwd || null, risk: pending.risk || 'plain', reason: pending.reason || '' },
        },
        options,
        _meta: pennyMeta({ credentialScope: 'workspace-approve', shellApprovalId: pending.id }),
      });
      selected = response?.outcome?.outcome === 'selected' ? String(response.outcome.optionId || '') : '';
      if (selected === 'shell_once') decision = 'once';
      else if (selected === 'shell_session') decision = 'session';
    } catch {
      decision = 'deny';
    }
    let settled = false;
    try {
      // The resolve route requires the workspace-approve scope (same trust
      // class as staged-write approvals); the base CLI token lacks it, so
      // borrow the same one-time credential broker the write flow uses.
      const resolve = async (token) => this.json('POST', '/api/penny/shell-approvals/resolve', {
        id: pending.id,
        // The runtime's sessionId from the park event is the capability scope;
        // the ACP session id may be a different (cli_*) alias.
        ...(pending.sessionId ? { sessionId: pending.sessionId } : {}),
        decision,
        ...(decision === 'session' ? { prefix: suggestedPrefix } : {}),
      }, { token });
      if (typeof this.withApprovalToken === 'function') await this.withApprovalToken(resolve);
      else await resolve(this.token);
      settled = true;
    } catch {
      // 404/409: the ask already settled (timeout/cancel); nothing to resolve.
    }
    await this.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call_update', toolCallId,
        status: decision === 'deny' ? 'failed' : 'completed',
        rawOutput: { decision, resolvedByClient: settled, approvalId: pending.id },
        _meta: pennyMeta({ oneTimeCredentialRevoked: false }),
      },
    });
  }

  async prompt(params = {}) {
    const sessionId = requireSessionId(params.sessionId);
    if (this.active.has(sessionId)) throw new AcpRequestError(-32600, 'A prompt is already active for this session.');
    const text = this.promptText(params.prompt);
    const session = await this.getSession(sessionId);
    const before = new Set((await this.pendingWrites()).map((item) => item.id));
    const controller = new AbortController();
    const turnId = `acp_turn_${crypto.randomUUID().replace(/-/g, '')}`;
    const active = { controller, turnId, cancelled: false };
    this.active.set(sessionId, active);
    const timer = setTimeout(() => controller.abort(new Error('Penny ACP prompt timed out.')), this.timeoutMs);
    const toolCalls = [];
    let stopReason = 'end_turn';
    let donePayload = null;
    try {
      const response = await this.http('POST', `/api/penny/sessions/${encodeURIComponent(sessionId)}/turn`, {
        messages: [{ role: 'user', content: text }],
        expectedRevision: Number(session?.revision || 0),
        idempotencyKey: `acp_${crypto.randomUUID().replace(/-/g, '')}`,
        stream: true,
        // run_shell v1: this adapter renders approval.shell prompts via
        // session/request_permission, so it declares the capability. Turns
        // without this flag are denied shell commands fail-closed server-side.
        capabilities: { shellApproval: true },
      }, { signal: controller.signal, turnId, accept: 'text/event-stream' });
      await this.parseEventStream(response, async (event, payload) => {
        if (event === 'message.delta') {
          const content = String(payload?.content || '');
          if (content) await this.notify('session/update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: content }, _meta: pennyMeta({ turnId }) } });
        } else if (event === 'tool') await this.handleToolEvent(sessionId, payload, toolCalls);
        else if (event === 'approval.shell') {
          // The turn stream is blocked server-side until this settles; run it
          // inline so the permission prompt serializes with the rest of the
          // turn's updates (matches the workspace-writes post-pass shape,
          // except the park happens mid-turn, not after it).
          await this.resolveShellApproval(sessionId, payload);
        }
        else if (event === 'done') donePayload = payload;
        else if (event === 'cancelled') stopReason = 'cancelled';
        else if (event === 'error') throw publicHttpError(500, payload);
      });
      if (active.cancelled || controller.signal.aborted) stopReason = 'cancelled';
      if (stopReason !== 'cancelled') {
        const after = await this.pendingWrites();
        for (const pending of after.filter((item) => !before.has(item.id))) await this.resolvePendingWrite(sessionId, pending);
      }
      return { stopReason, _meta: pennyMeta({ turnId, readiness: donePayload?.meta?.readiness || null, tools: donePayload?.meta?.toolsUsed || [] }) };
    } catch (error) {
      if (active.cancelled || error?.name === 'AbortError') return { stopReason: 'cancelled', _meta: pennyMeta({ turnId }) };
      throw error;
    } finally {
      clearTimeout(timer);
      this.active.delete(sessionId);
    }
  }

  async cancel(params = {}) {
    const sessionId = requireSessionId(params.sessionId);
    const active = this.active.get(sessionId);
    if (!active) return;
    active.cancelled = true;
    void this.json('POST', `/api/penny/turns/${encodeURIComponent(active.turnId)}/cancel`, { reason: params.reason || 'acp-client-cancelled' }).catch(() => {});
    active.controller.abort();
  }

  async dispatch(method, params) {
    if (method === 'initialize') return this.initialize(params);
    this.requireInitialized();
    if (method === 'session/new') return this.newSession(params);
    if (method === 'session/load') return this.loadSession(params);
    if (method === 'session/list') return this.listSessions(params);
    if (method === 'session/resume') return this.resumeSession(params);
    if (method === 'session/close') return this.closeSession(params);
    if (method === 'session/set_mode') return this.setMode(params);
    if (method === 'session/prompt') return this.prompt(params);
    throw new AcpRequestError(-32601, `Method not found: ${method}`);
  }

  async notification(method, params) {
    if (method === 'session/cancel') return this.cancel(params);
    if (method === '$/cancel_request') return;
  }
}

function createStdioPeer(adapter, { input = process.stdin, output = process.stdout, errorOutput = process.stderr } = {}) {
  let nextRequestId = 1;
  const pending = new Map();
  const inFlight = new Set();
  let writeQueue = Promise.resolve();
  const write = (message) => {
    const line = `${JSON.stringify(message)}\n`;
    writeQueue = writeQueue.then(() => new Promise((resolve, reject) => output.write(line, (error) => error ? reject(error) : resolve())));
    return writeQueue;
  };
  const notify = (method, params) => write({ jsonrpc: '2.0', method, params });
  const request = (method, params) => {
    const id = `penny_${nextRequestId++}`;
    return new Promise((resolve, reject) => {
      pending.set(String(id), { resolve, reject });
      write({ jsonrpc: '2.0', id, method, params }).catch(reject);
    });
  };
  adapter.bindPeer({ notify, request });

  const respondError = (id, error) => write({
    jsonrpc: '2.0', id,
    error: {
      code: Number.isInteger(error?.code) ? error.code : -32603,
      message: String(error?.message || 'Internal error'),
      ...(error?.data !== undefined ? { data: error.data } : {}),
    },
  });
  const handle = async (message) => {
    if (!message || message.jsonrpc !== '2.0' || typeof message !== 'object' || Array.isArray(message)) {
      await respondError(message?.id ?? null, new AcpRequestError(-32600, 'Invalid Request'));
      return;
    }
    if (message.method === undefined && Object.prototype.hasOwnProperty.call(message, 'id')) {
      const waiter = pending.get(String(message.id));
      if (!waiter) return;
      pending.delete(String(message.id));
      if (message.error) waiter.reject(new AcpRequestError(message.error.code || -32000, message.error.message || 'Client request failed.', message.error.data));
      else waiter.resolve(message.result);
      return;
    }
    if (typeof message.method !== 'string') {
      await respondError(message.id ?? null, new AcpRequestError(-32600, 'Invalid Request'));
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(message, 'id')) {
      try { await adapter.notification(message.method, message.params || {}); } catch (error) { errorOutput.write(`Penny ACP notification error: ${error.message}\n`); }
      return;
    }
    try {
      const result = await adapter.dispatch(message.method, message.params || {});
      await write({ jsonrpc: '2.0', id: message.id, result: result ?? {} });
    } catch (error) {
      await respondError(message.id, error);
    }
  };

  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (Buffer.byteLength(line, 'utf8') > MAX_JSON_LINE_BYTES) {
      void respondError(null, new AcpRequestError(-32700, 'JSON-RPC line exceeds the safety limit.'));
      return;
    }
    let message;
    try { message = JSON.parse(line); } catch {
      void respondError(null, new AcpRequestError(-32700, 'Parse error'));
      return;
    }
    const operation = handle(message).finally(() => inFlight.delete(operation));
    inFlight.add(operation);
  });
  lines.on('close', () => {
    for (const active of adapter.active.values()) active.controller.abort();
    for (const waiter of pending.values()) waiter.reject(new Error('ACP connection closed.'));
    pending.clear();
  });
  return {
    closed: new Promise((resolve) => lines.once('close', () => {
      Promise.allSettled([...inFlight]).then(() => writeQueue).finally(resolve);
    })),
  };
}

module.exports = {
  ACP_PROTOCOL_VERSION,
  AcpRequestError,
  PennyAcpAdapter,
  createStdioPeer,
  normalizeEndpoint,
};
