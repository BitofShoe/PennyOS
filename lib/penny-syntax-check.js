'use strict';

// A quick look at a file Penny just changed: does it still parse? Nothing in
// the file is run. When there is no way to tell, it says so instead of guessing.

const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PYTHON_PARSE = 'import ast,sys\nast.parse(open(sys.argv[1],encoding="utf-8-sig").read(),sys.argv[1])';
const COMMENTED_JSON = /^(?:tsconfig|jsconfig|settings|launch|tasks|extensions|devcontainer)[\w.-]*\.json$/i;

function run(command, args, timeoutMs) {
  return new Promise((resolve) => {
    cp.execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (error, _stdout, stderr) => {
      resolve({ error, stderr: String(stderr || '') });
    });
  });
}

// Tags that may stay open, and tags that have no end.
const NO_END = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr|!doctype)$/;
const MAY_STAY_OPEN = /^(?:html|head|body|p|li|dt|dd|tr|td|th|thead|tbody|tfoot|colgroup|caption|option|optgroup|rt|rp)$/;

// A browser forgives everything, so a broken page looks fine to it. Only what is surely wrong counts.
// null when it cannot be told: a template, or a page that is still being written in parts.
function tagTrouble(source) {
  if (/\{%|\{\{|<%|<\?(?!xml)/.test(source) || (/<(?:html|body)\b/i.test(source) && !/<\/(?:html|body)\s*>?\s*/i.test(source))) return null;
  const lineAt = (index) => source.slice(0, index).split('\n').length;
  const text = source.replace(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?\?>/g, (all) => all.replace(/[^\n]/g, ' '))
    .replace(/(<(script|style|textarea|title|svg|math|template|pre|code)\b[^>]*>)([\s\S]*?)(?=<\/\2\s*>)/gi, (all, head, _name, body) => head + body.replace(/[^\n]/g, ' '));
  const wrong = [];
  const open = [];
  const tag = /<(\/?)([a-z][\w:-]*|!doctype)((?:"[^"]*"|'[^']*'|[^"'<>])*)(>?)/gi;
  for (let found = tag.exec(text); found && wrong.length < 5; found = tag.exec(text)) {
    const [whole, end, raw, rest, close] = found;
    const name = raw.toLowerCase();
    const at = lineAt(found.index);
    if (!close) { wrong.push(`line ${at}: <${end}${raw} has no ">"`); continue; }
    if (/^>/.test(text.slice(found.index + whole.length))) wrong.push(`line ${at}: ${whole.length > 40 ? `<${end}${raw}>` : whole} has a ">" too many`);
    if (NO_END.test(name) || /\/$/.test(rest)) continue;
    if (!end) { open.push({ name, at }); continue; }
    const from = open.findLastIndex((item) => item.name === name);
    if (from < 0) { if (!MAY_STAY_OPEN.test(name)) wrong.push(`line ${at}: </${name}> closes nothing`); continue; }
    for (const left of open.splice(from).slice(1)) if (!MAY_STAY_OPEN.test(left.name)) wrong.push(`line ${left.at}: <${left.name}> is never closed (</${name}> comes first, in line ${at})`);
  }
  for (const left of open) if (!MAY_STAY_OPEN.test(left.name)) wrong.push(`line ${left.at}: <${left.name}> is never closed`);
  return wrong.slice(0, 5).join('\n');
}

async function checkFileSyntax(filePath, { timeoutMs = 6000, runImpl = run } = {}) {
  const extension = path.extname(filePath).toLowerCase();
  const unknown = { checked: false, ok: true, error: '' };
  if (extension === '.json') {
    if (COMMENTED_JSON.test(path.basename(filePath))) return unknown;
    try {
      JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
      return { checked: true, ok: true, error: '' };
    } catch (error) {
      return error instanceof SyntaxError ? { checked: true, ok: false, error: error.message } : unknown;
    }
  }
  if (extension === '.html' || extension === '.htm') {
    let error = null;
    try { error = tagTrouble(fs.readFileSync(filePath, 'utf8')); } catch { /* unreadable is no verdict */ }
    return error == null ? unknown : { checked: true, ok: !error, error, ...(error ? {} : { note: 'every tag in it is complete and closed' }) };
  }
  if (extension === '.py' || extension === '.pyw') {
    // -I keeps files beside it from being loaded by accident.
    for (const command of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
      const { error, stderr } = await runImpl(command, ['-I', '-c', PYTHON_PARSE, filePath], timeoutMs);
      if (!error) return { checked: true, ok: true, error: '' };
      if (/\b(?:SyntaxError|IndentationError|TabError)\b/.test(stderr)) {
        const lines = stderr.trim().split(/\r?\n/);
        return { checked: true, ok: false, error: lines.slice(Math.max(0, lines.length - 4)).join('\n') };
      }
    }
  }
  return unknown;
}

module.exports = { checkFileSyntax, tagTrouble };
