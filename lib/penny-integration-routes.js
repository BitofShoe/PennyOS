const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const execFile = promisify(childProcess.execFile);
const PLAN_TTL_MS = 60_000;

function publicCliVersion(stdout = '') {
  const match = String(stdout || '').trim().match(/(?:PennyOS|penny)\s+v?([^\s]+)/i);
  return match?.[1] || String(stdout || '').trim().split(/\s+/).at(-1) || 'unknown';
}

function defaultCliRunner(executable, args) {
  return execFile(executable, args, {
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 1024 * 1024,
    env: process.env,
  });
}

function resolveInstalledCli(env = process.env, fileSystem = fs, pathApi = path) {
  const configured = String(env.PENNY_INSTALLED_CLI_PATH || '').trim();
  if (!configured) return { available: false, reason: 'not-packaged' };
  const executable = pathApi.resolve(configured);
  const expectedName = process.platform === 'win32' ? 'penny.exe' : 'penny';
  if (pathApi.basename(executable).toLowerCase() !== expectedName) {
    return { available: false, reason: 'invalid-bundled-cli-name' };
  }
  try {
    if (!fileSystem.statSync(executable).isFile()) return { available: false, reason: 'bundled-cli-missing' };
  } catch {
    return { available: false, reason: 'bundled-cli-missing' };
  }
  return { available: true, executable };
}

function sanitizePathStatus(value = {}) {
  if (value?.schema !== 'penny.cli-path.v1' || value?.ok !== true || value?.action !== 'status') {
    throw new Error('Bundled CLI returned an invalid PATH status result.');
  }
  return {
    registered: value.registered === true,
    scope: value.scope === 'current-user' ? 'current-user' : 'unknown',
  };
}

function createPennyIntegrationRoutes({
  env = process.env,
  fileSystem = fs,
  pathApi = path,
  runCli = defaultCliRunner,
  sendJson,
  safeReadBody,
  sessionStore,
  credentialStore,
  productVersion = '2.0.0',
  protocolVersion = '1',
  now = () => Date.now(),
  randomBytes = crypto.randomBytes,
  endpoint = () => 'http://127.0.0.1:4317',
} = {}) {
  if (typeof sendJson !== 'function' || typeof safeReadBody !== 'function') {
    throw new TypeError('createPennyIntegrationRoutes requires sendJson and safeReadBody');
  }
  const plans = new Map();

  function send(req, res, statusCode, payload) {
    sendJson(res, statusCode, payload, { protocolContext: req?.pennyProtocolContext });
  }

  function createPlan(action, expectedRegistered) {
    const token = randomBytes(24).toString('base64url');
    const createdAt = now();
    const plan = {
      action,
      expectedRegistered,
      token,
      createdAt,
      expiresAt: createdAt + PLAN_TTL_MS,
    };
    plans.set(token, plan);
    return {
      action,
      confirmationToken: token,
      expiresAt: new Date(plan.expiresAt).toISOString(),
      diff: {
        scope: 'current-user',
        operation: action === 'enable' ? 'add-bundled-cli-directory' : 'remove-bundled-cli-directory',
        preservesUnrelatedEntries: true,
        preservesMemoryAndAppData: true,
      },
    };
  }

  async function inspectCli() {
    const installed = resolveInstalledCli(env, fileSystem, pathApi);
    if (!installed.available) return { installed };
    const [statusResult, versionResult] = await Promise.all([
      runCli(installed.executable, ['path', 'status', '--json']),
      runCli(installed.executable, ['--version']),
    ]);
    const pathStatus = sanitizePathStatus(JSON.parse(String(statusResult?.stdout || '').trim()));
    return {
      installed: { available: true },
      executable: installed.executable,
      pathStatus,
      cliVersion: publicCliVersion(versionResult?.stdout),
    };
  }

  function publicPosture() {
    const sessions = typeof sessionStore?.listSessions === 'function'
      ? sessionStore.listSessions({ includeArchived: true, limit: 100 })
      : [];
    const clients = typeof credentialStore?.list === 'function' ? credentialStore.list() : [];
    const activeClients = clients.filter((client) => !client.revokedAt);
    const idleMs = Math.max(0, Number(env.PENNY_RUNTIME_IDLE_MS || 300_000) || 300_000);
    const lanEnabled = /^(1|true|yes|on)$/i.test(String(env.PENNY_LAN_SHARE || ''));
    return {
      runtime: {
        endpoint: String(endpoint()).replace(/\/$/, ''),
        bind: lanEnabled ? 'lan-enabled' : 'loopback-only',
        idlePolicy: idleMs === 0 ? 'manual-stop' : `${Math.round(idleMs / 1000)}s-after-last-client`,
      },
      activity: {
        visibleSessions: sessions.filter((session) => !session.deletedAt && !session.archivedAt).length,
        archivedSessions: sessions.filter((session) => session.archivedAt && !session.deletedAt).length,
        activeClients: activeClients.length,
      },
    };
  }

  async function statusPayload() {
    const cli = await inspectCli();
    const posture = publicPosture();
    const response = {
      schema: 'penny.integrations.v1',
      ok: true,
      productVersion,
      protocolVersion,
      ...posture,
      cli: {
        available: cli.installed.available,
        version: cli.cliVersion || 'unavailable',
        onPath: cli.pathStatus?.registered === true,
        pathScope: cli.pathStatus?.scope || 'current-user',
        reason: cli.installed.reason || '',
      },
      adapters: [
        { id: 'native-cli', enabled: cli.installed.available, fidelity: 'first-party' },
        { id: 'acp', enabled: cli.installed.available, fidelity: 'stable-v1' },
        { id: 'mcp', enabled: cli.installed.available, fidelity: 'bounded-read-only-default' },
        { id: 'openai-facade', enabled: /^(1|true|yes|on)$/i.test(String(env.PENNY_OPENAI_FACADE || '')), fidelity: 'opt-in-subset' },
      ],
      setup: {
        commands: ['penny --version', 'penny status', 'penny acp', 'penny mcp', 'penny mcp-config cursor'],
        secretsIncluded: false,
      },
      retention: {
        pathDisablePreservesMemory: true,
        uninstallPreservesMemoryByDefault: true,
        purgeRequiresSeparateExplicitAction: true,
      },
      pathPlan: null,
    };
    if (cli.installed.available) {
      response.pathPlan = createPlan(cli.pathStatus.registered ? 'disable' : 'enable', cli.pathStatus.registered);
    }
    return response;
  }

  async function applyPathPlan(payload = {}) {
    const token = String(payload.confirmationToken || '').trim();
    const requestedAction = String(payload.action || '').trim();
    const plan = plans.get(token);
    plans.delete(token);
    if (!plan || plan.action !== requestedAction || plan.expiresAt < now()) {
      const error = new Error('PATH change confirmation is missing, expired, or does not match the dry-run. Refresh integrations and review the new diff.');
      error.statusCode = 409;
      error.code = 'path_confirmation_invalid';
      throw error;
    }
    const cli = await inspectCli();
    if (!cli.installed.available || cli.pathStatus.registered !== plan.expectedRegistered) {
      const error = new Error('PATH state changed after the dry-run. Refresh integrations before trying again.');
      error.statusCode = 409;
      error.code = 'path_state_changed';
      throw error;
    }
    const result = await runCli(cli.executable, ['path', plan.action, '--json']);
    const parsed = JSON.parse(String(result?.stdout || '').trim());
    if (parsed?.schema !== 'penny.cli-path.v1' || parsed?.ok !== true || parsed?.action !== plan.action) {
      throw new Error('Bundled CLI returned an invalid PATH change result.');
    }
    return {
      schema: 'penny.integration-path-change.v1',
      ok: true,
      action: plan.action,
      registered: parsed.registered === true,
      changed: parsed.changed === true,
      scope: parsed.scope === 'current-user' ? 'current-user' : 'unknown',
      memoryAndAppDataPreserved: true,
    };
  }

  async function handleIntegrationRoutes({ req, res, url }) {
    if (url.pathname === '/api/penny/integrations' && req.method === 'GET') {
      try {
        send(req, res, 200, await statusPayload());
      } catch (error) {
        send(req, res, 503, { ok: false, code: 'integration_status_failed', error: String(error?.message || error) });
      }
      return true;
    }
    if (url.pathname === '/api/penny/integrations/path' && req.method === 'POST') {
      try {
        const body = JSON.parse((await safeReadBody(req)) || '{}');
        send(req, res, 200, await applyPathPlan(body));
      } catch (error) {
        send(req, res, Number(error?.statusCode || 500), {
          ok: false,
          code: error?.code || 'integration_path_change_failed',
          error: String(error?.message || error),
        });
      }
      return true;
    }
    if (url.pathname.startsWith('/api/penny/integrations')) {
      send(req, res, 405, { ok: false, error: 'Unsupported integrations route.' });
      return true;
    }
    return false;
  }

  return { handleIntegrationRoutes, statusPayload };
}

module.exports = {
  PLAN_TTL_MS,
  createPennyIntegrationRoutes,
  publicCliVersion,
  resolveInstalledCli,
  sanitizePathStatus,
};
