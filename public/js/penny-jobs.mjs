// Her to-do list and notes for a longer job, under the answer she is working on, and the
// button to go on with a job that was broken off.
const JOBS = '/api/penny/jobs';
const LEFT = ['broken-off', 'stopped', 'open'];

const worthShowing = (job) => Boolean(job) && (job.todo.length > 0 || job.notes.length > 0 || job.state === 'broken-off' || (job.state === 'stopped' && job.steps > 0));

export function jobHeading(job) {
  const done = job.todo.filter((row) => row.state === 'done').length;
  const count = job.todo.length ? `${done} of ${job.todo.length} done` : '';
  const what = { running: 'Her to-do list', 'broken-off': 'Broken off when the app stopped', stopped: 'Stopped before it was done', open: 'Not finished', left: 'Left as it is' }[job.state] || 'Her to-do list';
  return [what, count].filter(Boolean).join(' · ');
}

// Each job belongs to the message that asked for it. Newest first on both sides.
export function matchJobs(messages = [], jobs = []) {
  const found = new Map();
  let before = messages.length;
  for (const job of jobs) {
    for (let index = before - 1; index >= 0; index -= 1) {
      if (messages[index].role !== 'user' || String(messages[index].content).trim() !== job.asked.trim()) continue;
      const answer = messages.findIndex((item, at) => at > index && item.role === 'assistant');
      found.set(answer > index && answer < before ? answer : index, job);
      before = index;
      break;
    }
  }
  return found;
}

export function jobCard(doc, job, { onGo = null, onLeave = null } = {}) {
  const make = (tag, className, text) => { const el = doc.createElement(tag); if (className) el.className = className; if (text) el.textContent = text; return el; };
  const box = make('details', `msg-job ${job.state}`);
  box.open = job.state !== 'done' && job.state !== 'left';
  box.append(make('summary', '', jobHeading(job)));
  if (job.todo.length) {
    const list = make('ul', 'job-todo');
    for (const row of job.todo) {
      const item = make('li', row.state);
      item.append(make('span', 'job-mark', { done: '✓', doing: '›', open: '' }[row.state]), make('span', '', row.text));
      item.setAttribute('aria-label', `${row.text}, ${{ done: 'done', doing: 'on it', open: 'open' }[row.state]}`);
      list.append(item);
    }
    box.append(list);
  } else if (job.last && LEFT.includes(job.state)) box.append(make('p', 'job-last', `Last step: ${job.last}`));
  if (job.notes.length) {
    const notes = make('details', 'job-notes');
    notes.append(make('summary', '', `Her notes (${job.notes.length})`));
    const list = make('ul');
    for (const note of job.notes) list.append(make('li', '', note));
    notes.append(list);
    box.append(notes);
  }
  if (LEFT.includes(job.state) && onGo) {
    const row = make('div', 'job-buttons');
    const button = (text, className, act) => { const el = make('button', className, text); el.type = 'button'; el.addEventListener('click', () => { row.querySelectorAll('button').forEach((other) => { other.disabled = true; }); void act(job); }); return el; };
    row.append(button('Go on', 'secondary-btn tiny primary', onGo), button('Leave it', 'secondary-btn tiny', onLeave));
    box.append(row);
  }
  return box;
}

export function createJobsUi({ apiFetch, getSession, getMessages, redraw, say, send }) {
  let looked = '';
  let known = [];
  let last = null;
  async function ask(path = '', method = 'GET') {
    const response = await apiFetch(`${JOBS}${path}?session=${encodeURIComponent(getSession())}`, { method });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || 'That did not work.');
    return data.jobs;
  }
  async function refresh() {
    const session = getSession();
    const jobs = session ? await ask() : [];
    if (session !== getSession()) return;
    known = jobs.filter(worthShowing);
    apply();
  }
  function apply() {
    const messages = getMessages();
    last = messages.at(-1);
    const found = matchJobs(messages, known);
    let news = false;
    messages.forEach((message, index) => {
      const job = found.get(index);
      if (JSON.stringify(message.job) === JSON.stringify(job)) return;
      news = true;
      if (job) message.job = job; else delete message.job;
    });
    if (news) redraw();
  }
  const trying = (work) => async (job) => { try { await work(job); } catch (error) { say(error.message, 'warn'); } await refresh().catch(() => {}); redraw(); };
  return {
    onGo: trying(async (job) => { await ask(`/${job.id}/go`, 'POST'); await send('Go on where you left off.'); }),
    onLeave: trying((job) => ask(`/${job.id}/leave`, 'POST')),
    follow(loading) {
      if (loading) return;
      const now = `${getSession()} ${getMessages().length}`;
      // The same chat, read again from the server, has lost its cards.
      if (now === looked) { if (known.length && getMessages().at(-1) !== last) apply(); return; }
      looked = now;
      refresh().catch(() => { looked = ''; });
    },
  };
}
