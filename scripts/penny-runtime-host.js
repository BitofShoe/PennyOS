#!/usr/bin/env node
const path = require('node:path');

const {
  ensureRuntime,
  inspectRuntime,
  readRuntimeLog,
  runtimePaths,
  stopRuntime,
} = require('../lib/penny-runtime-host');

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
  else throw Object.assign(new Error(`Unknown runtime host command: ${args.command}`), { code: 'invalid_runtime_command' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main().catch((error) => {
  process.stdout.write(`${JSON.stringify(publicError(error))}\n`);
  process.exitCode = 1;
});
