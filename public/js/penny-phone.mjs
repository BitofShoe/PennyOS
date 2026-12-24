// Penny on the phone. On the PC: Settings, Phone. On the phone: the same page, made
// to fit, that finds its way back after the screen was off.
const byId = (id) => document.getElementById(id);
const make = (tag, className = '', text = '') => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const isPhone = () => document.documentElement.dataset.phone === '1';

export function lastSeen(row = {}, now = Date.now()) {
  if (row.here) return 'here now';
  const minutes = Math.round((now - row.seen) / 60000);
  if (minutes < 2) return 'seen just now';
  if (minutes < 60) return `seen ${minutes} minutes ago`;
  const date = new Date(row.seen);
  return new Date(now).toDateString() === date.toDateString() ? `seen today at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `seen on ${date.toLocaleDateString([], { month: 'long', day: 'numeric' })}`;
}

export function createPhonePanel({ apiFetch }) {
  const toggle = byId('phoneOn');
  if (!toggle) return null;
  const note = byId('phoneNote');
  let timer = 0;
  let known = 0;

  async function call(path = '', method = 'GET', body = null) {
    const response = await apiFetch(`/api/penny/phone${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data?.error?.message || data?.error || 'That did not work.');
    return data;
  }

  function drawCode(data) {
    const box = byId('phoneCode');
    box.hidden = !data.code;
    if (!data.code) { box.replaceChildren(); return; }
    if (box.dataset.code === data.code.text && box.firstChild) return;
    box.dataset.code = data.code.text;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${data.code.qr.size} ${data.code.qr.size}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code to pair a phone');
    svg.setAttribute('shape-rendering', 'crispEdges');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', data.code.qr.path);
    svg.append(path);
    const words = make('div');
    words.append(make('strong', '', 'Point your phone’s camera at this.'), make('p', 'setup-hint', 'The phone has to be in the same Wi-Fi. The code works once, for five minutes.'),
      make('p', 'setup-hint', `No camera? Open ${data.address} on the phone and type:`), make('code', 'phone-letters', data.code.text));
    box.replaceChildren(svg, words);
  }

  function draw(data) {
    toggle.checked = data.on;
    byId('phoneState').textContent = !data.on ? 'Off. Only this PC can reach her.' : data.open ? 'On, for paired phones in your home network.' : 'On, but not open yet.';
    byId('phoneBody').hidden = !data.on;
    if (data.problem) note.textContent = data.problem;
    else if (data.firewall === false) note.textContent = 'Windows is still keeping phones out. Switch this off and on again, and choose Yes when Windows asks.';
    drawCode(data);
    if (known && data.devices.length > known) note.textContent = `${data.devices.at(-1).name} is paired.`;
    known = data.devices.length;
    const rows = data.devices.map((row) => {
      const item = make('div', 'phone-row');
      const words = make('div');
      words.append(make('strong', '', row.name), make('small', '', lastSeen(row)));
      const remove = make('button', 'secondary-btn tiny danger', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${row.name}`);
      remove.addEventListener('click', () => { void run(() => call(`/devices/${row.id}`, 'DELETE'), `${row.name} can’t reach her any more.`); });
      item.append(words, remove);
      return item;
    });
    byId('phoneDevices').replaceChildren(...(rows.length ? rows : [make('p', 'setup-hint', 'No phone is paired yet.')]));
    const away = byId('phoneAway');
    away.hidden = !data.away;
    away.textContent = data.away ? `Away from home, with Tailscale on both: ${data.away}` : '';
    clearTimeout(timer);
    if (data.code) timer = setTimeout(() => { void refresh(); }, 2500);
  }
  async function run(work, done = '') {
    note.textContent = '';
    toggle.disabled = true;
    try { draw(await work()); if (done) note.textContent = done; } catch (error) { note.textContent = error.message; await refresh(); }
    toggle.disabled = false;
  }
  async function refresh() { try { draw(await call()); } catch (error) { note.textContent = error.message; } }

  toggle.addEventListener('change', () => {
    const on = toggle.checked;
    void run(async () => {
      if (on) note.textContent = 'Windows may ask if PennyOS may change something. That lets phones in your home through.';
      const data = await call('/switch', 'POST', { on });
      note.textContent = '';
      return on && !data.devices.length ? { ...await call('/code', 'POST', {}), firewall: data.firewall } : data;
    });
  });
  byId('phonePair').addEventListener('click', () => { void run(() => call('/code', 'POST', {})); });
  return { refresh };
}

// The page as it is on the phone.
export function createPhonePage({ apiFetch, approvalDock, reload }) {
  if (!isPhone()) return null;
  // Browsers only give a page the microphone over https. The keyboard's own key works anyway.
  if (!window.isSecureContext) byId('micBtn')?.remove();
  byId('folderBtn')?.remove();
  let turn = null;

  const look = async (id) => { const response = await apiFetch(`/api/penny/sessions/${encodeURIComponent(id)}`); return response.ok ? response.json() : {}; };
  async function askAgain(id) {
    const response = await apiFetch(`/api/penny/shell-approvals?sessionId=${encodeURIComponent(id)}`);
    const { pending = [] } = response.ok ? await response.json() : {};
    const open = approvalDock?.pending();
    if (pending[0] && open?.id !== pending[0].id) approvalDock?.ask(pending[0]);
    else if (!pending.length && open) approvalDock.clear();
  }

  return {
    started(sessionId, turnId) { turn = { sessionId, turnId }; },
    // She goes on when the phone is put away, so stopping her has to be said.
    stop() { if (turn) void apiFetch(`/api/penny/turns/${encodeURIComponent(turn.turnId)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"reason":"stopped"}' }).catch(() => {}); turn = null; },
    running: async (sessionId) => (await look(sessionId).catch(() => ({}))).running || '',
    // The line dropped. True once her answer is there, false when there is none to wait for.
    async catchUp({ sessionId, turnId, active }) {
      for (let missed = 0; active() && missed < 200;) {
        try {
          const { session, running } = await look(sessionId);
          if (session?.turns?.[turnId]?.status === 'completed') { await reload(); return true; }
          if (running !== turnId) return false;
          missed = 0;
          await askAgain(sessionId);
        } catch { missed += 1; }
        await wait(document.hidden ? 5000 : 2000);
      }
      return false;
    },
  };
}
