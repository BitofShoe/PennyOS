const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createFirewall, createPhone, createPhoneRoutes, deviceName, homeAddresses, isHome, phoneMay } = require('../lib/penny-phone');
const { qrCode, qrPath } = require('../lib/penny-qr');
const { requiredScopeForRequest } = require('../lib/penny-api-security');

const sendJson = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const HOME = [{ name: 'Wi-Fi', address: '127.0.0.1', netmask: '255.0.0.0', tailscale: false }];

async function setup(t, extra = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-phone-'));
  const seen = [];
  const asked = [];
  let time = 1_800_000_000_000;
  const phone = createPhone({
    folder, port: 0, publicDir: path.join(__dirname, '../public'), sendJson, hostname: 'MY-PC', addresses: () => HOME, now: () => time,
    firewall: { open: async () => { asked.push('open'); return true; }, allow: async () => { asked.push('allow'); return true; } },
    handle: async (req, res) => { seen.push({ url: req.url, who: req.pennyPhone?.name, auth: req.pennyClientAuth }); sendJson(res, 200, { ok: true }); }, ...extra,
  });
  t.after(() => { phone.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  // Not fetch: that one does not let the Host be chosen.
  const ask = (url, { method = 'GET', body, headers = {}, cookie = '' } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ agent: false, host: '127.0.0.1', port: phone.port(), path: url, method, headers: { Host: `127.0.0.1:${phone.port()}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (res) => {
      let text = ''; res.on('data', (part) => { text += part; }); res.on('end', () => resolve({ status: res.statusCode, text, cookie: res.headers['set-cookie']?.[0] || '', headers: res.headers, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  const pair = async () => { phone.invite(); const { code } = await phone.show(); const res = await ask('/pair', { method: 'POST', body: { code: code.text }, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' } }); return { res, cookie: res.cookie.split(';')[0] }; };
  return { phone, folder, ask, pair, seen, asked, later: (ms) => { time += ms; } };
}

test('nothing is open until it is switched on, and switching off closes it', async (t) => {
  const { phone, ask, asked } = await setup(t);
  await phone.start();
  assert.equal((await phone.show()).open, false);
  await phone.turn(true);
  assert.deepEqual(asked, ['open'], 'Windows is only asked when it does not know the rule yet');
  assert.equal((await ask('/')).status, 200);
  await phone.turn(false);
  assert.equal((await phone.show()).open, false);
  assert.equal((await phone.show()).code, null);
});

test('an unpaired phone sees the pairing page and nothing else', async (t) => {
  const { phone, ask, seen } = await setup(t);
  await phone.turn(true);
  assert.match((await ask('/')).text, /Pair with Penny/);
  for (const url of ['/api/penny/sessions', '/js/penny-app.js', '/api/penny/health', '/v1/models']) assert.equal((await ask(url)).status, 401, url);
  assert.equal((await ask('/js/penny-pair.mjs')).status, 200);
  assert.deepEqual(seen.map((row) => row.url), ['/js/penny-pair.mjs']);
  assert.equal((await ask('/api/penny/sessions', { cookie: `penny_phone=${'x'.repeat(43)}` })).status, 401);
});

test('a code works once, for five minutes, and not after many wrong tries', async (t) => {
  const { phone, ask, pair, later, folder } = await setup(t);
  await phone.turn(true);
  const { res, cookie } = await pair();
  assert.equal(res.status, 200);
  assert.match(res.cookie, /HttpOnly; SameSite=Lax/);
  assert.equal((await phone.show()).code, null, 'used up');
  assert.ok(!fs.readFileSync(path.join(folder, 'phone.json'), 'utf8').includes(cookie.split('=')[1]), 'the pass itself is not written down');
  const send = (code) => ask('/pair', { method: 'POST', body: { code } });
  phone.invite();
  let { code } = await phone.show();
  later(6 * 60_000);
  assert.equal((await send(code.text)).status, 403);
  phone.invite();
  ({ code } = await phone.show());
  for (let i = 0; i < 10; i += 1) assert.equal((await send('AAAA-AAAA')).status, 403);
  assert.equal((await send(code.text)).status, 403, 'guessing uses it up');
  assert.equal((await phone.show()).devices.length, 1);
});

test('a paired phone can chat and answer her questions, but not change how she is set up', async (t) => {
  const { phone, ask, pair, seen } = await setup(t);
  await phone.turn(true);
  const { cookie } = await pair();
  const main = await ask('/', { cookie });
  assert.match(main.text, /<html data-phone="1"/);
  assert.match(main.cookie, /Max-Age=31536000/, 'coming by keeps it fresh');
  assert.equal((await ask('/api/penny/shell-approvals/resolve', { method: 'POST', body: { id: 'x' }, cookie })).status, 200);
  assert.equal(seen.at(-1).who, 'iPhone');
  assert.match(seen.at(-1).auth.clientId, /^phone:/);
  for (const [method, url] of [['POST', '/api/penny/web-settings'], ['GET', '/api/penny/connections'], ['POST', '/api/penny/engine/start'], ['GET', '/api/penny/phone'], ['POST', '/api/penny/phone/code'], ['GET', '/api/penny/clients'], ['POST', '/api/penny/runtime/shutdown'], ['PATCH', '/api/penny/sessions/a/authority'], ['GET', '/v1/models'], ['GET', '/api/penny/folders'], ['POST', '/api/penny/provider/openai/connect'], ['POST', '/api/penny/memory/purge']]) {
    assert.equal((await ask(url, { method, cookie, ...(method === 'GET' ? {} : { body: {} }) })).status, 403, `${method} ${url}`);
  }
  for (const [method, url] of [['GET', '/api/penny/sessions'], ['POST', '/api/penny/sessions/a/turn'], ['POST', '/api/penny/turns/a/cancel'], ['GET', '/api/penny/status'], ['GET', '/api/penny/engine'], ['POST', '/api/penny/voice/speech'], ['GET', '/api/penny/shelf'], ['POST', '/api/penny/jobs/a/go'], ['POST', '/api/penny/changes/undo'], ['GET', '/app.js']]) assert.equal(phoneMay(method, url), true, `${method} ${url}`);
});

test('other websites, other names and other networks get nowhere', async (t) => {
  const { phone, ask, pair } = await setup(t);
  await phone.turn(true);
  const { cookie } = await pair();
  assert.equal((await ask('/', { cookie, headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await ask('/api/penny/sessions', { cookie, headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await ask('/api/penny/sessions', { method: 'POST', cookie, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await ask('/', { cookie, headers: { Host: 'my-pc.local' } })).status, 200);
  const wifi = [{ name: 'Wi-Fi', address: '10.0.0.20', netmask: '255.255.255.0' }];
  assert.equal(isHome('::ffff:10.0.0.7', wifi), true);
  for (const far of ['10.0.1.7', '203.0.113.9', '100.70.1.2', 'fe80::1']) assert.equal(isHome(far, wifi), false, far);
  assert.equal(isHome('100.70.1.2', [...wifi, { name: 'Tailscale', address: '100.80.0.1', netmask: '255.255.255.255', tailscale: true }]), true);
  assert.deepEqual(homeAddresses({ 'Wi-Fi': [{ address: '10.0.0.20', netmask: '255.255.255.0', family: 'IPv4' }], 'vEthernet (WSL)': [{ address: '172.20.0.1', netmask: '255.255.0.0', family: 'IPv4' }], Mobile: [{ address: '84.1.2.3', netmask: '255.255.255.0', family: 'IPv4' }], lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }] }).map((row) => row.address), ['10.0.0.20']);
});

test('it stays paired after a restart, moves to the name of the PC, and a removed phone is out at once', async (t) => {
  const { phone, ask, pair, folder } = await setup(t);
  await phone.turn(true);
  const first = await pair();
  assert.equal(first.res.json().byName, `http://my-pc.local:${phone.port()}`);
  const { code } = (await ask('/pair/move', { method: 'POST', body: {}, cookie: first.cookie })).json();
  const moved = await ask('/pair', { method: 'POST', body: { code }, headers: { Host: 'my-pc.local' } });
  assert.equal(moved.status, 200);
  assert.equal((await ask('/pair', { method: 'POST', body: { code } })).status, 403, 'that too works once');
  const { devices } = await phone.show();
  assert.equal(devices.length, 1, 'still the same phone');
  phone.close();
  const again = await setup(t, { folder });
  await again.phone.start();
  const cookie = moved.cookie.split(';')[0];
  assert.equal((await again.ask('/api/penny/sessions', { cookie })).status, 200);
  assert.equal(again.phone.remove(devices[0].id), true);
  assert.equal((await again.ask('/api/penny/sessions', { cookie })).status, 401);
});

test('its settings are for this PC alone', async () => {
  assert.equal(requiredScopeForRequest({ method: 'POST' }, { pathname: '/api/penny/phone/code' }), 'admin');
  const calls = [];
  const phone = { turn: async (on) => calls.push(on), invite: () => calls.push('invite'), remove: () => false, show: async () => ({ ok: true }), firewallOpen: async () => true };
  const routes = createPhoneRoutes({ phone, sendJson: (_res, status, body) => calls.push([status, body.ok]), parseJsonBody: async () => ({ on: true }) });
  const go = (method, pathname) => routes({ req: { method }, res: {}, url: { pathname } });
  assert.equal(await go('GET', '/api/penny/phones'), false);
  await go('POST', '/api/penny/phone/switch');
  await go('DELETE', '/api/penny/phone/devices/x');
  assert.deepEqual(calls, [true, [200, true], [404, false]]);
});

test('the rule for Windows lets in this program, on this port, from this network', async () => {
  const calls = [];
  const wall = createFirewall({ platform: 'win32', program: 'C:\\Penny\\penny-node.exe', run: async (file, args) => { calls.push([file, args]); return { ok: true, text: 'LocalPort: 4320 C:\\Penny\\penny-node.exe' }; } });
  assert.equal(await wall.open(4320), true);
  assert.equal(await wall.open(4999), false);
  await wall.allow(4320);
  const script = Buffer.from(/'-EncodedCommand','([^']+)'/.exec(calls.find(([file]) => /powershell/.test(file))[1].at(-1))[1], 'base64').toString('utf16le');
  assert.match(script, /add rule name="PennyOS phone" dir=in action=allow protocol=TCP localport=4320 remoteip=localsubnet profile=any program="C:\\Penny\\penny-node\.exe"$/);
});

test('phones get a name people recognise', () => {
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP4A) Chrome/140'), 'Pixel 9 Pro');
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 10; K) Chrome/140'), 'Android phone');
});

test('the QR code is the one the standard asks for', () => {
  const rows = qrCode('http://10.0.0.20:4320/pair#ABCDEFGH');
  assert.equal(rows.length, 29);
  const line = (row) => row.map((on) => (on ? '#' : '.')).join('');
  assert.ok(line(rows[0]).startsWith('#######.') && line(rows[0]).endsWith('.#######'));
  assert.equal(line(rows[6]).slice(7, 22), '.#.#.#.#.#.#.#.');
  // Checked bit by bit against another encoder when it was written; this holds it there.
  assert.equal(require('node:crypto').createHash('sha256').update(rows.map(line).join('\n')).digest('hex').slice(0, 16), '1d908824bf6ee746');
  assert.equal(qrPath('a').size, 29);
  assert.throws(() => qrCode('x'.repeat(300)), /too long/);
});

test('after the line dropped the phone waits for her answer, and shows a question that is still open', async (t) => {
  const had = { document: globalThis.document, window: globalThis.window };
  globalThis.document = { documentElement: { dataset: { phone: '1' } }, getElementById: () => null, hidden: false };
  globalThis.window = { isSecureContext: false };
  t.after(() => Object.assign(globalThis, had));
  const { createPhonePage, lastSeen } = await import('../public/js/penny-phone.mjs');
  const asked = [];
  const calls = [];
  let looks = 0;
  const turn = (status) => ({ session: { turns: { t1: { id: 't1', status } } }, running: status === 'in_progress' ? 't1' : '' });
  const page = createPhonePage({
    reload: async () => { calls.push('reload'); }, approvalDock: { pending: () => asked.at(-1) || null, ask: (request) => asked.push(request), clear: () => {} },
    apiFetch: async (url, options = {}) => {
      if (options.method === 'POST') { calls.push(url); return { ok: true, json: async () => ({}) }; }
      if (url.includes('shell-approvals')) return { ok: true, json: async () => ({ pending: [{ id: 'q', command: 'npm test' }] }) };
      looks += 1;
      if (looks === 1) throw new TypeError('Load failed');
      return { ok: true, json: async () => turn(looks < 3 ? 'in_progress' : 'completed') };
    },
  });
  assert.equal(await page.catchUp({ sessionId: 's', turnId: 't1', active: () => true }), true);
  assert.deepEqual([asked.length, calls], [1, ['reload']]);
  assert.equal(await page.catchUp({ sessionId: 's', turnId: 'never-arrived', active: () => true }), false);
  page.started('s', 't1');
  page.stop();
  assert.deepEqual(calls, ['reload', '/api/penny/turns/t1/cancel']);
  const now = new Date(2026, 11, 24, 12).getTime();
  assert.equal(lastSeen({ here: true }, now), 'here now');
  assert.equal(lastSeen({ seen: now - 5 * 60_000 }, now), 'seen 5 minutes ago');
});
