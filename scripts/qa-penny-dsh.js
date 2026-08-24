#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    dshRoot: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DSH Desktop'),
    penny: path.join(ROOT, 'src-tauri', 'binaries', 'penny-x86_64-pc-windows-msvc.exe'),
    out: path.join(ROOT, 'output', 'phase8-dsh-integration.json'),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--dsh-root') options.dshRoot = path.resolve(argv[++index] || '');
    else if (item === '--penny') options.penny = path.resolve(argv[++index] || '');
    else if (item === '--out') options.out = path.resolve(argv[++index] || '');
    else throw new Error(`Unknown argument: ${item}`);
  }
  return options;
}

function run(command, args, { env = process.env, cwd = ROOT, timeout = 60_000 } = {}) {
  const result = childProcess.spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout,
  });
  return {
    code: result.status ?? (result.error ? 1 : 0),
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
    error: result.error ? String(result.error.message || result.error) : '',
  };
}

function runJson(command, args, options) {
  const result = run(command, args, options);
  if (result.code !== 0) throw new Error(`${path.basename(command)} ${args.join(' ')} failed (${result.code}): ${result.stderr || result.stdout || result.error}`);
  const text = result.stdout.trim();
  if (!text) throw new Error(`${path.basename(command)} returned no JSON`);
  try {
    return { result, value: JSON.parse(text) };
  } catch {
    const line = text.split(/\r?\n/).filter(Boolean).at(-1);
    return { result, value: JSON.parse(line) };
  }
}

function sha256(file) {
  return fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

function profileSnapshot(profile) {
  if (!fs.existsSync(profile)) return {};
  return Object.fromEntries(fs.readdirSync(profile, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => [entry.name, { bytes: fs.statSync(path.join(profile, entry.name)).size, sha256: sha256(path.join(profile, entry.name)) }]));
}

function packageVersion(packageFile) {
  return JSON.parse(fs.readFileSync(packageFile, 'utf8')).version;
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function fixtureEnvironment(root, port, penny = path.join(ROOT, 'src-tauri', 'binaries', 'penny-x86_64-pc-windows-msvc.exe')) {
  const runtimeRoot = path.join(ROOT, 'src-tauri', 'target', 'release', 'penny-runtime');
  const node = path.join(ROOT, 'src-tauri', 'target', 'release', 'penny-node.exe');
  const state = path.join(root, 'penny-runtime-state');
  const data = path.join(root, 'penny-data');
  const config = path.join(root, 'penny-config');
  const env = {
    ...process.env,
    APPDATA: path.join(root, 'appdata'),
    LOCALAPPDATA: path.join(root, 'localappdata'),
    PORT: String(port),
    PENNY_RUNTIME_STATE_DIR: state,
    PENNY_DATA_DIR: data,
    PENNY_CONFIG_DIR: config,
    PENNY_SESSION_FILE: path.join(data, 'penny-sessions.json'),
    PENNY_MEMORY_FILE: path.join(data, 'penny-memory.json'),
    PENNY_MEMORY_ARCHIVE_FILE: path.join(data, 'penny-memory-archive.json'),
    PENNY_MEMORY_EMBEDDINGS_FILE: path.join(data, 'penny-memory-embeddings.json'),
    PENNY_MEMORY_LEDGER_FILE: path.join(data, 'penny-memory-ledger.json'),
    PENNY_MEMORY_BOOKS_FILE: path.join(data, 'penny-memory-books.json'),
    PENNY_CLIENT_CREDENTIALS_FILE: path.join(config, 'penny-client-credentials.json'),
    PENNY_SKIP_LMSTUDIO_PREP: '1',
    PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1',
  };
  const resolvedPenny = path.resolve(penny);
  if (resolvedPenny === ROOT || resolvedPenny.startsWith(`${ROOT}${path.sep}`)) {
    env.PENNY_CLI_NODE = node;
    env.PENNY_CLI_RUNTIME_ROOT = runtimeRoot;
  } else {
    delete env.PENNY_CLI_NODE;
    delete env.PENNY_CLI_RUNTIME_ROOT;
  }
  return env;
}

function createDshFixture(root, liveProfile) {
  const profile = path.join(root, 'dsh-home', 'profiles', 'web');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'cordis.yml'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(profile, 'cordis.patch.yml'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(profile, 'package.json'), `${JSON.stringify({
    name: 'penny-phase8-dsh-profile',
    private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  }, null, 2)}\n`, 'utf8');
  const liveModules = path.join(liveProfile, 'node_modules');
  if (!fs.existsSync(liveModules)) throw new Error(`DSH profile node_modules is missing: ${liveModules}`);
  fs.symlinkSync(liveModules, path.join(profile, 'node_modules'), 'junction');
  return { home: path.dirname(path.dirname(profile)), profile };
}

function stableMemoryTexts(value) {
  const candidates = [
    value?.memory?.memories,
    value?.explicit?.memories,
    value?.data?.memory?.memories,
    value?.result?.memory?.memories,
  ];
  const items = candidates.find(Array.isArray) || [];
  return items.map((item) => typeof item === 'string' ? item : String(item?.text || '')).filter(Boolean);
}

async function exerciseDshBridge(mcpModule, config) {
  const registered = new Map();
  const disposers = [];
  const logs = [];
  const ctx = {
    root: {},
    tools: {
      register(definition) {
        if (registered.has(definition.name)) throw new Error(`duplicate DSH tool: ${definition.name}`);
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    logger: {
      error: (message) => logs.push({ level: 'error', message: String(message) }),
      warn: (message) => logs.push({ level: 'warn', message: String(message) }),
      info: (message) => logs.push({ level: 'info', message: String(message) }),
    },
    get() { return undefined; },
    effect(callback) {
      const dispose = callback();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
  };
  await mcpModule.apply(ctx, config);
  const names = [...registered.keys()].sort();
  async function call(name, args) {
    const definition = registered.get(name);
    if (!definition) throw new Error(`DSH did not register ${name}`);
    return definition.execute(args, {
      name,
      callId: `phase8-${name}`,
      signal: new AbortController().signal,
    });
  }
  const status = await call('mcp__pennyos__penny_status', {});
  const memory = await call('mcp__pennyos__penny_memory_inspect', { sessionId: config.sessionId });
  const exported = await call('mcp__pennyos__penny_memory_export', { sessionId: config.sessionId });
  for (const dispose of disposers.reverse()) await dispose();
  return { names, status, memory, exported, registeredAfterRemoval: registered.size, logs };
}

async function main(options = parseArgs()) {
  const dshRoot = path.resolve(options.dshRoot);
  const appRoot = path.join(dshRoot, 'resources', 'app');
  const dshExe = path.join(dshRoot, 'DSH Desktop.exe');
  const dshPackage = path.join(appRoot, 'package.json');
  const harnessPackage = path.join(appRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  const mcpPackage = path.join(appRoot, 'node_modules', '@deepseek-ai', 'dsh-mcp-client', 'package.json');
  const mcpEntry = path.join(appRoot, 'node_modules', '@deepseek-ai', 'dsh-mcp-client', 'lib', 'index.js');
  const node = path.join(appRoot, 'node_modules', 'node', 'bin', 'node.exe');
  const dshEntry = path.join(appRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  for (const required of [dshExe, dshPackage, harnessPackage, mcpPackage, mcpEntry, node, dshEntry, options.penny]) {
    if (!fs.existsSync(required)) throw new Error(`Required installed integration file is missing: ${required}`);
  }

  const liveProfile = path.join(process.env.APPDATA || '', 'dsh-desktop', 'harness', 'profiles', 'web');
  const liveBefore = profileSnapshot(liveProfile);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-phase8-dsh-'));
  const port = await reservePort();
  const env = fixtureEnvironment(root, port, options.penny);
  const receipt = {
    schema: 'penny.phase8-dsh-integration.v1',
    startedAt: new Date().toISOString(),
    ok: false,
    installed: {
      desktopVersion: packageVersion(dshPackage),
      harnessVersion: packageVersion(harnessPackage),
      mcpClientVersion: packageVersion(mcpPackage),
      desktopSha256: sha256(dshExe),
      installRoot: dshRoot,
      acpClientPackages: fs.readdirSync(path.join(appRoot, 'node_modules', '@deepseek-ai')).filter((name) => /acp/i.test(name)),
      acpDirection: 'DSH agent/server producer references only; no installed arbitrary-agent ACP client package or desktop consumer surface',
      selectedPath: 'MCP stdio through @deepseek-ai/dsh-mcp-client',
      fidelityTier: 'bounded-read-only-companion',
    },
  };

  try {
    const generated = runJson(options.penny, ['mcp-config', 'dsh', 'read-only'], { env }).value;
    if (!Array.isArray(generated) || generated.length !== 1) throw new Error('penny mcp-config dsh did not emit one DSH patch entry');
    const patchEntry = generated[0]?.insert?.[0];
    if (patchEntry.name !== '@deepseek-ai/dsh-mcp-client' || patchEntry.config?.transport !== 'stdio') throw new Error('generated DSH patch did not select the supported stdio MCP bridge');
    if (patchEntry.config.command !== path.resolve(options.penny)) throw new Error('generated DSH patch did not use the current native executable');
    if (patchEntry.config.args?.join(' ') !== 'mcp read-only') throw new Error('generated DSH patch did not remain read-only');
    const refused = run(options.penny, ['mcp-config', 'dsh', 'memory'], { env });
    if (refused.code !== 7 || !/approval flow/i.test(refused.stderr)) throw new Error('DSH mutation profile was not refused with the policy exit code');

    const dshFixture = createDshFixture(root, liveProfile);
    const patchPath = path.join(root, 'penny-dsh.patch.json');
    fs.writeFileSync(patchPath, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
    const composed = run(node, [dshEntry, '--profile', 'web', '--patch', patchPath, '--dump-config'], {
      env: { ...env, DSH_HOME: dshFixture.home },
      cwd: dshFixture.profile,
      timeout: 60_000,
    });
    if (composed.code !== 0) throw new Error(`DSH supported --patch composition failed: ${composed.stderr || composed.stdout}`);
    if (!composed.stdout.includes('pennyos-mcp') || !composed.stdout.includes('@deepseek-ai/dsh-mcp-client')) {
      throw new Error(`DSH composed config omitted the Penny MCP entry: ${composed.stdout.slice(-4000)} ${composed.stderr.slice(-2000)}`);
    }
    receipt.installation = {
      mechanism: 'dsh --profile web --patch <generated-file>',
      composed: true,
      isolatedHome: true,
      installedPennyCommand: patchEntry.config.command,
      commandOutsideRepository: !path.resolve(patchEntry.config.command).startsWith(`${ROOT}${path.sep}`),
      developmentAdapterPathExposed: /penny-mcp-server|\.js/i.test(JSON.stringify(generated)),
      mutationProfileRefused: true,
    };

    const created = runJson(options.penny, ['sessions', 'new', '--json'], { env }).value;
    const sessionId = created.session?.id || created.sessionId || created.result?.session?.id;
    if (!sessionId) throw new Error('native frozen fixture did not create a session');
    runJson(options.penny, ['memory', 'add', 'Phase-8', 'violet', 'canary', '--session', sessionId, '--force', '--json'], { env });
    const nativeStatus = runJson(options.penny, ['status', '--json'], { env }).value;
    const nativeMemory = runJson(options.penny, ['memory', 'inspect', '--session', sessionId, '--json'], { env }).value;
    const nativeWeb = runJson(options.penny, ['web', 'status', '--json'], { env }).value;
    const nativeWrites = runJson(options.penny, ['writes', 'list', '--json'], { env }).value;
    const nativeApprovalRefusal = run(options.penny, ['memory', 'add', 'unapproved', '--session', sessionId, '--json'], { env });
    if (nativeApprovalRefusal.code !== 4) throw new Error('native approval fixture did not refuse an unconfirmed mutation');

    const memoryFile = env.PENNY_MEMORY_FILE;
    const sessionFile = env.PENNY_SESSION_FILE;
    const canonicalBefore = { memory: sha256(memoryFile), sessions: sha256(sessionFile) };
    const previous = {};
    for (const [key, value] of Object.entries(env)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    let bridge;
    try {
      const mcpModule = await import(`${pathToFileURL(mcpEntry).href}?phase8=${Date.now()}`);
      bridge = await exerciseDshBridge(mcpModule, { ...patchEntry.config, sessionId });
    } finally {
      for (const key of Object.keys(env)) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
    const canonicalAfter = { memory: sha256(memoryFile), sessions: sha256(sessionFile) };
    const dshStatus = bridge.status.structuredContent?.data;
    const dshMemory = bridge.memory.structuredContent?.data;
    const dshExport = bridge.exported.structuredContent?.data;
    const nativeTexts = stableMemoryTexts(nativeMemory.result);
    const dshTexts = stableMemoryTexts(dshMemory);
    const dshExportText = JSON.stringify(dshExport);
    const expectedTools = [
      'mcp__pennyos__penny_memory_export',
      'mcp__pennyos__penny_memory_inspect',
      'mcp__pennyos__penny_status',
    ];
    const statusParity = dshStatus?.name === nativeStatus.status?.name
      && dshStatus?.protocolVersion === nativeStatus.status?.protocolVersion;
    const memoryParity = nativeTexts.includes('Phase-8 violet canary')
      && dshTexts.includes('Phase-8 violet canary')
      && dshExportText.includes('Phase-8 violet canary');
    const readOnlyEffects = canonicalBefore.memory === canonicalAfter.memory
      && canonicalBefore.sessions === canonicalAfter.sessions;
    const toolNamesMatch = JSON.stringify(bridge.names) === JSON.stringify(expectedTools);
    if (!statusParity || !memoryParity || !readOnlyEffects || !toolNamesMatch || bridge.registeredAfterRemoval !== 0) {
      throw new Error('frozen native-versus-DSH parity or removal assertion failed');
    }
    receipt.frozenParity = {
      sessionId,
      inputCanary: 'Phase-8 violet canary',
      native: {
        status: true,
        explicitMemoryRead: true,
        webStatus: nativeWeb.ok === true,
        approvalRefusal: true,
        pendingWriteInspection: nativeWrites.ok === true,
      },
      dsh: {
        status: statusParity,
        explicitMemoryRead: memoryParity,
        registeredTools: bridge.names,
        web: 'not carried by bounded read-only MCP profile',
        approvals: 'not carried; mutation profiles are refused',
        conversationTranscript: 'not carried; DSH remains the conversation owner',
      },
      effects: {
        canonicalMemoryHashUnchanged: canonicalBefore.memory === canonicalAfter.memory,
        canonicalSessionHashUnchanged: canonicalBefore.sessions === canonicalAfter.sessions,
        modelLifecycleOperations: 0,
        instructionAuthority: bridge.status.structuredContent?.provenance?.instructionAuthority,
      },
      carried: ['runtime status', 'explicit memory read/export', 'Penny provenance labels', 'MCP cancellation and output limits'],
      lost: ['Penny transcript/UI/persona', 'Penny web flow', 'Penny approval UI', 'Penny session lifecycle', 'mutating profiles'],
    };
    receipt.removal = {
      bridgeRegistrationsAfterDispose: bridge.registeredAfterRemoval,
      liveDshProfileByteExact: JSON.stringify(liveBefore) === JSON.stringify(profileSnapshot(liveProfile)),
      pennyFixtureRuntimeStopped: false,
      fixtureRemoved: false,
    };
    const stopped = run(options.penny, ['runtime', 'stop', '--force'], { env, timeout: 30_000 });
    receipt.removal.pennyFixtureRuntimeStopped = stopped.code === 0;
    receipt.ok = receipt.installation.composed
      && receipt.installation.developmentAdapterPathExposed === false
      && receipt.frozenParity.effects.canonicalMemoryHashUnchanged
      && receipt.frozenParity.effects.canonicalSessionHashUnchanged
      && receipt.removal.liveDshProfileByteExact
      && receipt.removal.pennyFixtureRuntimeStopped;
  } finally {
    try { run(options.penny, ['runtime', 'stop', '--force'], { env, timeout: 30_000 }); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
    if (receipt.removal) receipt.removal.fixtureRemoved = !fs.existsSync(root);
    receipt.finishedAt = new Date().toISOString();
    receipt.ok = receipt.ok === true && receipt.removal?.fixtureRemoved === true;
    fs.mkdirSync(path.dirname(options.out), { recursive: true });
    fs.writeFileSync(options.out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  }
  if (!receipt.ok) throw new Error(`DSH integration proof failed; see ${options.out}`);
  process.stdout.write(`${JSON.stringify({ schema: receipt.schema, ok: true, out: options.out, fidelityTier: receipt.installed.fidelityTier })}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { createDshFixture, fixtureEnvironment, parseArgs, profileSnapshot, stableMemoryTexts };
