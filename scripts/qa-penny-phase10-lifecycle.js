#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv = process.argv.slice(2)) {
  const result = { out: path.join(ROOT, 'output', 'phase10-lifecycle-receipt.json') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') result.out = path.resolve(argv[++i] || result.out);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return result;
}

function runGroup(group) {
  const started = Date.now();
  const args = ['--test', ...group.files];
  const run = childProcess.spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PENNY_SKIP_LMSTUDIO_PREP: '1', PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY: '1' },
  });
  const output = `${run.stdout || ''}\n${run.stderr || ''}`;
  const passMatch = output.match(/(?:^|\n)(?:#|ℹ) pass (\d+)/);
  const failMatch = output.match(/(?:^|\n)(?:#|ℹ) fail (\d+)/);
  return {
    id: group.id,
    claims: group.claims,
    command: `node --test ${group.files.join(' ')}`,
    durationMs: Date.now() - started,
    exitCode: run.status,
    passingTests: Number(passMatch?.[1] || 0),
    failingTests: Number(failMatch?.[1] || (run.status === 0 ? 0 : 1)),
    pass: run.status === 0,
    outputTail: output.trim().split(/\r?\n/).slice(-16),
  };
}

function main() {
  const args = parseArgs();
  const groups = [
    {
      id: 'shared-runtime-crash-collision-recovery',
      files: ['test/penny-runtime-host.test.js', 'test/penny-client-credentials.test.js'],
      claims: ['concurrent launch serialization', 'unrelated port owner refusal', 'forced crash and stale-manifest recovery', 'exact-identity shutdown', 'version conflict refusal', 'idle host policy', 'hash-only scoped credentials'],
    },
    {
      id: 'restart-logoff-equivalent-data-continuity',
      files: ['test/penny-session-store.test.js', 'test/penny-data-lifecycle.test.js'],
      claims: ['restart persistence', 'journal corruption recovery', 'revision/idempotency safety', 'long-history retention', 'transcript purge boundaries', 'raw attachment non-retention'],
    },
    {
      id: 'offline-provider-down-and-network-policy',
      files: ['test/penny-provider-errors.test.js', 'test/penny-provider-model-probe.test.js', 'test/penny-cloud-provider-config.test.js', 'test/penny-api-security.test.js', 'test/penny-openai-facade-product.test.js'],
      claims: ['provider-down public error', 'malformed provider response redaction', 'loopback bind default', 'Host and Origin enforcement', 'LAN token policy', 'private cloud disclosure', 'facade loopback-only policy'],
    },
    {
      id: 'installer-repair-uninstall-contracts',
      files: ['test/penny-installer.test.js', 'test/penny-tauri-wrapper.test.js', 'test/penny-integration-routes.test.js'],
      claims: ['install/upgrade hook contract', 'exact runtime shutdown on uninstall', 'data retention', 'bundled sidecars', 'current-user PATH dry-run', 'single-use PATH repair/disable confirmation'],
    },
  ];
  const results = groups.map(runGroup);
  const receipt = {
    schema: 'penny.phase10-lifecycle.v1',
    generatedAt: new Date().toISOString(),
    platform: { platform: process.platform, release: os.release(), arch: process.arch, node: process.version },
    disposableStateOnly: true,
    externalModelLifecycleCalls: 0,
    groups: results,
    safeSubstitutions: [
      { requirement: 'sleep/resume', proof: 'runtime process restart plus manifest/session persistence and stale-state recovery', tier: 'machine-substitute', actualOsSleepPerformed: false },
      { requirement: 'logoff', proof: 'independent client process restart plus app-data persistence', tier: 'machine-substitute', actualUserLogoffPerformed: false },
      { requirement: 'firewall prompts', proof: 'loopback bind, Host/Origin rejection, and LAN opt-in/token policy', tier: 'policy-proof', firewallPromptTriggered: false },
    ],
    externalInstalledGates: ['actual Windows sleep/resume observation', 'actual user logoff/logon observation', 'normal-user firewall prompt observation', 'signed installer verification'],
    verdict: results.every((result) => result.pass) ? 'pass-with-labeled-os-substitutions' : 'fail',
  };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify({ schema: receipt.schema, out: args.out, verdict: receipt.verdict, passingTests: results.reduce((sum, result) => sum + result.passingTests, 0) })}\n`);
  if (results.some((result) => !result.pass)) process.exitCode = 1;
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
}

module.exports = { parseArgs, runGroup };
