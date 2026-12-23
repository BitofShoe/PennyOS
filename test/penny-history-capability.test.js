const test = require('node:test');
const assert = require('node:assert/strict');

const {
  LATENCY_BUDGETS,
  LATENCY_CLASSES,
} = require('../lib/penny-latency-budget');
const {
  HISTORY_CAPABILITY_REASON_CODE,
  isHistoryCapabilityQuestion,
  buildHistoryBudgetSnapshot,
  buildHistoryCapabilityReply,
  resolveHistoryCapabilityIntent,
} = require('../lib/penny-history-capability');

const POSITIVE_FIXTURES = Object.freeze([
  'How many recent turns do you remember?',
  'Do you always remember the last five turns?',
  'How many messages from our conversation do you include in your prompt?',
  'What is your conversation history window?',
  'Do you retain our whole chat?',
  'Explain how your memory architecture works.',
  'How does Penny’s recent-message history work?',
]);

const NEGATIVE_FIXTURES = Object.freeze([
  'What do you remember about the copper rabbit?',
  'Do you remember where I left my notebook?',
  'Explain the architecture in ARCHITECTURE.md.',
  'Keep the last paragraph and rewrite the first one.',
  'Always keep the last five messages in the audit log.',
  'How many messages did I send yesterday?',
]);

test('history capability classifier covers architecture and numeric-boundary paraphrases', () => {
  for (const prompt of POSITIVE_FIXTURES) {
    assert.equal(isHistoryCapabilityQuestion(prompt), true, prompt);
  }
  for (const prompt of NEGATIVE_FIXTURES) {
    assert.equal(isHistoryCapabilityQuestion(prompt), false, prompt);
  }
});

test('history budget snapshot derives current message-entry limits from runtime policy', () => {
  const snapshot = buildHistoryBudgetSnapshot();
  // History is limited by the model's context window, not by a message count.
  assert.deepEqual(snapshot.map((item) => item.contextMode), Array(4).fill('adaptive-live-window'));
  assert.ok(snapshot.every((item) => item.recentMessageEntries === null));
});

test('history capability reply describes the live context window and authority boundaries', () => {
  const reply = buildHistoryCapabilityReply();
  assert.match(reply, /do not have one fixed .*last N turns.* rule/i);
  assert.match(reply, /live context window/i);
  assert.match(reply, /canonical-memory question can still suppress stale conversation/i);
  assert.match(reply, /Explicit remembered facts are a separate canonical layer/i);
  assert.match(reply, /archive\/session retrieval is advisory/i);
  assert.match(reply, /not a promise/i);
  assert.doesNotMatch(reply, /\blast five turns\b/i);
});

test('history capability intent is deterministic and stable over repeated fixtures', () => {
  for (let repetition = 0; repetition < 12; repetition += 1) {
    for (const prompt of POSITIVE_FIXTURES) {
      const intent = resolveHistoryCapabilityIntent(prompt);
      assert.ok(intent, `${repetition}: ${prompt}`);
      assert.equal(intent.kind, 'deterministic_reply');
      assert.equal(intent.name, 'answer_history_capability');
      assert.equal(intent.reasonCode, HISTORY_CAPABILITY_REASON_CODE);
      assert.equal(intent.text, buildHistoryCapabilityReply());
      assert.doesNotMatch(intent.text, /\blast five turns\b/i);
    }
  }
});
