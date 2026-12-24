'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Other programs on this PC keep a list of the apps they can use. Penny reads those lists
// to offer the same apps. She only looks: nothing is started or changed here.

const readText = (file) => { try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; } };

// Setup files are often JSON with comments and commas too many.
function readLooseJson(text) {
  try { return JSON.parse(text); } catch { /* try again without them */ }
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '"') {
      const start = i;
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
      out += text.slice(start, i + 1);
    } else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i += 1; out += '\n'; } else if (text.startsWith('/*', i)) { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 1; } else out += text[i];
  }
  try { return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
}

// Just enough TOML for a list of apps: tables, texts, numbers, lists and small inline tables.
function readToml(text) {
  const root = {};
  let at = 0;
  const skip = (lines) => {
    for (;;) {
      if (text[at] === '#') while (at < text.length && text[at] !== '\n') at += 1;
      else if (text[at] === ' ' || text[at] === '\t' || (lines && (text[at] === '\n' || text[at] === '\r'))) at += 1;
      else return;
    }
  };
  const fail = () => { throw new Error('unreadable'); };
  function string() {
    const quote = text[at];
    if (text.startsWith(quote.repeat(3), at)) {
      const end = text.indexOf(quote.repeat(3), at + 3);
      if (end < 0) fail();
      const value = text.slice(at + 3, end).replace(/^\r?\n/, '');
      at = end + 3;
      return value;
    }
    let value = '';
    for (at += 1; text[at] !== quote; at += 1) {
      if (at >= text.length || text[at] === '\n') fail();
      if (quote === '"' && text[at] === '\\') {
        at += 1;
        const long = { u: 4, U: 8 }[text[at]];
        if (long) { value += String.fromCodePoint(parseInt(text.slice(at + 1, at + 1 + long), 16)); at += long; } else value += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[text[at]] ?? text[at];
      } else value += text[at];
    }
    at += 1;
    return value;
  }
  function keys() {
    const found = [];
    for (;;) {
      skip();
      if (text[at] === '"' || text[at] === "'") found.push(string());
      else { const bare = /^[\w-]+/.exec(text.slice(at, at + 200))?.[0]; if (!bare) fail(); at += bare.length; found.push(bare); }
      skip();
      if (text[at] !== '.') return found;
      at += 1;
    }
  }
  function into(table, names) {
    let here = table;
    for (const name of names) {
      if (['__proto__', 'constructor', 'prototype'].includes(name)) fail();
      if (!Object.hasOwn(here, name)) here[name] = {};
      here = Array.isArray(here[name]) ? here[name].at(-1) : here[name];
      if (!here || typeof here !== 'object') fail();
    }
    return here;
  }
  function put(table) {
    const names = keys();
    if (text[at] !== '=') fail();
    at += 1;
    skip();
    const last = names.pop();
    if (last === '__proto__') fail();
    into(table, names)[last] = value();
  }
  function value() {
    if (text[at] === '"' || text[at] === "'") return string();
    if (text[at] === '[') {
      const list = [];
      for (at += 1, skip(true); text[at] !== ']'; skip(true)) {
        list.push(value());
        skip(true);
        if (text[at] === ',') at += 1; else if (text[at] !== ']') fail();
      }
      at += 1;
      return list;
    }
    if (text[at] === '{') {
      const table = {};
      for (at += 1, skip(true); text[at] !== '}'; skip(true)) {
        put(table);
        skip(true);
        if (text[at] === ',') at += 1; else if (text[at] !== '}') fail();
      }
      at += 1;
      return table;
    }
    const word = /^[^\s,\]}#]+/.exec(text.slice(at, at + 400))?.[0];
    if (!word) fail();
    at += word.length;
    if (word === 'true' || word === 'false') return word === 'true';
    const number = Number(word.replace(/_/g, ''));
    return Number.isNaN(number) ? word : number;
  }
  let table = root;
  for (skip(true); at < text.length; skip(true)) {
    if (text[at] !== '[') { put(table); continue; }
    const many = text[at + 1] === '[';
    at += many ? 2 : 1;
    const names = keys();
    at += many ? 2 : 1;
    if (many) {
      const last = names.pop();
      const parent = into(root, names);
      (parent[last] ||= []).push({});
      table = parent[last].at(-1);
    } else table = into(root, names);
  }
  return root;
}

const texts = (value) => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
  .filter(([, item]) => ['string', 'number', 'boolean'].includes(typeof item)).map(([key, item]) => [key, String(item)]));

// One app from anybody's list, in Penny's own words. Null when it makes no sense.
function normalizeSetup(name, setup, { from = '', env = process.env } = {}) {
  if (!setup || typeof setup !== 'object' || Array.isArray(setup)) return null;
  const url = String(setup.url || setup.serverUrl || setup.httpUrl || '').trim();
  const headers = texts(setup.headers || setup.http_headers);
  for (const [header, variable] of Object.entries(texts(setup.env_http_headers))) if (env[variable]) headers[header] = env[variable];
  if (setup.bearer_token_env_var && env[setup.bearer_token_env_var]) headers.Authorization = `Bearer ${env[setup.bearer_token_env_var]}`;
  const common = { name: String(name || '').trim().slice(0, 60) || 'App', from, off: setup.disabled === true || setup.enabled === false };
  if (url) {
    if (!/^https?:\/\//i.test(url)) return null;
    return { ...common, kind: 'web', url, headers };
  }
  const line = Array.isArray(setup.command) ? setup.command.map(String) : [String(setup.command || '').trim()];
  if (!line[0]) return null;
  return { ...common, kind: 'program', command: line[0], args: [...line.slice(1), ...(Array.isArray(setup.args) ? setup.args.map(String) : [])], env: texts(setup.env || setup.environment), cwd: String(setup.cwd || '') };
}

const listIn = (data) => data?.mcpServers || data?.servers || data?.mcp_servers || data?.context_servers || data?.mcp?.servers || (data?.mcp && typeof data.mcp === 'object' ? data.mcp : null);

// What people copy from a web page: the setup text, a web address, or a command line.
function readPasted(pasted) {
  const text = String(pasted || '').trim();
  if (!text) throw new Error('Paste an address, a command, or the setup text from the app.');
  if (/^https?:\/\/\S+$/i.test(text)) return [normalizeSetup(new URL(text).hostname.replace(/^(?:mcp|www|api)\./, '').split('.')[0], { url: text })];
  if (/^[{"[]/.test(text)) {
    let data = null;
    if (text.startsWith('{')) data = readLooseJson(text);
    else if (text.startsWith('"')) data = readLooseJson(`{${text}}`);
    if (!data && text.startsWith('[')) { try { data = readToml(text); } catch { /* said below */ } }
    if (data || !text.startsWith('"')) {
      if (!data) throw new Error('That setup text could not be read. Copy all of it, from the first { to the last }.');
      const list = listIn(data) || (data.command || data.url ? { [data.name || 'App']: data } : data);
      const found = Object.entries(list).map(([name, setup]) => normalizeSetup(name, setup)).filter(Boolean);
      if (!found.length) throw new Error('There is no app in that text.');
      return found;
    }
  }
  if (text.includes('\n')) throw new Error('A command has to be one line.');
  const words = (text.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((word) => word.replace(/^(["'])([\s\S]*)\1$/, '$2'));
  if (/:\/\//.test(words[0])) throw new Error('An address has to start with http:// or https:// and have no spaces.');
  const telling = words.slice(1).find((word) => !word.startsWith('-') && !/^(?:run|exec|mcp|\/c|dlx|npx|uvx)$/i.test(word)) || words[0];
  const name = telling.replace(/\\/g, '/').split('/').filter(Boolean).at(-1).replace(/@[^@]*$|\.\w+$/, '').replace(/^(?:mcp[-_]?server|server|mcp)[-_]|[-_](?:mcp(?:[-_]server)?|server)$/gi, '') || 'App';
  return [normalizeSetup(name, { command: words[0], args: words.slice(1) })];
}

const sameApp = (a, b) => a.kind === b.kind && (a.kind === 'web' ? a.url === b.url : [a.command, ...a.args].join('\0').toLowerCase() === [b.command, ...b.args].join('\0').toLowerCase());
// Some entries only work inside the program they belong to, and Penny should not call herself.
const useless = (item) => item.kind === 'program' && (/\\WindowsApps\\/i.test(item.command) || /(?:^|[\\/])penny(?:\.exe)?$/i.test(item.command));

function findConnections({ home = os.homedir(), env = process.env, exists = fs.existsSync, read = readText } = {}) {
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const programs = env.ProgramFiles || 'C:\\Program Files';
  const found = [];
  const add = (item) => {
    if (!item || useless(item)) return;
    const twin = found.find((other) => sameApp(other, item));
    if (!twin) found.push(item);
    else if (item.from && !twin.from.includes(item.from)) twin.from += `, ${item.from}`;
  };
  const lists = [
    ['Claude', path.join(roaming, 'Claude', 'claude_desktop_config.json')], ['Claude Code', path.join(home, '.claude.json')],
    ['Codex', path.join(home, '.codex', 'config.toml')], ['Cursor', path.join(home, '.cursor', 'mcp.json')],
    ['LM Studio', path.join(home, '.lmstudio', 'mcp.json')], ['VS Code', path.join(roaming, 'Code', 'User', 'mcp.json')],
    ['Windsurf', path.join(home, '.codeium', 'windsurf', 'mcp_config.json')], ['Gemini', path.join(home, '.gemini', 'settings.json')],
    ['OpenCode', path.join(home, '.config', 'opencode', 'opencode.json')], ['Zed', path.join(roaming, 'Zed', 'settings.json')],
  ];
  for (const [from, file] of lists) {
    const text = read(file);
    if (!text) continue;
    try {
      const data = file.endsWith('.toml') ? readToml(text) : readLooseJson(text);
      for (const [name, setup] of Object.entries(listIn(data) || {})) add(normalizeSetup(name, setup, { from, env }));
    } catch { /* that list cannot be read; the others can */ }
  }
  // Installed programs that offer it without being on any list.
  if ([path.join(programs, 'Linear', 'Linear.exe'), path.join(local, 'Programs', 'linear', 'Linear.exe')].some(exists)) add({ ...normalizeSetup('Linear', { url: 'https://mcp.linear.app/mcp' }), from: 'installed here' });
  if ([path.join(home, '.docker', 'cli-plugins', 'docker-mcp.exe'), path.join(programs, 'Docker', 'cli-plugins', 'docker-mcp.exe')].some(exists)) add({ ...normalizeSetup('Docker tools', { command: 'docker', args: ['mcp', 'gateway', 'run'] }), from: 'installed here' });
  return found;
}

module.exports = { findConnections, normalizeSetup, readLooseJson, readPasted, readToml, sameApp };
