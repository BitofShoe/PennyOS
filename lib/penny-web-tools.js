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
  isWebSearchEnabled = () => WEB_SEARCH_ENABLED,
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
  // Search through the user's own Tavily key: null when there is none.
  searchWithKey = () => null,
  now = () => Date.now(),
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (typeof clampNumber !== 'function') throw new TypeError('createWebToolsApi requires clampNumber');
  if (typeof collapseWhitespace !== 'function') throw new TypeError('createWebToolsApi requires collapseWhitespace');
  if (typeof parseDuckDuckGoLiteResults !== 'function') throw new TypeError('createWebToolsApi requires parseDuckDuckGoLiteResults');
  if (typeof fetchTextWithLimit !== 'function') throw new TypeError('createWebToolsApi requires fetchTextWithLimit');
  if (typeof normalizeWebUrl !== 'function') throw new TypeError('createWebToolsApi requires normalizeWebUrl');
  if (typeof extractHtmlTitle !== 'function') throw new TypeError('createWebToolsApi requires extractHtmlTitle');
  if (typeof stripHtmlToText !== 'function') throw new TypeError('createWebToolsApi requires stripHtmlToText');
  if (typeof truncateText !== 'function') throw new TypeError('createWebToolsApi requires truncateText');

  const WEB_FETCH_MODES = new Set(['auto', 'text', 'json', 'rss', 'raw']);

  function looksLikeFeed(text = '') {
    const head = String(text || '').slice(0, 2000);
    return /<rss\b/i.test(head) || /<feed\b/i.test(head) || /<rdf:RDF\b/i.test(head);
  }

  function decodeXmlEntities(text = '') {
    return String(text || '')
      .replace(/&#(\d+);/g, (_, code) => {
        const value = Number(code);
        return Number.isFinite(value) ? String.fromCodePoint(value) : _;
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => {
        const value = parseInt(code, 16);
        return Number.isFinite(value) ? String.fromCodePoint(value) : _;
      })
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&');
  }

  function feedField(block = '', tags = []) {
    for (const tag of tags) {
      const inline = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      if (inline) return collapseWhitespace(decodeXmlEntities(stripHtmlToText(inline[1].replace(/<!\[CDATA\[|\]\]>/g, ' '))));
      const attr = block.match(new RegExp(`<${tag}\\b[^>]*href="([^"]+)"[^>]*/?>`, 'i'));
      if (attr) {
        const link = normalizeWebUrl(decodeXmlEntities(attr[1]));
        if (link) return link;
      }
    }
    return '';
  }

  function parseFeedItems(xml = '', limit = 20) {
    const items = [];
    const seen = new Set();
    const patterns = [/<item\b[^>]*>([\s\S]*?)<\/item>/gi, /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi];
    const blocks = [];
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(xml))) blocks.push(match[1]);
    }
    for (const block of blocks) {
      if (items.length >= limit) break;
      const title = feedField(block, ['title']);
      const link = feedField(block, ['link']) || feedField(block, ['guid', 'id']);
      if (!title && !link) continue;
      const key = `${title}|${link}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        title: truncateText(title || '(untitled)', 180),
        link: link || '',
        published: truncateText(feedField(block, ['pubDate', 'published', 'updated', 'dc:date', 'date']), 60),
        summary: truncateText(feedField(block, ['description', 'summary', 'content:encoded', 'content']), 400),
      });
    }
    return items;
  }

  function parseJsonPreview(text = '', maxChars = 8000) {
    const trimmed = String(text || '').trim();
    try {
      const parsed = JSON.parse(trimmed);
      const pretty = JSON.stringify(parsed, null, 2);
      const shape = Array.isArray(parsed)
        ? `array(${parsed.length})`
        : parsed && typeof parsed === 'object'
          ? `object{${Object.keys(parsed).slice(0, 30).join(', ')}}`
          : typeof parsed;
      return {
        kind: 'json',
        jsonShape: shape,
        text: truncateText(pretty, maxChars),
      };
    } catch (error) {
      return {
        kind: 'json-error',
        jsonError: String(error?.message || error || 'invalid JSON'),
        text: truncateText(trimmed, maxChars),
      };
    }
  }

  function detectFetchMode(contentType = '', text = '') {
    const type = String(contentType || '');
    if (/application\/json|\/x-json|\+json/i.test(type)) return 'json';
    if (/application\/(rss|atom)\+xml|text\/xml/i.test(type) || looksLikeFeed(text)) return 'rss';
    if (/text\/plain/i.test(type)) return 'text';
    return 'text';
  }

  // A free search site puts up with a person's pace, not a program's. Asking the same
  // thing again is answered from memory, searches keep a little distance, and once the
  // site has refused she leaves it alone for a while.
  const REMEMBER_MS = 30 * 60_000;
  const GAP_MS = 1500;
  const REST_MS = 15 * 60_000;
  const remembered = new Map();
  let nextSearchAt = 0;
  let restUntil = 0;
  const refusal = () => new Error(`The search site is refusing automated searches and wants a human check. Searching will not work for about ${Math.max(1, Math.ceil((restUntil - now()) / 60_000))} minutes. Reading pages still works: open an address you already know (for the weather: https://wttr.in/CITY?format=j2&lang=en or https://wttr.in/CITY?format=4), or tell the user search is unavailable. Do not guess the answer.`);

  async function searchWebTool(args = {}) {
    if (!isWebSearchEnabled()) throw new Error('Web search is disabled on this Penny server.');
    const query = collapseWhitespace(String(args.query || ''));
    if (!query) throw new Error('search_web needs a query.');
    const limit = clampNumber(args.limit, 1, WEB_SEARCH_MAX_RESULTS, Math.min(5, WEB_SEARCH_MAX_RESULTS));
    const key = `${limit}|${query.toLowerCase()}`;
    const known = remembered.get(key);
    if (known && now() - known.at < REMEMBER_MS) return known.found;
    const remember = (found) => {
      remembered.set(key, { at: now(), found });
      if (remembered.size > 60) remembered.delete(remembered.keys().next().value);
      return found;
    };
    // Any trouble with the key is no reason to go without: the free search takes over.
    const rows = await Promise.resolve(searchWithKey({ query, limit })).catch(() => null);
    const paid = (rows || []).map((row) => ({ ...row, url: normalizeWebUrl(row.url), title: truncateText(collapseWhitespace(row.title), 180), snippet: truncateText(collapseWhitespace(row.snippet), 900) })).filter((row) => row.url && row.title);
    if (paid.length) return remember({ query, limit, engine: 'tavily', searchUrl: '', results: paid, fetchedAt: new Date(now()).toISOString() });
    if (now() < restUntil) throw refusal();
    const wait = nextSearchAt - now();
    nextSearchAt = Math.max(now(), nextSearchAt) + GAP_MS;
    if (wait > 0) await pause(wait);
    const searchUrl = String(WEB_SEARCH_URL_TEMPLATE || 'https://lite.duckduckgo.com/lite/?q={query}')
      .replace('{query}', encodeURIComponent(query));
    const fetched = await fetchTextWithLimit(searchUrl, {
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      maxBytes: Math.min(WEB_FETCH_MAX_BYTES, 600 * 1024),
    });
    if (/bots use DuckDuckGo too|anomaly-modal|id=["']?challenge-form/i.test(fetched.text)) {
      restUntil = now() + REST_MS;
      throw refusal();
    }
    const provider = new URL(searchUrl);
    const bingNews = provider.hostname === 'www.bing.com' && provider.pathname === '/news/search'
      && provider.searchParams.get('format') === 'rss';
    const results = bingNews
      ? parseBingNewsResults(fetched.text, query, limit, normalizeWebUrl, stripHtmlToText)
      : parseDuckDuckGoLiteResults(fetched.text, limit);
    if (!results.length) {
      throw new Error(`No web results came back for "${query}".`);
    }
    const found = {
      query,
      limit,
      engine: bingNews ? 'bing-news-rss' : /^https:\/\/lite\.duckduckgo\.com\/lite\//i.test(searchUrl)
        ? 'duckduckgo-lite'
        : 'configured-html-search',
      searchUrl,
      results,
      fetchedAt: new Date().toISOString(),
    };
    return remember(found);
  }

  async function readWebPageTool(args = {}) {
    if (!isWebSearchEnabled()) throw new Error('Web page reading is disabled on this Penny server.');
    const targetUrl = normalizeWebUrl(String(args.url || ''));
    if (!targetUrl) throw new Error('read_web_page needs a valid http/https URL.');
    const requestedMode = String(args.mode || 'auto').toLowerCase().trim();
    const mode = WEB_FETCH_MODES.has(requestedMode) ? requestedMode : 'auto';
    const method = String(args.method || 'GET').toUpperCase();
    const hasBody = args.body != null && String(args.body) !== '';
    if (hasBody && (method === 'GET' || method === 'HEAD')) {
      throw new Error('read_web_page bodies require a non-GET method.');
    }
    const headers = args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
      ? args.headers
      : null;
    const fetched = await fetchTextWithLimit(targetUrl, {
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      maxBytes: WEB_FETCH_MAX_BYTES,
      keepPartial: true,
      method: hasBody ? method : 'GET',
      body: hasBody ? String(args.body) : null,
      headers,
    });
    const rawText = String(fetched.text || '');
    const resolvedMode = mode === 'auto' ? detectFetchMode(fetched.contentType, rawText) : mode;
    const base = {
      url: fetched.url || targetUrl,
      requestedUrl: targetUrl,
      contentType: fetched.contentType || '',
      mode: resolvedMode,
      method,
      status: Number(fetched.status || 0) || null,
      fetchedAt: new Date().toISOString(),
    };
    if (resolvedMode === 'json') {
      const preview = parseJsonPreview(rawText, WEB_FETCH_MAX_CHARS);
      return { ...base, kind: preview.kind, jsonShape: preview.jsonShape || null, jsonError: preview.jsonError || null, text: preview.text };
    }
    if (resolvedMode === 'rss') {
      const limit = clampNumber(args.limit, 1, 50, 20);
      const items = parseFeedItems(rawText, limit);
      const feedTitle = collapseWhitespace(decodeXmlEntities(
        (rawText.match(/<channel>[\s\S]*?<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
          || rawText.match(/<feed\b[^>]*>[\s\S]*?<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
          || ''),
      ));
      if (!items.length) {
        return { ...base, kind: 'feed-empty', title: feedTitle || null, items: [], text: truncateText(stripHtmlToText(rawText), WEB_FETCH_MAX_CHARS) };
      }
      return { ...base, kind: 'feed', title: feedTitle || null, items, itemCount: items.length };
    }
    if (resolvedMode === 'raw') {
      return { ...base, kind: 'raw', text: truncateText(rawText, WEB_FETCH_MAX_CHARS) };
    }
    const title = extractHtmlTitle(rawText);
    const article = rawText.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
    const focusedText = article ? String(stripHtmlToText(article) || '').trim() : '';
    const text = focusedText.length >= 220 ? focusedText : String(stripHtmlToText(rawText) || '').trim();
    if (text.length < 80) throw new Error('The page did not expose readable article text.');
    return {
      ...base,
      kind: 'text',
      title: title || null,
      text: truncateText(text, WEB_FETCH_MAX_CHARS),
    };
  }

  return {
    searchWebTool,
    readWebPageTool,
    parseFeedItems,
    parseJsonPreview,
    detectFetchMode,
    WEB_FETCH_MODES,
  };
}

module.exports = {
  createWebToolsApi,
};
