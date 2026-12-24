// Settings, Connected apps: what else on this PC or on the web Penny may use.
const APPS = '/api/penny/connections';

const make = (tag, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const ASK = [['changes', 'Before she changes something'], ['always', 'Every time, even when she only looks'], ['never', 'Never ask, she may do everything']];

// One line about how it is going, in plain words.
export function appLine(app = {}) {
  const count = app.actions?.length || 0;
  const can = count ? `${count} ${count === 1 ? 'action' : 'actions'}` : '';
  if (!app.on) return 'Switched off';
  if (app.state === 'starting') return 'Connecting…';
  if (app.state === 'signing-in') return 'Finish signing in on the page that just opened';
  if (app.state === 'sign-in') return app.error || 'You need to sign in first.';
  if (app.state === 'failed') return app.error || 'It did not work.';
  if (app.state === 'ready') return ['Connected', can].filter(Boolean).join(', ');
  return ['Ready when she needs it', can].filter(Boolean).join(', ');
}

// Settings, Web access: the browser window of her own.
export function createBrowserPanel({ apiFetch }) {
  const byId = (id) => document.getElementById(id);
  const on = byId('browserOn');
  if (!on) return null;
  const [which, asks, note, open, forget] = ['browserWhich', 'browserAsk', 'browserNote', 'browserOpen', 'browserForget'].map(byId);
  const controls = [on, which, asks, open, forget];
  let sure = 0;

  function draw(data) {
    on.checked = data.on;
    asks.value = data.ask;
    which.replaceChildren(...data.browsers.map((item) => { const option = make('option', '', item.name); option.value = item.id; return option; }));
    which.value = data.browser;
    byId('browserState').textContent = !data.browsers.length ? 'No Chrome, Edge or Brave was found on this PC.' : !data.webOn ? 'Needs web access, above.' : data.on ? 'She opens it when a page needs it.' : 'Switched off.';
    for (const control of controls) control.disabled = !data.browsers.length;
    forget.hidden = !data.signedIn;
  }
  async function ask(path = '', body, said = '') {
    for (const control of controls) control.disabled = true;
    note.textContent = body ? 'One moment…' : '';
    try {
      const response = await apiFetch(`/api/penny/browser${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) throw new Error(data.error || 'That did not work.');
      draw(data);
      note.textContent = said;
    } catch (error) { note.textContent = error.message; for (const control of controls) control.disabled = false; }
  }
  const calm = () => { clearTimeout(sure); sure = 0; forget.textContent = 'Forget its sign-ins'; };
  on.addEventListener('change', () => ask('', { on: on.checked }, 'Saved.'));
  which.addEventListener('change', () => ask('', { browser: which.value }, 'Saved. Each browser keeps its own sign-ins.'));
  asks.addEventListener('change', () => ask('', { ask: asks.value }, 'Saved.'));
  open.addEventListener('click', () => ask('/open', {}, 'Her window is open.'));
  forget.addEventListener('click', () => {
    if (!sure) { forget.textContent = 'Press again to sign out everywhere'; sure = setTimeout(calm, 5000); return; }
    calm();
    void ask('/forget', {}, 'All its sign-ins and history are gone.');
  });
  return { setVisible(shown) { if (shown) void ask(); else calm(); } };
}

export function createAppsPanel({ apiFetch }) {
  const byId = (id) => document.getElementById(id);
  const list = byId('appsList');
  if (!list) return null;
  const nearby = byId('appsNearby');
  const note = byId('appsNote');
  const opened = new Set();
  let data = { apps: [] };
  let around = null;
  let visible = false;
  let timer = 0;
  let drawn = '';
  const busy = new Set();

  const say = (text = '', tone = 'muted') => { note.textContent = text; note.dataset.tone = tone; };

  async function ask(path = '', method = 'GET', body) {
    const response = await apiFetch(`${APPS}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok || answer.ok === false) throw new Error(answer.error || 'That did not work.');
    data = { apps: answer.apps || [] };
    if (answer.nearby) around = answer.nearby;
    draw();
    return answer;
  }

  // One press at a time per app, and always a word about what happened.
  const trying = (key, work) => async () => {
    if (busy.has(key)) return;
    busy.add(key);
    say('');
    draw();
    try { await work(); } catch (error) { say(error.message, 'warn'); } finally { busy.delete(key); draw(); }
  };

  function button(text, key, work, className = 'secondary-btn tiny') {
    const node = make('button', className, busy.has(key) ? 'One moment…' : text);
    node.type = 'button';
    node.disabled = busy.has(key);
    node.addEventListener('click', trying(key, work));
    return node;
  }

  function appCard(app) {
    const card = make('div', 'engine-model app-card');
    card.dataset.state = app.on ? app.state : 'off';
    const head = make('div', 'engine-model-head');
    const copy = make('div', 'engine-model-copy');
    copy.append(make('strong', '', app.name), make('small', 'app-line', appLine(app)));
    head.append(copy);
    if (app.on && app.state === 'sign-in') head.append(button('Sign in', app.id, () => ask(`/${app.id}/sign-in`, 'POST', {}), 'secondary-btn tiny primary'));
    else if (app.on && app.state === 'failed') head.append(button('Try again', app.id, () => ask(`/${app.id}/connect`, 'POST', {})));
    else if (!app.on) head.append(button('Switch on', app.id, () => ask(`/${app.id}/connect`, 'POST', {})));
    card.append(head);

    const more = make('details', 'settings-details');
    more.open = opened.has(app.id);
    more.addEventListener('toggle', () => { if (more.open) opened.add(app.id); else opened.delete(app.id); });
    const inside = make('div', 'settings-details-body');
    const field = make('label', 'field');
    const select = make('select', 'input-lite');
    for (const [value, text] of ASK) { const option = make('option', '', text); option.value = value; select.append(option); }
    select.value = app.ask;
    select.addEventListener('change', trying(app.id, () => ask(`/${app.id}`, 'POST', { ask: select.value })));
    field.append(make('span', '', 'When should she ask you?'), select);
    inside.append(field);
    if (app.actions.length) {
      const actions = make('ul', 'app-actions');
      for (const action of app.actions) {
        const row = make('li');
        row.append(make('b', '', action.name), make('small', '', `${action.looks ? 'Only looks. ' : ''}${action.about}`));
        actions.append(row);
      }
      inside.append(actions);
    }
    inside.append(make('p', 'card-note app-runs', `${app.kind === 'web' ? 'Address' : 'Runs'}: ${app.runs}${app.keys.length ? `. Uses your ${app.keys.join(', ')} (kept hidden)` : ''}`));
    const row = make('div', 'settings-action-row');
    if (app.on) row.append(button('Switch off', app.id, () => ask(`/${app.id}`, 'POST', { on: false })));
    if (app.kind === 'web' && app.signedIn) row.append(button('Sign in again', app.id, () => ask(`/${app.id}/sign-in`, 'POST', {})));
    row.append(button('Remove', app.id, () => ask(`/${app.id}`, 'DELETE'), 'secondary-btn tiny danger'));
    inside.append(row);
    more.append(make('summary', '', app.actions.length ? 'What she can do, and settings' : 'Settings'), inside);
    card.append(more);
    return card;
  }

  function draw() {
    const now = JSON.stringify([data, around, [...busy]]);
    if (now === drawn) return;
    drawn = now;
    const focused = document.activeElement?.textContent;
    const inList = list.contains(document.activeElement);
    list.replaceChildren(...(data.apps.length ? data.apps.map(appCard) : [make('p', 'card-note', 'Nothing yet. Pick one below, or add your own.')]));
    if (inList) [...list.querySelectorAll('button')].find((node) => node.textContent === focused)?.focus({ preventScroll: true });
    byId('appsNearbyPart').hidden = !around?.length;
    nearby.replaceChildren(...(around || []).map((item) => {
      const card = make('div', 'engine-model');
      const head = make('div', 'engine-model-head');
      const copy = make('div', 'engine-model-copy');
      copy.append(make('strong', '', item.name), make('small', '', `${item.from.startsWith('installed') ? 'Installed on this PC' : `You use it in ${item.from}`}  /  ${item.runs}`));
      head.append(copy, button('Connect', item.key, () => ask('', 'POST', { key: item.key })));
      card.append(head);
      return card;
    }));
  }

  async function look() {
    clearTimeout(timer);
    if (!visible) return;
    try { await ask(around ? '' : '?nearby=1'); } catch (error) { if (!data.apps.length) say(error.message, 'warn'); }
    if (visible) timer = setTimeout(look, data.apps.some((app) => ['starting', 'signing-in'].includes(app.state)) ? 1500 : 6000);
  }

  const text = byId('appsAddText');
  byId('appsAdd').addEventListener('click', trying('add', async () => {
    if (!text.value.trim()) { text.focus(); return; }
    say('Connecting. The first time can take a minute…');
    const { apps, added } = await ask('', 'POST', { text: text.value });
    text.value = '';
    const wrong = apps.filter((app) => added.includes(app.id) && ['failed', 'sign-in'].includes(app.state));
    say(wrong.length ? 'It is on the list, but not connected yet. The line under its name says why.' : 'Connected.', wrong.length ? 'warn' : 'muted');
  }));

  return {
    setVisible(on) {
      if (on === visible) return;
      visible = on;
      if (on) { around = null; void look(); } else clearTimeout(timer);
    },
  };
}
