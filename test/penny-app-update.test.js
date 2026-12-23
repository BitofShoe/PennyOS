'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { bringUpToDate, needsBuild } = require('../scripts/penny-app-update');

test('the update copies only what differs, and never calls an old app up to date', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-update-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const put = (name, text) => { const file = path.join(base, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  put('src/server.js', 'new');
  put('src/lib/a.js', 'same');
  put('src/public/b.js', 'added');
  put('app/run/server.js', 'old');
  put('app/run/lib/a.js', 'same');
  put('app/run/lib/gone.js', 'left over');
  const given = { root: path.join(base, 'src'), runtime: path.join(base, 'app/run'), files: ['server.js', 'lib/a.js', 'public/b.js'].map((name) => ({ source: name, target: name })) };

  const looked = bringUpToDate({ ...given, check: true });
  assert.deepEqual([looked.wrong, looked.copied], [['server.js', 'public/b.js'], []]);
  assert.equal(fs.readFileSync(path.join(base, 'app/run/server.js'), 'utf8'), 'old', 'checking changes nothing');
  const done = bringUpToDate(given);
  assert.deepEqual([done.copied, done.wrong, done.leftOver.map((file) => path.basename(file))], [['server.js', 'public/b.js'], [], ['gone.js']]);
  assert.deepEqual(bringUpToDate(given).copied, []);

  const program = put('app/pennyos.exe', 'x');
  put('app/penny.exe', 'x');
  const shell = put('src/src-tauri/src/lib.rs', 'x');
  fs.utimesSync(shell, 1000, 1000);
  assert.deepEqual(needsBuild({ root: given.root, app: path.join(base, 'app') }), []);
  fs.utimesSync(program, 500, 500);
  assert.deepEqual(needsBuild({ root: given.root, app: path.join(base, 'app') }), ['pennyos.exe']);
});
