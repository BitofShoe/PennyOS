const assert = require('node:assert/strict');
const test = require('node:test');
const { buildToolContextPayload } = require('../lib/penny-tool-context');

test('Qwen tool prompts keep late verification guidance in a leading system message', () => {
  const user = { role: 'user', content: 'Read the fixture.' };
  const assistant = { role: 'assistant', tool_calls: [{ id: 'read-fixture' }] };
  const receipt = { role: 'tool', tool_call_id: 'read-fixture', content: '{"ok":true}' };
  const prompt = buildToolContextPayload([
    { role: 'system', content: 'You are Penny.' }, user, assistant, receipt,
    { role: 'system', content: 'Automatic verification completed. Report the outcome.' },
  ], 1024, 'tool-step', user.content, 'unsloth/qwen3.8-27b@q3_k_xl');
  assert.deepEqual(prompt.messages, [
    { role: 'system', content: 'You are Penny.\n\nAutomatic verification completed. Report the outcome.' },
    user, assistant, receipt,
  ]);
});

test('tool context retains the active user request and a complete latest tool exchange', () => {
  const active = { role: 'user', content: 'Read the PennyOS help title.' };
  const latestCall = {
    role: 'assistant',
    content: '',
    tool_calls: [{ id: 'latest', type: 'function', function: { name: 'read_project_file', arguments: '{}' } }],
  };
  const latestResult = { role: 'tool', tool_call_id: 'latest', content: 'PennyOS Help' };
  const controller = { role: 'user', content: 'Tool-loop controller note: answer from the evidence.' };
  const messages = [
    { role: 'system', content: 'You are Penny.' },
    { role: 'user', content: 'Old task '.repeat(400) },
    active,
    { role: 'assistant', tool_calls: [{ id: 'older' }] },
    { role: 'tool', tool_call_id: 'older', content: 'Old result '.repeat(400) },
    latestCall,
    controller,
    latestResult,
  ];
  const payload = buildToolContextPayload(messages, 210, 'test', active.content);
  assert.deepEqual(payload.messages, [messages[0], active, latestCall, latestResult, controller]);
});

test('tool context reports insufficient space instead of silently dropping the active request', () => {
  const active = { role: 'user', content: 'Current request '.repeat(400) };
  assert.throws(
    () => buildToolContextPayload([active], 32, 'test', active.content),
    { code: 'context_budget_exhausted' },
  );
});
