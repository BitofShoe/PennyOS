export const SHARED_SESSION_FLAG_KEY = 'penny:shared-sessions-enabled';
export const SHARED_SESSION_MIGRATION_KEY = 'penny:shared-session-migration:v1';
export const SHARED_SESSION_BACKUP_KEY = 'penny:v3:migration-backup:v1';

function randomId(prefix = 'client') {
  const uuid = globalThis.crypto?.randomUUID?.().replace(/-/g, '') || Math.random().toString(36).slice(2);
  return `${prefix}_${uuid}`;
}

function readJsonStorage(storageRef, key) {
  try {
    const raw = storageRef?.getItem?.(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function isSharedSessionFeatureEnabled({ locationRef = globalThis.location, storageRef = globalThis.localStorage } = {}) {
  const params = new URLSearchParams(String(locationRef?.search || ''));
  const explicit = params.get('pennySharedSessions');
  if (explicit === '0') {
    try { storageRef?.setItem?.(SHARED_SESSION_FLAG_KEY, '0'); } catch {}
    return false;
  }
  if (explicit === '1') {
    try { storageRef?.setItem?.(SHARED_SESSION_FLAG_KEY, '1'); } catch {}
    return true;
  }
  // On unless this browser opted out, so chats are listed and shared with the CLI.
  try { return storageRef?.getItem?.(SHARED_SESSION_FLAG_KEY) !== '0'; } catch { return true; }
}

export function createSharedSessionClient({
  apiFetch,
  storageRef = globalThis.localStorage,
  locationRef = globalThis.location,
  now = () => new Date(),
  createId = randomId,
} = {}) {
  if (typeof apiFetch !== 'function') throw new TypeError('createSharedSessionClient requires apiFetch');
  let enabled = isSharedSessionFeatureEnabled({ locationRef, storageRef });
  let active = null;

  async function readJsonResponse(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data?.error?.message || data?.error || `Session request failed: ${response.status}`);
      error.statusCode = response.status;
      error.code = data?.error?.code || data?.code || 'session_request_failed';
      error.details = data?.error?.details || {};
      throw error;
    }
    return data;
  }

  function preserveLegacySnapshot(sourceKey = 'penny:v3') {
    try {
      if (storageRef?.getItem?.(SHARED_SESSION_BACKUP_KEY)) return true;
      const raw = storageRef?.getItem?.(sourceKey);
      if (!raw) return false;
      storageRef.setItem(SHARED_SESSION_BACKUP_KEY, raw);
      return true;
    } catch {
      return false;
    }
  }

  function recordMigration(session, sourceKey = 'penny:v3') {
    try {
      storageRef?.setItem?.(SHARED_SESSION_MIGRATION_KEY, JSON.stringify({
        schema: 'penny.localstorage-migration.v1',
        sourceKey,
        backupKey: SHARED_SESSION_BACKUP_KEY,
        sourceRetained: true,
        reversible: true,
        sessionId: session.id,
        revision: session.revision,
        migratedAt: now().toISOString(),
      }));
    } catch {}
  }

  async function bootstrap({ sessionId, messages = [], title = 'Imported browser chat', sourceKey = 'penny:v3' } = {}) {
    if (!enabled) return { enabled: false, session: null, migrated: false };
    const capabilities = await readJsonResponse(await apiFetch('/api/penny/capabilities'));
    if (capabilities.features?.sessions?.state !== 'available') {
      const error = new Error('Shared sessions are not available from this Penny runtime.');
      error.code = 'sessions_unavailable';
      throw error;
    }
    const id = String(sessionId || '').trim();
    if (!id) throw new Error('Shared session bootstrap requires sessionId.');
    let session = null;
    let migrated = false;
    const existingResponse = await apiFetch(`/api/penny/sessions/${encodeURIComponent(id)}`);
    if (existingResponse.ok) {
      session = (await existingResponse.json()).session;
    } else if (existingResponse.status === 404) {
      preserveLegacySnapshot(sourceKey);
      const migration = await readJsonResponse(await apiFetch('/api/penny/sessions/migrate-localstorage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey, sessionId: id, title, messages }),
      }));
      session = migration.session;
      migrated = true;
      recordMigration(session, sourceKey);
    } else {
      await readJsonResponse(existingResponse);
    }
    active = session ? { id: session.id, revision: session.revision } : null;
    return { enabled: true, session, migrated, sourceRetained: true, reversible: true };
  }

  async function revisionOf(sessionId) {
    if (!enabled) return null;
    const response = await apiFetch(`/api/penny/sessions/${encodeURIComponent(sessionId)}`);
    return response.ok ? Number((await response.json()).session?.revision) : null;
  }

  async function createSession({ sessionId, title = 'New chat', cwd = '' } = {}) {
    if (!enabled) return null;
    const data = await readJsonResponse(await apiFetch('/api/penny/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, title, source: 'browser', ...(cwd ? { cwd } : {}) }),
    }));
    active = { id: data.session.id, revision: data.session.revision };
    return data.session;
  }

  function prepareTurn({ sessionId, revision, body = {} } = {}) {
    if (!enabled || !active) return null;
    const id = String(sessionId || active.id || '').trim();
    const expectedRevision = Number(revision ?? active.revision);
    if (!id || !Number.isInteger(expectedRevision)) throw new Error('Shared session turn requires an active revision.');
    const turnId = createId('turn');
    return {
      endpoint: `/api/penny/sessions/${encodeURIComponent(id)}/turn?stream=1`,
      headers: { 'X-Penny-Turn-Id': turnId },
      body: {
        ...body,
        expectedRevision,
        idempotencyKey: createId('idem'),
      },
      turnId,
    };
  }

  function acceptServerSession(session = null) {
    if (!session?.id || !Number.isInteger(Number(session.revision))) return false;
    active = { id: String(session.id), revision: Number(session.revision) };
    return true;
  }

  async function exportSession(sessionId = active?.id) {
    if (!enabled || !sessionId) return null;
    const data = await readJsonResponse(await apiFetch(`/api/penny/sessions/${encodeURIComponent(sessionId)}/export`));
    return data.export;
  }

  async function forkSession({ turnId, title, sessionId = active?.id, revision = active?.revision } = {}) {
    if (!enabled || !sessionId || !turnId || !Number.isInteger(revision)) return null;
    const data = await readJsonResponse(await apiFetch(`/api/penny/sessions/${encodeURIComponent(sessionId)}/fork`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnId, title, expectedRevision: revision }),
    }));
    return data.session;
  }

  async function purgeTranscript({ sessionId = active?.id, revision = active?.revision } = {}) {
    if (!enabled || !sessionId || !Number.isInteger(Number(revision))) return null;
    const data = await readJsonResponse(await apiFetch(`/api/penny/sessions/${encodeURIComponent(sessionId)}/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: Number(revision) }),
    }));
    acceptServerSession(data.session);
    return data;
  }

  function restoreLegacyBackup({ sourceKey = 'penny:v3' } = {}) {
    try {
      const backup = storageRef?.getItem?.(SHARED_SESSION_BACKUP_KEY);
      if (!backup) return false;
      storageRef.setItem(sourceKey, backup);
      storageRef.setItem(SHARED_SESSION_FLAG_KEY, '0');
      enabled = false;
      active = null;
      return true;
    } catch {
      return false;
    }
  }

  return {
    bootstrap,
    revisionOf,
    createSession,
    prepareTurn,
    acceptServerSession,
    exportSession,
    forkSession,
    purgeTranscript,
    preserveLegacySnapshot,
    restoreLegacyBackup,
    migrationStatus: () => readJsonStorage(storageRef, SHARED_SESSION_MIGRATION_KEY),
    isEnabled: () => enabled,
    activeSession: () => (active ? { ...active } : null),
  };
}
