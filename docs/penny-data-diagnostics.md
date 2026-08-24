# Penny data locations, retention, and diagnostics

Status: current consumer privacy and support contract.

## Data scopes are separate

| Scope | Purpose | Default retention | Delete/export boundary |
| --- | --- | --- | --- |
| Shared transcripts | Visible user/assistant conversation history | Newest 100 sessions, newest 200 visible messages per session | Session export contains transcript data; transcript purge/delete does not delete canonical memory or advisory archive. |
| Canonical explicit memory | User-approved durable facts/preferences | Until explicitly removed or purged | `penny memory inspect/export/remove/purge`; never bundled in diagnostics. |
| Advisory archive and research ledger | Reviewable continuity/retrieval support | Bounded by their own stores/policies | Separate from transcript and canonical memory; not silently promoted. |
| Attachments | Current-turn model input | Raw bytes are never retained in transcript or memory | Exports record bounded metadata only. |
| Pending workspace writes | Staged patch awaiting a decision | Until decision or TTL expiry | List/show/approve/deny; base hash is rechecked before apply. |
| Provider/config preferences | Local endpoint and feature configuration | Until changed or app data is purged | Provider secrets are server-side and redacted from responses. |
| Runtime manifest/logs | Shared-host identity and content-free diagnostics | Log rotation at 1 MiB, five files | `penny runtime logs`; logs redact token/key fields and user paths. |

Packaged Windows writable state lives under the operating system's per-user app data/config/log locations for `com.bitofshoe.pennyos`; Settings and `penny doctor` report the category without disclosing secrets. Binaries live in the PennyOS install directory. Mutable data is never intentionally mixed into that install directory. Source runs normally use ignored `data/` files or explicit `PENNY_*_FILE` overrides.

Browser `localStorage` is a shell cache and migration source, not the durable authority. Raw image data is stripped before browser persistence. Shared-session migration retains the pre-migration browser snapshot until the user chooses to remove it.

## Export and purge

- `penny sessions export ID` exports exactly one transcript with declared memory/archive boundaries.
- `penny sessions purge ID` clears visible messages/turn records for that session after revision validation; canonical memory and archive bytes are unchanged.
- `penny sessions delete ID` tombstones the transcript record; it does not imply a memory wipe.
- `penny memory export` exports explicit canonical memory only. Advisory sources are identified separately rather than blended into authority.
- `penny memory purge ... --force` is the separate explicit memory action.
- Uninstall removes app binaries and shortcuts but preserves user data by default. A complete wipe requires uninstall followed by deletion of the documented `com.bitofshoe.pennyos` app-data folders.

Retention and destructive behavior are exercised with generated long histories, revision conflicts, restart recovery, corruption fixtures, and byte-exact memory/archive canaries. A short manual pass is confidence evidence, not the primary correctness test.

## Support bundle

Run `penny doctor bundle` first. It is a preview and writes nothing. To export:

```powershell
penny doctor bundle --out .\penny-support.json
```

The bundle contains product/protocol/runtime posture, path-free check summaries, and adapter capability state. It excludes canonical memory, advisory archive, full transcripts, attachments, voice phrases/audio, private web/source content, provider secrets, absolute local paths, and runtime log text. Existing destinations are not overwritten without `--force`.

Structured runtime receipts contain non-secret product/protocol/boot/session/turn/client identifiers, lane/provider/model labels, execution path, tool name/status, first-token/total timing, terminal state, retry/idempotency state, and content-free approval decisions. They declare `contentIncluded: false`, `pathsIncluded: false`, and `secretsIncluded: false`.

## Troubleshooting without changing model state

1. Run `penny status --json` and distinguish runtime reachability from model readiness.
2. Run `penny doctor --json`; it applies no fixes and does not invoke a model lifecycle command.
3. Run `penny runtime status --json`, then `penny runtime logs` if the verified shared host is unhealthy.
4. Use Settings -> CLI and integrations for the bundled CLI/path dry-run. Refresh if the 60-second confirmation expires.
5. Use `penny doctor bundle` and review the preview before exporting.

Penny detects external provider/model state through HTTP. Release checks must not call LM Studio CLI, load/unload models, or alter the user's existing provider state.
