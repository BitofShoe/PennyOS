'use strict';

// run_shell v1 — the approval-gated shell executor (shell-tool-spec.md,
// accepted 2026-08-27). Design law: approval is the product, not the wrapper.
// Nothing spawns unless the risk classifier passed AND the runtime approval
// gate returned an allow for this exact command or a session prefix.
//
// Deliberate deviation from execFileText (git/project tools): run_shell takes
// a REAL shell string (cmd.exe /d /s /c on Windows, bash -lc elsewhere) so
// pipes/&& work. That is exactly why it carries a hard denylist that survives
// session allowlisting, an env allowlist, cwd containment, output bounds, and
// a tree-kill timeout instead of a whitelist.

const { AsyncLocalStorage } = require('node:async_hooks');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 900;
const STDOUT_TAIL_BYTES = 24 * 1024;
const STDERR_TAIL_BYTES = 8 * 1024;
const OUTPUT_HARD_CAP_BYTES = 1024 * 1024;
const MAX_COMMAND_CHARS = 4096;

// Env vars a child may inherit when the runtime does not hold the value.
// The parent's runtime secrets (tokens, API keys, PENNY_* config) never cross
// into the child except through this explicit allowlist.
const BASE_ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'TERM',
  'TMPDIR',
  'SHELL',
  'EDITOR',
  'PAGER',
  // Ordinary Windows build tools (npm, cargo, python, msbuild) misbehave or
  // refuse to start without these. None of them carries a secret.
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'PROGRAMDATA',
  'COMMONPROGRAMFILES',
  'PUBLIC',
  'USERNAME',
  'COMPUTERNAME',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'PSMODULEPATH',
];

function normalizeCommandText(command = '') {
  return String(command || '')
    .toLowerCase()
    .replace(/["'^]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Family-tagged hard blocks. Substring checks over a normalized command with
// quote/pause obfuscation collapsed; FAIL CLOSED — an unknown shape that
// touches a protected location is denied, not "probably fine".
const HARD_BLOCK_RULES = [
  { family: 'disk-destruction', patterns: [/^format(\s|\.exe)/, /\bformat\s+[a-z]:/, /\bmkfs(\s|$)/, /\bdiskpart(\s|\.exe)/, /\bdd\s+if=/, /\bclean\s+all\b/] },
  { family: 'root-deletion', patterns: [/\brd\s+\/s(\s|\/q)[^&|;]*\s[a-z]:\\?(?:\s|$)/, /\brmdir\s+\/s[^&|;]*\s[a-z]:\\?(?:\s|$)/, /\bdel\s+\/s\s+\/q\s+[a-z]:\\?(?:\s|$)/, /\bdel\s+\/q\s+\/s\s+[a-z]:\\?(?:\s|$)/, /\brm\s+(-[a-z]*r[a-z]*f|-rf|-fr)\s+\/(?:\s|$)/, /\brm\s+(-[a-z]*f[a-z]*r|-rf|-fr)\s+\/(?:\s|$)/] },
  { family: 'registry-destruction', patterns: [/\breg\s+delete\s+hklm/, /\breg\s+delete\s+hku/, /\breg\s+delete\s+hkey_local_machine/, /\breg\s+delete\s+hkey_users/, /\breg\s+(add|import)\b/] },
  { family: 'shadow-copy-deletion', patterns: [/\bvssadmin\s+delete/, /\bwbadmin\s+delete/, /\bwmic\s+shadowcopy\s+delete/] },
  { family: 'secure-wipe', patterns: [/\bcipher\s+\/w/] },
  { family: 'boot-config', patterns: [/\bbcdedit\b/] },
  { family: 'firewall-disable', patterns: [/\bnetsh\s+advfirewall\s+set\b/] },
  { family: 'system-power', patterns: [/\bshutdown(\s|\.exe)/, /\blogoff(\s|$)/, /\binit\s+0\b/] },
  { family: 'remote-script-pipeline', patterns: [/curl\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|powershell|pwsh|cmd)/, /wget\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|powershell|pwsh|cmd)/, /\bir[i]?mr?\b[^|;&]*\|\s*iex/, /\binvoke-webrequest\b[^|;&]*\|\s*iex/, /\birm\b[^|;&]*\|\s*(&)?iex/, /\bcurl\b[^|;&]*\|\s*pwsh/, /\|\s*(iex|invoke-expression)\b/] },
  { family: 'acl-ownership-grab', patterns: [/\btakeown\b[^&|;]*\/f\s+"?(?:[a-z]:\\|\/)(?:\s|"|$)/, /\bicacls\b[^&|;]*\sgrant\b[^&|;]*(?:\(f\)|:f\b)[^&|;]*(?:[a-z]:\\|\/)(?:\s|$)/] },
];

// Destructive-but-approvable families. These are NOT hard blocks: under approvalMode
// 'dangerous' they reach the interactive approval gate (a user with Full Access may
// deliberately force-push or clean their own repo), and under 'always' they always ask.
// Only genuinely unrecoverable system destruction (see HARD_BLOCK_RULES) is unapprovable.

// Protected location families: a command that READS or WRITES these is denied
// outright (v1 has no "careful read" tier for secrets).
const PROTECTED_LOCATION_RULES = [
  { family: 'hermes-home', patterns: [/localappdata[\\/]+\.?hermes\b/, /appdata[\\/]+\.?hermes\b/, /[~][\\/]\.hermes\b/, /(^|[\\/~])\.hermes\b/] },
  { family: 'ssh-keys', patterns: [/[\\/]\.ssh[\\/]/, /[~][\\/]\.ssh\b/, /(^|[\\/ ])\.ssh\b/, /\bid_rsa\b/, /\bid_ed25519\b/] },
  { family: 'cloud-credentials', patterns: [/[~][\\/]\.aws\b/, /[\\/]\.aws[\\/]/, /(^|[\\/ ])\.aws\b/, /[\\/]\.config[\\/]gcloud/, /[~][\\/]\.azure\b/] },
  { family: 'browser-profiles', patterns: [/[\\/]user data[\\/]default/, /chrome[\\/]user data/, /firefox[\\/]profiles/, /edge[\\/]user data/] },
  { family: 'penny-runtime', patterns: [/[\\/]pennyos[\\/]penny-runtime/, /[~][\\/]\.pennyos\b/, /com\.bitofshoe\.pennyos/] },
  { family: 'credential-material', patterns: [/\.npmrc\b/, /\.pypirc\b/, /(^|[\\/ ])\.netrc\b/] },
];

function classifyCommand(command = '') {
  const text = normalizeCommandText(command);
  if (!text) return { risk: 'hard-block', family: 'empty-command', detail: 'empty command' };
  for (const rule of HARD_BLOCK_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(text)) return { risk: 'hard-block', family: rule.family, detail: String(pattern) };
    }
  }
  for (const rule of PROTECTED_LOCATION_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(text)) return { risk: 'hard-block', family: rule.family, detail: String(pattern) };
    }
  }
  return { risk: 'plain', family: '', detail: '' };
}

function buildChildEnv({ workspaceRoot, extra = {} } = {}) {
  const env = {};
  for (const key of BASE_ENV_ALLOWLIST) {
    const value = process.env[key];
    if (typeof value === 'string' && value.length) env[key] = value;
  }
  // Pin the workspace so relative-path accidents stay inside the sandbox even
  // if the shell ignores the spawn cwd for drive-relative paths.
  if (workspaceRoot) {
    env.PWD = String(workspaceRoot);
    env.OLDPWD = String(workspaceRoot);
  }
  for (const [key, value] of Object.entries(extra || {})) {
    if (typeof value === 'string' && value.length) env[key] = value;
  }
  return env;
}

function resolveWorkspaceCwd(workspaceRoot, rawCwd) {
  const root = path.resolve(workspaceRoot);
  const candidate = path.resolve(root, String(rawCwd || '.'));
  const relative = path.relative(root, candidate);
  if (relative === '') return candidate;
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error(`run_shell cwd escapes the workspace root: ${String(rawCwd || '')}`);
    error.code = 'cwd_escape';
    throw error;
  }
  return candidate;
}

function tailBuffer(chunks, maxBytes) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (total <= maxBytes) {
    return { text: Buffer.concat(chunks).toString('utf8'), truncated: total > maxBytes };
  }
  let tail = Buffer.alloc(0);
  for (let i = chunks.length - 1; i >= 0 && tail.length < maxBytes; i -= 1) {
    tail = Buffer.concat([chunks[i], tail]);
  }
  if (tail.length > maxBytes) tail = tail.subarray(tail.length - maxBytes);
  return { text: tail.toString('utf8'), truncated: true };
}

// The turn a command belongs to. Stop has to end the command too, not only the words.
const turnSignal = new AsyncLocalStorage();
const runningChildren = new Set();

// For when PennyOS closes: nobody is left to wait for these.
function killRunningCommands() {
  for (const child of runningChildren) killProcessTree(child, { now: true });
}

function killProcessTree(child, { now = false } = {}) {
  if (!child || child.killed || child.exitCode != null) return;
  if (process.platform === 'win32') {
    try {
      (now ? cp.spawnSync : cp.spawn)('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return;
    } catch { /* fall through to direct kill */ }
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch { /* fall through to direct kill */ }
  }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}

function createShellToolsApi({
  requestApproval = null,
  workspaceRoot = process.cwd(),
  platform = process.platform,
  spawnImpl = cp.spawn,
  envBuilder = buildChildEnv,
  existsImpl = (target) => fs.existsSync(target),
  getAuthority = null,
  aroundCommand = (_cwd, run) => run(),
} = {}) {
  if (typeof requestApproval !== 'function') {
    throw new TypeError('createShellToolsApi requires requestApproval (approval gate is mandatory; no silent path)');
  }
  const { createSessionAuthority } = require('./penny-session-authority');

  const root = path.resolve(workspaceRoot);

  // Build the authority engine from the current session authority (a plain
  // object supplied by getAuthority). This gives us authorizeShell() and
  // requiresApproval() so run_shell honors read-only denial and the live
  // approvalMode instead of only the external requestApproval gate.
  function currentShellAuthority() {
    if (typeof getAuthority !== 'function') return null;
    try {
      const raw = getAuthority();
      if (!raw || typeof raw !== 'object') return null;
      return createSessionAuthority({
        cwd: raw.cwd,
        accessMode: raw.accessMode,
        approvalMode: raw.approvalMode,
        workspaces: raw.workspaces,
        source: raw.source || 'shell-tool',
      });
    } catch {
      return null;
    }
  }

  // Shell cwd resolution: under Full Access, the session cwd is the containment
  // root (Penny may run commands anywhere the user authorized); otherwise the
  // packaged workspace root stays the containment root.
  function shellContainmentRoot() {
    if (typeof getAuthority === 'function') {
      try {
        const auth = getAuthority();
        if (auth && typeof auth.cwd === 'string' && auth.cwd && auth.accessMode === 'full') {
          return auth.cwd;
        }
      } catch { /* fall through to workspace root */ }
    }
    return root;
  }

  function hasFullAccess() {
    try { return getAuthority?.()?.accessMode === 'full'; } catch { return false; }
  }

  function validateArgs(args = {}) {
    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command) {
      const error = new Error('run_shell requires a non-empty command string.');
      error.code = 'invalid_args';
      throw error;
    }
    if (command.length > MAX_COMMAND_CHARS) {
      const error = new Error(`run_shell command exceeds ${MAX_COMMAND_CHARS} characters.`);
      error.code = 'invalid_args';
      throw error;
    }
    const timeoutRaw = args.timeout_s == null ? DEFAULT_TIMEOUT_S : Number(args.timeout_s);
    if (!Number.isFinite(timeoutRaw) || timeoutRaw <= 0) {
      const error = new Error('run_shell timeout_s must be a positive number of seconds.');
      error.code = 'invalid_args';
      throw error;
    }
    const timeoutMs = Math.min(Math.max(timeoutRaw, 1), MAX_TIMEOUT_S) * 1000;
    // Full Access may run anywhere the user names; other modes stay inside the root.
    const cwd = hasFullAccess() && args.cwd && path.isAbsolute(String(args.cwd))
      ? path.resolve(String(args.cwd))
      : resolveWorkspaceCwd(shellContainmentRoot(), args.cwd);
    if (!existsImpl(cwd)) {
      const error = new Error(`run_shell cwd does not exist: ${cwd}`);
      error.code = 'invalid_cwd';
      throw error;
    }
    return { command, cwd, timeoutMs };
  }

  function spawnShell(command, cwd, timeoutMs) {
    const isWindows = platform === 'win32';
    const spawnArgs = isWindows
      // windowsVerbatimArguments: cmd.exe consumes the command string with its
      // OWN quoting rules. Node's default argv quoting rewrites inner double
      // quotes (MSVCRT escaping), so `node -e "console.log(1)"` ran as a
      // DIFFERENT command than the one approved, with empty output and exit 0
      // (live-caught 2026-08-27 in the tool-card slice). Verbatim passes the
      // approved text to cmd.exe exactly as the user saw it in the card.
      ? ['cmd.exe', ['/d', '/s', '/c', `"${command}"`], { cwd, env: envBuilder({ workspaceRoot: root }), windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] }]
      : ['bash', ['-lc', command], { cwd, env: envBuilder({ workspaceRoot: root }), stdio: ['ignore', 'pipe', 'pipe'] }];
    const signal = turnSignal.getStore();
    if (signal?.aborted) return Promise.resolve({ exitCode: null, stdout: '', stderr: '', truncated: false, timedOut: false, killedByTimeout: false, stopped: true, spawnError: '' });
    const child = spawnImpl(...spawnArgs);
    runningChildren.add(child);
    return new Promise((resolve) => {
      let stopped = false;
      const stop = () => { stopped = true; killProcessTree(child); };
      signal?.addEventListener('abort', stop, { once: true });
      const stdoutChunks = [];
      const stderrChunks = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let killedByTimeout = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killedByTimeout = true;
        killProcessTree(child);
      }, timeoutMs);
      child.stdout?.on('data', (chunk) => {
        if (stdoutBytes >= OUTPUT_HARD_CAP_BYTES) return;
        const remaining = OUTPUT_HARD_CAP_BYTES - stdoutBytes;
        stdoutBytes += chunk.length;
        stdoutChunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
      });
      child.stderr?.on('data', (chunk) => {
        if (stderrBytes >= OUTPUT_HARD_CAP_BYTES) return;
        const remaining = OUTPUT_HARD_CAP_BYTES - stderrBytes;
        stderrBytes += chunk.length;
        stderrChunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
      });
      const settle = (exitCode, spawnError) => {
        clearTimeout(timer);
        runningChildren.delete(child);
        signal?.removeEventListener('abort', stop);
        const stdout = tailBuffer(stdoutChunks, STDOUT_TAIL_BYTES);
        const stderr = tailBuffer(stderrChunks, STDERR_TAIL_BYTES);
        resolve({
          exitCode: spawnError ? null : exitCode,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.truncated || stderr.truncated,
          timedOut,
          killedByTimeout,
          stopped,
          spawnError: spawnError ? String(spawnError.message || spawnError) : '',
        });
      };
      child.on('error', (error) => settle(null, error));
      child.on('close', (code) => settle(code, null));
    });
  }

  /**
   * The one sanctioned entry point for run_shell. Order is law:
   * validate → classify (hard-block can never be approved) → session/ask
   * approval → spawn. Deny/cancel never creates a child process.
   */
  async function runShellTool(args = {}) {
    const startedAt = Date.now();
    const { command, cwd, timeoutMs } = validateArgs(args);
    const verdict = classifyCommand(command);
    if (verdict.risk === 'hard-block') {
      return {
        ok: false,
        blocked: true,
        blockFamily: verdict.family,
        exitCode: null,
        stdout: '',
        stderr: `command refused by the shell safety classifier (${verdict.family}); hard blocks cannot be approved or allowlisted.`,
        durationMs: Date.now() - startedAt,
        truncated: false,
        approval: { outcome: 'hard-block', family: verdict.family },
      };
    }
    // Read-only denial and cwd resolution come from the live session authority,
    // before any approval prompt or spawn (Phase 2: read-only must deny shell
    // execution before approval or spawn).
    const authority = currentShellAuthority();
    if (authority) {
      const shellAuth = authority.authorizeShell({ command, cwd: args.cwd });
      if (!shellAuth.allowed) {
        return {
          ok: false,
          denied: true,
          exitCode: null,
          stdout: '',
          stderr: shellAuth.reason || 'Shell execution denied by the session access mode.',
          durationMs: Date.now() - startedAt,
          truncated: false,
          approval: { outcome: 'access-denied', code: shellAuth.code, family: verdict.family },
        };
      }
    }
    // Whether this command needs an interactive approval prompt is governed by the
    // session approvalMode (off / always / dangerous) via the authority engine.
    // Dangerous mode asks only for destructive/credential/privilege/publish/push/force
    // commands; off mode runs ordinary allowed commands without asking; always asks
    // for every command.
    const needsApproval = authority ? authority.requiresApproval({
      kind: verdict.family || '',
      command,
      targetPath: cwd,
    }) : true;
    let decision = { outcome: 'session-granted' };
    if (needsApproval) {
      decision = await requestApproval({ command, cwd, risk: verdict.risk, reason: verdict.detail }) || { outcome: 'cancelled' };
    } else {
      decision = { outcome: 'session-granted' };
    }
    const outcome = decision?.outcome || 'cancelled';
    if (outcome !== 'once' && outcome !== 'session' && outcome !== 'session-granted') {
      return {
        ok: false,
        denied: true,
        exitCode: null,
        stdout: '',
        stderr: outcome === 'deny'
          ? 'The user denied this command. Do not retry it; ask before choosing a different approach.'
          : `Shell approval ${outcome}${decision?.reason ? ` (${decision.reason})` : ''}. No process was started and there is no automatic retry.`,
        durationMs: Date.now() - startedAt,
        truncated: false,
        approval: { outcome, ...(decision?.prefix ? { prefix: decision.prefix } : {}) },
      };
    }
    const run = await aroundCommand(cwd, () => spawnShell(command, cwd, timeoutMs));
    return {
      ok: run.exitCode === 0 && !run.timedOut && !run.stopped,
      exitCode: run.exitCode,
      stdout: run.stdout,
      stderr: run.timedOut
        ? `${run.stderr ? `${run.stderr}\n` : ''}[timed out after ${timeoutMs}ms — process tree killed]`
        : run.stopped ? `${run.stderr ? `${run.stderr}\n` : ''}[stopped by the user]` : run.stderr,
      durationMs: Date.now() - startedAt,
      truncated: run.truncated,
      ...(run.timedOut ? { timedOut: true } : {}),
      ...(run.spawnError ? { spawnError: run.spawnError } : {}),
      approval: { outcome, ...(decision?.prefix ? { prefix: decision.prefix } : {}) },
    };
  }

  return {
    runShellTool,
    validateArgs,
    classifyCommand,
    spawnShell,
    workspaceRoot: root,
    limits: { DEFAULT_TIMEOUT_S, MAX_TIMEOUT_S, STDOUT_TAIL_BYTES, STDERR_TAIL_BYTES },
  };
}

module.exports = {
  createShellToolsApi,
  classifyCommand,
  buildChildEnv,
  resolveWorkspaceCwd,
  tailBuffer,
  killProcessTree,
  killRunningCommands,
  turnSignal,
  normalizeCommandText,
  BASE_ENV_ALLOWLIST,
  DEFAULT_TIMEOUT_S,
  MAX_TIMEOUT_S,
  STDOUT_TAIL_BYTES,
  STDERR_TAIL_BYTES,
};
