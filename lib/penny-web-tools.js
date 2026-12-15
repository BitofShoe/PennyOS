const { decodeHtmlEntities } = require('./penny-web-url-safety');

function parseBingNewsResults(xml, query, limit, normalizeWebUrl, stripHtmlToText) {
  const results = [];
  const seen = new Set();
  for (const match of String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const read = (tag) => decodeHtmlEntities(match[1].match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] || '')
      .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
    const link = normalizeWebUrl(read('link'));
    const title = read('title');
    if (!link || !title) continue;
    const source = new URL(link);
    const url = source.hostname === 'www.bing.com' && source.pathname === '/news/apiclick.aspx'
      ? normalizeWebUrl(source.searchParams.get('url') || '')
      : link;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({
      title,
      url,
      snippet: stripHtmlToText(read('description')),
      ...(read('pubDate') ? { publishedAt: read('pubDate') } : {}),
    });
    if (results.length === 40) break;
  }
  const terms = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) || [])]
    .filter(term => !['the', 'and', 'for', 'about', 'from', 'with'].includes(term));
  const relevance = result => {
    const title = result.title.toLowerCase();
    const originalSite = !/(^|\.)msn\.com$/i.test(new URL(result.url).hostname);
    return terms.filter(term => title.includes(term)).length + (originalSite ? 2 : 0);
  };
  return results.sort((a,b) => relevance(b)-relevance(a)).slice(0,limit);
}

function createWebToolsApi({
  WEB_SEARCH_ENABLED,
  WEB_SEARCH_TIMEOUT_MS,
  WEB_SEARCH_MAX_RESULTS,
  WEB_SEARCH_URL_TEMPLATE = 'https://lite.duckduckgo.com/lite/?q={query}',
  WEB_FETCH_MAX_BYTES,
  WEB_FETCH_MAX_CHARS,
  clampNumber,
  collapseWhitespace,
  parseDuckDuckGoLiteResults,
  fetchTextWithLimit,
  normalizeWebUrl,
  extractHtmlTitle,
  stripHtmlToText,
  truncateText,
} = {}) {
  if (typeof clampNumber !== 'function') throw new TypeError('createWebToolsApi requires clampNumber');
  if (typeof collapseWhitespace !== 'function') throw new TypeError('createWebToolsApi requires collapseWhitespace');
  if (typeof parseDuckDuckGoLiteResults !== 'function') throw new TypeError('createWebToolsApi requires parseDuckDuckGoLiteResults');
  if (typeof fetchTextWithLimit !== 'function') throw new TypeError('createWebToolsApi requires fetchTextWithLimit');
  if (typeof normalizeWebUrl !== 'function') throw new TypeError('createWebToolsApi requires normalizeWebUrl');
  if (typeof extractHtmlTitle !== 'function') throw new TypeError('createWebToolsApi requires extractHtmlTitle');
  if (typeof stripHtmlToText !== 'function') throw new TypeError('createWebToolsApi requires stripHtmlToText');
  if (typeof truncateText !== 'function') throw new TypeError('createWebToolsApi requires truncateText');

  async function searchWebTool(args = {}) {
    if (!WEB_SEARCH_ENABLED) throw new Error('Web search is disabled on this Penny server.');
    const query = collapseWhitespace(String(args.query || ''));
    if (!query) throw new Error('search_web needs a query.');
    const limit = clampNumber(args.limit, 1, WEB_SEARCH_MAX_RESULTS, Math.min(5, WEB_SEARCH_MAX_RESULTS));
    const searchUrl = String(WEB_SEARCH_URL_TEMPLATE || 'https://lite.duckduckgo.com/lite/?q={query}')
      .replace('{query}', encodeURIComponent(query));
    const fetched = await fetchTextWithLimit(searchUrl, {
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      maxBytes: Math.min(WEB_FETCH_MAX_BYTES, 600 * 1024),
    });
    const provider = new URL(searchUrl);
    const bingNews = provider.hostname === 'www.bing.com' && provider.pathname === '/news/search'
      && provider.searchParams.get('format') === 'rss';
    const results = bingNews
      ? parseBingNewsResults(fetched.text, query, limit, normalizeWebUrl, stripHtmlToText)
      : parseDuckDuckGoLiteResults(fetched.text, limit);
    if (!results.length) {
      throw new Error(`No web results came back for "${query}".`);
    }
    return {
      query,
      limit,
      engine: bingNews ? 'bing-news-rss' : /^https:\/\/lite\.duckduckgo\.com\/lite\//i.test(searchUrl)
        ? 'duckduckgo-lite'
        : 'configured-html-search',
      searchUrl,
      results,
      fetchedAt: new Date().toISOString(),
    };
  }

  async function readWebPageTool(args = {}) {
    if (!WEB_SEARCH_ENABLED) throw new Error('Web page reading is disabled on this Penny server.');
    const targetUrl = normalizeWebUrl(String(args.url || ''));
    if (!targetUrl) throw new Error('read_web_page needs a valid http/https URL.');
    const fetched = await fetchTextWithLimit(targetUrl, {
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      maxBytes: WEB_FETCH_MAX_BYTES,
    });
    const rawHtml = String(fetched.text || '');
    const title = extractHtmlTitle(rawHtml);
    const article = rawHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
    const focusedText = article ? String(stripHtmlToText(article) || '').trim() : '';
    const text = focusedText.length >= 220 ? focusedText : String(stripHtmlToText(rawHtml) || '').trim();
    if (text.length < 80) throw new Error('The page did not expose readable article text.');
    return {
      url: fetched.url || targetUrl,
      requestedUrl: targetUrl,
      title: title || null,
      contentType: fetched.contentType || '',
      text: truncateText(text, WEB_FETCH_MAX_CHARS),
      fetchedAt: new Date().toISOString(),
    };
  }

  return {
    searchWebTool,
    readWebPageTool,
  };
}

module.exports = {
  createWebToolsApi,
};
