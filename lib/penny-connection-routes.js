'use strict';

// Settings, Connected apps.
const PREFIX = '/api/penny/connections';

function createConnectionRoutes({ connections, sendJson, parseJsonBody }) {
  return async function handleConnectionRoutes({ req, res, url }) {
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
    const [id = '', action = ''] = url.pathname.slice(PREFIX.length + 1).split('/').map((part) => { try { return decodeURIComponent(part); } catch { return ''; } });
    const all = (extra = {}) => sendJson(res, 200, { ok: true, ...connections.describe(), ...extra });
    // Added but not reached is still added: the list says what is wrong with it.
    const tryIt = async (app) => { try { await connections.connect(app.id); } catch { /* its state says why */ } };
    try {
      const { method } = req;
      if (method === 'GET' && !id) all(url.searchParams.get('nearby') === '1' ? { nearby: connections.nearby() } : {});
      else if (method === 'POST' && !id) {
        const body = await parseJsonBody(req);
        let added;
        try { added = body.key ? [connections.addNearby(String(body.key))] : connections.addPasted(body.text); } catch (error) { throw Object.assign(error, { statusCode: error.statusCode || 400 }); }
        await Promise.all(added.map(tryIt));
        all({ nearby: connections.nearby(), added: added.map((app) => app.id) });
      } else if (method === 'POST' && action === 'connect') { await tryIt({ id }); all(); } else if (method === 'POST' && action === 'sign-in') { await connections.signIn(id); all(); } else if (method === 'POST' && !action) { await connections.change(id, await parseJsonBody(req)); all(); } else if (method === 'DELETE' && id && !action) { await connections.remove(id); all({ nearby: connections.nearby() }); } else sendJson(res, 405, { ok: false, error: 'Unsupported request.' });
    } catch (error) {
      sendJson(res, error.statusCode || 500, { ok: false, error: error.message });
    }
    return true;
  };
}

// Settings, Web access: her own browser window.
function createBrowserRoutes({ browser, sendJson, parseJsonBody }) {
  return async function handleBrowserRoutes({ req, res, url }) {
    const [, action = null] = /^\/api\/penny\/browser(?:\/(\w+))?$/.exec(url.pathname) || [null];
    if (!/^\/api\/penny\/browser(?:\/|$)/.test(url.pathname)) return false;
    try {
      if (req.method === 'POST' && !action) await browser.change(await parseJsonBody(req));
      else if (req.method === 'POST' && action === 'open') await browser.show();
      else if (req.method === 'POST' && action === 'forget') await browser.forget();
      else if (req.method !== 'GET' || action) { sendJson(res, 405, { ok: false, error: 'Unsupported request.' }); return true; }
      sendJson(res, 200, { ok: true, ...browser.describe() });
    } catch (error) { sendJson(res, error.statusCode || 500, { ok: false, error: error.message }); }
    return true;
  };
}

module.exports = { createBrowserRoutes, createConnectionRoutes };
