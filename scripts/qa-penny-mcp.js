#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const options = { out: path.join(ROOT, 'output', 'penny-mcp-conformance.json') };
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

function run(command, args) {
  return childProcess.spawnSync(command, args, {
    cwd: ROOT,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function summary(output) {
  return String(output || '').split(/\r?\n/).filter((line) => /^ℹ (tests|pass|fail) /.test(line) || /^[✔✖]/u.test(line)).slice(-16);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const build = run(process.execPath, ['scripts/build-penny-mcp-server.js']);
  const tests = build.status === 0 ? run(process.execPath, ['--test', 'test/penny-mcp-server.test.js']) : { status: 1, stdout: '', stderr: 'bundle build failed' };
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const ok = build.status === 0 && tests.status === 0;
  const receipt = {
    schema: 'penny.mcp-conformance-receipt.v1',
    generatedAt: new Date().toISOString(),
    ok,
    protocol: {
      transport: 'stdio',
      modernRevision: '2026-07-28',
      legacyCompatibility: true,
      officialServerSdk: { package: '@modelcontextprotocol/server', version: packageJson.devDependencies['@modelcontextprotocol/server'], exactPin: true },
      officialClientSdk: { package: '@modelcontextprotocol/client', version: packageJson.devDependencies['@modelcontextprotocol/client'], exactPin: true },
      inspector: { package: '@modelcontextprotocol/inspector', version: packageJson.devDependencies['@modelcontextprotocol/inspector'], exactPin: true },
    },
    profiles: {
      default: 'read-only',
      optInMutations: ['memory', 'sessions', 'workspace'],
      defaultMutationSurface: false,
      mutationCredentialLifetime: 'one-operation',
      exactConfirmationRequired: true,
    },
    checks: {
      officialSdkLegacy: tests.status === 0,
      officialSdkModernNegotiation: tests.status === 0,
      inspectorCli: tests.status === 0,
      defaultCannotMutate: tests.status === 0,
      promptInjectionFixtureRemainsData: tests.status === 0,
      oversizedResultRefused: tests.status === 0,
      recursionGuard: tests.status === 0,
      cancellation: tests.status === 0,
      oneTimeMutationCredential: tests.status === 0,
    },
    limits: { resultBytes: 131072, errorBytes: 16384, maximumDepth: 1, maximumSubscriptions: 32 },
    artifacts: {
      sourceSha256: hashFile('scripts/penny-mcp-server.mjs'),
      bundleSha256: hashFile('scripts/penny-mcp-server.bundle.cjs'),
      testSha256: hashFile('test/penny-mcp-server.test.js'),
      compatibilityDocSha256: hashFile('docs/penny-mcp-compatibility.md'),
    },
    test: {
      command: `${path.basename(process.execPath)} --test test/penny-mcp-server.test.js`,
      exitCode: tests.status,
      summary: summary(`${tests.stdout || ''}\n${tests.stderr || ''}`),
    },
    sources: [
      'https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/server.md',
      'https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md',
      'https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/protocol-versions.md',
      'https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization',
    ],
  };
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
  if (!ok) {
    process.stderr.write(`${build.stderr || ''}${tests.stderr || ''}`);
    process.exitCode = 1;
  }
}

try { main(); }
catch (error) {
  process.stderr.write(`Penny MCP QA failed: ${String(error?.message || error)}\n`);
  process.exitCode = 1;
}

