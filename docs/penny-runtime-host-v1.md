# Penny shared runtime host v1

Status: binding implementation contract for desktop and CLI runtime ownership.

PennyOS desktop and command-line clients use one loopback server. The host owns discovery, launch serialization, identity checks, recovery, scoped logs, and shutdown. A client must not start `server.js` directly or kill a process merely because it owns the configured port.

## Identity and discovery

The host writes `penny-runtime-manifest.json` atomically after the server is listening. The manifest contains the process ID, boot ID, product and protocol versions, loopback endpoint, executable path, server path, runtime root, start time, and managed-state flag. A candidate manifest is accepted only when the process is alive, all expected paths match, the endpoint is loopback, and `/api/penny/capabilities` reports the same boot ID and `penny.client.v1`.

`penny-runtime-launch.lock.json` serializes startup. Stale locks and manifests are recoverable; a healthy foreign Penny runtime or unrelated port occupant is reported and never killed. Product-version disagreement is a stable `incompatible_product_version` failure until the existing runtime is drained or the caller uses the matching app version.

## Lifecycle

`npm run penny:runtime -- ensure --json` attaches to a verified runtime or starts one. Concurrent callers converge on one boot. `inspect`, `status`, `logs`, and `stop` expose read-only inspection, status, redacted bounded logs, and exact-identity shutdown. `stop --force` escalates only after the exact manifest identity is revalidated.

Packaged Tauri launches the same host through bundled `penny-node`. Closing a window does not kill a server another client may be using; the packaged default idle timeout is five minutes. Graceful shutdown removes only the owning boot's manifest and lock. A forced crash leaves stale files that the next `ensure` repairs. NSIS uninstall invokes exact-identity host shutdown before removing files, and managed runtimes also watch their installed server path so update/removal cannot leave an orphan.

## State and logs

Packaged runtime state is per-user under Tauri app config. Source runs may set `PENNY_RUNTIME_STATE_DIR`. Runtime logs rotate at 1 MiB with five retained files. The host and `/api/penny/runtime/logs` redact authorization values, API keys, token-like fields, and the current Windows user name. Logs and manifests do not contain plaintext client credentials.

## Client credentials

Administrative access may issue a versioned client token with explicit scopes through `POST /api/penny/clients`. The token is disclosed once; only its SHA-256 hash is persisted. The default scopes are `status`, `chat`, `voice`, `workspace-request`, and `memory-read`. Settings, memory writes, approval, and admin authority are not granted by default. Revocation is immediate. Invalid, revoked, and under-scoped tokens fail before a route handler can mutate state with stable `client_token_invalid`, `client_token_revoked`, or `insufficient_scope` errors.

The existing browser/admin token is retained as a migration and local UI mechanism. Issuing an `admin` client token requires an explicit trusted call-site opt-in; ordinary API payloads cannot grant themselves admin authority.

## Proof commands

```powershell
npm run check:runtime-host
npm run tauri:build:check
npm run tauri:build
npm run tauri:clean-proof:windows -- -Installer <absolute-NSIS-installer-path>
```

The release claim additionally requires concurrent-client, crash, port-collision, stale-manifest, version-conflict, idle-shutdown, installed launch, uninstall-orphan, and before/after external-model-state receipts.
