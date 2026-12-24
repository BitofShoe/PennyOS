'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  defaultContextTokenBudget,
  estimateTokens,
  messageTokens,
  trimMessagesToTokenBudget,
} = require('../lib/penny-context-budget');

test('default budget: env override wins, sane fallback otherwise', () => {
  assert.equal(defaultContextTokenBudget({ PENNY_CONTEXT_TOKEN_BUDGET: '12345' }), 12345);
  assert.equal(defaultContextTokenBudget({}), 40000);
  assert.equal(defaultContextTokenBudget({ PENNY_CONTEXT_TOKEN_BUDGET: '0' }), 40000);
  assert.equal(defaultContextTokenBudget({ PENNY_CONTEXT_TOKEN_BUDGET: 'nonsense' }), 40000);
});

test('estimates count chars and base64 images', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('a'.repeat(40)), 10);
  const withImage = messageTokens({ role: 'user', images: [`data:image/jpeg;base64,${'A'.repeat(1600)}`] });
  const textOnly = messageTokens({ role: 'user', content: 'hi' });
  assert.ok(withImage > textOnly + 90, `image cost ${withImage} should swamp text ${textOnly}`);
});

test('small history passes through untouched', () => {
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
  ];
  const out = trimMessagesToTokenBudget(msgs, { budgetTokens: 4000 });
  assert.deepEqual(out, msgs);
  assert.notEqual(out, msgs, 'returns a copy');
});

test('oversized history trims oldest, keeps system + newest', () => {
  const big = 'x'.repeat(4000); // ~1000 tokens each
  const msgs = [{ role: 'system', content: 'penny persona' }];
  for (let i = 0; i < 10; i++) {
    msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}: ${big}` });
  }
  const out = trimMessagesToTokenBudget(msgs, { budgetTokens: 2500 });
  assert.equal(out[0].role, 'system');
  assert.equal(out[out.length - 1].content, msgs[msgs.length - 1].content);
  assert.ok(out.length < msgs.length);
  assert.ok(out.length >= 3, 'keeps as much recent tail as fits');
  const contents = out.map(m => m.content);
  const tailIdx = contents.indexOf(msgs[msgs.length - 1].content);
  assert.deepEqual(contents.slice(0, tailIdx).concat(contents.slice(tailIdx)), contents, 'order preserved');
  // contiguous recent tail: no gaps
  const startIdx = msgs.findIndex(m => m === out[1]);
  for (let i = 1; i < out.length; i++) assert.equal(out[i], msgs[startIdx + i - 1]);
});

test('multiple pinned system blocks all survive', () => {
  const big = 'y'.repeat(4000);
  const msgs = [
    { role: 'system', content: 'persona' },
    { role: 'system', content: 'playbook' },
    { role: 'user', content: big },
    { role: 'assistant', content: big },
    { role: 'tool', content: big },
    { role: 'user', content: 'final question' },
  ];
  const out = trimMessagesToTokenBudget(msgs, { budgetTokens: 1200 });
  const systems = out.filter(m => m.role === 'system');
  assert.equal(systems.length, 2);
  assert.equal(out[out.length - 1].content, 'final question');
});

test('huge newest message still rides (provider stays authority)', () => {
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'z'.repeat(400000) },
  ];
  const out = trimMessagesToTokenBudget(msgs, { budgetTokens: 100 });
  assert.deepEqual(out.map(m => m.role), ['system', 'user']);
});

test('server-level gate: buildLmStudioMessages trims long chats', () => {
  process.env.PENNY_DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'penny-context-budget-'));
  const { buildLmStudioMessages } = require('../server.js');
  const big = 'w'.repeat(20000);
  const messages = [];
  for (let i = 0; i < 30; i++) {
    messages.push({ role: i % 2 ? 'assistant' : 'user', content: `m${i} ${big}` });
  }
  // Production contract: the current user turn is the LAST entry in messages.
  messages.push({ role: 'user', content: 'the newest question' });
  const original = process.env.PENNY_CONTEXT_TOKEN_BUDGET;
  process.env.PENNY_CONTEXT_TOKEN_BUDGET = '8000';
  try {
    const out = buildLmStudioMessages({
      userText: 'the newest question',
      messages,
      memories: {},
    });
    assert.equal(out[0].role, 'system');
    const last = out[out.length - 1];
    const lastText = typeof last.content === 'string'
      ? last.content
      : last.content.find(p => p.type === 'text')?.text || '';
    assert.ok(lastText.includes('the newest question'), 'newest turn survives the gate');
    assert.ok(out.length < messages.length + 1, `expected trimming, got ${out.length}`);
  } finally {
    if (original === undefined) delete process.env.PENNY_CONTEXT_TOKEN_BUDGET;
    else process.env.PENNY_CONTEXT_TOKEN_BUDGET = original;
  }
});
