'use strict';

// Shell approval context bridge for run_shell (shell tool v1).
//
// The runtime is the single choke point for shell execution: every approval
// decision is made here before any child process is created. This module owns
// the per-turn ambient context (AsyncLocalStorage) that carries the client's
// approval capability into the registry executor without threading parameters
// through five call layers, plus the pending-approval store that lets an ACP
// client answer a parked ask out-of-band over the resolve route.
//
// Capability law (accepted v1 decision): clients that did not declare
// shellApproval on the turn request are DENIED immediately — desktop and
// plain HTTP callers never silently execute and never hang waiting for UI
// that does not exist.

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');

const DEFAULT_APPROVAL_TIMEOUT_MS = 25 * 60 * 1000;

function normalizeToken(value) {
  return String(value || '').trim().toLowerCase();
}

function deriveCommandPrefix(command = '') {
  const tokens = String(command || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return '';
  return tokens.slice(0, 2).join(' ').toLowerCase();
}

function prefixMatchesGrant(command = '', prefix = '') {
  const normalizedCommand = normalizeToken(command);
  const normalizedPrefix = normalizeToken(prefix);
  if (!normalizedPrefix) return false;
  if (normalizedCommand === normalizedPrefix) return true;
  return normalizedCommand.startsWith(`${normalizedPrefix} `);
}

function createShellApprovalBridge({
  approvalTimeoutMs = Number(process.env.PENNY_SHELL_APPROVAL_TIMEOUT_MS || 0) || DEFAULT_APPROVAL_TIMEOUT_MS,
  now = () => Date.now(),
} = {}) {
  const storage = new AsyncLocalStorage();
  // sessionId -> Set<lowercased two-token prefixes granted for this session>.
  const sessionGrants = new Map();
  // approvalId -> pending record { id, sessionId, command, cwd, risk, reason, createdAt, resolve }
  const pending = new Map();

  function listSessionGrants(sessionId = '') {
    return Array.from(sessionGrants.get(String(sessionId || '')) || []);
  }

  function clearSessionGrants(sessionId = '') {
    return sessionGrants.delete(String(sessionId || ''));
  }

  function hasSessionGrant(sessionId = '', command = '', grantKey = '') {
    const grants = sessionGrants.get(String(sessionId || ''));
    if (!grants || !grants.size) return false;
    // Actions in other apps are allowed one by one, by a name no command can have.
    if (grantKey) return grants.has(grantKey);
    for (const prefix of grants) {
      if (prefixMatchesGrant(command, prefix)) return true;
    }
    return false;
  }

  function grantSessionPrefix(sessionId = '', command = '') {
    const prefix = deriveCommandPrefix(command);
    if (!prefix) return '';
    const key = String(sessionId || '');
    if (!sessionGrants.has(key)) sessionGrants.set(key, new Set());
    sessionGrants.get(key).add(prefix);
    return prefix;
  }

  function resolvePending({ id = '', decision = '', prefix = '' } = {}) {
    const record = pending.get(String(id || ''));
    if (!record) return null;
    pending.delete(record.id);
    const normalized = normalizeToken(decision);
    let outcome = 'cancelled';
    if (normalized === 'once' || normalized === 'allow_once' || normalized === 'shell_once') outcome = 'once';
    else if (normalized === 'session' || normalized === 'allow_always' || normalized === 'shell_session') outcome = 'session';
    else if (normalized === 'deny' || normalized === 'reject_once' || normalized === 'shell_deny') outcome = 'deny';
    let grantedPrefix = '';
    if (outcome === 'session' && record.grantKey) {
      if (!sessionGrants.has(record.sessionId)) sessionGrants.set(record.sessionId, new Set());
      sessionGrants.get(record.sessionId).add(record.grantKey);
    } else if (outcome === 'session') {
      grantedPrefix = normalizeToken(prefix) || deriveCommandPrefix(record.command);
      if (grantedPrefix) grantSessionPrefix(record.sessionId, grantedPrefix);
    }
    record.resolve({ outcome, prefix: grantedPrefix || deriveCommandPrefix(record.command) });
    return { id: record.id, sessionId: record.sessionId, command: record.command, decision: outcome };
  }

  function cancelPendingForSession(sessionId = '', reason = 'session-cancelled', turnId = '') {
    const cancelled = [];
    for (const [id, record] of [...pending.entries()]) {
      if (String(record.sessionId || '') !== String(sessionId || '')) continue;
      // A turn cancel settles its own session's asks; there is at most one
      // active turn per session (turn registry), so no cross-talk to guard.
      pending.delete(id);
      cancelled.push({ id, command: record.command });
      record.resolve({ outcome: 'cancelled', reason });
    }
    return cancelled;
  }

  /**
   * Ask the turn's client to approve one shell command. Resolves with
   * { outcome: 'once'|'session'|'deny'|'cancelled', prefix } — never throws.
   * Hard-blocked commands must be filtered out by the caller BEFORE this runs;
   * the store intentionally has no knowledge of the denylist.
   */
  function requestApproval(request = {}) {
    const context = storage.getStore();
    const command = String(request.command || '');
    if (!context || context.canApproveShell !== true || typeof context.emitApproval !== 'function') {
      // No approval-capable client on this turn: fail closed, immediately.
      return Promise.resolve({
        outcome: 'cancelled',
        reason: context ? 'client-cannot-approve' : 'no-shell-context',
      });
    }
    const sessionId = String(context.sessionId || '');
    if (hasSessionGrant(sessionId, command, request.grantKey)) {
      return Promise.resolve({ outcome: 'session-granted', prefix: '' });
    }
    const id = `shell_${crypto.randomUUID().replace(/-/g, '')}`;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pending.delete(id);
        resolve(outcome);
      };
      const record = {
        id,
        sessionId,
        turnId: String(context.turnId || ''),
        command,
        cwd: request.cwd || '',
        risk: request.risk || 'plain',
        reason: request.reason || '',
        grantKey: String(request.grantKey || ''),
        // For a page that was not there when she asked.
        suggestedPrefix: request.grantKey ? String(request.grantLabel || '') : deriveCommandPrefix(command),
        ...(request.kind ? { kind: request.kind, title: request.title || '' } : {}),
        createdAt: now(),
        resolve: (outcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(outcome);
        },
      };
      pending.set(id, record);
      const timer = setTimeout(() => {
        pending.delete(id);
        if (settled) return;
        settled = true;
        resolve({ outcome: 'cancelled', reason: 'approval-timeout' });
      }, Math.max(1000, Number(approvalTimeoutMs) || DEFAULT_APPROVAL_TIMEOUT_MS));
      // NOTE: intentionally NOT unref()'d — a parked approval must keep the
      // loop alive until it settles, or the process can exit while the turn
      // still expects the timer to fire.
      // Bind the settle handler to this pending record's session so a turn
      // cancel or client disconnect can settle it without resurrecting.
      record.settle = finish;
      try {
        context.emitApproval({
          type: 'approval.shell',
          id,
          command,
          cwd: request.cwd || null,
          risk: request.risk || 'plain',
          reason: request.reason || '',
          suggestedPrefix: record.suggestedPrefix,
          ...(request.kind ? { kind: request.kind, title: request.title || '' } : {}),
          sessionId,
          turnId: context.turnId || '',
        });
      } catch (error) {
        finish({ outcome: 'cancelled', reason: `approval-emit-failed: ${String(error?.message || error)}` });
      }
    });
  }

  function getPending(id = '') {
    return pending.get(String(id || '')) || null;
  }

  function listPending(sessionId = '') {
    const items = [];
    for (const record of pending.values()) {
      if (sessionId && String(record.sessionId || '') !== String(sessionId)) continue;
      items.push({
        id: record.id,
        sessionId: record.sessionId,
        command: record.command,
        cwd: record.cwd,
        risk: record.risk,
        reason: record.reason,
        suggestedPrefix: record.suggestedPrefix || '',
        ...(record.kind ? { kind: record.kind, title: record.title } : {}),
        createdAt: record.createdAt,
      });
    }
    return items;
  }

  /** Run fn with the per-turn shell context installed. */
  function withShellContext(context, fn) {
    const canApproveShell = context?.capabilities?.shellApproval === true;
    return storage.run(
      {
        sessionId: String(context?.sessionId || ''),
        turnId: String(context?.turnId || ''),
        capabilities: context?.capabilities || null,
        canApproveShell,
        emitApproval: context?.emitApproval || null,
      },
      fn,
    );
  }

  function getShellContext() {
    return storage.getStore() || null;
  }

  return {
    withShellContext,
    getShellContext,
    requestApproval,
    resolvePending,
    cancelPendingForSession,
    getPending,
    listPending,
    listSessionGrants,
    clearSessionGrants,
    hasSessionGrant,
    grantSessionPrefix,
    approvalTimeoutMs: Math.max(1000, Number(approvalTimeoutMs) || DEFAULT_APPROVAL_TIMEOUT_MS),
  };
}

module.exports = {
  createShellApprovalBridge,
  deriveCommandPrefix,
  prefixMatchesGrant,
  DEFAULT_APPROVAL_TIMEOUT_MS,
};
