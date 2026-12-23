'use strict';

// Tavily is a search service made for assistants. It is only used once the user has
// pasted a key of their own; without one Penny searches through DuckDuckGo.

const TAVILY_API = 'https://api.tavily.com';
const KEY_NAME = 'PENNY_TAVILY_API_KEY';

const WHY = {
  401: 'Tavily did not accept the key.',
  429: 'Tavily is getting too many searches at once.',
  432: 'This month\'s Tavily searches are used up.',
  433: 'The Tavily spending limit is reached.',
};

function normalizeTavilyKey(value = '') {
  const key = String(value || '').trim();
  return /^tvly-[\w-]{8,200}$/.test(key) ? key : '';
}

function createTavilyApi({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  async function call(key, path, body) {
    let response;
    try {
      response = await fetchImpl(`${TAVILY_API}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error', // the key goes to Tavily and nowhere else
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw Object.assign(new Error('Tavily could not be reached.'), { status: 0 });
    }
    if (!response.ok) throw Object.assign(new Error(WHY[response.status] || `Tavily answered with an error (${response.status}).`), { status: response.status });
    return response.json();
  }

  async function search(key, { query, limit = 5 }) {
    const data = await call(key, '/search', { query, max_results: limit, search_depth: 'basic' });
    return (Array.isArray(data?.results) ? data.results : []).slice(0, limit).map((row) => ({
      title: String(row?.title || row?.url || '').trim(), url: String(row?.url || ''),
      snippet: String(row?.content || ''), publishedAt: String(row?.published_date || ''),
    }));
  }

  // Asking for the count is free, so it doubles as the test of a new key.
  async function usage(key) {
    const data = await call(key, '/usage');
    const number = (value) => (Number.isFinite(value) ? value : null);
    return { used: number(data?.account?.plan_usage ?? data?.key?.usage), limit: number(data?.account?.plan_limit ?? data?.key?.limit) };
  }

  return { search, usage };
}

module.exports = { TAVILY_KEY_NAME: KEY_NAME, createTavilyApi, normalizeTavilyKey };
