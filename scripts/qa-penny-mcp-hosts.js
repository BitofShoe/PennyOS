#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const BUNDLE = path.join(ROOT, 'scripts', 'penny-mcp-server.bundle.cjs');

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(command, args, { ...options, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeoutMs = Number(options.timeoutMs || 30_000);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') childProcess.spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, pid: child.pid, timedOut }); });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function freeLoopbackPort() {
  const probe = http.createServer();
  const address = await listen(probe);
  await closeServer(probe);
  return address.port;
}

async function inspectCursorUi(port) {
  const deadline = Date.now() + 15_000;
  let browser;
  while (!browser && Date.now() < deadline) {
    try {
      browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
    } catch {
      await delay(250);
    }
  }
  if (!browser) return [{ error: 'Cursor DevTools endpoint did not become available.' }];
  try {
    const evidence = [];
    let pages = [];
    const pageDeadline = Date.now() + 15_000;
    while (pages.length === 0 && Date.now() < pageDeadline) {
      pages = await browser.pages();
      if (pages.length === 0) await delay(250);
    }
    if (pages.length === 0) return [{ error: 'Cursor DevTools opened without a workbench page.' }];
    for (const page of pages) {
      await page.keyboard.press('F1').catch(() => {});
      await page.keyboard.type('Open MCPs').catch(() => {});
      await delay(250);
      await page.keyboard.press('Enter').catch(() => {});
      await delay(1_000);
      const interaction = await page.evaluate(() => {
        const candidates = [...document.querySelectorAll('button, [role="button"]')];
        const target = candidates.find((element) => {
          const label = String(element.innerText || element.getAttribute('aria-label') || '').trim();
          return /pennyos/i.test(label) && /disabled/i.test(label);
        });
        if (!target) return { clicked: false };
        target.click();
        return { clicked: true, control: String(target.getAttribute('aria-label') || target.innerText || '').trim() };
      }).catch(() => ({ clicked: false }));
      await delay(1_000);
      const enable = await page.evaluate(() => {
        const candidates = [...document.querySelectorAll('[role="switch"]')];
        const target = candidates.find((element) => /enable pennyos/i.test(String(element.getAttribute('aria-label') || '')));
        if (!target) return { clicked: false };
        target.click();
        return { clicked: true, control: String(target.getAttribute('aria-label') || '').trim() };
      }).catch(() => ({ clicked: false }));
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const connected = await page.evaluate(() => /3 tools, 2 resources enabled/i.test(document.body?.innerText || '')).catch(() => false);
        if (connected) break;
        await delay(250);
      }
      let bodyText = '';
      let controls = [];
      try {
        bodyText = await page.evaluate(() => document.body?.innerText || '');
        controls = await page.evaluate(() => [...document.querySelectorAll('button, [role="button"], a')]
          .map((element) => String(element.innerText || element.getAttribute('aria-label') || element.getAttribute('title') || '').trim())
          .filter(Boolean));
      } catch {}
      evidence.push({ url: page.url(), title: await page.title().catch(() => ''), interaction, enable, bodyText: bodyText.slice(0, 3000), controls: controls.slice(0, 100) });
    }
    return evidence;
  } finally {
    browser.disconnect();
  }
}

function commandPath(name) {
  const result = childProcess.spawnSync('where.exe', [name], { encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? String(result.stdout || '').split(/\r?\n/).find(Boolean) || '' : '';
}

function cursorExecutable() {
  const cli = commandPath('cursor.cmd');
  if (!cli) return '';
  const candidate = path.resolve(path.dirname(cli), '..', '..', '..', 'Cursor.exe');
  return fs.existsSync(candidate) ? candidate : '';
}

function versionOf(command, args = ['--version']) {
  const result = childProcess.spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 5_000 });
  return result.status === 0 ? String(result.stdout || '').trim().split(/\r?\n/)[0] : '';
}

function cursorVersion() {
  const cli = commandPath('cursor.cmd');
  if (!cli) return '';
  const packagePath = path.resolve(path.dirname(cli), '..', 'package.json');
  try { return String(JSON.parse(fs.readFileSync(packagePath, 'utf8')).version || ''); } catch { return ''; }
}

function walkFiles(root, limit = 8000) {
  const files = [];
  const queue = [root];
  while (queue.length && files.length < limit) {
    const directory = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) queue.push(absolute);
      else if (entry.isFile()) files.push(absolute);
    }
  }
  return files;
}

function cursorEvidence(root) {
  const hits = [];
  for (const file of walkFiles(root)) {
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (stat.size > 5 * 1024 * 1024 || !/\.(?:log|json|txt)$/i.test(file)) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/).filter((line) => /pennyos|penny-mcp-server|mcp.*(?:connect|ready|tool|server|state)/i.test(line));
    for (const line of lines.slice(-6)) hits.push({ file: path.relative(root, file), line: line.slice(0, 600) });
  }
  return hits.slice(-40);
}

function cursorProcesses(marker) {
  const escaped = marker.replace(/'/g, "''");
  const bundle = BUNDLE.replace(/'/g, "''");
  const command = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.CommandLine -like '*${escaped}*' -or $_.CommandLine -like '*${bundle}*') } | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress`;
  const result = childProcess.spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0 || !String(result.stdout || '').trim()) return [];
  try {
    const value = JSON.parse(result.stdout);
    return Array.isArray(value) ? value : [value];
  } catch { return []; }
}

function stopProcessTrees(processes) {
  const current = process.pid;
  for (const processInfo of processes) {
    const pid = Number(processInfo.ProcessId);
    if (!Number.isInteger(pid) || pid <= 0 || pid === current) continue;
    childProcess.spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
  }
}

function removeDisposableRoot(root) {
  const resolvedRoot = path.resolve(root);
  const resolvedTemp = path.resolve(os.tmpdir());
  if (resolvedRoot === resolvedTemp || !resolvedRoot.startsWith(`${resolvedTemp}${path.sep}`) || !path.basename(resolvedRoot).startsWith('penny-mcp-hosts-')) {
    throw new Error(`Refusing to remove unexpected host QA root: ${resolvedRoot}`);
  }
  fs.rmSync(resolvedRoot, { recursive: true, force: true });
}

async function main() {
  const outArg = process.argv.find((arg) => arg.startsWith('--out='));
  const outIndex = process.argv.indexOf('--out');
  const out = path.resolve(ROOT, outArg ? outArg.slice(6) : (outIndex >= 0 ? process.argv[outIndex + 1] : 'output/penny-mcp-real-hosts.json'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-mcp-hosts-'));
  const workspace = path.join(root, 'workspace');
  const userData = path.join(root, 'cursor-user');
  const extensions = path.join(root, 'cursor-extensions');
  const claudeConfig = path.join(root, 'claude-config');
  fs.mkdirSync(path.join(workspace, '.cursor'), { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(extensions, { recursive: true });
  fs.mkdirSync(claudeConfig, { recursive: true });
  const requests = [];
  const runtime = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'application/json', 'x-penny-protocol-version': 'penny.client.v1' });
    if (req.url === '/api/penny/status') res.end(JSON.stringify({ ok: true, readiness: { readinessState: 'ready' } }));
    else if (req.url?.startsWith('/api/penny/memory')) res.end(JSON.stringify({ ok: true, memory: { memories: [] }, inspector: {} }));
    else res.end(JSON.stringify({ ok: true }));
  });
  const address = await listen(runtime);
  const endpoint = `http://127.0.0.1:${address.port}`;
  const serverDefinition = {
    command: process.execPath,
    args: [BUNDLE],
    env: {
      PENNY_MCP_ENDPOINT: endpoint,
      PENNY_MCP_CLIENT_TOKEN: 'host-probe-token',
      PENNY_MCP_CLIENT_ID: 'host-probe',
      PENNY_MCP_MANAGED_CREDENTIAL: '0',
      PENNY_MCP_PROFILE: 'read-only',
      PENNY_MCP_PRODUCT_VERSION: '0.1.4-host-probe',
    },
  };
  const claude = commandPath('claude.exe') || commandPath('claude');
  const cursor = cursorExecutable();
  let claudeResult = { available: false, ok: false };
  let cursorResult = { available: false, ok: false };
  try {
    if (claude) {
      const claudeEnv = { ...process.env, CLAUDE_CONFIG_DIR: claudeConfig, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
      const envArgs = Object.entries(serverDefinition.env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
      const added = await run(claude, ['mcp', 'add', '--scope', 'local', 'pennyos', ...envArgs, '--', serverDefinition.command, ...serverDefinition.args], { cwd: workspace, env: claudeEnv, timeoutMs: 20_000 });
      const result = added.code === 0
        ? await run(claude, ['mcp', 'list'], { cwd: workspace, env: claudeEnv, timeoutMs: 20_000 })
        : { code: 1, stdout: '', stderr: 'mcp add failed', timedOut: false };
      claudeResult = {
        available: true,
        version: versionOf(claude),
        exitCode: result.code,
        ok: added.code === 0 && result.code === 0 && /pennyos/i.test(result.stdout) && /connected|healthy|ready|✓/i.test(result.stdout),
        addOutput: `${added.stdout}\n${added.stderr}`.trim().slice(0, 2000),
        output: `${result.stdout}\n${result.stderr}`.trim().slice(0, 4000),
        timedOut: added.timedOut || result.timedOut,
        configPersistent: false,
      };
    }

    if (cursor) {
      fs.writeFileSync(path.join(workspace, '.cursor', 'mcp.json'), `${JSON.stringify({ mcpServers: { pennyos: serverDefinition } }, null, 2)}\n`, 'utf8');
      const devtoolsPort = await freeLoopbackPort();
      const child = childProcess.spawn(cursor, [
        workspace,
        '--user-data-dir', userData,
        '--extensions-dir', extensions,
        '--disable-extensions',
        '--disable-gpu',
        '--suppress-popups-on-startup',
        `--remote-debugging-port=${devtoolsPort}`,
        '--verbose',
      ], { cwd: workspace, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => { stdout += chunk; });
      child.stderr?.on('data', (chunk) => { stderr += chunk; });
      await delay(12_000);
      const uiEvidence = await inspectCursorUi(devtoolsPort);
      const processes = cursorProcesses(root);
      const evidence = cursorEvidence(userData);
      const adapterProcess = processes.find((item) => /^node(?:\.exe)?$/i.test(String(item.Name || '')) && /penny-mcp-server\.bundle\.cjs/i.test(String(item.CommandLine || '')));
      const uiConnected = uiEvidence.some((item) => /3 tools, 2 resources enabled/i.test(item.bodyText || '')
        && /penny_status/i.test(item.bodyText || '')
        && /penny_memory_inspect/i.test(item.bodyText || '')
        && /penny_memory_export/i.test(item.bodyText || ''));
      cursorResult = {
        available: true,
        version: cursorVersion(),
        ok: Boolean(adapterProcess) && uiConnected,
        adapterSpawned: Boolean(adapterProcess),
        uiConnected,
        processEvidence: processes.filter((item) => item === adapterProcess || (/^cursor\.exe$/i.test(String(item.Name || '')) && String(item.CommandLine || '').includes(workspace)))
          .map((item) => ({ name: item.Name, commandLine: String(item.CommandLine || '').replaceAll(root, '<isolated-root>').replaceAll('host-probe-token', '<redacted>').slice(0, 1200) })),
        logEvidence: evidence.map((item) => ({ file: item.file, line: item.line.replaceAll(root, '<isolated-root>').replaceAll('host-probe-token', '<redacted>') })),
        launcherOutput: `${stdout}\n${stderr}`.trim().replaceAll(root, '<isolated-root>').replaceAll('host-probe-token', '<redacted>').slice(0, 4000),
        uiEvidence,
        isolatedUserData: true,
      };
      stopProcessTrees(processes);
      if (child.exitCode == null) {
        try { child.kill(); } catch {}
      }
    }
  } finally {
    stopProcessTrees(cursorProcesses(root));
    await closeServer(runtime);
    removeDisposableRoot(root);
  }
  const receipt = {
    schema: 'penny.mcp-real-host-receipt.v1',
    generatedAt: new Date().toISOString(),
    ok: claudeResult.ok && cursorResult.ok,
    clients: { claudeCode: claudeResult, cursor: cursorResult },
    runtimeRequests: requests,
    isolation: { disposableRootRemoved: true, persistentUserConfigurationChanged: false },
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
  if (!receipt.ok) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`Penny MCP real-host QA failed: ${String(error?.stack || error)}\n`);
  process.exitCode = 1;
});
