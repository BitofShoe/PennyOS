# PennyOS 0.1.4 release notes

Status: candidate release notes; final publication requires the remaining signed-package and human installed-terminal gates in the release receipt.

## New consumer surfaces

- Native `penny.exe` with interactive chat, one-shot ask, shared sessions, memory, web, workspace-write approval, voice, model/provider settings, runtime control, PATH repair, completion, diagnostics, and deterministic JSON/JSONL modes.
- One verified shared runtime host for desktop, CLI, ACP, and MCP, with exact identity checks, crash/stale-state recovery, bounded idle shutdown, and redacted rotating logs.
- Stable ACP v1 adapter, bounded MCP profiles, installed DSH read-only integration, and an opt-in reduced-fidelity OpenAI Chat Completions facade.
- Settings -> CLI and integrations with secret-free runtime/version/fidelity/activity posture and reviewed current-user PATH enable/disable.
- `penny doctor bundle` preview/export with an explicit privacy manifest.

## Data and security

- Server-owned transcript retention is bounded to 100 sessions and 200 visible messages per session; raw attachment bytes are not retained.
- Transcript purge/delete, canonical memory, and advisory archive are separate operations with revision checks and restart-safe persistence.
- Client credentials are hash-only at rest. Sensitive mutations use explicit scopes; CLI mutations use unique one-use credentials.
- API Host/Origin/content-type enforcement, loopback/LAN policy, provider-error redaction, content-free turn/approval receipts, and local support-bundle exclusions are release-tested.
- CycloneDX 1.6 SBOM and locked npm/Cargo license inventory ship with the package candidate.

## Terminal experience

- Scroll-native bounded live region, durable scrollback, responsive 120/80/60-column layouts, Unicode/no-color/non-TTY coverage, typed fallbacks, neutral approval focus, and eight hand-authored 18×14 mood atlases.
- `--verbose` and machine output expose content-free request/session/turn correlation IDs.

## Upgrade, rollback, and retention

The installer replaces binaries while preserving per-user app data. Shared runtime version conflicts fail closed instead of killing a mismatched runtime. Repair reinstalls package files; PATH registration remains a separate current-user action. If an upgrade fails, stop the matching runtime, uninstall the current package while retaining data, install the previous trusted package, then launch `penny status`. Do not overlay an older installer on a newer package because it cannot remove newer-only files. Memory/config/transcripts remain in app data by default, and full purge is a separate documented action.

Known pre-publication gates are recorded in `docs/release-checklist.md`; a candidate build must not be called final merely because source tests or an unsigned local installer pass.
