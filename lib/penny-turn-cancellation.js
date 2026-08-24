const CANCELLATION_SURFACES = Object.freeze([
  'provider',
  'tools',
  'speech',
  'playback',
  'persistence',
  'adapter-output',
]);

function createTurnCancellationScope({ turnId = '', now = () => Date.now() } = {}) {
  const controller = new AbortController();
  const callbacks = new Map(CANCELLATION_SURFACES.map((surface) => [surface, new Set()]));
  let state = 'active';
  let reason = '';
  let cancelledAt = null;
  let terminalAt = null;

  function register(surface, callback) {
    if (!callbacks.has(surface)) throw new TypeError(`Unknown Penny cancellation surface: ${surface}`);
    if (typeof callback !== 'function') throw new TypeError('Cancellation callback must be a function');
    if (state === 'cancelled') {
      callback(reason);
      return () => {};
    }
    callbacks.get(surface).add(callback);
    return () => callbacks.get(surface).delete(callback);
  }

  function cancel(nextReason = 'client-cancelled') {
    if (state !== 'active') return false;
    state = 'cancelled';
    reason = String(nextReason || 'client-cancelled');
    cancelledAt = now();
    controller.abort(reason);
    for (const surface of CANCELLATION_SURFACES) {
      for (const callback of callbacks.get(surface)) {
        try { callback(reason); } catch {}
      }
      callbacks.get(surface).clear();
    }
    return true;
  }

  function complete() {
    if (state !== 'active') return false;
    state = 'completed';
    terminalAt = now();
    for (const set of callbacks.values()) set.clear();
    return true;
  }

  function canFinalize() {
    return state === 'active' && !controller.signal.aborted;
  }

  function snapshot() {
    return {
      turnId: String(turnId || ''),
      state,
      reason,
      cancelledAt,
      terminalAt,
      surfaces: [...CANCELLATION_SURFACES],
    };
  }

  return {
    controller,
    signal: controller.signal,
    register,
    cancel,
    complete,
    canFinalize,
    snapshot,
  };
}

module.exports = {
  CANCELLATION_SURFACES,
  createTurnCancellationScope,
};
