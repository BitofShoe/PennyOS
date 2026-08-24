#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const path = require('node:path');

const { PennyAcpAdapter, createStdioPeer } = require('../lib/penny-acp-adapter');

const runtimeRoot = path.resolve(__dirname, '..');
const hostScript = path.join(__dirname, 'penny-runtime-host.js');
const endpoint = process.env.PENNY_ACP_ENDPOINT;
const token = process.env.PENNY_ACP_CLIENT_TOKEN;
const clientId = process.env.PENNY_ACP_CLIENT_ID;
const managedCredential = process.env.PENNY_ACP_MANAGED_CREDENTIAL === '1';
const version = require(path.join(runtimeRoot, 'package.json')).version;
let approvalSequence = 0;
let baseCredentialRevoked = false;

function host(action, args = []) {
  const result = childProcess.spawnSync(process.execPath, [hostScript, action, '--json', ...args], {
    cwd: runtimeRoot,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const line = String(result.stdout || '').split(/\r?\n/).filter((item) => item.trim()).at(-1);
  let payload;
  try { payload = JSON.parse(line || 'null'); } catch { payload = null; }
  if (result.error || result.status !== 0 || payload?.ok === false) {
    throw new Error(payload?.error?.message || result.error?.message || `Penny runtime host ${action} failed.`);
  }
  return payload;
}

async function withApprovalToken(callback) {
  const id = `penny-acp-action-${process.pid}-${++approvalSequence}`;
  const issued = host('issue-client', ['--client-id', id, '--label', 'Penny ACP one-time workspace approval', '--scopes', 'workspace-approve']);
  try {
    return await callback(issued.token);
  } finally {
    try { host('revoke-client', ['--client-id', id]); } catch {}
  }
}

function revokeBaseCredential() {
  if (!managedCredential || baseCredentialRevoked || !clientId) return;
  baseCredentialRevoked = true;
  try { host('revoke-client', ['--client-id', clientId]); } catch {}
}

async function main() {
  if (!endpoint || !token || !clientId) throw new Error('penny acp must be launched by the native Penny CLI.');
  const adapter = new PennyAcpAdapter({
    endpoint,
    token,
    cwd: process.env.PENNY_ACP_CWD || process.cwd(),
    productVersion: version,
    withApprovalToken,
  });
  const peer = createStdioPeer(adapter);
  try { await peer.closed; }
  finally { revokeBaseCredential(); }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    revokeBaseCredential();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  });
}

main().catch((error) => {
  process.stderr.write(`Penny ACP: ${String(error?.message || error)}\n`);
  process.exitCode = 1;
});
