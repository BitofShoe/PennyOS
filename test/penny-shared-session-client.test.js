const test = require('node:test');
const assert = require('node:assert/strict');

const modulePromise = import('../public/js/penny-shared-session-client.mjs');

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values,
  };
}

test('feature flag is explicit and persists its selected state', async () => {
  const { SHARED_SESSION_FLAG_KEY, isSharedSessionFeatureEnabled } = await modulePromise;
  const store = storage();
  assert.equal(isSharedSessionFeatureEnabled({ locationRef: { search: '?pennySharedSessions=1' }, storageRef: store }), true);
  assert.equal(store.getItem(SHARED_SESSION_FLAG_KEY), '1');
  assert.equal(isSharedSessionFeatureEnabled({ locationRef: { search: '' }, storageRef: store }), true);
  assert.equal(isSharedSessionFeatureEnabled({ locationRef: { search: '?pennySharedSessions=0' }, storageRef: store }), false);
});

test('one-time migration backs up localStorage and can restore it during the window', async () => {
  const { SHARED_SESSION_BACKUP_KEY, createSharedSessionClient } = await modulePromise;
  const original = JSON.stringify({ memory: { sessionId: 'penny-local-old' }, messages: [{ role: 'user', content: 'Old local text' }] });
  const store = storage({ 'penny:v3': original, 'penny:shared-sessions-enabled': '1' });
  const requests = [];
  const apiFetch = async (url, options = {}) => {
    requests.push([url, options]);
    if (url === '/api/penny/capabilities') return { ok: true, json: async () => ({ features: { sessions: { state: 'available' } } }) };
    if (url === '/api/penny/sessions/penny-local-old') return { ok: false, status: 404, json: async () => ({}) };
    if (url === '/api/penny/sessions/migrate-localstorage') return { ok: true, json: async () => ({ session: { id: 'penny-local-old', revision: 1, messages: [{ role: 'user', content: 'Old local text' }] } }) };
    throw new Error(`Unexpected request ${url}`);
  };
  const client = createSharedSessionClient({ apiFetch, storageRef: store, locationRef: { search: '' }, now: () => new Date('2026-08-24T00:00:00.000Z') });
  const result = await client.bootstrap({ sessionId: 'penny-local-old', messages: [{ role: 'user', content: 'Old local text' }] });
  assert.equal(result.migrated, true);
  assert.equal(store.getItem(SHARED_SESSION_BACKUP_KEY), original);
  store.setItem('penny:v3', '{"new":"shared"}');
  assert.equal(client.restoreLegacyBackup(), true);
  assert.equal(store.getItem('penny:v3'), original);
  assert.equal(client.isEnabled(), false);
});

test('shared turn descriptor carries revision and unique correlation without foreign controls', async () => {
  const { createSharedSessionClient } = await modulePromise;
  const store = storage({ 'penny:shared-sessions-enabled': '1' });
  const client = createSharedSessionClient({
    storageRef: store,
    locationRef: { search: '' },
    apiFetch: async (url) => {
      if (url === '/api/penny/capabilities') return { ok: true, json: async () => ({ features: { sessions: { state: 'available' } } }) };
      return { ok: true, json: async () => ({ session: { id: 'shared-one', revision: 7, messages: [] } }) };
    },
    createId: (prefix) => `${prefix}_fixed`,
  });
  await client.bootstrap({ sessionId: 'shared-one' });
  const descriptor = client.prepareTurn({ sessionId: 'shared-one', revision: 7, body: { messages: [{ role: 'user', content: 'Hello' }], stream: true } });
  assert.equal(descriptor.endpoint, '/api/penny/sessions/shared-one/turn?stream=1');
  assert.equal(descriptor.headers['X-Penny-Turn-Id'], 'turn_fixed');
  assert.equal(descriptor.body.expectedRevision, 7);
  assert.equal(descriptor.body.idempotencyKey, 'idem_fixed');
  assert.equal(Object.prototype.hasOwnProperty.call(descriptor.body, 'model'), false);
});
