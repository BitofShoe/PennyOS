const test = require('node:test');
const assert = require('node:assert/strict');

const { runPennyClientProtocolConformance } = require('../scripts/qa-penny-client-protocol-v1');

test('penny.client.v1 black-box harness passes against a disposable server and mock provider', async () => {
  const receipt = await runPennyClientProtocolConformance();
  assert.equal(receipt.mode, 'disposable-server-mock-provider');
  assert.deepEqual(receipt.modelStateOperations, []);
  assert.equal(receipt.summary.pass, true, JSON.stringify(receipt.cases));
  assert.equal(receipt.summary.total, 9);
  assert.equal(receipt.cases.find(({ id }) => id === 'cancel-no-stale-finalization').pass, true);
  assert.equal(receipt.cases.find(({ id }) => id === 'stream-success').events.filter((event) => event === 'done').length, 1);
  assert.deepEqual(receipt.cases.find(({ id }) => id === 'provider-failure').events.slice(-1), ['error']);
  assert.equal(receipt.cases.find(({ id }) => id === 'cross-client-session-turn').messageCount, 2);
  assert.deepEqual(receipt.cases.find(({ id }) => id === 'cancel-api-no-stale-finalization').events.slice(-1), ['cancelled']);
});
