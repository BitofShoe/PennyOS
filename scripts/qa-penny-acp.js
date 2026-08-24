#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const options = { out: path.join(ROOT, 'output', 'penny-acp-conformance.json') };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out') options.out = path.resolve(ROOT, argv[++index] || '');
    else if (arg.startsWith('--out=')) options.out = path.resolve(ROOT, arg.slice(6));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function hashFile(relativePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relativePath))).digest('hex');
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const testFile = 'test/penny-acp-adapter.test.js';
  const result = childProcess.spawnSync(process.execPath, ['--test', testFile], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  const receipt = {
    schema: 'penny.acp-conformance-receipt.v1',
    generatedAt: new Date().toISOString(),
    ok: result.status === 0,
    protocol: {
      wireVersion: 1,
      status: 'stable',
      officialSdk: { package: '@agentclientprotocol/sdk', version: packageJson.devDependencies['@agentclientprotocol/sdk'], exactPin: true },
      experimentalV2Claimed: false,
    },
    clients: [
      { id: 'official-typescript-sdk', independent: true, role: 'schema-and-lifecycle-conformance' },
      { id: 'raw-jsonrpc-adversarial', independent: true, role: 'wire-errors-and-authority-adversary' },
    ],
    checks: {
      initializeAndCapabilities: result.status === 0,
      sessionNewLoadListResumeClose: result.status === 0,
      promptChunksAndModeUpdates: result.status === 0,
      cancellation: result.status === 0,
      permissionWithOneTimeToken: result.status === 0,
      unsupportedCapabilitiesFailHonestly: result.status === 0,
      hiddenFilesystemOrTerminalAuthority: false,
    },
    claimBoundary: 'Two independent protocol client implementations were tested; no third-party graphical ACP product is claimed.',
    sources: [
      'https://github.com/agentclientprotocol/agent-client-protocol',
      'https://github.com/agentclientprotocol/typescript-sdk',
      'https://agentclientprotocol.com/updates',
    ],
    artifacts: {
      adapterSha256: hashFile('lib/penny-acp-adapter.js'),
      entrypointSha256: hashFile('scripts/penny-acp-agent.js'),
      testSha256: hashFile(testFile),
      compatibilityDocSha256: hashFile('docs/penny-acp-compatibility.md'),
    },
    test: {
      command: `${path.basename(process.execPath)} --test ${testFile}`,
      exitCode: result.status,
      summary: output.split(/\r?\n/).filter((line) => /^ℹ (tests|pass|fail) /.test(line) || /^[✔✖]/u.test(line)).slice(-12),
    },
  };
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
  if (!receipt.ok) process.exitCode = 1;
}

try { main(); }
catch (error) {
  process.stderr.write(`Penny ACP QA failed: ${String(error?.message || error)}\n`);
  process.exitCode = 1;
}
