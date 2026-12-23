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

module.exports = { checkFileSyntax };
