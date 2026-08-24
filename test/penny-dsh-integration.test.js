'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const qa = require('../scripts/qa-penny-dsh');

test('DSH integration fixture is isolated and keeps the production profile shape explicit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-dsh-unit-'));
  try {
    const live = path.join(root, 'live');
    fs.mkdirSync(path.join(live, 'node_modules'), { recursive: true });
    const fixture = qa.createDshFixture(root, live);
    assert.equal(fixture.home, path.join(root, 'dsh-home'));
    assert.equal(fs.readFileSync(path.join(fixture.profile, 'cordis.yml'), 'utf8'), '[]\n');
    const manifest = JSON.parse(fs.readFileSync(path.join(fixture.profile, 'package.json'), 'utf8'));
    assert.deepEqual(manifest.dsh.profile.bundles, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']);
    assert.ok(fs.statSync(path.join(fixture.profile, 'node_modules')).isDirectory());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DSH parity helpers retain exact canary text and isolate Penny state paths', () => {
  assert.deepEqual(qa.stableMemoryTexts({ memory: { memories: [{ text: 'violet canary' }] } }), ['violet canary']);
  const env = qa.fixtureEnvironment('C:\\Temp\\penny-phase8', 45678);
  assert.equal(env.PORT, '45678');
  assert.match(env.PENNY_SESSION_FILE, /penny-sessions\.json$/);
  assert.match(env.PENNY_MEMORY_FILE, /penny-memory\.json$/);
  assert.notEqual(env.APPDATA, process.env.APPDATA);
  const installedEnv = qa.fixtureEnvironment('C:\\Temp\\penny-phase8-installed', 45679, 'C:\\Program Files\\PennyOS\\penny.exe');
  assert.equal(installedEnv.PENNY_CLI_NODE, undefined);
  assert.equal(installedEnv.PENNY_CLI_RUNTIME_ROOT, undefined);
});

test('DSH QA argument parser accepts explicit installed paths and rejects unknown flags', () => {
  const parsed = qa.parseArgs(['--dsh-root', 'C:\\Apps\\DSH', '--penny', 'C:\\Apps\\Penny\\penny.exe', '--out', 'C:\\Proof\\dsh.json']);
  assert.equal(parsed.dshRoot, path.resolve('C:\\Apps\\DSH'));
  assert.equal(parsed.penny, path.resolve('C:\\Apps\\Penny\\penny.exe'));
  assert.throws(() => qa.parseArgs(['--surprise']), /Unknown argument/);
});
