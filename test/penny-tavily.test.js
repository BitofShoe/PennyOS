const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createTavilyApi, normalizeTavilyKey } = require('../lib/penny-tavily');
const { createWebToolsApi } = require('../lib/penny-web-tools');

const KEY = 'tvly-test-0123456789';
const answer = (status, data) => async () => ({ ok: status < 400, status, json: async () => data });

test('the key goes to Tavily only, in a header, and results become ordinary search rows', async () => {
  const seen = [];
  const api = createTavilyApi({ fetchImpl: async (url, options) => { seen.push([url, options]); return answer(200, { results: [{ title: 'A', url: 'https://a.test/', content: 'long text' }, { url: 'https://b.test/' }] })(); } });
  assert.deepEqual(await api.search(KEY, { query: 'x', limit: 5 }), [
    { title: 'A', url: 'https://a.test/', snippet: 'long text', publishedAt: '' }, { title: 'https://b.test/', url: 'https://b.test/', snippet: '', publishedAt: '' }]);
  const [url, options] = seen[0];
  assert.equal(url, 'https://api.tavily.com/search');
  assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(options.redirect, 'error');
  assert.ok(!options.body.includes(KEY));
});

test('usage and refusals are plain, and never contain the key', async () => {
  assert.deepEqual(await createTavilyApi({ fetchImpl: answer(200, { key: {}, account: { plan_usage: 3, plan_limit: 1000 } }) }).usage(KEY), { used: 3, limit: 1000 });
  for (const [status, words] of [[401, /did not accept the key/], [432, /used up/], [500, /error \(500\)/]]) {
    await assert.rejects(createTavilyApi({ fetchImpl: answer(status, {}) }).usage(KEY), (error) => words.test(error.message) && error.status === status && !error.message.includes(KEY));
  }
  await assert.rejects(createTavilyApi({ fetchImpl: async () => { throw new Error(`boom ${KEY}`); } }).usage(KEY), /could not be reached\.$/);
  assert.deepEqual([normalizeTavilyKey(` ${KEY} `), normalizeTavilyKey('sk-other-0123456789'), normalizeTavilyKey(`${KEY}\nX=1`)], [KEY, '', '']);
});

test('the free search takes over when there is no key or it does not help', async () => {
  const web = (searchWithKey) => {
    const asked = [];
    const api = createWebToolsApi({
      WEB_SEARCH_ENABLED: true, WEB_SEARCH_TIMEOUT_MS: 1000, WEB_SEARCH_MAX_RESULTS: 5, WEB_FETCH_MAX_BYTES: 1000, WEB_FETCH_MAX_CHARS: 1000,
      clampNumber: (value, min, max, fallback) => value || fallback, collapseWhitespace: (text) => text.trim(),
      parseDuckDuckGoLiteResults: () => [{ title: 'free', url: 'https://free.test/' }], fetchTextWithLimit: async (url) => { asked.push(url); return { text: '' }; },
      normalizeWebUrl: (url) => (/^https:/.test(url) ? url : ''), extractHtmlTitle: () => '', stripHtmlToText: (text) => text, truncateText: (text, most) => text.slice(0, most),
      pause: async () => {}, searchWithKey,
    });
    return { api, asked };
  };
  const good = web(async () => [{ title: 'paid', url: 'https://paid.test/', snippet: 's' }, { title: 'bad', url: 'file:///x', snippet: '' }]);
  assert.deepEqual((await good.api.searchWebTool({ query: 'q' })).results.map((row) => row.title), ['paid']);
  assert.equal(good.asked.length, 0);
  for (const nothing of [() => null, async () => [], async () => { throw new Error('x'); }]) assert.equal((await web(nothing).api.searchWebTool({ query: 'q' })).results[0].title, 'free');
});

test('commands Penny runs cannot find the key in their environment', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /delete process\.env\[TAVILY_KEY_NAME\]/);
  assert.doesNotMatch(server, /search: \{[^}]*tavilyKey(?! \?)/);
});
