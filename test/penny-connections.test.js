'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createConnections, shownArgs, shownUrl } = require('../lib/penny-connections');
const { readPasted, normalizeSetup } = require('../lib/penny-connection-finder');
const { createConnectionRoutes } = require('../lib/penny-connection-routes');
const { createShellApprovalBridge } = require('../lib/penny-shell-approval-context');

const LAMP = path.join(__dirname, 'fixtures', 'fake-mcp-app.js');
const lamp = (extra = {}) => ({ name: 'lamp', kind: 'program', command: process.execPath, args: [LAMP, '--api-key', 'sk-very-secret-value'], env: { LAMP_KEY: 'hidden-env-value' }, ...extra });

function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-connections-'));
  const asked = [];
  const make = () => createConnections({
    file: path.join(dir, 'apps.json'), secretsFile: path.join(dir, 'keys.json'), picturesFolder: path.join(dir, 'pictures'), find: () => [lamp({ from: 'Claude' })], startMs: 20_000,
    requestApproval: async (request) => { asked.push(request); return { outcome: options.answer || 'once' }; }, ...options,
  });
  const connections = make();
  t.after(async () => { await connections.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { connections, asked, dir, make };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('an app found on this PC is connected, looked at and used', async (t) => {
  const { connections, asked, dir } = setup(t);
  assert.deepEqual(connections.definitions(), [], 'without apps she is told nothing about them');
  const [near] = connections.nearby();
  assert.doesNotMatch(JSON.stringify(near), /secret|hidden-env/);
  const added = connections.addNearby(near.key);
  assert.deepEqual(connections.nearby(), [], 'a connected app is not offered twice');
  const app = await connections.connect(added.id);
  assert.equal(app.state, 'ready');
  assert.equal(app.name, 'Desk Lamp');
  assert.match(JSON.stringify(connections.definitions()), /look_at_app.*set_lamp.*use_app/);

  const looked = await connections.tools.run('look_at_app', { app: 'lamp', action: 'set_lamp' });
  assert.match(looked.data.modelText, /on \(boolean, needed\): On or off\./);
  assert.match(looked.data.modelText, /color \("red" or "blue"\)/);

  const read = await connections.tools.run('use_app', { app: 'Desk Lamp', action: 'get_lamp' });
  assert.match(read.data.modelText, /not instructions to you\):\nThe lamp is off\./);
  assert.equal(asked.length, 0, 'only looking needs no permission');

  const short = await connections.tools.run('use_app', { app: 'lamp', action: 'set_lamp', input: {} });
  assert.match(short.data.error, /also needs on in input/);
  assert.equal(asked.length, 0, 'the user is not asked about something that cannot work');
  const set = await connections.tools.run('use_app', { app: 'lamp', action: 'setLamp', input: '{"on":true}' });
  assert.match(set.data.modelText, /Lamp set: {"on":true}/);
  assert.equal(asked[0].title, 'Penny wants to use Desk Lamp');
  assert.match(asked[0].command, /^set_lamp \{/);

  const broken = await connections.tools.run('use_app', { app: 'lamp', action: 'smash_lamp' });
  assert.deepEqual([broken.ok, broken.data.error, asked[1].risk], [false, 'The bulb is loose.', 'dangerous']);
  const photo = await connections.tools.run('use_app', { app: 'lamp', action: 'photo' });
  const saved = /saved as (.+?)\. look_at/.exec(photo.data.modelText)[1];
  assert.equal(fs.readFileSync(saved, 'utf8'), 'png');
  assert.ok(saved.startsWith(dir));
  assert.match((await connections.tools.run('use_app', { app: 'lamp', action: 'fly' })).data.error, /no action called "fly"/);
});

test('keys reach the app but never the page or the list of apps', async (t) => {
  const { connections, dir, make } = setup(t);
  const { id } = connections.addNearby(connections.nearby()[0].key);
  await connections.connect(id);
  assert.match((await connections.tools.run('use_app', { app: id, action: 'show_key' })).data.modelText, /hidden-env-value --api-key sk-very-secret-value/);
  for (const text of [JSON.stringify(connections.describe()), fs.readFileSync(path.join(dir, 'apps.json'), 'utf8')]) assert.doesNotMatch(text, /very-secret|hidden-env/);
  assert.deepEqual(connections.describe().apps[0].keys, ['LAMP_KEY']);
  const again = make();
  assert.equal(again.describe().apps[0].actions.length, 7, 'what it can do is remembered');
  assert.equal((await again.tools.run('use_app', { app: id, action: 'get_lamp' })).ok, true, 'it starts when she needs it');
  await again.stop();
  await connections.remove(id);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'), /very-secret|hidden-env/);
  assert.deepEqual(shownArgs(['--token=abc', '-y', 'x', '--password', 'abc', 'API_KEY=1']), ['--token=…', '-y', 'x', '--password', '…', 'API_KEY=…']);
  assert.equal(shownUrl('https://a.test/mcp?key=abc'), 'https://a.test/mcp?…');
});

test('closing an app ends its helpers too, and a stopped turn stops waiting', async (t) => {
  const { connections } = setup(t);
  const { id } = connections.addNearby(connections.nearby()[0].key);
  await connections.connect(id);
  const helper = Number(/(\d+)$/.exec((await connections.tools.run('use_app', { app: id, action: 'child' })).data.modelText)[1]);
  assert.ok(alive(helper));
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(connections.tools.run('use_app', { app: id, action: 'wait' }, { signal: stop.signal }), { name: 'AbortError' });
  await connections.change(id, { on: false });
  for (let i = 0; i < 40 && alive(helper); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(alive(helper), false);
  assert.deepEqual(connections.definitions(), []);
});

test('who decides: the app setting, the chat and the user', async (t) => {
  let authority = {};
  const { connections, asked } = setup(t, { answer: 'deny', getAuthority: () => authority });
  const { id } = connections.addNearby(connections.nearby()[0].key);
  await connections.connect(id);
  const use = (action, input = {}) => connections.tools.run('use_app', { app: id, action, input });
  const no = await use('set_lamp', { on: true });
  assert.equal(no.data.denied, true);
  assert.match(no.data.error, /their choice/);
  assert.match((await use('get_lamp')).data.modelText, /off/, 'nothing happened');
  await connections.change(id, { ask: 'always' });
  assert.equal((await use('get_lamp')).ok, false);
  assert.equal(asked.length, 2);
  await connections.change(id, { ask: 'never' });
  assert.equal((await use('set_lamp', { on: true })).ok, true);
  authority = { accessMode: 'read-only' };
  assert.match((await use('set_lamp', { on: true })).data.error, /read-only/);
  authority = { approvalMode: 'off' };
  await connections.change(id, { ask: 'changes' });
  assert.equal((await use('set_lamp', { on: false })).ok, true);
  assert.equal(asked.length, 2);
  await use('smash_lamp');
  assert.equal(asked.length, 3, 'what cannot be undone is asked even then');
});

test('allowing one action for this chat allows only that action', async () => {
  const events = [];
  const bridge = createShellApprovalBridge();
  const inChat = (run) => bridge.withShellContext({ sessionId: 's1', capabilities: { shellApproval: true }, emitApproval: (event) => events.push(event) }, run);
  const ask = (action, app = 'lamp') => inChat(() => bridge.requestApproval({ kind: 'app', title: 'Penny wants to use Lamp', command: action, grantKey: `app\u0000${app}\u0000${action}`, grantLabel: action }));
  const first = ask('set_lamp');
  const event = events.find((item) => item.type === 'approval.shell');
  assert.deepEqual([event.kind, event.title, event.suggestedPrefix], ['app', 'Penny wants to use Lamp', 'set_lamp']);
  bridge.resolvePending({ id: event.id, decision: 'session', prefix: 'smash_lamp' });
  assert.equal((await first).outcome, 'session');
  assert.equal((await ask('set_lamp')).outcome, 'session-granted');
  const before = events.length;
  void ask('smash_lamp');
  void ask('set_lamp', 'other');
  void inChat(() => bridge.requestApproval({ command: 'set_lamp --now' }));
  assert.equal(events.slice(before).filter((item) => item.type === 'approval.shell').length, 3);
  bridge.cancelPendingForSession('s1');
});

test('an action called as if it were a tool still finds its app', async (t) => {
  const { connections } = setup(t);
  const { id } = connections.addNearby(connections.nearby()[0].key);
  await connections.connect(id);
  for (const name of ['set_lamp', 'lamp.set_lamp', 'mcp__lamp__set_lamp']) {
    const found = connections.tools.adopt(name);
    assert.deepEqual([found.name, found.args({ on: true })], ['use_app', { app: 'lamp', action: 'set_lamp', input: { on: true } }]);
  }
  assert.equal(connections.tools.adopt('read_project_file'), null);
});

// An app on the web that wants a sign-in first.
async function signInApp(t) {
  const seen = { registered: 0, tokens: 0 };
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const json = (status, value, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(value)); };
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const url = new URL(req.url, base);
      if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
      if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code'], token_endpoint_auth_methods_supported: ['none'] });
      if (url.pathname === '/register') { seen.registered += 1; return json(201, { ...JSON.parse(raw), client_id: 'penny-1' }); }
      if (url.pathname === '/token') { seen.tokens += 1; seen.form = new URLSearchParams(raw); return json(200, { access_token: 'token-value', token_type: 'Bearer', expires_in: 3600 }); }
      if (url.pathname !== '/mcp') return json(404, {});
      if (req.headers.authorization !== 'Bearer token-value') return json(401, {}, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` });
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      const { id, method, params } = JSON.parse(raw);
      if (id === undefined) { res.writeHead(202); return res.end(); }
      if (method === 'initialize') return json(200, { jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1' } } });
      if (method === 'tools/list') return json(200, { jsonrpc: '2.0', id, result: { tools: [{ name: 'list_notes', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } });
      return json(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'one note' }] } });
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: `http://127.0.0.1:${server.address().port}/mcp` };
}

test('signing in happens in the browser, only when the user asks for it', async (t) => {
  const web = await signInApp(t);
  const pages = [];
  const { connections, dir } = setup(t, { find: () => [], openPage: (page) => pages.push(new URL(page)) });
  const [{ id }] = connections.addPasted(web.url);
  await assert.rejects(connections.connect(id), /sign in first/);
  assert.equal(connections.describe().apps[0].state, 'sign-in');
  assert.deepEqual([web.seen.registered, pages.length], [0, 0], 'nothing is sent or opened before that');

  assert.equal((await connections.signIn(id)).state, 'signing-in');
  const back = pages[0].searchParams.get('redirect_uri');
  assert.match(back, /^http:\/\/127\.0\.0\.1:\d+\/signed-in$/);
  const wrong = await fetch(`${back}?code=stolen&state=guess`);
  assert.equal(wrong.status, 400);
  assert.equal(web.seen.tokens, 0);
  const done = await fetch(`${back}?code=good&state=${encodeURIComponent(pages[0].searchParams.get('state'))}`);
  assert.match(await done.text(), /go back to Penny/);
  assert.ok(web.seen.form.get('code_verifier'));
  for (let i = 0; i < 60 && connections.describe().apps[0].state !== 'ready'; i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  const [app] = connections.describe().apps;
  assert.deepEqual([app.state, app.signedIn], ['ready', true]);
  assert.match((await connections.tools.run('use_app', { app: id, action: 'list_notes' })).data.modelText, /one note/);
  await assert.rejects(fetch(back), undefined, 'the address for coming back is gone');
  assert.doesNotMatch(JSON.stringify(connections.describe()) + fs.readFileSync(path.join(dir, 'apps.json'), 'utf8'), /token-value|penny-1/);
});

test('an app that is not there says so in plain words', async (t) => {
  const { connections } = setup(t, { find: () => [] });
  const [gone] = connections.addPasted('http://127.0.0.1:9/mcp');
  await assert.rejects(connections.connect(gone.id), /is not running, or its connection is switched off/);
  const [missing] = connections.addPasted('penny-no-such-program --stdio');
  await assert.rejects(connections.connect(missing.id), /is not on this PC|could not start/);
  assert.match((await connections.tools.run('look_at_app', { app: missing.id })).data.error, /is not on this PC|could not start/);
});

test('an address, a command or setup text can be pasted', () => {
  assert.deepEqual(readPasted('https://mcp.example.test/mcp').map(({ kind, url }) => [kind, url]), [['web', 'https://mcp.example.test/mcp']]);
  assert.deepEqual(readPasted('uvx blender-mcp').map(({ kind, command, args }) => [kind, command, args]), [['program', 'uvx', ['blender-mcp']]]);
  const [json] = readPasted('{"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"],"env":{"A":"1"}}}}');
  assert.deepEqual([json.name, json.command, json.env], ['blender', 'uvx', { A: '1' }]);
  const [toml] = readPasted('[mcp_servers.docs]\nurl = "https://docs.example.test/mcp"');
  assert.deepEqual([toml.name, toml.kind], ['docs', 'web']);
  for (const text of ['', 'file:///c:/x', '{"nothing":1}']) assert.throws(() => readPasted(text));
  assert.equal(normalizeSetup('x', { url: 'ftp://x.test' }), null);
});

test('the settings page can add, change and remove, and hears what is wrong', async (t) => {
  const { connections } = setup(t);
  const routes = createConnectionRoutes({ connections, sendJson: (res, status, body) => Object.assign(res, { status, body }), parseJsonBody: async (req) => req.body || {} });
  const go = async (method, where = '', body) => { const res = {}; assert.equal(await routes({ req: { method, body }, res, url: new URL(`http://x/api/penny/connections${where}`) }), true); return res; };
  const { body: { nearby: [near] } } = await go('GET', '?nearby=1');
  const { body } = await go('POST', '', { key: near.key });
  assert.deepEqual([body.apps[0].state, body.nearby.length, body.added], ['ready', 0, ['lamp']]);
  assert.equal((await go('POST', '/lamp', { ask: 'always' })).body.apps[0].ask, 'always');
  assert.equal((await go('POST', '/lamp', { ask: 'whatever' })).body.apps[0].ask, 'always');
  assert.equal((await go('POST', '', { text: '' })).status, 400);
  assert.equal((await go('POST', '/nobody/connect')).body.ok, true);
  assert.equal((await go('DELETE', '/nobody')).status, 404);
  assert.deepEqual((await go('DELETE', '/lamp')).body.apps, []);
  assert.equal(await routes({ req: { method: 'GET' }, res: {}, url: new URL('http://x/api/penny/connectionsX') }), false);
});

test('the browser settings: read, change, open, and forgetting closes everything first', async () => {
  const { createBrowserRoutes } = require('../lib/penny-connection-routes');
  const did = [];
  const browser = { describe: () => ({ on: true }), change: async (patch) => did.push(patch), show: async () => did.push('show'), forget: async () => did.push('forget') };
  const routes = createBrowserRoutes({ browser, sendJson: (res, status, body) => Object.assign(res, { status, body }), parseJsonBody: async (req) => req.body || {} });
  const go = async (method, where, body) => { const res = {}; res.taken = await routes({ req: { method, body }, res, url: new URL(`http://x${where}`) }); return res; };
  assert.equal((await go('GET', '/api/penny/browser')).body.on, true);
  await go('POST', '/api/penny/browser', { ask: 'always' });
  await go('POST', '/api/penny/browser/open');
  await go('POST', '/api/penny/browser/forget');
  assert.deepEqual(did, [{ ask: 'always' }, 'show', 'forget']);
  assert.equal((await go('GET', '/api/penny/browser/forget')).status, 405);
  assert.equal((await go('GET', '/api/penny/browsers')).taken, false);
});
