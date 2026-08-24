#!/usr/bin/env node
const path = require('node:path');
const fs = require('node:fs');

const {
  ensureRuntime,
  inspectRuntime,
  readRuntimeLog,
  runtimePaths,
  stopRuntime,
} = require('../lib/penny-runtime-host');
const { createPennyClientCredentialStore, DEFAULT_CLIENT_SCOPES } = require('../lib/penny-client-credentials');

function parseArgs(argv) {
  const args = { command: 'ensure', json: false, force: false };
  const values = [...argv];
  if (values[0] && !values[0].startsWith('-')) args.command = values.shift();
  for (let index = 0; index < values.length; index += 1) {
    const item = values[index];
    if (item === '--json') args.json = true;
    else if (item === '--force') args.force = true;
    else if (item.startsWith('--')) {
      const [rawKey, inline] = item.slice(2).split('=', 2);
      const key = rawKey.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      args[key] = inline === undefined ? values[++index] : inline;
    }
  }
  return args;
}
function publicError(error) {
  return { schema: 'penny.runtime.host-result.v1', ok: false, error: { code: String(error?.code || 'runtime_host_error'), message: String(error?.message || 'Penny runtime host failed.'), details: error?.details || {} } };
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runtimeRoot = path.resolve(args.runtimeRoot || path.join(__dirname, '..'));
  const serverPath = path.resolve(args.server || path.join(runtimeRoot, 'server.js'));
  const executablePath = path.resolve(args.executable || process.execPath);
  const packageJson = require(path.join(runtimeRoot, 'package.json'));
  const common = {
    stateDir: args.stateDir,
    runtimeRoot,
    serverPath,
    executablePath,
    port: Number(args.port || process.env.PENNY_TAURI_PORT || process.env.PORT || 4317),
    productVersion: String(args.productVersion || packageJson.version),
    timeoutMs: Number(args.timeoutMs || 30000),
    idleMs: Number(args.idleMs || process.env.PENNY_RUNTIME_IDLE_MS || 0),
  };
  let result;
  if (args.command === 'ensure') result = await ensureRuntime(common);
  else if (args.command === 'inspect' || args.command === 'status') {
    result = await inspectRuntime({ paths: runtimePaths(common.stateDir), ...common });
  } else if (args.command === 'stop') result = await stopRuntime({ ...common, force: args.force });
  else if (args.command === 'logs') result = { schema: 'penny.runtime.logs.v1', ok: true, text: readRuntimeLog(runtimePaths(common.stateDir).logPath) };
  else if (args.command === 'bootstrap-client') {
    const paths = runtimePaths(common.stateDir);
    const credentialFile = process.env.PENNY_CLIENT_CREDENTIALS_FILE || path.join(process.env.PENNY_CONFIG_DIR || paths.configDir, 'penny-client-credentials.json');
    const store = createPennyClientCredentialStore({ fs, path, filePath: credentialFile });
    const clientId = String(args.clientId || 'penny-native-cli');
    const existing = store.list().find((client) => client.id === clientId && !client.revokedAt);
    if (existing) store.revoke(clientId);
    const issued = store.issue({ clientId, label: 'Penny native CLI', scopes: DEFAULT_CLIENT_SCOPES });
    result = { schema: 'penny.runtime.client-bootstrap.v1', ok: true, ...issued, tokenDisclosure: 'one-time' };
  }
  else if (args.command === 'issue-client') {
    const paths = runtimePaths(common.stateDir);
    const credentialFile = process.env.PENNY_CLIENT_CREDENTIALS_FILE || path.join(process.env.PENNY_CONFIG_DIR || paths.configDir, 'penny-client-credentials.json');
    const store = createPennyClientCredentialStore({ fs, path, filePath: credentialFile });
    const clientId = String(args.clientId || '').trim();
    const scopes = String(args.scopes || '').split(',').map((scope) => scope.trim()).filter(Boolean);
    if (!clientId) throw Object.assign(new Error('issue-client requires --client-id.'), { code: 'invalid_client_id' });
    const issued = store.issue({ clientId, label: String(args.label || 'Penny explicit one-time action'), scopes });
    result = { schema: 'penny.runtime.client-issuance.v1', ok: true, ...issued, tokenDisclosure: 'one-time' };
  }
  else if (args.command === 'revoke-client') {
    const paths = runtimePaths(common.stateDir);
    const credentialFile = process.env.PENNY_CLIENT_CREDENTIALS_FILE || path.join(process.env.PENNY_CONFIG_DIR || paths.configDir, 'penny-client-credentials.json');
    const store = createPennyClientCredentialStore({ fs, path, filePath: credentialFile });
    const clientId = String(args.clientId || '').trim();
    if (!clientId) throw Object.assign(new Error('revoke-client requires --client-id.'), { code: 'invalid_client_id' });
    result = { schema: 'penny.runtime.client-revocation.v1', ok: true, client: store.revoke(clientId) };
  }
  else throw Object.assign(new Error(`Unknown runtime host command: ${args.command}`), { code: 'invalid_runtime_command' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main().catch((error) => {
  process.stdout.write(`${JSON.stringify(publicError(error))}\n`);
  process.exitCode = 1;
});
