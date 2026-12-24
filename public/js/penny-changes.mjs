// What Penny did to files, with a button to take it back: under the answer that did it, and on the shelf.
const CHANGES = '/api/penny/changes';

const names = (files) => { const all = files.map((file) => file.name); return all.length > 4 ? `${all.slice(0, 4).join(', ')} and ${all.length - 4} more` : all.join(', '); };

export function changeLine(set) {
  const { files } = set;
  if (set.undone) return `Taken back: ${names(files)}`;
  const { failed = '', untried = [], tried = [] } = set.check || {};
  const outcome = failed ? ` · ${failed} still fails` : untried.length ? ` · not tried${files.length > 1 ? `: ${untried.slice(0, 3).join(', ')}` : ''}` : tried.length ? ' · tried out' : '';
  const kinds = new Set(files.map((file) => file.what));
  const verb = kinds.size > 1 ? 'Changed' : { new: 'Made', deleted: 'Deleted', changed: 'Changed' }[files[0].what];
  return `${verb} ${files.length === 1 ? files[0].name : `${files.length} files: ${names(files)}`}${outcome}`;
}

// Which answer did it: the one after the message that asked for it, newest first.
export function matchChanges(messages = [], sets = []) {
  const found = new Map();
  let before = messages.length;
  for (const set of sets) {
    for (let index = before - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== 'user' || String(message.content).trim() !== set.asked.trim()) continue;
      const answer = messages.findIndex((item, at) => at > index && item.role === 'assistant');
      if (answer > index && answer < before) found.set(answer, set);
      before = index;
      break;
    }
  }
  return found;
}

export function changeCard(doc, set, onMove) {
  const box = doc.createElement('div');
  box.className = 'msg-changes';
  const text = doc.createElement('span');
  text.textContent = changeLine(set);
  text.title = set.files.map((file) => `${file.path}${file.lost ? ' (no copy kept)' : ''}`).join('\n');
  box.append(text);
  if (set.undone || set.files.some((file) => !file.lost)) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'secondary-btn tiny';
    button.textContent = set.undone ? 'Bring back' : 'Undo';
    button.setAttribute('aria-label', `${set.undone ? 'Bring back her changes to' : 'Undo her changes to'} ${names(set.files)}`);
    button.addEventListener('click', () => { button.disabled = true; void onMove(set, set.undone ? 'redo' : 'undo'); });
    box.append(button);
  }
  return box;
}

export function createChanges({ apiFetch, getSession, getMessages, redraw, say }) {
  let looked = '';

  async function ask(path = '', method = 'GET') {
    const response = await apiFetch(`${CHANGES}${path}`, { method, ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || 'That did not work.');
    return data;
  }
  async function refresh() {
    const session = getSession();
    const messages = getMessages();
    const { changes } = session ? await ask(`?session=${encodeURIComponent(session)}`) : { changes: [] };
    if (session !== getSession()) return;
    const found = matchChanges(messages, changes);
    let news = false;
    messages.forEach((message, index) => {
      const set = found.get(index);
      if (JSON.stringify(message.changes) === JSON.stringify(set)) return;
      news = true;
      if (set) message.changes = set; else delete message.changes;
    });
    if (news) redraw();
  }
  async function move(set, way) {
    try {
      const { done, skipped } = await ask(`/${set.id}/${way}`, 'POST');
      say(skipped.length ? skipped.join(' ') : way === 'undo' ? `Taken back: ${names(set.files)}.` : `Back again: ${names(set.files)}.`, skipped.length || !done ? 'warn' : 'muted');
    } catch (error) { say(error.message, 'warn'); }
    await refresh().catch(() => {});
    redraw();
  }
  return {
    move, list: () => ask().then((data) => data.changes),
    // Cheap to call on every redraw: it only looks when the conversation is another one, or longer.
    follow(loading) {
      if (loading) return;
      const now = `${getSession()} ${getMessages().length}`;
      if (now === looked) return;
      looked = now;
      refresh().catch(() => { looked = ''; });
    },
  };
}
