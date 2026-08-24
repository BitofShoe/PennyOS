function createTurnRegistryError(code, message, statusCode = 400, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function createPennyTurnRegistry({ now = () => Date.now() } = {}) {
  const active = new Map();

  function register({ turnId = '', sessionId = '', scope } = {}) {
    const id = String(turnId || '').trim();
    if (!id || !scope || typeof scope.cancel !== 'function') throw new TypeError('turn registry requires turnId and cancellation scope');
    if (active.has(id)) throw createTurnRegistryError('turn_in_progress', 'Turn is already active.', 409, { turnId: id });
    const entry = { turnId: id, sessionId: String(sessionId || ''), scope, registeredAt: now() };
    active.set(id, entry);
    return () => release(id, scope);
  }

  function release(turnId, scope = null) {
    const id = String(turnId || '').trim();
    const current = active.get(id);
    if (!current || (scope && current.scope !== scope)) return false;
    active.delete(id);
    return true;
  }

  function cancel(turnId, reason = 'client-cancelled') {
    const id = String(turnId || '').trim();
    const entry = active.get(id);
    if (!entry) throw createTurnRegistryError('turn_not_active', 'Turn is not active.', 404, { turnId: id });
    const cancelled = entry.scope.cancel(String(reason || 'client-cancelled'));
    return {
      turnId: id,
      sessionId: entry.sessionId,
      cancelled,
      state: entry.scope.snapshot?.().state || (cancelled ? 'cancelled' : 'unknown'),
    };
  }

  function list() {
    return [...active.values()].map((entry) => ({
      turnId: entry.turnId,
      sessionId: entry.sessionId,
      registeredAt: entry.registeredAt,
      state: entry.scope.snapshot?.().state || 'active',
    }));
  }

  return { register, release, cancel, list, size: () => active.size };
}

module.exports = { createPennyTurnRegistry, createTurnRegistryError };
