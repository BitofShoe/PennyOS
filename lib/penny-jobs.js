'use strict';

// Penny's job book. For every answer that takes work it keeps, on disk: the to-do list and notes
// she writes herself, what she wrote when older parts were put away, and what really happened,
// which the app writes down. So a long job outlives her short memory, and the app being closed.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { askedLength } = require('./penny-length');

const PREFIX = '/api/penny/jobs';
const MOST_JOBS = 12;
const MOST_STEPS = 400;
const MOST_TODO = 40;
const MOST_NOTES = 60;
const OFFERS = 3;
const KEEP_MS = 60 * 24 * 60 * 60_000;

const JOB_TOOLS = [{
  type: 'function',
  function: {
    name: 'keep_notes',
    description: 'Your own to-do list and notes for a long job: more than about five steps, several files to go through, or something you have to keep count of. The user sees the list. Older results drop out of your view while you work, so write down what you will still need: names, numbers, decisions. Not for small jobs, and not for facts about the user.',
    parameters: {
      type: 'object',
      properties: {
        todo: { type: 'array', items: { type: 'string' }, description: 'The whole list in order, a few words each. Begin a finished one with "[x] " and the one you are on with "[>] ". Leave out when it did not change.' },
        note: { type: 'string', description: 'Something to remember, with the exact names and numbers. It is added to your notes.' },
      },
      additionalProperties: false,
    },
  },
}];

const oneLine = (value, most) => { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > most ? `${text.slice(0, most - 1)}…` : text; };
// The beginning and the end of what was written, on one line.
const ends = (text) => { const flat = String(text).trim().replace(/\s*\n\s*/g, ' / ').replace(/\s+/g, ' '); return flat.length > 260 ? `${flat.slice(0, 120)} … ${flat.slice(-130)}` : flat; };
const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const newId = () => crypto.randomBytes(6).toString('hex');

// A command that only looks changes nothing, however often it runs.
const LOOKS = /^(?:cd|chdir|dir|ls|type|cat|more|head|tail|where|which|whoami|findstr|find|grep|rg|tree|hostname|systeminfo|tasklist|git\s+(?:status|log|diff|show|branch|remote\s+-v)|get-\w+|select-(?:string|object)|sort-object|format-\w+|measure-object|test-path|(?:py|python3?|node|npm|git)\s+(?:-v|-V|--version))(?=$|[\s.;/\\])/i;
function onlyLooks(command = '') {
  const inner = String(command).replace(/^\s*(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+(?!["'{])(?:bypass\s+)?)*(?:-(?:command|c)\s+)?["']?/i, '');
  if (/(?<![0-9&])>(?!&)|\bforeach-object\b|\s%\s*\{/i.test(inner.replace(/2>\s*(?:nul|\$null|&1)/gi, ''))) return false;
  const parts = inner.split(/&&|\|\||[;|&\n]/).map((part) => part.trim().replace(/^["'({\s]+/, '')).filter(Boolean);
  return parts.length > 0 && parts.every((part) => LOOKS.test(part));
}

// The list as she writes it, in the few ways models write one.
function readTodo(list) {
  const rows = (Array.isArray(list) ? list : String(list || '').split('\n'));
  return rows.map((row) => {
    const text = typeof row === 'string' ? row : String(row?.text ?? row?.content ?? row?.task ?? row?.title ?? '');
    const named = typeof row === 'object' && row ? String(row.status ?? row.state ?? (row.done === true ? 'done' : '')) : '';
    const mark = /^\s*(?:[-*]\s*|\d+[.)]\s*)?\[\s*([^\]]?)\s*\]\s*/.exec(text);
    const state = /[xX✓✔]/.test(mark?.[1] || '') || /done|complete/i.test(named) ? 'done' : /[>~*.-]/.test(mark?.[1] || '') || /progress|doing|active/i.test(named) ? 'doing' : 'open';
    return { text: oneLine(text.slice(mark?.[0].length || 0).replace(/^\s*(?:[-*]\s+|\d+[.)]\s+)/, ''), 160), state };
  }).filter((row) => row.text).slice(0, MOST_TODO);
}

const TODO_LINE = /^\s*(?:[-*]\s*|\d+[.)]\s*)?\[\s*[ xX>✓]?\s*\]\s+\S/;
const MARKS = { done: '[x]', doing: '[>]', open: '[ ]' };
const writeTodo = (todo) => todo.map((row) => `${MARKS[row.state]} ${row.text}`).join('\n');

// Going through a folder: what was in a listing she made and has not been opened. Only when
// she plainly is going through all of it, most of it opened already or `least` of them.
function notOpened(sweep, { least = 3, share = 0 } = {}) {
  const folders = new Map();
  for (const file of sweep?.listed || []) {
    const at = path.posix.dirname(file);
    if (!folders.has(at)) folders.set(at, { all: 0, rest: [] });
    const row = folders.get(at);
    row.all += 1;
    if (!sweep.opened.includes(file)) row.rest.push(file);
  }
  return [...folders].filter(([, { all, rest }]) => rest.length && all - rest.length >= least && (all - rest.length) / all >= share)
    .map(([folder, { all, rest }]) => ({ folder, all, rest }));
}
const nameRest = (rows) => rows.map(({ folder, all, rest }) => `In ${folder === '.' ? 'the folder' : folder} you opened ${all - rest.length} of ${all} files. Not opened yet: ${rest.slice(0, 60).map((file) => path.posix.basename(file)).join(', ')}${rest.length > 60 ? ` and ${rest.length - 60} more` : ''}.`).join('\n');

function createJobs({ folder, onDone = () => {}, now = () => Date.now(), log = () => {} }) {
  const books = new Map(); // session -> jobs, newest first
  const live = new Map(); // session -> the job that is running
  const fileOf = (sessionId) => path.join(folder, `${crypto.createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 20)}.json`);

  function jobsOf(sessionId) {
    if (!books.has(sessionId)) {
      let jobs = [];
      try { const raw = JSON.parse(fs.readFileSync(fileOf(sessionId), 'utf8')); if (raw.sessionId === sessionId && Array.isArray(raw.jobs)) jobs = raw.jobs; } catch { /* none yet */ }
      books.set(sessionId, jobs);
    }
    return books.get(sessionId);
  }

  function save(sessionId) {
    const file = fileOf(sessionId);
    const jobs = jobsOf(sessionId);
    try {
      if (!jobs.length) { fs.rmSync(file, { force: true }); return; }
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ sessionId, jobs }));
      fs.renameSync(`${file}.tmp`, file);
    } catch (error) { log(`[penny:jobs] could not be written down: ${error.message}`); }
  }

  const left = (job) => job.todo.filter((row) => row.state !== 'done');
  const unfinished = (job) => Boolean(job) && ['stopped', 'broken-off', 'open'].includes(job.state);
  const view = (job) => ({ id: job.id, asked: job.asked, state: job.state, at: job.at, todo: job.todo, notes: job.notes.map((note) => note.text), steps: job.steps.filter((step) => step.changes && step.ok).length, last: job.steps.at(-1)?.label || '' });

  // What was done, for her. Changes one by one, looking around only by name.
  function happened(job, { most = 40 } = {}) {
    const done = job.steps.filter((step) => step.changes);
    const looked = [...new Set(job.steps.filter((step) => !step.changes && step.ok).map((step) => step.label))];
    // With the words of the latest ones, or she cannot tell what is in a file already.
    const lines = done.slice(-most).map((step, index, all) => `- ${step.ok ? '' : 'did NOT work: '}${step.label}${step.ok && step.wrote && index >= all.length - 12 ? `: ${step.wrote}` : ''}`);
    return [
      done.length > most ? `- ${done.length - most} earlier steps` : '', ...lines,
      looked.length ? `- only looked, nothing changed: ${oneLine(looked.slice(-60).join('; '), 2400)}` : '',
    ].filter(Boolean).join('\n');
  }

  function paper(job) {
    return [
      job.summary ? `What you wrote down about the older part:\n${job.summary}` : '',
      job.todo.length ? `Your to-do list:\n${writeTodo(job.todo)}` : '',
      job.notes.length ? `Your notes:\n${job.notes.map((note) => `- ${note.text}`).join('\n')}` : '',
      nameRest(notOpened(job.sweep)),
      job.steps.length ? `What really happened, kept by the app (this is done, do not do it again):\n${happened(job)}` : '',
    ].filter(Boolean).join('\n\n');
  }

  // For the notes of the next message, when something was left lying.
  function unfinishedBusiness(sessionId) {
    const job = jobsOf(sessionId)[0];
    if (!unfinished(job) || (job.offers || 0) >= OFFERS) return '';
    job.offers = (job.offers || 0) + 1;
    save(sessionId);
    const how = { 'broken-off': `The app was closed or crashed at ${clock(job.at)}, in the middle of it`, stopped: `It was stopped at ${clock(job.at)}, before you were done`, open: 'You did not get through your to-do list' }[job.state];
    return [
      `UNFINISHED JOB in this chat. They asked: "${oneLine(job.task || job.asked, 1500)}"${job.task && job.task !== job.asked ? `, and last: "${oneLine(job.asked, 400)}"` : ''}\n${how}.`,
      paper(job),
      job.running ? `One step had begun when it broke off, and nobody knows whether it went through: ${job.running.label}. Check that first.` : '',
      'If they want you to go on, do what is left and nothing twice, after a quick look at how things stand. If their message is about something else, leave this alone.',
    ].filter(Boolean).join('\n\n');
  }

  // One answer. `before` runs ahead of every step and may hold it back once, `after` follows it.
  function open({ sessionId = '', asked = '', onChange = () => {} } = {}) {
    const earlier = sessionId ? jobsOf(sessionId)[0] : null;
    const from = unfinished(earlier) ? earlier : null;
    // `asked` is the message this answer belongs to, `task` what it was all about in the first place.
    const task = String(from ? from.task || from.asked : asked).slice(0, 4000);
    const job = { id: newId(), asked: String(asked).slice(0, 4000), task, state: 'running', at: now(), todo: [], notes: [], steps: [], summary: '', texts: {}, links: [...(from?.links || [])], sweep: { listed: [], opened: [] }, running: null };
    const warned = new Set();
    let known = false;
    let away = 0; // steps up to here are out of her view
    let putAways = 0;

    const keep = () => {
      if (!sessionId) return;
      const jobs = jobsOf(sessionId);
      if (!known) {
        known = true;
        if (from) {
          // She is going on with it, or at least works in the same chat: one book for both.
          Object.assign(job, { texts: Object.assign(job.texts, from.texts), todo: from.todo, notes: from.notes, summary: from.summary, sweep: { listed: [...new Set([...(from.sweep?.listed || []), ...job.sweep.listed])], opened: [...new Set([...(from.sweep?.opened || []), ...job.sweep.opened])] }, steps: [...from.steps, ...job.steps], before: from.steps.length + (from.running ? 1 : 0) });
          if (from.running) job.steps.splice(from.steps.length, 0, { ...from.running, ok: true, unsure: true });
          away = job.before;
          jobs.splice(jobs.indexOf(from), 1);
        }
        jobs.unshift(job);
        jobs.splice(MOST_JOBS);
        live.set(sessionId, job);
      }
      job.at = now();
      save(sessionId);
    };
    // Files she built up piece by piece while older parts left her view, and has not read since.
    const unread = () => {
      if (!putAways) return '';
      const files = new Map();
      for (const step of job.steps) if (step.file && step.ok) { if (step.changes) files.set(step.file, (files.get(step.file) || 0) + 1); else files.delete(step.file); }
      const names = [...files].filter(([, times]) => times >= 2).map(([file]) => file).slice(0, 4);
      return names.length ? `You wrote ${names.join(' and ')} in pieces, and could not see all of it at once. Read ${names.length === 1 ? 'it' : 'them'} once from top to bottom and compare: is anything missing, or in there twice?` : '';
    };
    // A folder she went through more than half of, or as soon as they said "all of it".
    const everyOne = /\b(?:every|each|all)\b/i.test(task) || Boolean(askedLength(task));
    const rest = () => notOpened(job.sweep, { least: 5, share: everyOne ? .2 : .6 });
    const tell = () => { try { onChange(view(job)); } catch { /* only for show */ } };

    return {
      resumes: Boolean(from),
      asked: task,
      // How long the texts are that she wrote for it, see penny-length.js. Kept with the job.
      texts: Object.assign(job.texts, from?.texts),
      links: job.links, // web addresses that came by, see penny-links.js
      before({ name, key, label, changes }) {
        if (!changes) return '';
        keep();
        const same = job.steps.findLastIndex((step) => step.key === key && step.changes && step.ok);
        if (same >= 0 && same < away && !warned.has(key)) {
          const step = job.steps[same];
          // Running a test again after something changed is ordinary work.
          const again = name === 'run_shell' && same >= (job.before || 0) && job.steps.slice(same + 1).some((later) => later.changes && later.ok && later.name !== 'run_shell');
          if (!again) {
            warned.add(key);
            return step.unsure
              ? 'You were in the middle of exactly this when the app stopped, and nobody knows whether it went through. It has NOT been done again now. Check first. If it did not happen, make the same call again.'
              : `You already did exactly this at ${clock(step.at)}: ${step.label}. It has NOT been done a second time. If it really has to happen again, make the same call again.`;
          }
        }
        job.running = { name, key, label, changes: true, at: now() };
        save(sessionId);
        return '';
      },
      after({ name, key, label, changes, ok, listed = [], opened = '', wrote = '' }) {
        job.running = null;
        const slashes = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');
        if (listed.length) job.sweep.listed = [...new Set([...job.sweep.listed, ...listed.map(slashes)])].slice(-600);
        // What she wrote herself needs no opening.
        if (opened) job.sweep.opened = [...new Set([...job.sweep.opened, slashes(opened)])].slice(-600);
        job.steps.push({ name, key, label: oneLine(label, 200), changes: Boolean(changes), ok: Boolean(ok), at: now(), ...(opened ? { file: slashes(opened) } : {}), ...(ok && wrote ? { wrote: ends(wrote) } : {}) });
        if (job.steps.length > MOST_STEPS) { const gone = job.steps.length - MOST_STEPS; job.steps.splice(0, gone); away = Math.max(0, away - gone); }
        if (known || job.steps.length >= 3) keep();
      },
      write({ todo, note }) {
        keep();
        if (todo !== undefined) job.todo = readTodo(todo);
        const text = String(note || '').trim().slice(0, 1500);
        if (text && !job.notes.some((had) => had.text === text)) job.notes = [...job.notes, { text, at: now() }].slice(-MOST_NOTES);
        save(sessionId);
        tell();
        return { todo: job.todo, notes: job.notes };
      },
      // The older part leaves her view; `summary` is what she wrote about it.
      putAway(summary) {
        if (summary) {
          // The list at its end is her to-do list, and is kept as one.
          const lines = String(summary).split('\n');
          const rows = lines.filter((line) => TODO_LINE.test(line));
          if (rows.length) job.todo = readTodo(rows);
          job.summary = lines.filter((line) => !TODO_LINE.test(line)).join('\n').trim().slice(0, 6000);
          tell();
        }
        away = job.steps.length;
        putAways += 1;
        keep();
        return paper(job);
      },
      left: () => left(job),
      // Less of it than last time means she got on with it, and may be told again.
      leftCount: () => left(job).length + rest().reduce((sum, folder) => sum + folder.rest.length, 0),
      // What speaks against being done, or ''. Facts only: her own list, and the folder she went through.
      unfinished() {
        const open_ = left(job);
        return [
          open_.length ? `Your own to-do list still has open points:\n${writeTodo(open_)}` : '',
          nameRest(rest()),
          unread(),
        ].filter(Boolean).join('\n');
      },
      finish(state) {
        if (!known) return;
        live.delete(sessionId);
        job.running = null;
        job.state = state === 'done' && (left(job).length || (everyOne && rest().length)) ? 'open' : state;
        const jobs = jobsOf(sessionId);
        // A small job leaves nothing worth keeping.
        if (job.state === 'done' && !job.todo.length && !job.notes.length) jobs.splice(jobs.indexOf(job), 1);
        else if (job.state === 'stopped' && !job.steps.some((step) => step.changes) && !job.todo.length) jobs.splice(jobs.indexOf(job), 1);
        if (job.state === 'done' && job.steps.some((step) => step.changes && step.ok)) { try { onDone(view(job)); } catch { /* only for show */ } }
        if (job.state === 'done') { job.steps = job.steps.slice(-MOST_STEPS); job.summary = ''; }
        save(sessionId);
        tell();
      },
    };
  }

  return {
    open, unfinishedBusiness,
    tools: {
      names: new Set(['keep_notes']),
      work: false,
      async run(_name, args = {}, { job = null } = {}) {
        if (!job) return { ok: false, label: 'could not take notes', data: { error: 'There is no job to take notes for.' } };
        if (args.todo === undefined && !String(args.note || '').trim()) return { ok: false, label: 'wrote nothing down', data: { error: 'Give a todo list, a note, or both.' } };
        const { todo, notes } = job.write(args);
        const done = todo.filter((row) => row.state === 'done').length;
        const label = args.todo !== undefined && todo.length ? `to-do list, ${done} of ${todo.length} done` : 'took a note';
        return { ok: true, label, data: { modelText: `Written down.${todo.length ? ` ${done} of ${todo.length} done.` : ''}${notes.length ? ` ${notes.length} note${notes.length === 1 ? '' : 's'}.` : ''} Go on.` } };
      },
    },
    definitions: () => JOB_TOOLS,
    // Whatever was running when the app ended did not end by itself. Called once at the start.
    recover() {
      const found = [];
      let files = [];
      try { files = fs.readdirSync(folder).filter((name) => /^[0-9a-f]{20}\.json$/.test(name)); } catch { return found; }
      for (const name of files) {
        try {
          const file = path.join(folder, name);
          const { sessionId, jobs } = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (now() - fs.statSync(file).mtimeMs > KEEP_MS) { fs.rmSync(file, { force: true }); continue; }
          if (!jobs?.[0] || jobs[0].state !== 'running') continue;
          books.set(sessionId, jobs);
          jobs[0].state = 'broken-off';
          save(sessionId);
          found.push({ sessionId, ...view(jobs[0]) });
        } catch { /* one unreadable book is not worth failing over */ }
      }
      return found;
    },
    list: (sessionId) => jobsOf(sessionId).map(view),
    // "Leave it": it stays readable but is not brought up any more.
    drop(sessionId, id) { const job = jobsOf(sessionId).find((row) => row.id === id); if (!job || !unfinished(job)) return false; job.state = 'left'; save(sessionId); return true; },
    // "Go on": she gets to see it again, however long ago it was.
    offer(sessionId, id) { const job = jobsOf(sessionId)[0]; if (job?.id !== id || !unfinished(job)) return false; job.offers = 0; save(sessionId); return true; },
    forget(sessionId) { books.set(sessionId, []); save(sessionId); books.delete(sessionId); },
    forgetAll() { books.clear(); try { for (const name of fs.readdirSync(folder)) if (/^[0-9a-f]{20}\.json(?:\.tmp)?$/.test(name)) fs.rmSync(path.join(folder, name), { force: true }); } catch { /* nothing there */ } },
  };
}

function createJobRoutes({ jobs, sendJson }) {
  return async function handleJobRoutes({ req, res, url }) {
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
    const sessionId = url.searchParams.get('session') || '';
    const [id = '', action = ''] = url.pathname.slice(PREFIX.length + 1).split('/');
    if (req.method === 'GET' && !id) sendJson(res, 200, { ok: true, jobs: sessionId ? jobs.list(sessionId) : [] });
    else if (req.method === 'POST' && ['leave', 'go'].includes(action)) {
      const found = action === 'leave' ? jobs.drop(sessionId, id) : jobs.offer(sessionId, id);
      sendJson(res, found ? 200 : 404, found ? { ok: true, jobs: jobs.list(sessionId) } : { ok: false, error: 'That job is no longer there.' });
    } else sendJson(res, 405, { ok: false, error: 'Unsupported job route.' });
    return true;
  };
}

module.exports = { JOB_TOOLS, createJobRoutes, createJobs, onlyLooks, readTodo };
