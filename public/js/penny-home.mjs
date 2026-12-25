// Navigation around the room: settings sections, chat history, the folder Penny
// works in, command approvals and the voice picker.
import { stickerElement } from './penny-stickers.mjs';

const byId = (id) => document.getElementById(id);

function make(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data?.error?.message || data?.error || 'That did not work.');
  return data;
}

export function createSettingsNav({ onSection = () => {} } = {}) {
  const groups = [...document.querySelectorAll('.settings-group')];
  const links = [...document.querySelectorAll('[data-settings-link]')];
  const find = byId('settingsFind');
  const results = byId('settingsResults');
  const linkList = document.querySelector('.settings-links');
  const body = byId('settingsBody');
  if (!groups.length || !body) return null;
  let current = 'models';

  function show(key, { focus = null } = {}) {
    current = groups.some((group) => group.dataset.settingsGroup === key) ? key : 'models';
    for (const group of groups) group.hidden = group.dataset.settingsGroup !== current;
    for (const link of links) {
      const on = link.dataset.settingsLink === current;
      link.classList.toggle('active', on);
      link.setAttribute('aria-selected', String(on));
      link.tabIndex = on ? 0 : -1;
    }
    body.scrollTop = 0;
    onSection(current);
    if (!focus) return;
    for (let parent = focus.closest('details'); parent; parent = parent.parentElement?.closest('details')) parent.open = true;
    focus.scrollIntoView({ block: 'center' });
    const control = focus.matches('input, select, button, summary') ? focus : focus.querySelector('input, select, button');
    (control || focus).focus?.({ preventScroll: true });
    focus.classList.add('found');
    window.setTimeout(() => focus.classList.remove('found'), 1600);
  }

  function entries() {
    return groups.flatMap((group) => [...group.querySelectorAll('.field, .check-row, .switch-row, .settings-title, summary, button, .diag-row')]
      .map((element) => ({ element, key: group.dataset.settingsGroup, section: group.getAttribute('aria-label'),
        label: (element.querySelector('b, strong, span')?.textContent || element.textContent).replace(/\s+/g, ' ').trim(),
        haystack: `${element.textContent} ${element.querySelector('input')?.placeholder || ''}`.toLowerCase() }))
      .filter((entry) => entry.label && !entry.element.closest('[hidden]:not(.settings-group)')));
  }

  function search() {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    results.hidden = !words.length;
    linkList.hidden = words.length > 0;
    if (!words.length) return;
    const seen = new Set();
    const matches = entries().filter((entry) => {
      const id = `${entry.key}:${entry.label}`;
      if (seen.has(id) || !words.every((word) => entry.haystack.includes(word))) return false;
      seen.add(id);
      return true;
    }).slice(0, 12);
    results.replaceChildren(...matches.map((entry) => {
      const button = make('button', 'settings-link');
      button.type = 'button';
      button.append(make('strong', '', entry.label.slice(0, 70)), make('small', '', entry.section));
      button.addEventListener('click', () => { find.value = ''; search(); show(entry.key, { focus: entry.element }); });
      return button;
    }));
    if (!matches.length) results.append(make('p', 'setup-hint', 'No setting matches that.'));
  }

  for (const link of links) link.addEventListener('click', () => show(link.dataset.settingsLink));
  linkList.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = links.findIndex((link) => link.dataset.settingsLink === current);
    const next = links[(at + step + links.length) % links.length];
    show(next.dataset.settingsLink);
    next.focus();
  });
  find.addEventListener('input', search);
  find.addEventListener('keydown', (event) => { if (event.key === 'Enter') results.querySelector('button')?.click(); });
  show(current);
  return { show, current: () => current };
}

function whenLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString([], { weekday: 'long' });
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

export function createChatHistory({ apiFetch, activeId, onOpen, onDeleted = () => {}, onError = () => {} }) {
  const list = byId('chatList');
  const find = byId('chatFind');
  if (!list) return null;
  let sessions = [];

  function render() {
    const query = String(find?.value || '').toLowerCase().trim();
    const shown = sessions.filter((session) => session.messageCount && (!query || `${session.title} ${session.lastMessagePreview}`.toLowerCase().includes(query)));
    list.replaceChildren(...shown.map((session) => {
      const row = make('div', `chat-row${session.id === activeId() ? ' is-open' : ''}`);
      row.setAttribute('role', 'listitem');
      const open = make('button', 'chat-open');
      open.type = 'button';
      open.append(make('strong', '', session.title || 'Untitled chat'), make('small', '', session.lastMessagePreview.replace(/\s+/g, ' ')), make('time', '', whenLabel(session.updatedAt)));
      open.addEventListener('click', () => onOpen(session.id));
      const remove = make('button', 'secondary-btn quiet tiny', 'Delete');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete “${session.title || 'this chat'}”? What Penny remembers about you stays.`)) return;
        try {
          await readJson(await apiFetch(`/api/penny/sessions/${encodeURIComponent(session.id)}?revision=${session.revision}`, { method: 'DELETE' }));
          await refresh();
          onDeleted(session.id);
        } catch (error) { onError(error); }
      });
      row.append(open, remove);
      return row;
    }));
    if (!shown.length) list.append(make('p', 'setup-hint', query ? 'No chat matches that.' : 'Your chats will be listed here.'));
  }

  async function refresh() {
    try {
      sessions = (await readJson(await apiFetch('/api/penny/sessions?limit=100'))).sessions || [];
      render();
    } catch (error) { onError(error); }
    return sessions;
  }

  find?.addEventListener('input', render);
  return { refresh, folders: () => [...new Set(sessions.map((session) => session.cwd).filter(Boolean))].slice(0, 8), titleOf: (id) => sessions.find((session) => session.id === id)?.title || '' };
}

export function createFolderControl({ apiFetch, getSession, setRevision, recentFolders = () => [] }) {
  const chip = byId('folderChip');
  const panel = byId('folderPanel');
  if (!chip || !panel) return null;
  const label = byId('folderChipLabel');
  const note = byId('folderNote');
  let authority = null;

  function render() {
    const folder = authority?.cwd || '';
    const name = folder.split(/[\\/]/).filter(Boolean).pop() || '';
    label.textContent = name ? `${name}${authority.accessMode === 'read-only' ? ' (look only)' : ''}` : 'No folder';
    chip.title = folder || 'Choose a folder for Penny to work in';
  }

  function toggle(open = panel.hidden) {
    panel.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
    if (!open) return;
    note.textContent = '';
    byId('folderPath').value = authority?.cwd || '';
    byId('folderAccess').value = authority?.accessMode || 'full';
    byId('folderApprovals').value = authority?.approvalMode || 'dangerous';
    byId('folderPath').focus();
    void browse(authority?.cwd || '');
  }

  // Clicking a folder opens it and fills in the path, so whatever is on screen
  // is what "Use this folder" will use.
  const browser = byId('folderBrowse');
  let asked = 0;
  async function browse(folder, { typed = false } = {}) {
    const turn = ++asked;
    let data;
    try {
      data = await readJson(await apiFetch(`/api/penny/folders?path=${encodeURIComponent(folder)}`));
    } catch (error) {
      if (turn !== asked || typed) return;
      note.textContent = error.message;
      if (folder) void browse('');
      return;
    }
    if (turn !== asked) return;
    if (!typed) { note.textContent = ''; if (data.path) byId('folderPath').value = data.path; }
    const row = (name, target, kind = '') => {
      const button = make('button', `folder-row ${kind}`.trim(), name);
      button.type = 'button';
      button.title = target || 'Start again from the top';
      button.addEventListener('click', () => browse(target));
      return button;
    };
    const rows = data.folders.map((item) => row(item.name, item.path));
    if (!data.path) {
      const known = new Set(data.folders.map((item) => item.path));
      const recent = recentFolders().filter((item) => !known.has(item)).slice(0, 4);
      rows.unshift(...recent.map((item) => row(item.split(/[\\/]/).filter(Boolean).pop() || item, item, 'recent')));
    } else {
      rows.unshift(row('Back', data.parent || '', 'up'));
      if (!data.folders.length) rows.push(make('p', 'card-note', 'No folders inside this one.'));
      if (data.more) rows.push(make('p', 'card-note', `And ${data.more} more. Paste the path to reach those.`));
    }
    browser.replaceChildren(...rows);
    browser.scrollTop = 0;
  }
  let typing = 0;
  byId('folderPath').addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => browse(byId('folderPath').value.trim(), { typed: true }), 250);
  });

  chip.addEventListener('click', () => toggle());
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); toggle(false); chip.focus(); } });
  panel.addEventListener('submit', async (event) => {
    event.preventDefault();
    const session = getSession();
    if (!session) { note.textContent = 'This chat is still opening. Try again in a moment.'; return; }
    try {
      const data = await readJson(await apiFetch(`/api/penny/sessions/${encodeURIComponent(session.id)}/authority`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: byId('folderPath').value.trim().replace(/^"|"$/g, ''), accessMode: byId('folderAccess').value,
          approvalMode: byId('folderApprovals').value, source: 'browser', expectedRevision: session.revision }),
      }));
      setRevision(data.session);
      authority = data.authority;
      render();
      toggle(false);
      chip.focus();
    } catch (error) { note.textContent = error.message; }
  });
  render();
  return { set(next) { authority = next || null; render(); }, get: () => authority };
}

export function createApprovalDock({ apiFetch, sessionId, onAsk = () => {}, sticking = () => false }) {
  const dock = byId('approvalDock');
  if (!dock) return null;
  let open = null;

  function clear() { open = null; dock.hidden = true; dock.replaceChildren(); onAsk(null); }

  function ask(request = {}) {
    const answer = async (decision, buttons) => {
      for (const button of buttons) button.disabled = true;
      try {
        await readJson(await apiFetch('/api/penny/shell-approvals/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: request.id, sessionId: request.sessionId || sessionId(), decision, prefix: request.suggestedPrefix || '' }) }));
        clear();
      } catch (error) {
        dock.querySelector('p').textContent = error.message;
        for (const button of buttons) button.disabled = false;
      }
    };
    const app = request.kind === 'app';
    const buttons = [['once', app ? 'Allow it' : 'Run it', 'secondary-btn primary']];
    if (request.suggestedPrefix) buttons.push(['session', `Always allow “${request.suggestedPrefix}” in this chat`, 'secondary-btn']);
    buttons.push(['deny', app ? 'Don’t allow' : 'Don’t run', 'secondary-btn']);
    const nodes = buttons.map(([decision, text, className]) => {
      const button = make('button', className, text);
      button.type = 'button';
      button.addEventListener('click', () => answer(decision, nodes));
      return button;
    });
    const actions = make('div', 'settings-action-row');
    actions.append(...nodes);
    dock.dataset.risk = request.risk || 'plain';
    const sticker = sticking() ? stickerElement(document, 'ask') : null;
    dock.classList.toggle('with-sticker', Boolean(sticker));
    dock.replaceChildren(...(sticker ? [sticker] : []), make('strong', '', request.title || 'Penny wants to run a command'), make('code', '', request.command || ''),
      make('p', '', [request.reason, request.cwd ? `In ${request.cwd}` : ''].filter(Boolean).join('. ')), actions);
    dock.hidden = false;
    open = { request, answer: (decision) => answer(decision, nodes) };
    nodes[0].focus({ preventScroll: true });
    onAsk(request);
  }

  return {
    ask, clear,
    pending: () => open?.request || null,
    // The small window answers the question that is on screen, never an older one.
    answer(id, decision) { if (open && open.request.id === id) void open.answer(decision); },
  };
}

export function createVoicePicker({ apiFetch, onStatus, preview }) {
  const cards = byId('voiceCards');
  const engines = byId('voiceEngines');
  if (!cards || !engines) return null;

  async function save(patch) {
    const data = await readJson(await apiFetch('/api/penny/voice/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }));
    onStatus(data.status || data);
  }

  function render(status = {}) {
    const config = status.config || {};
    const builtIn = status.provider === 'pocket';
    const available = (status.engines || []).filter((engine) => engine.id !== 'pocket' || engine.ready);
    engines.hidden = available.length < 2;
    engines.replaceChildren(...available.map((engine) => {
      const button = make('button', 'choice', engine.label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String((engine.id === 'pocket') === builtIn));
      button.addEventListener('click', () => save({ engine: engine.id }).catch(() => {}));
      return button;
    }));
    const voices = status.voices || [];
    cards.hidden = !builtIn || !voices.length;
    cards.replaceChildren(...voices.map((voice) => {
      const button = make('button', `voice-card${voice.favorite ? ' is-favorite' : ''}`);
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(voice.id === config.voice));
      button.append(make('strong', '', voice.label || voice.id), make('small', '', voice.favorite ? 'Your pick' : (voice.note || '')));
      button.addEventListener('click', async () => {
        try { await save({ voice: voice.id, speed: Number(byId('voiceSpeed')?.value || 1) }); await preview(voice); } catch { /* the voice status line reports it */ }
      });
      return button;
    }));
    const server = byId('voiceServerDetails');
    if (server) server.hidden = builtIn && available.length > 1;
  }

  byId('voiceSpeed')?.addEventListener('change', (event) => { save({ speed: Number(event.target.value) }).catch(() => {}); });
  return { render };
}
