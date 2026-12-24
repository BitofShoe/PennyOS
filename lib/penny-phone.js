'use strict';

// Penny on the phone. A second door next to the app's own one: off until it is switched on,
// open to the home network only, and only to phones that were paired with a code shown here.
// A paired phone can talk to her and answer her questions. It cannot change settings.

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { requiredScopeForRequest } = require('./penny-api-security');
const { qrPath } = require('./penny-qr');

const PREFIX = '/api/penny/phone';
const COOKIE = 'penny_phone';
const CODE_MS = 5 * 60_000;
const MOVE_MS = 60_000;
const WRONG_TRIES = 10;
const YEAR = 365 * 24 * 60 * 60;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RULE = 'PennyOS phone';
const SCOPES = new Set(['status', 'chat', 'voice', 'memory-read', 'memory-write', 'workspace-request', 'workspace-approve']);

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newCode = () => Array.from(crypto.randomBytes(8), (byte) => LETTERS[byte % 32]).join('');
const plainAddress = (value = '') => String(value).replace(/^::ffff:/i, '');
const asNumber = (address) => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

// Which networks this PC is in. Virtual ones and those without a router are no home network.
function homeAddresses(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const { address, netmask, family, internal } of list || []) {
      if (internal || (family !== 'IPv4' && family !== 4) || address.startsWith('169.254.')) continue;
      // The user's own private network between their devices, wherever they are.
      const tailscale = /tailscale/i.test(name);
      if (!tailscale && (/vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|vpn|tap-|tun/i.test(name) || !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address))) continue;
      found.push({ name, address, netmask, tailscale });
    }
  }
  return found.sort((a, b) => a.tailscale - b.tailscale);
}
function isHome(remote, addresses) {
  const from = plainAddress(remote);
  if (net.isIPv4(from) !== true) return from === '::1';
  if (from.startsWith('127.')) return true;
  return addresses.some(({ address, netmask, tailscale }) => {
    if (tailscale) return asNumber(from) >= asNumber('100.64.0.0') && asNumber(from) <= asNumber('100.127.255.255');
    const mask = asNumber(netmask);
    // eslint-disable-next-line no-bitwise
    return ((asNumber(from) & mask) >>> 0) === ((asNumber(address) & mask) >>> 0);
  });
}

function deviceName(agent = '') {
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent)) return 'iPad';
  const model = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(agent)?.[1]?.trim();
  if (/Android/.test(agent)) return model && model !== 'K' ? model.slice(0, 40) : 'Android phone';
  return /Windows/.test(agent) ? 'Windows computer' : /Macintosh/.test(agent) ? 'Mac or iPad' : 'Phone';
}

// What a paired phone may ask for. Everything about the setup of this PC stays with this PC.
function phoneMay(method, pathname) {
  if (!pathname.startsWith('/api/')) return !pathname.startsWith('/v1/');
  if (pathname.startsWith(PREFIX)) return false;
  if (/^\/api\/penny\/changes(?:\/|$)/.test(pathname)) return true;
  // Which folder she works in and how much she asks is set on the PC.
  if (method !== 'GET' && pathname.endsWith('/authority')) return false;
  if (pathname === '/api/penny/folders' || pathname.startsWith('/api/penny/memory/purge')) return false;
  const scope = requiredScopeForRequest({ method }, { pathname });
  if (!SCOPES.has(scope)) return false;
  // Nothing was said about this one, so a phone may look but not touch.
  return scope !== 'status' || ['GET', 'HEAD'].includes(method);
}

// Windows lets nobody in until it is told to. One rule: this program, this port, this network.
function createFirewall({ program = process.execPath, run = null, platform = process.platform } = {}) {
  const call = run || ((file, args, timeout) => new Promise((resolve) => { execFile(file, args, { windowsHide: true, timeout }, (error, stdout) => resolve({ ok: !error, text: String(stdout || '') })); }));
  return {
    async open(port) {
      if (platform !== 'win32') return true;
      const { ok, text } = await call('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE}`, 'verbose'], 15_000);
      return ok && text.includes(String(port)) && text.toLowerCase().includes(path.win32.basename(program).toLowerCase());
    },
    // Asks through Windows itself: the user sees its question and can say no.
    async allow(port, { tailscale = false } = {}) {
      if (platform !== 'win32') return true;
      const own = /^penny-node/i.test(path.win32.basename(program));
      const lines = [
        `netsh advfirewall firewall delete rule name="${RULE}"`,
        // A "Cancel" in an earlier question of Windows left a rule that blocks; only ever for our own program.
        own ? `netsh advfirewall firewall delete rule name=all dir=in program="${program}"` : '',
        `netsh advfirewall firewall add rule name="${RULE}" dir=in action=allow protocol=TCP localport=${Number(port)} remoteip=localsubnet${tailscale ? ',100.64.0.0/10' : ''} profile=any program="${program}"`,
      ].filter(Boolean).join('; ');
      const inner = Buffer.from(lines, 'utf16le').toString('base64');
      const { ok } = await call('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${inner}'`], 120_000);
      return ok && this.open(port);
    },
  };
}

function createPhone({ folder, port = 4320, publicDir, handle, sendJson, firewall = createFirewall(), addresses = homeAddresses, hostname = os.hostname(), now = () => Date.now(), log = () => {} }) {
  const file = path.join(folder, 'phone.json');
  const instance = crypto.randomBytes(8).toString('hex');
  let server = null;
  let problem = '';
  let code = null; // { hash, text, until, tries }
  const moves = new Map(); // hash of a ticket -> { id, until }: the same phone, under her name instead of a number
  const sockets = new Map(); // device id -> open connections
  let kept = null;

  function read() {
    if (kept) return kept;
    try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); kept = { on: raw.on === true, devices: Array.isArray(raw.devices) ? raw.devices : [] }; } catch { kept = { on: false, devices: [] }; }
    return kept;
  }
  function save() { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(kept, null, 2), { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); }

  const localName = `${hostname.toLowerCase().replace(/[^a-z0-9-]/g, '')}.local`;
  const names = () => new Set([...addresses().map((row) => row.address), hostname.toLowerCase(), localName]);
  const hostOf = (value = '') => String(value).toLowerCase().replace(/:\d+$/, '');
  const portNow = () => server?.address()?.port || port;

  function deviceOf(req) {
    const token = /(?:^|;\s*)penny_phone=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || '')?.[1];
    if (!token) return null;
    const wanted = hash(token);
    const device = read().devices.find((row) => sameHash(row.hash, wanted));
    if (device && now() - device.seen > 60_000) { device.seen = now(); save(); }
    return device || null;
  }
  const cookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${YEAR}; HttpOnly; SameSite=Lax`;
  const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
  const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
  // The pairing page also asks whether it could reach this PC by name.
  const CSP = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' http://${localName}:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

  function page(res, name, headers = {}) {
    const html = fs.readFileSync(path.join(publicDir, name), 'utf8');
    res.writeHead(200, { ...SAFE, 'Content-Type': 'text/html; charset=utf-8', ...headers });
    res.end(name === 'index.html' ? html.replace(/<html\b/i, '<html data-phone="1"').replace('width=device-width, initial-scale=1.0', 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content') : html);
  }
  async function body(req) {
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 4000) throw Object.assign(new Error('Too long.'), { statusCode: 413 }); }
    return JSON.parse(text || '{}');
  }

  async function pair(req, res) {
    const given = hash(String((await body(req)).code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const move = moves.get(given);
    const token = crypto.randomBytes(32).toString('base64url');
    let device = null;
    if (move) {
      moves.delete(given);
      device = move.until > now() ? read().devices.find((row) => row.id === move.id) : null;
      if (device) device.hash = hash(token);
    } else if (code && code.until > now() && sameHash(code.hash, given)) {
      code = null;
      device = { id: crypto.randomBytes(6).toString('hex'), name: deviceName(req.headers['user-agent']), hash: hash(token), at: now(), seen: now() };
      read().devices.push(device);
      log(`[penny:phone] paired: ${device.name}`);
    } else if (code) { code.tries += 1; if (code.tries >= WRONG_TRIES) code = null; }
    if (!device) { sendJson(res, 403, { ok: false, error: 'That code is not valid any more. Show a new one on the PC.' }); return; }
    save();
    res.setHeader('Set-Cookie', cookie(token));
    sendJson(res, 200, { ok: true, name: device.name, instance, byName: hostOf(req.headers.host) === localName ? '' : `http://${localName}:${portNow()}` });
  }

  async function answer(req, res) {
    const refuse = (status, error) => sendJson(res, status, { ok: false, error });
    const near = addresses();
    if (!isHome(req.socket.remoteAddress, near)) { req.socket.destroy(); return; }
    if (!names().has(hostOf(req.headers.host))) { refuse(403, 'Unexpected address.'); return; }
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const method = String(req.method || 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/ping') {
      res.writeHead(200, { ...SAFE, 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ instance }));
      return;
    }
    const { origin } = req.headers;
    if (origin && origin.toLowerCase() !== `http://${req.headers.host.toLowerCase()}`) { refuse(403, 'Unexpected origin.'); return; }
    const isJson = String(req.headers['content-type'] || '').toLowerCase().split(';')[0].trim() === 'application/json';
    const isSound = url.pathname === '/api/penny/hearing/text' && String(req.headers['content-type'] || '').toLowerCase() === 'audio/wav';
    if (!['GET', 'HEAD', 'DELETE'].includes(method) && !isJson && !isSound) { refuse(415, 'JSON only.'); return; }

    if (url.pathname === '/pair' && method === 'POST') { await pair(req, res); return; }
    const device = deviceOf(req);
    if (method === 'GET' && (url.pathname === '/pair' || (!device && ['/', '/index.html'].includes(url.pathname)))) { page(res, 'pair.html', { 'Content-Security-Policy': CSP }); return; }
    if (!device) {
      if (method === 'GET' && ['/js/penny-pair.mjs', '/penny-pair.css'].includes(url.pathname)) { await handle(req, res); return; }
      refuse(401, 'This phone is not paired with Penny.');
      return;
    }
    if (method === 'POST' && url.pathname === '/pair/move') {
      const ticket = `${newCode()}${newCode()}`;
      moves.set(hash(ticket), { id: device.id, until: now() + MOVE_MS });
      sendJson(res, 200, { ok: true, code: ticket });
      return;
    }
    if (!phoneMay(method, url.pathname)) { refuse(403, 'That can only be done on the PC.'); return; }

    if (!sockets.has(device.id)) sockets.set(device.id, new Set());
    const open = sockets.get(device.id);
    if (!open.has(req.socket)) { open.add(req.socket); req.socket.once('close', () => open.delete(req.socket)); }
    req.pennyPhone = { id: device.id, name: device.name };
    req.pennyClientAuth = { type: 'client', clientId: `phone:${device.id}`, scopes: [...SCOPES] };
    if (method === 'GET' && ['/', '/index.html'].includes(url.pathname)) {
      // Coming by keeps the pass fresh, so a phone in use never has to pair again.
      const token = /(?:^|;\s*)penny_phone=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie)[1];
      page(res, 'index.html', { 'Content-Security-Policy': PAGE_CSP, 'Set-Cookie': cookie(token) });
      return;
    }
    await handle(req, res);
  }

  function listen() {
    if (server) return Promise.resolve();
    problem = '';
    return new Promise((resolve) => {
      const next = http.createServer((req, res) => {
        answer(req, res).catch((error) => { if (!res.headersSent) sendJson(res, error.statusCode || 400, { ok: false, error: 'That did not work.' }); else res.end(); });
      });
      next.requestTimeout = 60_000;
      next.once('error', (error) => { problem = error.code === 'EADDRINUSE' ? `Another program is using port ${port}.` : error.message; log(`[penny:phone] could not open: ${error.message}`); resolve(); });
      next.listen(port, '0.0.0.0', () => { server = next; log(`[penny:phone] open to paired phones on port ${portNow()}`); resolve(); });
    });
  }
  function close() {
    const old = server;
    server = null;
    code = null;
    moves.clear();
    old?.close();
    old?.closeAllConnections?.();
  }

  async function show() {
    const near = addresses();
    const base = near.length ? `http://${near[0].address}:${portNow()}` : '';
    if (code && code.until <= now()) code = null;
    return {
      ok: true, on: read().on, open: Boolean(server), problem: problem || (read().on && !near.length ? 'This PC is not in a home network right now.' : ''),
      address: base, name: `http://${localName}:${portNow()}`, away: near.some((row) => row.tailscale) ? `http://${near.find((row) => row.tailscale).address}:${portNow()}` : '',
      code: code && server && base ? { text: `${code.text.slice(0, 4)}-${code.text.slice(4)}`, until: code.until, qr: qrPath(`${base}/pair#${code.text}`) } : null,
      devices: read().devices.map(({ id, name, at, seen }) => ({ id, name, at, seen, here: (sockets.get(id)?.size || 0) > 0 })),
    };
  }

  return {
    show, close, pageHeaders: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
    start() { return read().on ? listen() : Promise.resolve(); },
    async turn(on) {
      read().on = on === true;
      save();
      if (!on) { close(); return; }
      if (!await firewall.open(port).catch(() => false)) await firewall.allow(port, { tailscale: addresses().some((row) => row.tailscale) }).catch(() => false);
      await listen();
    },
    firewallOpen: () => firewall.open(port).catch(() => false),
    invite() { const text = newCode(); code = { text, hash: hash(text), until: now() + CODE_MS, tries: 0 }; },
    remove(id) {
      const { devices } = read();
      if (!devices.some((row) => row.id === id)) return false;
      kept.devices = devices.filter((row) => row.id !== id);
      save();
      for (const socket of sockets.get(id) || []) socket.destroy();
      sockets.delete(id);
      return true;
    },
    rename(id, name) { const device = read().devices.find((row) => row.id === id); const next = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40); if (!device || !next) return false; device.name = next; save(); return true; },
    port: portNow,
  };
}

// For this PC only: the phone's own door never lets these through.
function createPhoneRoutes({ phone, sendJson, parseJsonBody }) {
  return async function handlePhoneRoutes({ req, res, url }) {
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
    const [what = '', id = ''] = url.pathname.slice(PREFIX.length + 1).split('/');
    try {
      if (req.method === 'POST' && what === 'switch') await phone.turn((await parseJsonBody(req)).on === true);
      else if (req.method === 'POST' && what === 'code') phone.invite();
      else if (req.method === 'DELETE' && what === 'devices') { if (!phone.remove(id)) { sendJson(res, 404, { ok: false, error: 'That device is no longer there.' }); return true; } } else if (req.method !== 'GET' || what) { sendJson(res, 405, { ok: false, error: 'Unsupported request.' }); return true; }
      sendJson(res, 200, { ...await phone.show(), ...(what === 'switch' ? { firewall: await phone.firewallOpen() } : {}) });
    } catch (error) { sendJson(res, error.statusCode || 500, { ok: false, error: error.message }); }
    return true;
  };
}

module.exports = { createFirewall, createPhone, createPhoneRoutes, deviceName, homeAddresses, isHome, phoneMay };
