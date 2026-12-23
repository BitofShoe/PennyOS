const path = require('node:path');

const ACCESS_MODES = Object.freeze(['full', 'workspace', 'read-only']);
const APPROVAL_MODES = Object.freeze(['dangerous', 'always', 'off']);
const DEFAULT_ACCESS_MODE = 'full';
const DEFAULT_APPROVAL_MODE = 'dangerous';

function isAccessMode(value) {
  return ACCESS_MODES.includes(value);
}

function isApprovalMode(value) {
  return APPROVAL_MODES.includes(value);
}

function normalizeAccessMode(value, fallback = DEFAULT_ACCESS_MODE) {
  return isAccessMode(value) ? value : fallback;
}

function normalizeApprovalMode(value, fallback = DEFAULT_APPROVAL_MODE) {
  return isApprovalMode(value) ? value : fallback;
}

function normalizeCwd(value, { pathModule = path } = {}) {
  const raw = String(value || '').replace(/\0/g, '').trim();
  if (!raw) return '';
  const candidate = pathModule.resolve(raw);
  if (!pathModule.isAbsolute(candidate)) return '';
  return candidate;
}

function normalizeWorkspaces(values, { pathModule = path } = {}) {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const raw = String(value || '').replace(/\0/g, '').trim();
    if (!raw) continue;
    const resolved = pathModule.resolve(raw);
    if (!pathModule.isAbsolute(resolved)) continue;
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

function createSessionAuthority({
  cwd = '',
  accessMode = DEFAULT_ACCESS_MODE,
  approvalMode = DEFAULT_APPROVAL_MODE,
  workspaces = [],
  source = '',
  pathModule = path,
} = {}) {
  const state = {
    cwd: normalizeCwd(cwd, { pathModule }),
    accessMode: normalizeAccessMode(accessMode),
    approvalMode: normalizeApprovalMode(approvalMode),
    workspaces: normalizeWorkspaces(workspaces, { pathModule }),
    source: String(source || '').slice(0, 40),
  };

  function getCwd() {
    return state.cwd;
  }

  function getAccessMode() {
    return state.accessMode;
  }

  function getApprovalMode() {
    return state.approvalMode;
  }

  function getWorkspaces() {
    return [...state.workspaces];
  }

  function getSource() {
    return state.source;
  }

  function setCwd(nextCwd) {
    const normalized = normalizeCwd(nextCwd, { pathModule });
    if (!normalized) {
      throw Object.assign(new Error('Session cwd must be an absolute path.'), {
        code: 'invalid_session_cwd',
        statusCode: 400,
      });
    }
    state.cwd = normalized;
    return normalized;
  }

  function setAccessMode(nextMode) {
    if (!isAccessMode(nextMode)) {
      throw Object.assign(new Error(`Unknown access mode: ${String(nextMode || '')}`), {
        code: 'invalid_access_mode',
        statusCode: 400,
      });
    }
    state.accessMode = nextMode;
    return nextMode;
  }

  function setApprovalMode(nextMode) {
    if (!isApprovalMode(nextMode)) {
      throw Object.assign(new Error(`Unknown approval mode: ${String(nextMode || '')}`), {
        code: 'invalid_approval_mode',
        statusCode: 400,
      });
    }
    state.approvalMode = nextMode;
    return nextMode;
  }

  function addWorkspace(dir) {
    const normalized = normalizeCwd(dir, { pathModule });
    if (!normalized) {
      throw Object.assign(new Error('Workspace root must be an absolute path.'), {
        code: 'invalid_workspace_path',
        statusCode: 400,
      });
    }
    if (!state.workspaces.includes(normalized)) state.workspaces.push(normalized);
    return [...state.workspaces];
  }

  function isInsideWorkspace(candidate, { fsModule = require('node:fs'), pathModule = path } = {}) {
    const roots = [state.cwd, ...state.workspaces].filter(Boolean);
    if (!roots.length) return false;
    const { isRealPathInsideRoot } = require('./penny-path-safety');
    return roots.some((root) => {
      try {
        return isRealPathInsideRoot(root, candidate, { fsModule, pathModule });
      } catch {
        return false;
      }
    });
  }

  function resolvePath(inputPath = '.', { pathModule = path } = {}) {
    const raw = String(inputPath || '.').trim();
    if (pathModule.isAbsolute(raw)) return pathModule.resolve(raw);
    const base = state.cwd || process.cwd();
    return pathModule.resolve(base, raw);
  }

  function authorizeFileOperation({
    operation,
    targetPath,
    fsModule = require('node:fs'),
    pathModule = path,
  } = {}) {
    const mode = state.accessMode;
    const resolved = resolvePath(targetPath, { pathModule });
    if (mode === 'read-only' && operation !== 'read' && operation !== 'search' && operation !== 'stat') {
      return {
        allowed: false,
        code: 'read_only_file_mutation_denied',
        reason: 'Read-only access mode does not allow file mutation or creation.',
      };
    }
    if (mode === 'workspace' && operation !== 'read' && operation !== 'search' && operation !== 'stat') {
      if (!isInsideWorkspace(resolved, { fsModule, pathModule })) {
        return {
          allowed: false,
          code: 'workspace_file_scope_denied',
          reason: 'Workspace access mode confines writes to the session cwd and explicitly added directories.',
        };
      }
    }
    if (mode === 'workspace' && (operation === 'read' || operation === 'search' || operation === 'stat')) {
      if (!isInsideWorkspace(resolved, { fsModule, pathModule })) {
        return {
          allowed: false,
          code: 'workspace_file_scope_denied',
          reason: 'Workspace access mode confines reads to the session cwd and explicitly added directories.',
        };
      }
    }
    return { allowed: true, resolvedPath: resolved };
  }

  function authorizeShell({ command = '', cwd = '' } = {}) {
    if (state.accessMode === 'read-only') {
      return {
        allowed: false,
        code: 'read_only_shell_denied',
        reason: 'Read-only access mode does not allow shell execution.',
      };
    }
    const effectiveCwd = cwd ? resolvePath(cwd) : state.cwd;
    return { allowed: true, resolvedCwd: effectiveCwd };
  }

  function requiresApproval({ kind, command = '', targetPath = '' } = {}) {
    if (state.approvalMode === 'off') return false;
    if (state.approvalMode === 'always') return true;
    const DESTRUCTIVE_PATTERNS = [
      // Deleting whole folders, or many files at once, has no undo.
      /\brm\s+(?:-\S+\s+)*(?:-[a-z]*r|--recursive\b)/i,
      /\b(?:rm|del|erase)\s[^&|;]*[*?]/i,
      /\b(?:rd|rmdir)\s+(?:\/q\s+)?\/s\b/i,
      /\b(?:del|erase)\s[^&|;]*\/s\b/i,
      /\b(?:remove-item|ri|rm|del|rd|rmdir)\s[^&|;]*(?:-r(?:ec(?:urse)?)?\b|\*)/i,
      /\bclear-recyclebin\b/i,
      /\bshutil\.rmtree\b|\brmSync\b[^&|;]*recursive/i,
      /\brobocopy\b[^&|;]*\/(?:mir|purge)\b/i,
      /(?:^|[&|;]\s*)format(?:\.com)?\s+[a-z]:/i,
      /\bmkfs\b/i,
      /\bshutdown\b/i,
      /\bgit\s+push\b/i,
      /\bgit\s+reset\s+--hard\b/i,
      /\bgit\s+clean\s+-[fdi]/i,
      /\bgit\s+(?:checkout|restore)\s+(?:--\s+)?\.(?:\s|$)/i,
      /\bgit\s+stash\s+(?:drop|clear)\b/i,
      /\bnpm\s+publish\b/i,
      /\bgit\s+push\s+--force\b/i,
      /\bgit\s+push\s+-f\b/i,
      /\bgit\s+push\s+--force-with-lease\b/i,
      /\bgit\s+branch\s+-[dD]\b/i,
      /\:\(\)\s*\{.*\}/,
    ];
    const DANGEROUS_TARGETS = [/^C:\\?$/i, /^\/$/, /\bwindows\\system32\b/i, /\/etc\b/i];
    if (kind === 'credential') return true;
    if (kind === 'privilege') return true;
    if (kind === 'publish') return true;
    if (kind === 'push') return true;
    if (kind === 'force') return true;
    if (DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(command))) return true;
    if (DANGEROUS_TARGETS.some((pattern) => pattern.test(String(targetPath || '')))) return true;
    return false;
  }

  function toJSON() {
    return {
      cwd: state.cwd,
      accessMode: state.accessMode,
      approvalMode: state.approvalMode,
      workspaces: [...state.workspaces],
      source: state.source,
    };
  }

  function withOverrides(patch = {}) {
    return createSessionAuthority({
      cwd: patch.cwd !== undefined ? patch.cwd : state.cwd,
      accessMode: patch.accessMode !== undefined ? patch.accessMode : state.accessMode,
      approvalMode: patch.approvalMode !== undefined ? patch.approvalMode : state.approvalMode,
      workspaces: patch.workspaces !== undefined ? patch.workspaces : [...state.workspaces],
      source: patch.source !== undefined ? patch.source : state.source,
      pathModule,
    });
  }

  return {
    ACCESS_MODES,
    APPROVAL_MODES,
    DEFAULT_ACCESS_MODE,
    DEFAULT_APPROVAL_MODE,
    getCwd,
    getAccessMode,
    getApprovalMode,
    getWorkspaces,
    getSource,
    setCwd,
    setAccessMode,
    setApprovalMode,
    addWorkspace,
    resolvePath,
    authorizeFileOperation,
    authorizeShell,
    requiresApproval,
    isInsideWorkspace,
    toJSON,
    withOverrides,
  };
}

function normalizeAuthority(raw = {}, { pathModule = path } = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    cwd: normalizeCwd(value.cwd, { pathModule }),
    accessMode: normalizeAccessMode(value.accessMode),
    approvalMode: normalizeApprovalMode(value.approvalMode),
    workspaces: normalizeWorkspaces(value.workspaces, { pathModule }),
    source: String(value.source || '').slice(0, 40),
  };
}

module.exports = {
  ACCESS_MODES,
  APPROVAL_MODES,
  DEFAULT_ACCESS_MODE,
  DEFAULT_APPROVAL_MODE,
  isAccessMode,
  isApprovalMode,
  normalizeAccessMode,
  normalizeApprovalMode,
  normalizeCwd,
  normalizeWorkspaces,
  createSessionAuthority,
  normalizeAuthority,
};
