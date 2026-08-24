const test = require('node:test');
const assert = require('node:assert/strict');

const { createTurnCancellationScope } = require('../lib/penny-turn-cancellation');
const { createPennyTurnRegistry } = require('../lib/penny-turn-registry');

test('turn registry cancels the exact active scope and releases by identity', () => {
  const registry = createPennyTurnRegistry({ now: () => 42 });
  const scope = createTurnCancellationScope({ turnId: 'turn-one' });
  const unregister = registry.register({ turnId: 'turn-one', sessionId: 'session-one', scope });
  assert.deepEqual(registry.list(), [{ turnId: 'turn-one', sessionId: 'session-one', registeredAt: 42, state: 'active' }]);
  assert.deepEqual(registry.cancel('turn-one', 'user-stop'), { turnId: 'turn-one', sessionId: 'session-one', cancelled: true, state: 'cancelled' });
  assert.equal(scope.signal.aborted, true);
  assert.equal(unregister(), true);
  assert.equal(registry.size(), 0);
});

test('turn registry refuses duplicate active ids and unknown cancellation', () => {
  const registry = createPennyTurnRegistry();
  registry.register({ turnId: 'turn-one', scope: createTurnCancellationScope({ turnId: 'turn-one' }) });
  assert.throws(
    () => registry.register({ turnId: 'turn-one', scope: createTurnCancellationScope({ turnId: 'turn-one' }) }),
    (error) => error.code === 'turn_in_progress' && error.statusCode === 409,
  );
  assert.throws(() => registry.cancel('missing'), (error) => error.code === 'turn_not_active' && error.statusCode === 404);
});
