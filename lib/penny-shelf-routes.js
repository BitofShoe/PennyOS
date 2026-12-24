'use strict';

// Reminders, nudges, skills and gifts, for Penny's own pages.
const PREFIX = '/api/penny/shelf';

// A gift may run its own little script and nothing else: no network, no app, no storage.
const GIFT_HEADERS = Object.freeze({
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
});

function createShelfRoutes({ plans, skills, gifts, diary, room, sendJson, parseJsonBody, startChat }) {
  return async function handleShelfRoutes({ req, res, url }) {
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
    const [kind = '', id = '', action = ''] = url.pathname.slice(PREFIX.length + 1).split('/').map((part) => { try { return decodeURIComponent(part); } catch { return ''; } });
    const all = () => ({
      ok: true, ...plans.describe(), making: gifts.making(), gifts: gifts.list(),
      diary: diary.list(), diaryWriting: diary.writing(), room: room.show(),
      skills: skills.list().map(({ id: skillId, name, when, steps, madeBy }) => ({ id: skillId, name, when, steps, madeBy })),
    });
    const answer = (found) => sendJson(res, found ? 200 : 404, found ? all() : { ok: false, error: 'That is no longer there.' });
    try {
      if (req.method === 'GET' && !kind) { sendJson(res, 200, all()); return true; }
      if (req.method === 'GET' && kind === 'nudges') {
        if (url.searchParams.get('here') === '1') plans.here();
        sendJson(res, 200, { ok: true, nudges: plans.describe().nudges, making: gifts.making(), room: room.show() });
        return true;
      }
      if (req.method === 'GET' && kind === 'gifts' && action === 'page') {
        const page = gifts.page(id);
        if (!page) { sendJson(res, 404, { ok: false, error: 'That gift is no longer there.' }); return true; }
        gifts.opened(id);
        res.writeHead(200, GIFT_HEADERS);
        res.end(page);
        return true;
      }
      if (req.method === 'DELETE' && kind === 'plans') { answer(plans.cancel(id)); return true; }
      if (req.method === 'DELETE' && kind === 'skills') { answer(skills.remove(id)); return true; }
      if (req.method === 'POST' && kind === 'diary' && id === 'read') { diary.opened(); answer(true); return true; }
      if (req.method === 'POST' && kind === 'diary' && id === 'write') { await diary.writeNow(); answer(true); return true; }
      if (req.method === 'DELETE' && kind === 'diary') { answer(diary.remove(id)); return true; }
      if (req.method === 'DELETE' && kind === 'books') { answer(room.removeBook(id)); return true; }
      if (req.method === 'DELETE' && kind === 'gifts') { answer(gifts.remove(id)); return true; }
      if (req.method === 'POST' && kind === 'preferences') { plans.setPreferences(await parseJsonBody(req)); answer(true); return true; }
      if (req.method === 'POST' && kind === 'nudges' && ['seen', 'done', 'later', 'reply'].includes(action)) {
        const nudge = plans.answerNudge(id, action === 'reply' ? 'done' : action);
        if (!nudge) { answer(false); return true; }
        // Answering her opens a chat that starts with what she said.
        const sessionId = action === 'reply' ? nudge.sessionId || startChat(nudge) : '';
        sendJson(res, 200, { ok: true, sessionId, giftId: nudge.giftId || '' });
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Unsupported shelf route.' });
    } catch (error) {
      sendJson(res, error.statusCode || 500, { ok: false, error: error.message });
    }
    return true;
  };
}

module.exports = { GIFT_HEADERS, createShelfRoutes };
