const crypto = require('crypto');
const os = require('os');
const {
  isRealPathInsideRoot,
  resolveRealPathForContainment,
} = require('./penny-path-safety');

const BINARY_FILE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico', '.tif', '.tiff', '.psd',
  '.mp3', '.wav', '.ogg', '.flac', '.m4a', '.mp4', '.mkv', '.webm', '.mov', '.avi',
  '.zip', '.7z', '.rar', '.gz', '.tar', '.xz', '.zst', '.exe', '.dll', '.so', '.dylib', '.bin', '.node',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.glb', '.blend', '.fbx', '.gguf', '.safetensors',
  '.onnx', '.pt', '.pth', '.db', '.sqlite', '.woff', '.woff2', '.ttf', '.otf', '.class', '.jar', '.pyc', '.wasm',
]);

const { checkFileSyntax } = require('./penny-syntax-check');

function createProjectToolsApi({
  projectRoot,
  pathAliases = {},
  fs,
  path,
  TEXT_FILE_EXTENSIONS,
  clampNumber,
  truncateText,
  formatBytes,
  MAX_TOOL_WRITE_BYTES,
  TOOL_FILE_LIST_MAX_ITEMS,
  TOOL_FILE_READ_MAX_LINES,
  TOOL_SEARCH_MAX_HITS,
  TOOL_COMMAND_TIMEOUT_MS,
  execFileText,
  directWorkspaceWritesEnabled = false,
  // Notes how a file was before, so it can be taken back.
  aroundWrite = (_file, write) => write(),
  pendingWriteTtlMs = 30 * 60 * 1000,
  pendingWorkspaceWritesFile = null,
  now = () => Date.now(),
  getAuthority = null,
} = {}) {
  const DEFAULT_IGNORED_NAMES = new Set([
    '.git',
    'node_modules',
    'output',
    'tmp',
    'logs',
    '.qa-pw',
    '.playwright-cli',
    '.cache',
    '.next',
    'dist',
    'coverage',
  ]);
  const DEFAULT_LIST_MAX_DEPTH = 4;
  // A whole user folder can take many minutes; nobody waits that long for an answer.
const SEARCH_MS = 8000;
const DEFAULT_SEARCH_MAX_DEPTH = 5;
  const DEFAULT_SECRET_FILE_PATTERNS = [
    /(?:^|[/\\])\.env(?:\..+)?$/i,
    /(?:^|[/\\])id_rsa$/i,
    /(?:^|[/\\])id_ed25519$/i,
    /\.pem$/i,
    /\.key$/i,
    /\.p12$/i,
    /\.pfx$/i,
  ];

  if (!projectRoot) throw new TypeError('createProjectToolsApi requires projectRoot');
  if (!fs || typeof fs.readFileSync !== 'function' || typeof fs.lstatSync !== 'function') throw new TypeError('createProjectToolsApi requires fs');
  if (!path || typeof path.resolve !== 'function') throw new TypeError('createProjectToolsApi requires path');
  if (!(TEXT_FILE_EXTENSIONS instanceof Set)) throw new TypeError('createProjectToolsApi requires TEXT_FILE_EXTENSIONS');
  if (typeof clampNumber !== 'function') throw new TypeError('createProjectToolsApi requires clampNumber');
  if (typeof truncateText !== 'function') throw new TypeError('createProjectToolsApi requires truncateText');
  if (typeof formatBytes !== 'function') throw new TypeError('createProjectToolsApi requires formatBytes');
  if (typeof execFileText !== 'function') throw new TypeError('createProjectToolsApi requires execFileText');

  const normalizedProjectRoot = path.resolve(projectRoot);
  const pendingWorkspaceWritesPath = pendingWorkspaceWritesFile
    ? path.resolve(pendingWorkspaceWritesFile)
    : path.join(normalizedProjectRoot, 'data', 'penny-pending-workspace-writes.json');
  const pendingWorkspaceWrites = new Map();
  const normalizedPathAliases = Object.entries(pathAliases || {})
    .map(([name, root]) => {
      const alias = String(name || '').trim().replace(/\\/g, '/');
      const rootPath = String(root || '').trim();
      if (!alias || alias === '.' || alias === '..' || alias.includes('/')) return null;
      if (!rootPath) return null;
      return {
        alias,
        root: path.resolve(rootPath),
      };
    })
    .filter(Boolean);
  const pathAliasByName = new Map(normalizedPathAliases.map((item) => [item.alias, item]));

  function isPathInsideRoot(candidatePath, rootPath) {
    const resolved = path.resolve(candidatePath);
    const root = path.resolve(rootPath);
    return resolved === root || resolved.startsWith(`${root}${path.sep}`);
  }

  function containmentRootForPath(candidatePath) {
    const resolved = path.resolve(candidatePath);
    for (const { alias, root } of normalizedPathAliases) {
      if (isPathInsideRoot(resolved, root)) {
        return {
          root,
          error: `Path must stay inside the ${alias} alias.`,
        };
      }
    }
    return {
      root: normalizedProjectRoot,
      error: 'Path must stay inside the Penny project.',
    };
  }

  function assertRealPathInsideConfiguredRoot(candidatePath) {
    const authority = currentAuthority();
    if (authority && authority.accessMode !== 'full') {
      const resolved = path.resolve(candidatePath);
      const authorityRoots = [
        normalizedProjectRoot,
        ...normalizedPathAliases.map((entry) => entry.root),
        ...[authority.cwd, ...authority.workspaces].filter(Boolean).map((entry) => path.resolve(entry)),
      ]
        .filter((root, index, roots) => roots.indexOf(root) === index)
        .filter((root) => isPathInsideRoot(resolved, root))
        .sort((left, right) => right.length - left.length);
      const authorityRoot = authorityRoots[0];
      if (!authorityRoot || !isRealPathInsideRoot(authorityRoot, candidatePath, { fsModule: fs, pathModule: path })) {
        throw new Error('Path must stay inside the folder chosen for this chat or an added workspace directory.');
      }
      return;
    }
    const { root, error } = containmentRootForPath(candidatePath);
    if (!isRealPathInsideRoot(root, candidatePath, { fsModule: fs, pathModule: path })) {
      throw new Error(error);
    }
  }

  function toProjectRelative(filePath) {
    const resolved = path.resolve(filePath);
    for (const { alias, root } of normalizedPathAliases) {
      if (!isPathInsideRoot(resolved, root)) continue;
      const rel = path.relative(root, resolved).replace(/\\/g, '/');
      return rel ? `${alias}/${rel}` : alias;
    }
    const authority = currentAuthority();
    if (authority && authority.cwd && isPathInsideRoot(resolved, authority.cwd)) {
      const rel = path.relative(path.resolve(authority.cwd), resolved).replace(/\\/g, '/');
      return rel || '.';
    }
    const rel = path.relative(normalizedProjectRoot, resolved).replace(/\\/g, '/');
    return rel || '.';
  }

  // Per-session authority resolver. When getAuthority is supplied, path resolution and
  // containment are governed by the session's cwd/accessMode/workspaces instead of the
  // package-level projectRoot. Full Access lets Penny operate anywhere the user empowered her.
  function currentAuthority() {
    if (typeof getAuthority !== 'function') return null;
    try {
      const auth = getAuthority();
      if (!auth || typeof auth !== 'object') return null;
      return {
        cwd: typeof auth.cwd === 'string' ? auth.cwd : '',
        accessMode: typeof auth.accessMode === 'string' ? auth.accessMode : 'workspace',
        workspaces: Array.isArray(auth.workspaces) ? auth.workspaces.filter(Boolean) : [],
      };
    } catch {
      return null;
    }
  }

  function resolveProjectPath(inputPath = '.') {
    const authority = currentAuthority();
    const raw = String(inputPath || '.').trim().replace(/^["'`]+|["'`]+$/g, '') || '.';
    const normalizedRaw = raw
      .replace(/^~(?=$|[\\/])/, () => os.homedir())
      .replace(/\\/g, '/');
    const aliasPath = normalizedRaw.replace(/^(\.\/)+/, '');
    const aliasName = aliasPath.split('/')[0];
    const alias = pathAliasByName.get(aliasName);
    if (alias) {
      const tail = aliasPath === aliasName ? '.' : aliasPath.slice(aliasName.length + 1);
      const resolvedAliasPath = path.resolve(alias.root, tail || '.');
      if (!isPathInsideRoot(resolvedAliasPath, alias.root)) {
        throw new Error(`Path must stay inside the ${alias.alias} alias.`);
      }
      assertRealPathInsideConfiguredRoot(resolvedAliasPath);
      return resolvedAliasPath;
    }
    // Session authority path: resolve from the session cwd when available.
    if (authority && authority.cwd) {
      const resolved = path.resolve(authority.cwd, normalizedRaw);
      if (authority.accessMode === 'full') {
        // Full Access: anywhere on disk; aliases/packaged-root containment is not required.
        return resolved;
      }
      // workspace / read-only: the chat's own folder, an added workspace, or the packaged project.
      const insideRoot = isPathInsideRoot(resolved, normalizedProjectRoot)
        || [authority.cwd, ...authority.workspaces].some((root) => isPathInsideRoot(resolved, root));
      if (!insideRoot) {
        throw new Error('Path must stay inside the folder chosen for this chat or an added workspace directory.');
      }
      assertRealPathInsideConfiguredRoot(resolved);
      return resolved;
    }
    const resolved = path.resolve(normalizedProjectRoot, normalizedRaw);
    // Full Access without a chosen working folder: relative paths start in
    // Penny's own folder, absolute paths go where the user pointed.
    if (authority && authority.accessMode === 'full') return resolved;
    if (!isPathInsideRoot(resolved, normalizedProjectRoot)) {
      throw new Error('Path must stay inside the Penny project.');
    }
    assertRealPathInsideConfiguredRoot(resolved);
    return resolved;
  }

  // Known text types pass on their name. Anything else (.py, .rs, .toml, .csv,
  // Makefile...) is judged by its content, so a language nobody listed here is
  // still readable and editable.
  function isProbablyTextFile(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    if (TEXT_FILE_EXTENSIONS.has(extension)) return true;
    if (BINARY_FILE_EXTENSIONS.has(extension)) return false;
    let handle = null;
    try {
      handle = fs.openSync(filePath, 'r');
      const sample = Buffer.alloc(4096);
      const bytesRead = fs.readSync(handle, sample, 0, sample.length, 0);
      return !sample.subarray(0, bytesRead).includes(0);
    } catch (error) {
      return error?.code === 'ENOENT';
    } finally {
      if (handle != null) fs.closeSync(handle);
    }
  }

  // Models write \n and tidy up trailing spaces; Windows files often have
  // \r\n. Match what the model clearly meant, and hand back the exact span from
  // the file so nothing else changes.
  function locateEditTarget(content, find) {
    const count = (needle) => content.split(needle).length - 1;
    const usesCrlf = content.includes('\r\n');
    const exact = count(find);
    if (exact) return { target: find, occurrences: exact, usesCrlf: usesCrlf && find.includes('\r\n') };
    const lf = find.replace(/\r\n/g, '\n');
    if (usesCrlf) {
      const crlf = lf.replace(/\n/g, '\r\n');
      const matches = count(crlf);
      if (matches) return { target: crlf, occurrences: matches, usesCrlf: true };
    }
    const wanted = lf.replace(/^\n+|\n+$/g, '').split('\n').map((line) => line.trimEnd());
    if (!wanted.some((line) => line.trim())) return null;
    const breakText = usesCrlf ? '\r\n' : '\n';
    const lines = content.split(breakText);
    const starts = [];
    for (let index = 0; index + wanted.length <= lines.length; index += 1) {
      if (wanted.every((line, offset) => lines[index + offset].trimEnd() === line)) starts.push(index);
    }
    if (!starts.length) return null;
    return {
      target: lines.slice(starts[0], starts[0] + wanted.length).join(breakText),
      occurrences: starts.length,
      usesCrlf,
      wholeLines: true,
    };
  }

  function describeMissingText(content, find, filePath) {
    const firstLine = find.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 3) || '';
    const lines = content.split(/\r?\n/);
    const near = firstLine ? lines.findIndex((line) => line.trim() === firstLine) : -1;
    const loose = near >= 0 || !firstLine ? near : lines.findIndex((line) => line.toLowerCase().includes(firstLine.toLowerCase().slice(0, 40)));
    if (loose < 0) return `Could not find the target text in ${toProjectRelative(filePath)}. Read the file again and copy the text exactly.`;
    const from = Math.max(0, loose - 2);
    const nearby = lines.slice(from, loose + 10).map((line, offset) => `${from + offset + 1}:${line}`).join('\n');
    return `Could not find the target text in ${toProjectRelative(filePath)}. The closest place is around line ${loose + 1}, which currently reads:\n${truncateText(nearby, 1500)}`;
  }

  function policyRelativePaths(filePath) {
    const candidates = [path.resolve(filePath)];
    if (fs.existsSync(filePath)) {
      try {
        candidates.push(resolveRealPathForContainment(filePath, { fsModule: fs, pathModule: path }));
      } catch {
        // The configured-root assertion reports an escaping or unreadable target separately.
      }
    }
    return [...new Set(candidates.map((candidate) => toProjectRelative(candidate).replace(/\\/g, '/')))];
  }

  function isSecretBearingProjectFile(filePath) {
    return policyRelativePaths(filePath).some((rel) => {
      if (rel === '.env.example' || rel.endsWith('/.env.example')) return false;
      return DEFAULT_SECRET_FILE_PATTERNS.some((pattern) => pattern.test(rel));
    });
  }

  function assertReadableProjectFile(filePath) {
    const authority = currentAuthority();
    // Full Access permits reading anywhere the user empowered Penny; containment to the
    // packaged project root is skipped, but secret-bearing guards are handled via the
    // dangerous-approval policy rather than a silent hard block (Phase 2): a credential
    // file under Full Access must be approved, not rejected as unreadable.
    if (!(authority && authority.accessMode === 'full')) {
      assertRealPathInsideConfiguredRoot(filePath);
    }
    if (!(authority && authority.accessMode === 'full') && isSecretBearingProjectFile(filePath)) {
      throw new Error(`${toProjectRelative(filePath)} is a secret-bearing file and is not readable through Penny project tools.`);
    }
  }

  function shouldIgnoreProjectEntry(fullPath, name = '', startPath = projectRoot) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return false;
    if (path.resolve(fullPath) === path.resolve(startPath)) return false;
    return DEFAULT_IGNORED_NAMES.has(cleanName);
  }

  function readUtf8ProjectFile(filePath) {
    try {
      return fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      throw new Error(`Could not read ${toProjectRelative(filePath)}: ${error.message}`);
    }
  }

  function serializePendingWorkspaceWrite(pending) {
    return {
      id: pending.id,
      path: pending.path,
      operation: pending.operation,
      action: pending.action,
      before: pending.before,
      after: pending.after,
      baseHash: pending.baseHash,
      nextHash: pending.nextHash,
      bytes: pending.bytes,
      lines: pending.lines,
      createdAt: pending.createdAt,
      expiresAt: pending.expiresAt,
      patch: pending.patch,
      summary: pending.summary,
      metadata: pending.metadata || {},
    };
  }

  function persistPendingWorkspaceWrites() {
    const payload = {
      schema: 'penny-pending-workspace-writes.v1',
      updatedAt: new Date(now()).toISOString(),
      pending: [...pendingWorkspaceWrites.values()].map(serializePendingWorkspaceWrite),
    };
    fs.mkdirSync(path.dirname(pendingWorkspaceWritesPath), { recursive: true });
    const tmpPath = `${pendingWorkspaceWritesPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, pendingWorkspaceWritesPath);
  }

  function normalizeStoredPendingWorkspaceWrite(rawPending = {}) {
    const id = String(rawPending.id || '').trim();
    const storedPath = String(rawPending.path || '').trim();
    if (!id || !storedPath) return null;
    const expiresAt = Number(rawPending.expiresAt || 0);
    if (!Number.isFinite(expiresAt) || expiresAt <= now()) return null;
    const filePath = resolveProjectPath(storedPath);
    assertWritableProjectFile(filePath);
    return {
      id,
      filePath,
      path: toProjectRelative(filePath),
      action: String(rawPending.action || 'updated'),
      operation: String(rawPending.operation || 'write_project_file'),
      before: String(rawPending.before || ''),
      after: String(rawPending.after || ''),
      baseHash: String(rawPending.baseHash || sha256Text(String(rawPending.before || ''))),
      nextHash: String(rawPending.nextHash || sha256Text(String(rawPending.after || ''))),
      bytes: Number(rawPending.bytes || Buffer.byteLength(String(rawPending.after || ''), 'utf8')),
      lines: Number(rawPending.lines || countLines(String(rawPending.after || ''))),
      createdAt: Number(rawPending.createdAt || now()),
      expiresAt,
      patch: String(rawPending.patch || ''),
      summary: String(rawPending.summary || `pending approval for ${storedPath}`),
      metadata: rawPending.metadata && typeof rawPending.metadata === 'object' && !Array.isArray(rawPending.metadata)
        ? { ...rawPending.metadata }
        : {},
    };
  }

  function loadPendingWorkspaceWrites() {
    if (!fs.existsSync(pendingWorkspaceWritesPath)) return;
    let shouldPersist = false;
    try {
      const parsed = JSON.parse(fs.readFileSync(pendingWorkspaceWritesPath, 'utf8'));
      const entries = Array.isArray(parsed?.pending) ? parsed.pending : [];
      for (const entry of entries) {
        const normalized = normalizeStoredPendingWorkspaceWrite(entry);
        if (normalized) {
          pendingWorkspaceWrites.set(normalized.id, normalized);
        } else {
          shouldPersist = true;
        }
      }
      if (pendingWorkspaceWrites.size !== entries.length) shouldPersist = true;
    } catch {
      shouldPersist = true;
    }
    if (shouldPersist) persistPendingWorkspaceWrites();
  }

  async function listProjectFilesTool(args = {}) {
    const startPath = resolveProjectPath(args.path || '.');
    const needle = String(args.pattern || '').trim().toLowerCase();
    // Looking for a name means looking everywhere under the folder, unless told not to.
    const recursive = args.recursive === true || (needle !== '' && args.recursive !== false);
    const maxDepth = recursive
      ? clampNumber(args.maxDepth, 0, 8, needle ? 8 : DEFAULT_LIST_MAX_DEPTH)
      : 0;
    const limit = clampNumber(args.limit, 1, TOOL_FILE_LIST_MAX_ITEMS, Math.min(100, TOOL_FILE_LIST_MAX_ITEMS));
    const glob = /[*?]/.test(needle)
      ? new RegExp(`^${needle.replace(/^(?:\*\*[\\/])+/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`)
      : null;
    const matches = (label, name) => !needle || (glob ? glob.test(name.toLowerCase()) || glob.test(label.toLowerCase()) : label.toLowerCase().includes(needle));
    const searchUntil = Date.now() + 8000;
    let stopped = false;
    const items = [];
    const queue = [{ dir: startPath, depth: 0 }];
    while (queue.length && items.length < limit) {
      const { dir, depth } = queue.shift();
      if (Date.now() > searchUntil) { stopped = true; break; }
      let listed;
      try {
        listed = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (error) {
        // One locked subfolder should not end the whole look-up.
        if (dir === startPath) throw await explainMissing(error, startPath);
        continue;
      }
      const entries = listed.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (shouldIgnoreProjectEntry(fullPath, entry.name, startPath)) continue;
        const rel = toProjectRelative(fullPath);
        const label = entry.isDirectory() ? `${rel}/` : rel;
        if (matches(label, entry.name)) items.push(label);
        if (entry.isDirectory() && recursive && depth < maxDepth && items.length < limit) {
          queue.push({ dir: fullPath, depth: depth + 1 });
        }
        if (items.length >= limit) break;
      }
    }
    return {
      root: toProjectRelative(startPath),
      recursive,
      maxDepth,
      pattern: needle || null,
      limit,
      ignoredDefaults: [...DEFAULT_IGNORED_NAMES],
      items,
      truncated: items.length >= limit || stopped,
    };
  }

  // A guess at a path goes wrong quickly. Say what is right here instead of only "not found".
  async function explainMissing(error, target) {
    if (error?.code !== 'ENOENT') return error;
    const here = resolveProjectPath('.');
    const entries = await fs.promises.readdir(here, { withFileTypes: true }).catch(() => []);
    const names = entries.filter((entry) => !shouldIgnoreProjectEntry(path.join(here, entry.name), entry.name, here)).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
    const wanted = path.basename(target).toLowerCase();
    const same = names.find((name) => name.replace(/\/$/, '').toLowerCase() === wanted);
    return Object.assign(new Error(`There is no ${target}. ${same
      ? `But the folder you are working in has "${same}": use that.`
      : `The folder you are working in, ${here}, has: ${names.slice(0, 30).join(', ') || 'nothing yet'}.`}`), { code: 'ENOENT' });
  }

  async function openProjectText(requestedPath) {
    const filePath = resolveProjectPath(requestedPath || '');
    const stat = await fs.promises.stat(filePath).catch(async (error) => { throw await explainMissing(error, filePath); });
    if (stat.isDirectory()) throw new Error(`${toProjectRelative(filePath)} is a folder, not a file.`);
    if (!isProbablyTextFile(filePath)) throw new Error(`${toProjectRelative(filePath)} does not look like a text file.${/\.(?:png|jpe?g|gif|webp|bmp|avif|heic|tiff?)$/i.test(filePath) ? ' It is a picture: look_at_picture shows it.' : ''}`);
    assertReadableProjectFile(filePath);
    try {
      return { filePath, raw: await fs.promises.readFile(filePath, 'utf8') };
    } catch (error) {
      throw new Error(`Could not read ${toProjectRelative(filePath)}: ${error.message}`);
    }
  }

  async function readProjectFileTool(args = {}) {
    const { filePath, raw } = await openProjectText(args.path);
    const startLine = clampNumber(args.startLine, 1, 50000, 1);
    const endLine = clampNumber(args.endLine, startLine, startLine + TOOL_FILE_READ_MAX_LINES - 1, startLine + 119);
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const excerpt = lines
      .slice(startLine - 1, endLine)
      .map((line, idx) => `${startLine + idx}:${line}`)
      .join('\n');
    return {
      path: toProjectRelative(filePath),
      startLine,
      endLine: Math.min(endLine, lines.length),
      totalLines: lines.length,
      excerpt: truncateText(excerpt),
    };
  }

  async function readWorkspaceDownload(relativePath) {
    const filePath = resolveProjectPath(relativePath);
    assertReadableProjectFile(filePath);
    if (!isProbablyTextFile(filePath)) throw new Error('Only workspace text files are downloadable.');
    const handle = await fs.promises.open(filePath, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_TOOL_WRITE_BYTES) throw new Error('Workspace file is unavailable or too large.');
      const result = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < result.length) {
        const { bytesRead } = await handle.read(result, offset, result.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return { data: result.subarray(0, offset), name: path.basename(filePath) };
    } finally {
      await handle.close();
    }
  }

  async function readProjectFileAroundMatchTool(args = {}) {
    const query = String(args.query || '').trim();
    if (!query) throw new Error('read_project_file_around_match needs a query.');
    const beforeLines = clampNumber(args.beforeLines, 0, 120, 12);
    const afterLines = clampNumber(args.afterLines, 1, TOOL_FILE_READ_MAX_LINES, 48);
    const { filePath, raw } = await openProjectText(args.path);
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const matchIndex = lines.findIndex((line) => line.toLowerCase().includes(query.toLowerCase()));
    if (matchIndex === -1) {
      throw new Error(`Could not find "${query}" in ${toProjectRelative(filePath)}.`);
    }
    const startLine = Math.max(1, matchIndex + 1 - beforeLines);
    const endLine = Math.min(lines.length, matchIndex + 1 + afterLines);
    const excerpt = lines
      .slice(startLine - 1, endLine)
      .map((line, idx) => `${startLine + idx}:${line}`)
      .join('\n');
    return {
      path: toProjectRelative(filePath),
      query,
      matchLine: matchIndex + 1,
      startLine,
      endLine,
      totalLines: lines.length,
      excerpt: truncateText(excerpt),
    };
  }

  async function searchProjectTextTool(args = {}) {
    const found = await searchTextIn(args);
    const here = resolveProjectPath('.');
    if (found.hits.length || !args.path || resolveProjectPath(args.path) === here) return found;
    // Nothing where they looked, but the folder they are working in was not asked yet.
    const near = await searchTextIn({ ...args, path: '.' }).catch(() => null);
    return near?.hits.length ? { ...found, hits: near.hits, alsoSearched: here } : { ...found, alsoSearched: here };
  }

  async function searchTextIn(args) {
    const query = String(args.query || '').trim();
    if (!query) throw new Error('search_project_text needs a query.');
    const startPath = resolveProjectPath(args.path || '.');
    const maxDepth = clampNumber(args.maxDepth, 0, 8, DEFAULT_SEARCH_MAX_DEPTH);
    const limit = clampNumber(args.limit, 1, TOOL_SEARCH_MAX_HITS, Math.min(12, TOOL_SEARCH_MAX_HITS));
    const queue = [{ target: startPath, depth: 0 }];
    const hits = [];
    await fs.promises.stat(startPath).catch(async (error) => { throw await explainMissing(error, startPath); });
    const searchUntil = Date.now() + SEARCH_MS;
    let stopped = false;
    for (let at = 0; at < queue.length && hits.length < limit; at += 1) {
      if (Date.now() > searchUntil) { stopped = true; break; }
      const { target: current, depth } = queue[at];
      // A locked file or folder on the way is no reason to give up.
      const stat = await fs.promises.stat(current).catch(() => null);
      if (!stat) continue;
      if (stat.isDirectory()) {
        const entries = (await fs.promises.readdir(current, { withFileTypes: true }).catch(() => []))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        for (const entry of entries) {
          const nextPath = path.join(current, entry.name);
          if (shouldIgnoreProjectEntry(nextPath, entry.name, startPath)) continue;
          if (entry.isDirectory()) {
            if (depth >= maxDepth) continue;
            queue.push({ target: nextPath, depth: depth + 1 });
          } else {
            queue.push({ target: nextPath, depth });
          }
        }
        continue;
      }
      if (!isProbablyTextFile(current) || stat.size > 300 * 1024) continue;
      if (isSecretBearingProjectFile(current)) continue;
      const text = await fs.promises.readFile(current, 'utf8').catch(() => '');
      const lines = text.replace(/\r\n/g, '\n').split('\n');
      for (let i = 0; i < lines.length && hits.length < limit; i += 1) {
        if (!lines[i].toLowerCase().includes(query.toLowerCase())) continue;
        hits.push({
          path: toProjectRelative(current),
          line: i + 1,
          text: truncateText(lines[i].trim(), 240),
        });
      }
    }
    return {
      query,
      root: toProjectRelative(startPath),
      maxDepth,
      limit,
      ignoredDefaults: [...DEFAULT_IGNORED_NAMES],
      hits,
      stopped,
      truncated: hits.length >= limit || stopped,
    };
  }

  function ensureWritableTextPath(filePath) {
    if (!isProbablyTextFile(filePath)) {
      throw new Error(`${toProjectRelative(filePath)} is not an allowed text/code file.`);
    }
  }

  function assertNoSymlinkSegmentsForWrite(filePath) {
    const { root } = containmentRootForPath(filePath);
    const relative = path.relative(path.resolve(root), path.resolve(filePath));
    const segments = relative.split(path.sep).filter(Boolean);
    let probe = path.resolve(root);
    for (const segment of segments) {
      probe = path.join(probe, segment);
      if (!fs.existsSync(probe)) break;
      if (fs.lstatSync(probe).isSymbolicLink()) {
        throw new Error(`${toProjectRelative(filePath)} is a symlink path and cannot be edited through Penny project tools.`);
      }
    }
  }

  function assertWritableProjectFile(filePath) {
    const authority = currentAuthority();
    if (authority && authority.accessMode === 'read-only') {
      throw new Error(`Write blocked: this chat may look but not change files. The user can allow changes in the folder panel, or with /access full in the terminal${authority.cwd ? ` under ${authority.cwd}` : ''}.`);
    }
    // Full Access permits writing anywhere the user empowered Penny; packaged-root
    // containment is skipped, and a symlink/junction leaving the launch directory is valid
    // (the user authorized full disk). Symlink-safety stays active for workspace/read-only.
    if (!(authority && authority.accessMode === 'full')) {
      assertRealPathInsideConfiguredRoot(filePath);
      assertNoSymlinkSegmentsForWrite(filePath);
    }
    ensureWritableTextPath(filePath);
    // Secret-bearing files are governed by the dangerous-approval policy under Full Access
    // (Phase 2): approve, do not silently hard-block or misdescribe as Full Access.
    if (!(authority && authority.accessMode === 'full') && isSecretBearingProjectFile(filePath)) {
      throw new Error(`${toProjectRelative(filePath)} is a secret-bearing file and cannot be edited through Penny project tools.`);
    }
  }

  function sha256Text(text = '') {
    return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
  }

  function readExistingTextForWrite(filePath) {
    if (!fs.existsSync(filePath)) return { existed: false, content: '' };
    return { existed: true, content: readUtf8ProjectFile(filePath) };
  }

  function countLines(text = '') {
    return text ? String(text).split('\n').length : 0;
  }

  function buildPendingPatchPreview(filePath, before = '', after = '') {
    const beforeLines = String(before || '').replace(/\r\n/g, '\n').split('\n');
    const afterLines = String(after || '').replace(/\r\n/g, '\n').split('\n');
    let prefix = 0;
    while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix + prefix < beforeLines.length
      && suffix + prefix < afterLines.length
      && beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const beforeChanged = beforeLines.slice(prefix, beforeLines.length - suffix);
    const afterChanged = afterLines.slice(prefix, afterLines.length - suffix);
    const contextBefore = beforeLines.slice(Math.max(0, prefix - 3), prefix).map((line) => ` ${line}`);
    const contextAfter = afterLines.slice(afterLines.length - suffix, Math.min(afterLines.length, afterLines.length - suffix + 3)).map((line) => ` ${line}`);
    const hunk = [
      `--- a/${toProjectRelative(filePath)}`,
      `+++ b/${toProjectRelative(filePath)}`,
      `@@ line ${prefix + 1} @@`,
      ...contextBefore,
      ...beforeChanged.map((line) => `-${line}`),
      ...afterChanged.map((line) => `+${line}`),
      ...contextAfter,
    ].join('\n');
    return truncateText(hunk, 6000);
  }

  function pruneExpiredPendingWorkspaceWrites() {
    const timestamp = now();
    let changed = false;
    for (const [id, pending] of pendingWorkspaceWrites.entries()) {
      if (Number(pending.expiresAt || 0) <= timestamp) {
        pendingWorkspaceWrites.delete(id);
        changed = true;
      }
    }
    if (changed) persistPendingWorkspaceWrites();
  }

  function publicPendingWorkspaceWrite(pending) {
    return {
      id: pending.id,
      path: pending.path,
      action: pending.action,
      operation: pending.operation,
      bytes: pending.bytes,
      lines: pending.lines,
      createdAt: pending.createdAt,
      expiresAt: pending.expiresAt,
      baseHash: pending.baseHash,
      nextHash: pending.nextHash,
      patch: pending.patch,
      summary: pending.summary,
      directWritesEnabled: false,
      ...(pending.metadata || {}),
    };
  }

  function stagePendingWorkspaceWrite({
    filePath,
    operation,
    before = '',
    after = '',
    action = 'updated',
    metadata = {},
  } = {}) {
    assertWritableProjectFile(filePath);
    const bytes = Buffer.byteLength(after, 'utf8');
    if (bytes > MAX_TOOL_WRITE_BYTES) {
      throw new Error(`Refusing to write ${formatBytes(bytes)} to ${toProjectRelative(filePath)}. Keep tool writes under ${formatBytes(MAX_TOOL_WRITE_BYTES)}.`);
    }
    const createdAt = now();
    const id = crypto.randomBytes(16).toString('hex');
    const pending = {
      id,
      filePath,
      path: toProjectRelative(filePath),
      action,
      operation,
      before,
      after,
      baseHash: sha256Text(before),
      nextHash: sha256Text(after),
      bytes,
      lines: countLines(after),
      createdAt,
      expiresAt: createdAt + Math.max(1000, Number(pendingWriteTtlMs) || 0),
      patch: buildPendingPatchPreview(filePath, before, after),
      summary: `${operation} pending approval for ${toProjectRelative(filePath)}`,
      metadata,
    };
    pendingWorkspaceWrites.set(id, pending);
    persistPendingWorkspaceWrites();
    return {
      ...publicPendingWorkspaceWrite(pending),
      pendingApproval: true,
      applied: false,
    };
  }

  function directWriteWorkspaceFile({ filePath, content, action = 'updated', metadata = {} } = {}) {
    assertWritableProjectFile(filePath);
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_TOOL_WRITE_BYTES) {
      throw new Error(`Refusing to write ${formatBytes(bytes)} to ${toProjectRelative(filePath)}. Keep tool writes under ${formatBytes(MAX_TOOL_WRITE_BYTES)}.`);
    }
    aroundWrite(filePath, () => {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      assertWritableProjectFile(filePath);
      fs.writeFileSync(filePath, content, 'utf8');
    });
    return {
      path: toProjectRelative(filePath),
      action,
      bytes,
      lines: countLines(content),
      applied: true,
      directWrite: true,
      ...metadata,
    };
  }

  function dynamicDirectWriteAllowed() {
    const authority = currentAuthority();
    // Full Access decides direct writes dynamically from the current session authority:
    // no boot-time env flag required. Workspace/read-only keep their staged/blocked behavior,
    // but a server that enabled direct workspace writes at boot still honors that for non-full modes.
    if (authority && authority.accessMode === 'full') return true;
    return directWorkspaceWritesEnabled === true;
  }

  function writeProjectFileTool(args = {}) {
    // Read-only must block every mutation with its own message, BEFORE any
    // containment resolution (Phase 2: read-only blocks everything).
    const preAuth = currentAuthority();
    if (preAuth && preAuth.accessMode === 'read-only') {
      throw new Error(`Write blocked: this chat may look but not change files. The user can allow changes in the folder panel, or with /access full in the terminal${preAuth.cwd ? ` under ${preAuth.cwd}` : ''}.`);
    }
    const filePath = resolveProjectPath(args.path || '');
    assertWritableProjectFile(filePath);
    const content = String(args.content || '').replace(/\r\n/g, '\n');
    const { existed, content: before } = readExistingTextForWrite(filePath);
    const action = existed ? 'updated' : 'created';
    if (existed && before.replace(/\r\n/g, '\n') === content) {
      return { path: toProjectRelative(filePath), action: 'unchanged', unchanged: true, bytes: Buffer.byteLength(before, 'utf8'), lines: countLines(before), applied: true };
    }
    if (dynamicDirectWriteAllowed()) {
      return directWriteWorkspaceFile({ filePath, content, action });
    }
    return stagePendingWorkspaceWrite({
      filePath,
      operation: 'write_project_file',
      before,
      after: content,
      action,
    });
  }

  function replaceInProjectFileTool(args = {}) {
    const preAuth = currentAuthority();
    if (preAuth && preAuth.accessMode === 'read-only') {
      throw new Error(`Write blocked: this chat may look but not change files. The user can allow changes in the folder panel, or with /access full in the terminal${preAuth.cwd ? ` under ${preAuth.cwd}` : ''}.`);
    }
    const filePath = resolveProjectPath(args.path || '');
    assertWritableProjectFile(filePath);
    const find = String(args.find || '');
    const replace = String(args.replace || '');
    const replaceAll = args.replaceAll === true;
    if (!find) throw new Error('replace_in_project_file needs a non-empty `find` string.');
    assertWritableProjectFile(filePath);
    const content = readUtf8ProjectFile(filePath);
    const located = locateEditTarget(content, find);
    if (!located) throw new Error(describeMissingText(content, find, filePath));
    const { target, occurrences } = located;
    const replacement = located.usesCrlf ? replace.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
      : (located.wholeLines ? replace.replace(/\r\n/g, '\n') : replace);
    const expectedMatches = args.expectedMatches == null ? null : clampNumber(args.expectedMatches, 1, 1000, 1);
    if (expectedMatches != null && expectedMatches !== occurrences) {
      throw new Error(`Expected ${expectedMatches} matches in ${toProjectRelative(filePath)}, but found ${occurrences}.`);
    }
    // Changing the first of several matches is how the wrong line gets edited.
    if (occurrences > 1 && !replaceAll && expectedMatches == null) {
      throw new Error(`That text appears ${occurrences} times in ${toProjectRelative(filePath)}. Include more surrounding lines so it matches only one place, or set replaceAll to true.`);
    }
    const firstIndex = content.indexOf(target);
    const next = replaceAll
      ? content.split(target).join(replacement)
      : `${content.slice(0, firstIndex)}${replacement}${content.slice(firstIndex + target.length)}`;
    if (next === content) throw new Error(`That edit would leave ${toProjectRelative(filePath)} unchanged.`);
    const bytes = Buffer.byteLength(next, 'utf8');
    if (bytes > MAX_TOOL_WRITE_BYTES) {
      throw new Error(`Refusing to write ${formatBytes(bytes)} to ${toProjectRelative(filePath)}. Keep tool writes under ${formatBytes(MAX_TOOL_WRITE_BYTES)}.`);
    }
    const metadata = {
      replaced: replaceAll ? occurrences : 1,
      remainingMatches: replaceAll ? 0 : Math.max(0, occurrences - 1),
    };
    if (dynamicDirectWriteAllowed()) {
      return directWriteWorkspaceFile({ filePath, content: next, action: 'updated', metadata });
    }
    return stagePendingWorkspaceWrite({
      filePath,
      operation: 'replace_in_project_file',
      before: content,
      after: next,
      action: 'updated',
      metadata,
    });
  }

  function insertInProjectFileTool(args = {}) {
    const preAuth = currentAuthority();
    if (preAuth && preAuth.accessMode === 'read-only') {
      throw new Error(`Write blocked: this chat may look but not change files. The user can allow changes in the folder panel, or with /access full in the terminal${preAuth.cwd ? ` under ${preAuth.cwd}` : ''}.`);
    }
    const filePath = resolveProjectPath(args.path || '');
    assertWritableProjectFile(filePath);
    let text = String(args.text || '').replace(/\r\n/g, '\n');
    const position = String(args.position || 'end').trim().toLowerCase();
    const anchor = args.anchor == null ? '' : String(args.anchor);
    const lineAware = args.lineAware === true;
    const expectedMatches = args.expectedMatches == null ? null : clampNumber(args.expectedMatches, 1, 1000, 1);
    if (!text) throw new Error('insert_in_project_file needs non-empty `text`.');
    assertWritableProjectFile(filePath);
    const content = readUtf8ProjectFile(filePath);
    let next = content;
    let anchorMatches = 0;

    if (lineAware && (position === 'start' || position === 'end')) {
      const trimmed = text.replace(/^\n+/, '').replace(/\n+$/, '');
      if (position === 'start') {
        text = content ? `${trimmed}\n` : trimmed;
      } else {
        const prefix = content && !content.endsWith('\n') ? '\n' : '';
        text = `${prefix}${trimmed}`;
      }
    }

    // Two lines glued into one is the classic way an insert breaks a file.
    const separate = (before, added, after) => {
      const startsLine = !before || before.endsWith('\n');
      const endsLine = !after || /^\r?\n/.test(after);
      const looksLikeLines = added.includes('\n') || /^\s*[\w#@"'`<{/*-].{7,}$/.test(added);
      if (!looksLikeLines) return added;
      let out = added;
      if (!startsLine && endsLine && !/^\s/.test(out)) out = `\n${out}`;
      if (startsLine && after && !endsLine && !/\s$/.test(out)) out = `${out}\n`;
      return out;
    };
    const located = position === 'before' || position === 'after' ? (anchor ? locateEditTarget(content, anchor) : null) : null;
    const splitAt = position === 'start' ? 0 : position === 'end' ? content.length
      : located ? content.indexOf(located.target) + (position === 'after' ? located.target.length : 0) : -1;
    if (splitAt >= 0) text = separate(content.slice(0, splitAt), text, content.slice(splitAt));

    if (content.includes('\r\n')) text = text.replace(/\r?\n/g, '\r\n');
    if (position === 'start') {
      next = `${text}${content}`;
    } else if (position === 'end') {
      next = `${content}${text}`;
    } else if (position === 'before' || position === 'after') {
      if (!anchor) throw new Error(`insert_in_project_file needs \`anchor\` when position is ${position}.`);
      if (!located) throw new Error(describeMissingText(content, anchor, filePath).replace('target text', 'anchor text'));
      anchorMatches = located.occurrences;
      if (expectedMatches != null && expectedMatches !== anchorMatches) {
        throw new Error(`Expected ${expectedMatches} anchor match${expectedMatches === 1 ? '' : 'es'} in ${toProjectRelative(filePath)}, but found ${anchorMatches}.`);
      }
      next = `${content.slice(0, splitAt)}${text}${content.slice(splitAt)}`;
    } else {
      throw new Error('insert_in_project_file position must be start, end, before, or after.');
    }

    const bytes = Buffer.byteLength(next, 'utf8');
    if (bytes > MAX_TOOL_WRITE_BYTES) {
      throw new Error(`Refusing to write ${formatBytes(bytes)} to ${toProjectRelative(filePath)}. Keep tool writes under ${formatBytes(MAX_TOOL_WRITE_BYTES)}.`);
    }
    const metadata = {
      inserted: text.split('\n').length,
      textPreview: truncateText(text.replace(/^\n+/, '').replace(/\n+$/, ''), 1200),
      position,
      anchor: anchor || null,
      anchorMatches,
      lineAware,
    };
    if (dynamicDirectWriteAllowed()) {
      return directWriteWorkspaceFile({ filePath, content: next, action: 'updated', metadata });
    }
    return stagePendingWorkspaceWrite({
      filePath,
      operation: 'insert_in_project_file',
      before: content,
      after: next,
      action: 'updated',
      metadata,
    });
  }

  function listPendingWorkspaceWritesTool() {
    pruneExpiredPendingWorkspaceWrites();
    return {
      pending: [...pendingWorkspaceWrites.values()].map(publicPendingWorkspaceWrite),
      count: pendingWorkspaceWrites.size,
      directWritesEnabled: dynamicDirectWriteAllowed(),
    };
  }

  function approvePendingWorkspaceWriteTool(args = {}) {
    pruneExpiredPendingWorkspaceWrites();
    const id = String(args.id || args.pendingWriteId || '').trim();
    if (!id) throw new Error('approve_pending_workspace_write needs an id.');
    const pending = pendingWorkspaceWrites.get(id);
    if (!pending) throw new Error(`Pending workspace write ${id} was not found or has expired.`);
    assertWritableProjectFile(pending.filePath);
    const current = readExistingTextForWrite(pending.filePath);
    const currentHash = sha256Text(current.content);
    if (currentHash !== pending.baseHash) {
      throw new Error(`${pending.path} changed after the pending write was staged. Review and restage the edit.`);
    }
    aroundWrite(pending.filePath, () => {
      fs.mkdirSync(path.dirname(pending.filePath), { recursive: true });
      assertWritableProjectFile(pending.filePath);
      fs.writeFileSync(pending.filePath, pending.after, 'utf8');
    });
    pendingWorkspaceWrites.delete(id);
    persistPendingWorkspaceWrites();
    return {
      ...publicPendingWorkspaceWrite(pending),
      pendingApproval: false,
      applied: true,
      approved: true,
      currentExisted: current.existed,
    };
  }

  function denyPendingWorkspaceWriteTool(args = {}) {
    pruneExpiredPendingWorkspaceWrites();
    const id = String(args.id || args.pendingWriteId || '').trim();
    if (!id) throw new Error('deny_pending_workspace_write needs an id.');
    const pending = pendingWorkspaceWrites.get(id);
    if (!pending) throw new Error(`Pending workspace write ${id} was not found or has expired.`);
    pendingWorkspaceWrites.delete(id);
    persistPendingWorkspaceWrites();
    return {
      ...publicPendingWorkspaceWrite(pending),
      pendingApproval: false,
      applied: false,
      denied: true,
    };
  }

  async function runNodeCheckTool(args = {}) {
    const filePath = resolveProjectPath(args.path || 'server.js');
    assertWritableProjectFile(filePath);
    const authority = currentAuthority();
    const commandCwd = authority && authority.cwd ? authority.cwd : projectRoot;
    try {
      const { stdout, stderr } = await execFileText('node', ['--check', filePath], {
        cwd: commandCwd,
        timeout: TOOL_COMMAND_TIMEOUT_MS,
      });
      return {
        path: toProjectRelative(filePath),
        ok: true,
        stdout: truncateText(String(stdout || '').trim()),
        stderr: truncateText(String(stderr || '').trim()),
      };
    } catch (error) {
      return {
        path: toProjectRelative(filePath),
        ok: false,
        stdout: truncateText(String(error?.stdout || '').trim()),
        stderr: truncateText(String(error?.stderr || error?.message || '').trim()),
      };
    }
  }

  loadPendingWorkspaceWrites();

  return {
    toProjectRelative,
    resolveProjectPath,
    explainMissing,
    isProbablyTextFile,
    isSecretBearingProjectFile,
    assertReadableProjectFile,
    readUtf8ProjectFile,
    listProjectFilesTool,
    readProjectFileTool,
    readWorkspaceDownload,
    readProjectFileAroundMatchTool,
    searchProjectTextTool,
    ensureWritableTextPath,
    assertWritableProjectFile,
    writeProjectFileTool,
    replaceInProjectFileTool,
    insertInProjectFileTool,
    checkFileSyntaxTool: (requestedPath) => checkFileSyntax(resolveProjectPath(requestedPath)),
    listPendingWorkspaceWritesTool,
    approvePendingWorkspaceWriteTool,
    denyPendingWorkspaceWriteTool,
    runNodeCheckTool,
  };
}

module.exports = {
  createProjectToolsApi,
};
