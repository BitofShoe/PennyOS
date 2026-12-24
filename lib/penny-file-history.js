'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// What Penny did to files, kept so it can be taken back: per answer, how each file was
// before and after. Files come back exactly as they were, byte for byte.

const DAY = 24 * 60 * 60_000;
// Folders full of things programs make by themselves.
const SKIP = new Set(['.git', '.hg', '.svn', 'node_modules', '.venv', 'venv', '__pycache__', '.godot', '.import', '.next', '.cache', 'dist', 'build', 'target', 'bin', 'obj', 'Library', 'AppData', '$RECYCLE.BIN']);
const SECRET = /^\.env(?:\.|$)|\.(?:pem|key|pfx|p12|kdbx)$|^id_(?:rsa|ed25519)|credential|secret/i;
const hashOf = (data) => crypto.createHash('sha256').update(data).digest('hex');
const turnNow = new AsyncLocalStorage();

function createFileHistory({
  folder, now = () => Date.now(), keepDays = 30, keepBytes = 300 * 1024 * 1024, keepSets = 400,
  watch = { files: 3000, bytes: 48 * 1024 * 1024, fileBytes: 4 * 1024 * 1024, ms: 1200, changes: 200 }, log = () => {},
} = {}) {
  const index = path.join(folder, 'index.json');
  const copies = path.join(folder, 'copies');
  let sets = [];
  try { sets = JSON.parse(fs.readFileSync(index, 'utf8')).sets.filter((set) => set?.id && Array.isArray(set.files)); } catch { /* nothing yet */ }
  const news = new Map(); // What the user took back since she last looked, per chat.
  const tooBig = new Map(); // Folders not worth trying again for a while.
  let resting = null;
  let seen = null; // The folder as it was after the last command, so the next one starts fast.

  const readRaw = (file) => { try { return fs.readFileSync(file); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; } };
  const keep = (data) => {
    if (data === null) return null;
    const hash = hashOf(data);
    const to = path.join(copies, hash);
    if (!fs.existsSync(to)) { fs.mkdirSync(copies, { recursive: true }); fs.writeFileSync(`${to}.new`, data, { mode: 0o600 }); fs.renameSync(`${to}.new`, to); }
    return hash;
  };
  const save = () => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(`${index}.new`, JSON.stringify({ sets })); fs.renameSync(`${index}.new`, index); };

  function tidy() {
    const from = now() - keepDays * DAY;
    sets = sets.filter((set) => set.at >= from).slice(-keepSets);
    let sizes = new Map();
    try { sizes = new Map(fs.readdirSync(copies).map((name) => [name, fs.statSync(path.join(copies, name)).size])); } catch { return; }
    const used = () => new Set(sets.flatMap((set) => set.files.flatMap((file) => [file.before, file.after])));
    const total = (names) => [...names].reduce((sum, name) => sum + (sizes.get(name) || 0), 0);
    while (sets.length > 1 && total(used()) > keepBytes) sets.shift();
    const needed = used();
    for (const name of sizes.keys()) if (!needed.has(name)) fs.rmSync(path.join(copies, name), { force: true });
  }

  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

  // Everything one answer does belongs together. What happens outside of an answer stands alone.
  function put(changes, { command = false } = {}) {
    const turn = turnNow.getStore() || {};
    let set = turn.set && sets.find((item) => item.id === turn.set);
    const first = !set;
    if (first) {
      set = { id: crypto.randomBytes(8).toString('hex'), at: now(), sessionId: turn.sessionId || '', asked: String(turn.asked || '').slice(0, 4000), files: [] };
      turn.set = set.id;
      sets.push(set);
    }
    for (const { file, before, after, lost = false, made = '' } of changes) {
      const known = set.files.find((item) => same(item.path, file));
      if (known) { known.after = after; delete known.undone; if (lost) known.lost = true; } else set.files.push({ path: file, before, after, ...(lost ? { lost } : {}), ...(made ? { made } : {}), ...(command ? { command } : {}) });
    }
    set.files = set.files.filter((item) => item.before !== item.after || item.lost);
    if (!set.files.length) sets = sets.filter((item) => item !== set);
    // Only now: the copies of this change have to be known as needed.
    if (first) tidy();
    save();
  }

  // Around one write: what was there, then what is there now.
  function around(file, write) {
    const before = readRaw(file);
    let made = '';
    for (let up = path.dirname(file); !fs.existsSync(up) && path.dirname(up) !== up; up = path.dirname(up)) made = up;
    const result = write();
    // A file that could not be noted down is still written: the work comes first.
    try { put([{ file, before: keep(before), after: keep(readRaw(file)), made }]); } catch (error) { log(`[penny:undo] could not note a change: ${error.message}`); }
    return result;
  }

  // ---- terminal commands ----
  // A command can touch anything, so the folder it runs in is compared before and after.
  // Only for folders of a sane size: this must never be slower than the work itself.
  async function look(root, old = new Map()) {
    const until = Date.now() + watch.ms;
    const found = new Map();
    let bytes = 0;
    const folders = [root];
    while (folders.length) {
      const at = folders.pop();
      const entries = await fs.promises.readdir(at, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (Date.now() > until) return null;
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) { if (!SKIP.has(entry.name)) folders.push(file); continue; }
        if (!entry.isFile()) continue;
        const stat = await fs.promises.stat(file).catch(() => null);
        if (!stat) continue;
        const was = old.get(file);
        const mark = `${stat.mtimeMs} ${stat.size}`;
        const small = stat.size <= watch.fileBytes && !SECRET.test(entry.name);
        if (small) bytes += stat.size;
        if (found.size >= watch.files || bytes > watch.bytes) return null;
        found.set(file, was?.mark === mark ? was : { mark, data: small ? await fs.promises.readFile(file).catch(() => null) : null });
      }
    }
    return found;
  }
  async function aroundCommand(cwd, run) {
    if (now() - (tooBig.get(cwd) || -Infinity) < 10 * 60_000) return run();
    let before = null;
    try { before = await look(cwd, seen?.root === cwd ? seen.files : undefined); } catch { /* then without */ }
    const result = await run();
    if (!before) { seen = null; tooBig.set(cwd, now()); return result; }
    try {
      const after = await look(cwd, before);
      if (!after) { seen = null; return result; }
      seen = { root: cwd, files: after };
      clearTimeout(resting);
      resting = setTimeout(() => { seen = null; }, 5 * 60_000);
      resting.unref?.();
      const changes = [];
      for (const file of new Set([...before.keys(), ...after.keys()])) {
        const [was, is] = [before.get(file), after.get(file)];
        if (was === is || (was?.data && is?.data && was.data.equals(is.data))) continue;
        // Too big, or a secret: it changed, but there is no copy to go back to.
        changes.push({ file, was, is, lost: Boolean((was && !was.data) || (is && !is.data)) });
      }
      if (changes.length && changes.length <= watch.changes) {
        put(changes.map(({ file, was, is, lost }) => ({ file, before: was?.data ? keep(was.data) : null, after: is?.data ? keep(is.data) : null, lost })), { command: true });
      }
    } catch (error) { log(`[penny:undo] could not note what a command changed: ${error.message}`); }
    return result;
  }

  // ---- taking back ----
  function move(id, { back, only = '' }) {
    const at = sets.findIndex((set) => set.id === id);
    if (at < 0) throw Object.assign(new Error('That is too long ago, or already gone.'), { statusCode: 404 });
    const set = sets[at];
    const done = [];
    const skipped = [];
    for (const item of set.files) {
      if (only && !same(item.path, only) && path.basename(item.path).toLowerCase() !== path.basename(only).toLowerCase()) continue;
      if (Boolean(item.undone) === back) continue;
      const name = path.basename(item.path);
      const [from, to] = back ? [item.after, item.before] : [item.before, item.after];
      try {
        if (item.lost) { skipped.push({ path: item.path, why: `${name} was too big, or private, so there is no copy of it.` }); continue; }
        if (fs.lstatSync(item.path, { throwIfNoEntry: false })?.isSymbolicLink()) { skipped.push({ path: item.path, why: `${name} is a link to somewhere else now.` }); continue; }
        const current = readRaw(item.path);
        if ((current === null ? null : hashOf(current)) !== from) {
          const later = back && sets.slice(at + 1).some((other) => other.files.some((file) => same(file.path, item.path) && !file.undone));
          skipped.push({ path: item.path, why: later ? `Penny changed ${name} again later. Undo that first.` : `${name} was changed again since, so it was left as it is.` });
          continue;
        }
        if (to === null) {
          fs.rmSync(item.path);
          // A folder that was only made for this file goes too, if nothing else is in it.
          for (let up = path.dirname(item.path); item.made && up.length >= item.made.length; up = path.dirname(up)) { try { fs.rmdirSync(up); } catch { break; } }
        } else {
          const data = fs.readFileSync(path.join(copies, to));
          fs.mkdirSync(path.dirname(item.path), { recursive: true });
          fs.writeFileSync(item.path, data);
        }
        if (back) item.undone = true; else delete item.undone;
        done.push(item.path);
      } catch (error) {
        const locked = ['EBUSY', 'EPERM', 'EACCES'].includes(error.code);
        skipped.push({ path: item.path, why: locked ? `${name} is open in another program, or locked.` : `${name}: ${error.message}` });
      }
    }
    if (done.length) save();
    return { done, skipped, set: show(set) };
  }

  const what = (item) => (item.before === null && !item.lost ? 'new' : item.after === null && !item.lost ? 'deleted' : 'changed');
  const show = (set) => ({ id: set.id, at: set.at, sessionId: set.sessionId, asked: set.asked,
    ...(set.check ? { check: set.check } : {}),
    undone: set.files.every((item) => item.undone || item.lost) && set.files.some((item) => item.undone),
    files: set.files.map((item) => ({ path: item.path, name: path.basename(item.path), what: what(item), undone: Boolean(item.undone), ...(item.lost ? { lost: true } : {}), ...(item.command ? { command: true } : {}) })) });
  const list = ({ sessionId = '', limit = 30 } = {}) => sets.filter((set) => !sessionId || set.sessionId === sessionId).slice(-limit).reverse().map(show);

  const names = (files) => { const all = files.map((file) => path.basename(file)); return all.length > 6 ? `${all.slice(0, 6).join(', ')} and ${all.length - 6} more` : all.join(', '); };

  // By the user, with the button. She hears about it with their next message.
  function byUser(id, back) {
    const result = move(id, { back });
    const { sessionId } = result.set;
    if (result.done.length && sessionId) news.set(sessionId, [...(news.get(sessionId) || []), `The user ${back ? 'took back your changes to' : 'brought back your changes to'} ${names(result.done)}, so ${result.done.length === 1 ? 'that file is' : 'those files are'} as ${back ? 'before' : 'you left them'}.`].slice(-4));
    return result;
  }

  // By Penny, when the user asks her to.
  async function run(_name, { file = '', again = false } = {}, { sessionId = '' } = {}) {
    const back = !(again === true || again === 'true');
    const fits = (item) => Boolean(item.undone) !== back && !item.lost && (!file || path.basename(item.path).toLowerCase() === path.basename(String(file)).toLowerCase());
    const set = sets.findLast((item) => item.sessionId === sessionId && item.files.some(fits));
    if (!set) return { ok: false, label: 'nothing to take back', data: { error: `There is no change of yours in this chat${file ? ` to ${file}` : ''} that can be ${back ? 'taken back' : 'done again'}. Only what you wrote or changed yourself in the last ${keepDays} days is kept.` } };
    const { done, skipped } = move(set.id, { back, only: file });
    const parts = [done.length ? `${back ? 'Taken back' : 'Done again'}: ${done.join(', ')}.` : 'Nothing was changed.', ...skipped.map((item) => item.why)];
    return { ok: done.length > 0, label: done.length ? `${back ? 'took back' : 'redid'} the changes to ${names(done)}` : 'could not take that back', data: done.length ? { modelText: parts.join('\n') } : { error: parts.join('\n') } };
  }

  // What became of it when she tried it out, for the line under her answer.
  function checked(turn, check) {
    const set = turn?.set && sets.find((item) => item.id === turn.set);
    if (!set || !(check.tried.length || check.untried.length || check.failed)) return;
    set.check = check;
    save();
  }
  // Pictures and pages that commands of this answer made.
  const made = (turn) => (sets.find((item) => item.id === turn?.set)?.files || [])
    .filter((item) => item.command && item.after && /\.(?:html?|svg|png|jpe?g|gif|webp)$/i.test(item.path)).map((item) => item.path);

  return {
    around, aroundCommand, list, checked, made,
    during: (turn, work) => turnNow.run(turn, work),
    undo: (id) => byUser(id, true),
    redo: (id) => byUser(id, false),
    takeNews(sessionId) { const lines = news.get(sessionId) || []; news.delete(sessionId); return lines.join(' '); },
    tools: { names: new Set(['undo_my_changes']), run, work: true },
    definitions: () => [{ type: 'function', function: {
      name: 'undo_my_changes', description: 'Take back what you did to files in your last answer that changed any, exactly as it was before. Use this when the user wants a change of yours undone, instead of editing it back by hand.',
      parameters: { type: 'object', properties: { file: { type: 'string', description: 'Only this file. Leave out for everything from that answer.' }, again: { type: 'boolean', description: 'true to do the undone change again after all.' } }, required: [], additionalProperties: false },
    } }],
  };
}

// The list under an answer and on the shelf, and its buttons.
function createFileHistoryRoutes({ fileHistory, sendJson }) {
  return async function handleFileHistoryRoutes({ req, res, url }) {
    const [, id = '', action = ''] = /^\/api\/penny\/changes(?:\/([0-9a-f]{16})\/(undo|redo))?$/.exec(url.pathname) || [null];
    if (!/^\/api\/penny\/changes(?:\/|$)/.test(url.pathname)) return false;
    try {
      if (req.method === 'GET' && url.pathname === '/api/penny/changes') sendJson(res, 200, { ok: true, changes: fileHistory.list({ sessionId: url.searchParams.get('session') || '' }) });
      else if (req.method === 'POST' && action) { const { done, skipped, set } = fileHistory[action](id); sendJson(res, 200, { ok: true, done: done.length, skipped: skipped.map((item) => item.why), change: set }); } else sendJson(res, 405, { ok: false, error: 'Unsupported request.' });
    } catch (error) { sendJson(res, error.statusCode || 500, { ok: false, error: error.message }); }
    return true;
  };
}

module.exports = { createFileHistory, createFileHistoryRoutes };
