'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFolderRoutes } = require('../lib/penny-folder-routes');

async function ask(target, method = 'GET') {
  let reply = null;
  const handle = createFolderRoutes({ sendJson: (_res, status, body) => { reply = { status, ...body }; } });
  const url = new URL('http://localhost/api/penny/folders');
  if (target) url.searchParams.set('path', target);
  const handled = await handle({ req: { method }, res: {}, url });
  return { handled, ...reply };
}

test('folders are listed by name without files or hidden folders', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-folders-'));
  try {
    for (const name of ['beta', 'Alpha', '.git', 'node_modules']) fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, 'secret.txt'), 'x');
    const reply = await ask(root);
    assert.deepEqual(reply.folders.map((item) => item.name), ['Alpha', 'beta']);
    assert.equal(reply.parent, path.dirname(root));
    assert.equal((await ask(path.join(root, 'secret.txt'))).error, 'That is a file, not a folder.');
    assert.equal((await ask(path.join(root, 'gone'))).error, 'That folder is not there.');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('it starts from familiar places and refuses network or relative paths', async () => {
  const top = await ask('');
  assert.ok(top.folders.some((item) => item.path === os.homedir()));
  for (const target of ['\\\\server\\share', '//server/share', 'relative/path']) assert.equal((await ask(target)).status, 400, target);
  assert.equal((await ask('', 'POST')).handled, false);
});
