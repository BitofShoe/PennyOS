#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..');
const MODEL_ID = 'penny-phase10-performance-fixture';
const DEFAULT_OUT = path.join(ROOT, 'output', 'phase10-performance-receipt.json');

function percentile(values, fraction = 0.95) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))] || 0;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
}

function parseArgs(argv = process.argv.slice(2)) {
  const out = { out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') out.out = path.resolve(argv[++i] || DEFAULT_OUT);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return out;
}

function runTimed(executable, args, { env, input = null, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = childProcess.spawn(executable, args, {
      cwd: ROOT,
      env,
      windowsHide: true,
      stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let firstMessageDeltaMs = null;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (firstMessageDeltaMs === null && /"event":"message\.delta"/.test(stdout)) firstMessageDeltaMs = performance.now() - started;
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    if (input != null) child.stdin.end(input);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(executable)} timed out after ${timeout}ms`));
    }, timeout);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, wallMs: performance.now() - started, firstMessageDeltaMs });
    });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, payload) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(`${JSON.stringify(payload)}\n`);
}

async function startModelFixture() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      sendJson(res, { object: 'list', data: [{ id: MODEL_ID, object: 'model', owned_by: 'fixture' }] });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
      sendJson(res, { object: 'list', model: MODEL_ID, data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const text = String((body.messages || []).filter((item) => item?.role === 'user').at(-1)?.content || '');
      const chunks = /long stream/i.test(text) ? Array.from({ length: 320 }, (_, i) => `${i % 10}`) : ['Performance ', 'fixture reply.'];
      if (body.stream === true) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'close' });
        for (const content of chunks) {
          res.write(`data: ${JSON.stringify({ id: 'chatcmpl-perf', object: 'chat.completion.chunk', model: body.model || MODEL_ID, choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-perf', object: 'chat.completion.chunk', model: body.model || MODEL_ID, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      sendJson(res, { id: 'chatcmpl-perf', object: 'chat.completion', model: body.model || MODEL_ID, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: chunks.join('') } }] });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', (error) => error ? reject(error) : resolve()));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', (error) => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function nativeCliPath() {
  if (process.env.PENNY_NATIVE_CLI_EXE) return path.resolve(process.env.PENNY_NATIVE_CLI_EXE);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const dir = path.join(ROOT, 'src-tauri', 'binaries');
  const matches = fs.readdirSync(dir).filter((name) => name.startsWith('penny-') && name.endsWith(suffix) && !name.startsWith('penny-node-'));
  if (matches.length !== 1) throw new Error(`Expected one staged native CLI, found ${matches.join(', ')}`);
  return path.join(dir, matches[0]);
}

function largeSessionStore() {
  const now = new Date().toISOString();
  const sessions = {};
  for (let s = 0; s < 100; s += 1) {
    const id = `perf_session_${String(s).padStart(3, '0')}`;
    const messages = [];
    for (let m = 0; m < 200; m += 1) messages.push({ id: `${id}_message_${m}`, role: m % 2 ? 'assistant' : 'user', content: `bounded performance fixture ${s}:${m}`, createdAt: now });
    sessions[id] = { schema: 'penny.session.v1', id, title: `Performance ${s}`, revision: 1, createdAt: now, updatedAt: new Date(Date.now() - s * 1000).toISOString(), deletedAt: '', archivedAt: '', source: 'performance-fixture', messages, turns: {} };
  }
  return { schema: 'penny.sessions.v1', revision: 1, updatedAt: now, retention: { maxSessions: 100, maxMessagesPerSession: 200, journalSnapshots: 3 }, sessions };
}

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body?.error?.message || body?.error || `HTTP ${response.status}`);
  return body;
}

async function measureDirectTurn(endpoint, token) {
  const id = `perf_direct_${Date.now().toString(36)}`;
  const session = await jsonFetch(`${endpoint}/api/penny/sessions`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: id, source: 'phase10-performance' }) });
  const started = performance.now();
  const response = await fetch(`${endpoint}/api/penny/sessions/${id}/turn`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'direct browser baseline' }], expectedRevision: session.session.revision, idempotencyKey: `perf_${Date.now()}`, stream: true }),
  });
  const reader = response.body.getReader();
  let text = '';
  let firstTokenMs = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += Buffer.from(value).toString('utf8');
    if (firstTokenMs === null && /event: message\.delta/.test(text)) firstTokenMs = performance.now() - started;
  }
  return { acceptedToFirstTokenMs: firstTokenMs, totalMs: performance.now() - started, bytes: Buffer.byteLength(text) };
}

function processSample(pid) {
  if (process.platform !== 'win32') return null;
  const script = `Get-Process -Id ${Number(pid)} | Select-Object CPU,WorkingSet64 | ConvertTo-Json -Compress`;
  const output = childProcess.execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true });
  return JSON.parse(output);
}

async function browserMetrics(endpoint) {
  const packagePath = path.join(ROOT, '.qa-pw', 'node_modules', 'playwright');
  if (!fs.existsSync(packagePath)) return { available: false, reason: 'playwright-not-installed' };
  const { chromium } = require(packagePath);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const started = performance.now();
    await page.goto(endpoint, { waitUntil: 'domcontentloaded' });
    const domContentLoadedMs = performance.now() - started;
    await page.waitForSelector('#coreFace');
    const result = await page.evaluate(() => {
      const repaintStarted = performance.now();
      for (let i = 0; i < 200; i += 1) {
        document.documentElement.dataset.perfToggle = String(i % 2);
        void document.documentElement.clientWidth;
      }
      const paints = performance.getEntriesByType('paint').map((entry) => ({ name: entry.name, startTime: entry.startTime }));
      return { paints, forcedReflow200Ms: performance.now() - repaintStarted, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
    });
    return { available: true, domContentLoadedMs, ...result };
  } finally {
    await browser.close();
  }
}

function assess(metrics, budgets) {
  const rows = [];
  function add(id, observed, maximum, unit = 'ms') {
    const available = Number.isFinite(Number(observed));
    rows.push({ id, observed: available ? round(observed) : null, maximum, unit, pass: available && Number(observed) <= maximum });
  }
  add('cold-cli-status', metrics.coldStatusMs, budgets.coldStatusMs);
  add('warm-cli-status-p95', metrics.warmStatusP95Ms, budgets.warmStatusP95Ms);
  add('direct-first-token', metrics.directTurn.acceptedToFirstTokenMs, budgets.directFirstTokenMs);
  add('cli-first-event', metrics.cliTurn.firstMessageDeltaMs, budgets.cliFirstEventMs);
  add('cli-client-overhead', metrics.cliFirstTokenAddedMs, budgets.cliFirstTokenAddedMs);
  add('large-session-list', metrics.largeSessionListMs, budgets.largeSessionListMs);
  add('long-stream-total', metrics.longStream.totalMs, budgets.longStreamTotalMs);
  add('acp-handshake', metrics.acp.wallMs, budgets.adapterHandshakeMs);
  add('mcp-handshake', metrics.mcp.wallMs, budgets.adapterHandshakeMs);
  add('idle-working-set', metrics.idle.workingSetMb, budgets.idleWorkingSetMb, 'MiB');
  add('idle-cpu', metrics.idle.cpuPercent, budgets.idleCpuPercent, 'percent');
  if (metrics.browser.available) {
    add('browser-dom-content-loaded', metrics.browser.domContentLoadedMs, budgets.browserDomContentLoadedMs);
    add('browser-forced-reflow-200', metrics.browser.forcedReflow200Ms, budgets.browserForcedReflow200Ms);
  }
  return rows;
}

async function main() {
  const args = parseArgs();
  const model = await startModelFixture();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-phase10-performance-'));
  const executable = nativeCliPath();
  const runtimePort = await freePort();
  const token = 'penny-phase10-performance-admin-token';
  const sessionPath = path.join(tempRoot, 'data', 'penny-sessions.json');
  fs.mkdirSync(path.dirname(sessionPath), { recursive: true });
  fs.writeFileSync(sessionPath, `${JSON.stringify(largeSessionStore())}\n`, 'utf8');
  const env = {
    ...process.env,
    PENNY_CLI_NODE: process.execPath,
    PENNY_CLI_RUNTIME_ROOT: ROOT,
    PENNY_CLI_CREDENTIAL_FILE: path.join(tempRoot, 'config', 'native-cli.json'),
    PENNY_RUNTIME_STATE_DIR: path.join(tempRoot, 'runtime'),
    PENNY_CONFIG_DIR: path.join(tempRoot, 'config'),
    PENNY_DATA_DIR: path.join(tempRoot, 'data'),
    PENNY_SESSION_FILE: sessionPath,
    PENNY_CLIENT_CREDENTIALS_FILE: path.join(tempRoot, 'config', 'clients.json'),
    PENNY_MEMORY_FILE: path.join(tempRoot, 'data', 'memory.json'),
    PENNY_MEMORY_ARCHIVE_FILE: path.join(tempRoot, 'data', 'archive.json'),
    PENNY_MEMORY_LEDGER_FILE: path.join(tempRoot, 'data', 'ledger.json'),
    PENNY_MEMORY_BOOKS_FILE: path.join(tempRoot, 'data', 'books.json'),
    PENNY_MEMORY_EMBEDDINGS_FILE: path.join(tempRoot, 'data', 'embeddings.json'),
    PENNY_PENDING_WORKSPACE_WRITES_FILE: path.join(tempRoot, 'data', 'writes.json'),
    PENNY_ENV_FILE: path.join(tempRoot, 'config', '.env'),
    PENNY_TAURI_PORT: String(runtimePort),
    PENNY_API_TOKEN: token,
    PENNY_LMSTUDIO_BASE: model.baseUrl,
    PENNY_LMSTUDIO_NATIVE_BASE: model.baseUrl.replace('/v1', '/api/v1'),
    PENNY_LMSTUDIO_CHAT_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_TOOL_MODEL: MODEL_ID,
    PENNY_LMSTUDIO_EMBED_MODEL: MODEL_ID,
    PENNY_LOCAL_LLM_TRANSPORT: 'chat',
    PENNY_SKIP_LMSTUDIO_PREP: '1',
    PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
    PENNY_RUNTIME_IDLE_MS: '600000',
  };
  let stopResult = null;
  try {
    const cold = await runTimed(executable, ['status', '--json'], { env });
    if (cold.code !== 0) throw new Error(cold.stderr || cold.stdout);
    const warmRuns = [];
    for (let i = 0; i < 5; i += 1) warmRuns.push((await runTimed(executable, ['status', '--json'], { env })).wallMs);
    const endpoint = `http://127.0.0.1:${runtimePort}`;
    const directTurn = await measureDirectTurn(endpoint, token);
    const cliTurn = await runTimed(executable, ['ask', 'CLI performance baseline', '--new-session', '--json-stream', '--verbose', '--timeout-ms', '60000'], { env });
    if (cliTurn.code !== 0) throw new Error(cliTurn.stderr || cliTurn.stdout);
    const largeList = await runTimed(executable, ['sessions', 'list', '--json'], { env });
    const longStream = await runTimed(executable, ['ask', 'long stream performance fixture', '--new-session', '--json-stream', '--timeout-ms', '60000'], { env });
    const acpInput = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'phase10', version: '1' } } })}\n`;
    const mcpInput = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'phase10', version: '1' } } })}\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`;
    const acp = await runTimed(executable, ['acp'], { env, input: acpInput });
    const mcp = await runTimed(executable, ['mcp'], { env, input: mcpInput });
    const manifest = JSON.parse(fs.readFileSync(path.join(tempRoot, 'runtime', 'runtime-manifest.json'), 'utf8'));
    const beforeIdle = processSample(manifest.pid);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const afterIdle = processSample(manifest.pid);
    const browser = await browserMetrics(endpoint);
    const metrics = {
      coldStatusMs: cold.wallMs,
      warmStatusP95Ms: percentile(warmRuns),
      warmStatusSamplesMs: warmRuns.map((value) => round(value)),
      directTurn,
      cliTurn: { totalMs: cliTurn.wallMs, firstMessageDeltaMs: cliTurn.firstMessageDeltaMs, bytes: Buffer.byteLength(cliTurn.stdout) },
      cliFirstTokenAddedMs: cliTurn.firstMessageDeltaMs - directTurn.acceptedToFirstTokenMs,
      largeSessionListMs: largeList.wallMs,
      longStream: { totalMs: longStream.wallMs, bytes: Buffer.byteLength(longStream.stdout), eventCount: longStream.stdout.split(/\r?\n/).filter(Boolean).length },
      acp: { wallMs: acp.wallMs, requestBytes: Buffer.byteLength(acpInput), responseBytes: Buffer.byteLength(acp.stdout), amplification: round(Buffer.byteLength(acp.stdout) / Buffer.byteLength(acpInput)) },
      mcp: { wallMs: mcp.wallMs, requestBytes: Buffer.byteLength(mcpInput), responseBytes: Buffer.byteLength(mcp.stdout), amplification: round(Buffer.byteLength(mcp.stdout) / Buffer.byteLength(mcpInput)) },
      idle: beforeIdle && afterIdle ? { workingSetMb: round(afterIdle.WorkingSet64 / 1024 / 1024), cpuPercent: round(Math.max(0, Number(afterIdle.CPU) - Number(beforeIdle.CPU)) * 100) } : { workingSetMb: null, cpuPercent: null },
      browser,
      binary: {
        cliBytes: fs.statSync(executable).size,
        portraitSourceBytes: fs.statSync(path.join(ROOT, 'src-cli', 'src', 'portrait.rs')).size,
        phraseBankSourceBytes: fs.statSync(path.join(ROOT, 'src-cli', 'src', 'copy.rs')).size,
      },
    };
    const budgets = {
      basis: '2026-08-24 observed Windows developer-hardware baseline with disposable provider/state and conservative release headroom',
      coldStatusMs: 10_000,
      warmStatusP95Ms: 2_500,
      directFirstTokenMs: 1_500,
      cliFirstEventMs: 4_000,
      cliFirstTokenAddedMs: 3_000,
      largeSessionListMs: 3_000,
      longStreamTotalMs: 5_000,
      adapterHandshakeMs: 3_000,
      idleWorkingSetMb: 350,
      idleCpuPercent: 5,
      browserDomContentLoadedMs: 3_000,
      browserForcedReflow200Ms: 500,
      cliBinaryBytes: 10 * 1024 * 1024,
      authoredPortraitAndPhraseSourceBytes: 256 * 1024,
      adapterOutputAmplification: { acpMaximum: 20, mcpMaximum: 80 },
    };
    const checks = assess(metrics, budgets);
    checks.push({ id: 'cli-binary-size', observed: metrics.binary.cliBytes, maximum: budgets.cliBinaryBytes, unit: 'bytes', pass: metrics.binary.cliBytes <= budgets.cliBinaryBytes });
    const authoredBytes = metrics.binary.portraitSourceBytes + metrics.binary.phraseBankSourceBytes;
    checks.push({ id: 'authored-art-copy-source-size', observed: authoredBytes, maximum: budgets.authoredPortraitAndPhraseSourceBytes, unit: 'bytes', pass: authoredBytes <= budgets.authoredPortraitAndPhraseSourceBytes });
    checks.push({ id: 'acp-output-amplification', observed: metrics.acp.amplification, maximum: budgets.adapterOutputAmplification.acpMaximum, unit: 'ratio', pass: metrics.acp.amplification <= budgets.adapterOutputAmplification.acpMaximum });
    checks.push({ id: 'mcp-output-amplification', observed: metrics.mcp.amplification, maximum: budgets.adapterOutputAmplification.mcpMaximum, unit: 'ratio', pass: metrics.mcp.amplification <= budgets.adapterOutputAmplification.mcpMaximum });
    const receipt = {
      schema: 'penny.phase10-performance.v1',
      generatedAt: new Date().toISOString(),
      platform: { platform: process.platform, arch: process.arch, release: os.release(), cpus: os.cpus().length, totalMemoryBytes: os.totalmem(), node: process.version },
      disposable: { state: true, provider: true, liveUserMemoryTouched: false, externalModelLifecycleCalls: 0 },
      metrics,
      budgets,
      checks,
      verdict: checks.every((check) => check.pass) ? 'pass' : 'fail',
      limits: ['Headless browser paint is machine evidence, not normal-font human terminal recognition.', 'Redirected long-stream timing supplements but does not replace actual Windows Terminal review.'],
    };
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    process.stdout.write(`${JSON.stringify({ schema: receipt.schema, out: args.out, verdict: receipt.verdict, checks: checks.length })}\n`);
    if (receipt.verdict !== 'pass') process.exitCode = 1;
  } finally {
    try { stopResult = await runTimed(executable, ['runtime', 'stop', '--force', '--json'], { env, timeout: 30_000 }); } catch {}
    await model.close();
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
    void stopResult;
  }
}

if (require.main === module) main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { assess, largeSessionStore, parseArgs, percentile, round };
