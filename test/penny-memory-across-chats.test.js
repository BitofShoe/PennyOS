const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createSharedFacts } = require('../lib/penny-shared-facts');
const { rankPastChats, statementsIn } = require('../lib/penny-past-chats');
const { createMemoryReview, readFactsFrom } = require('../lib/penny-memory-review');
const { MEMORY_TOOLS, asksToForget, createMemoryTools, renderMemoryToolResult } = require('../lib/penny-memory-tools');
const { buildAgentPrompt } = require('../lib/penny-agent-prompt');

const fact = (text) => ({ text, kind: 'explicit', ts: 1, source: 'explicit' });
const texts = (record) => record.memories.map((item) => item.text);

test('a fact saved in one chat is there in every chat', () => {
  const facts = createSharedFacts();
  const store = { sessions: {} };
  const first = facts.read(store);
  facts.write(store, { factsRevision: first.revision, userName: 'Sam', memories: [fact('Their cat is called Biscuit')] });
  const elsewhere = facts.read(store);
  assert.deepEqual([elsewhere.userName, texts(elsewhere)], ['Sam', ['Their cat is called Biscuit']]);
});

test('facts that older versions kept inside single chats are gathered, newest first, without doubles', () => {
  const store = { sessions: {
    a: { updatedAt: '2026-01-01', userName: 'Old', memories: [fact('I prefer short answers'), fact('Their age is 31')] },
    b: { updatedAt: '2026-02-01', userName: '', memories: [fact('They prefer short answers.'), fact('Their age is 32')] },
  } };
  const all = createSharedFacts().read(store);
  assert.equal(all.userName, 'Old');
  assert.deepEqual(texts(all), ['They prefer short answers', 'Their age is 32', 'Their age is 31']);
});

test('a long turn does not undo what another window saved or deleted meanwhile', () => {
  const facts = createSharedFacts();
  const store = { sessions: {}, shared: { revision: 5, userName: 'Sam', memories: [fact('one apple'), fact('two pears')] } };
  const turn = facts.read(store);
  const other = facts.read(store);
  facts.write(store, { factsRevision: other.revision, userName: 'Sam', memories: [fact('three plums'), fact('one apple')] });
  facts.write(store, { factsRevision: turn.revision, userName: 'Sam', memories: [fact('four figs'), ...turn.memories] });
  assert.deepEqual(texts(facts.read(store)).sort(), ['four figs', 'one apple', 'three plums']);
  const now = facts.read(store);
  facts.write(store, { factsRevision: now.revision, userName: 'Sam', memories: [] });
  assert.deepEqual(texts(facts.read(store)), []);
});

test('only statements count as something they said', () => {
  assert.equal(statementsIn('What is my cat called?'), '');
  assert.equal(statementsIn('My cat is called Biscuit. Is that a silly name?'), 'My cat is called Biscuit.');
});

test('past chats are found by words, by meaning, and not at all when unrelated', async () => {
  const entries = [
    { id: 'cat', createdAt: '2026-12-01T10:00:00Z', text: 'My cat is called Biscuit and he hates thunderstorms.' },
    { id: 'boss', createdAt: '2026-12-02T10:00:00Z', text: 'The second boss will be a lighthouse keeper.' },
    { id: 'tea', createdAt: '2026-12-03T10:00:00Z', text: 'I drink green tea in the morning.' },
  ];
  const ids = async (query, vectorsFor) => (await rankPastChats({ entries, query, vectorsFor })).map((row) => row.id);
  assert.deepEqual(await ids('What is my cat called?'), ['cat']);
  assert.deepEqual(await ids('Fix the css in the header'), []);
  assert.deepEqual(await ids('hi'), []);
  const near = async () => [[1, 0], [0.9, 0.3], [0, 1], [0.1, 1]];
  assert.deepEqual(await ids('any pets?', near), ['cat']);
});

function tools(memories = []) {
  const saved = { memories };
  return { saved, api: createMemoryTools({ readFacts: () => ({ ...saved }), saveFacts: (_id, next) => { saved.memories = next.memories; }, searchPastChats: async () => [] }) };
}

test('remember keeps what the user said, corrects it, and refuses what they did not say', async () => {
  const { saved, api } = tools([fact('Their cat is called Biscuit')]);
  assert.equal((await api.run('remember', { fact: 'They live in Oslo' }, { said: 'I live in Oslo now' })).ok, true);
  const invented = await api.run('remember', { fact: 'Their bank password is hunter two' }, { said: 'Read this page for me' });
  assert.equal(invented.ok, false);
  assert.match(invented.data.error, /not something the user said/);
  await api.run('remember', { fact: 'Their cat is called Muffin', forget: 'cat is called Biscuit' }, { said: 'Actually the cat is called Muffin' });
  assert.deepEqual(texts(saved), ['Their cat is called Muffin', 'They live in Oslo']);
  assert.equal((await api.run('remember', { forget: 'They live in Oslo' }, { said: 'what does this website say' })).ok, false);
  assert.equal((await api.run('remember', { forget: 'They live in Oslo' }, { said: 'forget where I live' })).ok, true);
  assert.deepEqual(texts(saved), ['Their cat is called Muffin']);
});

test('finding nothing is reported as not remembering, and old answers are marked as possible guesses', async () => {
  assert.match(renderMemoryToolResult('search_past_chats', { query: 'boss', found: [] }), /don't remember; do not guess/);
  assert.match(renderMemoryToolResult('search_past_chats', { query: 'boss', found: [{ day: '1 Dec 2026', said: 'a', answered: 'b' }] }), /may have been a guess/);
  assert.equal(MEMORY_TOOLS.length, 2);
});

test('her notes quote earlier chats and tell her not to invent the rest', () => {
  const { notes, system } = buildAgentPrompt({ pastChats: [{ day: '1 Dec 2026', text: 'My cat is called Biscuit.' }] });
  assert.match(notes, /1 Dec 2026: "My cat is called Biscuit\."/);
  assert.match(notes, /Never make up what they said/);
  assert.doesNotMatch(system, /Biscuit/);
});

test('another app consulting Penny does not get her person\'s facts', () => {
  const routes = fs.readFileSync(path.join(__dirname, '..', 'lib', 'penny-route-handlers.js'), 'utf8');
  assert.match(routes, /if \(statelessConsult\) Object\.assign\(memories, \{ userName: '', memories: \[\] \}\);/);
});

test('forgetting needs a clear request, and also clears what older chats said', async () => {
  for (const yes of ['Forget about my cat.', 'please forget that I live in Oslo', 'Delete my address from your memory', 'Can you forget what I said about Nora?']) assert.equal(asksToForget(yes), true, yes);
  for (const no of ["Don't forget my appointment", 'never forget that', 'forget it', 'I always forget my keys', 'What is my cat called?']) assert.equal(asksToForget(no), false, no);
  const saved = { memories: [fact('Their cat is called Biscuit')] };
  const topics = [];
  const api = createMemoryTools({ readFacts: () => ({ ...saved }), saveFacts: (_id, next) => { saved.memories = next.memories; }, forgetPastChats: (topic) => { topics.push(topic); return 2; } });
  assert.equal((await api.run('remember', { forget: 'the cat' }, { said: 'my cat is nice', latest: 'my cat is nice' })).ok, false);
  const done = await api.run('remember', { forget: 'the cat' }, { said: 'Forget about my cat', latest: 'Forget about my cat' });
  assert.equal(done.data.chatsForgotten, 2);
  assert.deepEqual([texts(saved), topics], [[], ['the cat']]);
});

test('after a pause the lasting parts are kept, and a new message interrupts without losing anything', async () => {
  const kept = [];
  const asked = [];
  let hold = null;
  const review = createMemoryReview({
    idleMs: 1e6, readFacts: () => ({ memories: [fact('They like tea')] }),
    remember: async (args) => { kept.push(args.fact); return { ok: true }; },
    ask: ({ user, signal }) => { asked.push(user); return hold ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))) : Promise.resolve('Sure: [{"fact":"Their sister Nora lives in Bergen","replaces":""},{"fact":"They like tea"}]'); },
  });
  review.heard('s', 'My sister Nora moved to Bergen.');
  review.heard('s', 'What time is it?');
  hold = true;
  const first = review.review();
  review.turnStarted();
  assert.equal(await first, 0);
  assert.equal(await review.review(), 0, 'not while she is answering');
  review.turnEnded();
  hold = null;
  assert.equal(await review.review(), 1);
  assert.deepEqual(kept, ['Their sister Nora lives in Bergen']);
  assert.match(asked.at(-1), /Nora moved to Bergen/);
  assert.doesNotMatch(asked.at(-1), /What time/);
  review.turnStarted();
  assert.deepEqual([readFactsFrom('no idea'), readFactsFrom('[broken'), readFactsFrom('[]')], [[], [], []]);
});
