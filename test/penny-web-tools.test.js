const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebToolsApi } = require('../lib/penny-web-tools');
const { normalizeWebUrl } = require('../lib/penny-web-url-safety');

function makeWeb(fetchTextWithLimit, extra = {}) {
  return createWebToolsApi({
    WEB_SEARCH_ENABLED: true,
    WEB_SEARCH_URL_TEMPLATE: 'https://www.bing.com/news/search?format=rss&q={query}',
    WEB_SEARCH_TIMEOUT_MS: 1000,
    WEB_SEARCH_MAX_RESULTS: 5,
    WEB_FETCH_MAX_CHARS: 3000,
    WEB_FETCH_MAX_BYTES: 100000,
    clampNumber: (value, min, max, fallback) => value || fallback,
    collapseWhitespace: value => value.trim(),
    parseDuckDuckGoLiteResults: () => { throw new Error('RSS should bypass the HTML parser.'); },
    fetchTextWithLimit,
    normalizeWebUrl,
    extractHtmlTitle: () => 'Review report',
    stripHtmlToText: html => html.replace(/<[^>]+>/g, ''),
    truncateText: (value, maximum) => value.slice(0, maximum),
    ...extra,
  });
}

test('Bing News RSS prioritizes direct reports and retains the publication date', async () => {
  const item = (title, url) => `<item><title>${title}</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent(url)}&amp;mkt=en-us</link><pubDate>Mon, 23 Nov 2026 19:00:00 GMT</pubDate><description>Test summary</description></item>`;
  const text = [
    item('GTA Ocarina review', 'https://www.msn.com/mirror'),
    item('GTA Ocarina review', 'https://example.com/report'),
  ].join('');
  const result = await makeWeb(async () => ({ text })).searchWebTool({ query: 'GTA Ocarina review', limit: 1 });
  assert.equal(result.engine, 'bing-news-rss');
  assert.equal(result.results[0].url, 'https://example.com/report');
  assert.equal(result.results[0].publishedAt, 'Mon, 23 Nov 2026 19:00:00 GMT');
});

test('page reads return article content ahead of layout noise and fail on empty shells', async () => {
  const article = 'The visible source body. '.repeat(17).trim();
  const fresh = makeWeb(async () => ({ text: `<nav>Menu</nav><article><p>${article}</p></article>` }));
  assert.equal((await fresh.readWebPageTool({ url: 'https://example.com' })).text, article);
  const shell = makeWeb(async () => ({ text: '<html><title>MSN</title></html>' }));
  await assert.rejects(shell.readWebPageTool({ url: 'https://example.com' }), /readable article/);
});

test('a search site that asks for a human check is left alone for a while and reported as such', async () => {
  let clock = 0;
  let asked = 0;
  let refusing = true;
  const web = makeWeb(async () => {
    asked += 1;
    return { text: refusing ? '<div>Unfortunately, bots use DuckDuckGo too. Please complete the following challenge</div>' : '<item><title>X news</title><link>https://example.com/x</link></item>' };
  }, { now: () => clock, pause: async (ms) => { clock += ms; } });
  await assert.rejects(web.searchWebTool({ query: 'x' }), /human check[\s\S]*Do not guess/);
  await assert.rejects(web.searchWebTool({ query: 'other words' }), /about 15 minutes/);
  assert.equal(asked, 1);
  clock += 16 * 60_000;
  refusing = false;
  const first = await web.searchWebTool({ query: 'x' });
  assert.equal(await web.searchWebTool({ query: 'X' }), first);
  assert.equal(asked, 2);
  const before = clock;
  await web.searchWebTool({ query: 'y' });
  assert.ok(clock - before >= 1000, 'searches keep their distance');
});
