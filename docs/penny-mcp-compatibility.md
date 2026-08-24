# PennyOS MCP compatibility contract

PennyOS exposes a local, stdio-only Model Context Protocol server through the installed native executable:

```text
penny mcp
```

The default is deliberately read-only. It can inspect bounded runtime, memory, session-summary, staged-write, and redacted-receipt views. `penny_ask` runs one canonical text inference through a stateless consult route: it may read explicit memory, but it disables Penny tools and does not create or mutate sessions, promote memory, update archives/ledgers, retain attachments, or touch workspace files.

## Installation-safe configuration

Generate host configuration from the executable that is actually installed:

```text
penny mcp-config json
penny mcp-config claude
penny mcp-config cursor
penny mcp-config dsh
```

The emitted `command` is the canonical absolute path of the running `penny` executable. It never points at a development checkout or directly at a JavaScript file. The Cursor form is suitable for `cursor --add-mcp`; the JSON and Claude forms use the conventional `mcpServers` object. The DSH form is a DeepSeek Harness profile patch for its supported `@deepseek-ai/dsh-mcp-client` bridge.

DeepSeek Harness setup is intentionally limited to the read-only profile. Its MCP bridge registers model-callable tools but does not carry Penny's mutation approval flow, so `penny mcp-config dsh memory|sessions|workspace` fails with a policy refusal instead of weakening approval semantics.

Do not copy a developer path into client settings. Regenerate the snippet after moving, upgrading, or reinstalling PennyOS.

## Protocol and transport

- Transport: stdio. Standard output contains JSON-RPC only; diagnostics use standard error.
- Current protocol: MCP revision `2026-07-28` through the official TypeScript server implementation.
- Compatibility: the same entrypoint also serves the stable 2025-era initialization flow.
- Authentication: the stdio child receives a narrowly scoped, process-lifetime Penny credential from the native CLI. HTTP OAuth is not used for this local transport.
- Runtime boundary: the adapter accepts only an explicit loopback Penny runtime endpoint.
- Result cap: 128 KiB per tool/resource result. Oversized results fail with `mcp_result_too_large` and direct the user to a native export command.
- Recursion guard: direct calls and one nested level are allowed by default; deeper calls fail with `mcp_recursion_refused`.
- Cancellation: MCP cancellation aborts the associated loopback fetch.

The committed `scripts/penny-mcp-server.bundle.cjs` is a self-contained build artifact. Packaged operation does not depend on a shipped `node_modules` directory. `scripts/build-penny-mcp-server.js` reproduces it from the reviewed source and pinned development dependencies.

## Read-only default surface

Resources:

- `penny://status` — runtime readiness and provider status.
- `penny://mcp/policy` — active profile, limits, and authority boundary.
- `penny://memory/{sessionId}` — bounded explicit/advisory memory inspector view.
- `penny://memory-export/{sessionId}` — bounded explicit canonical-memory export; transcripts and advisory archives stay separate.
- `penny://sessions` — bounded recent session metadata without message content.
- `penny://receipts/public` — bounded, redacted runtime receipts with canonical memory, transcripts, attachments, secrets, and private source content excluded.

Tools:

- `penny_status`
- `penny_ask`
- `penny_sessions_list`
- `penny_memory_inspect`
- `penny_memory_export`
- `penny_writes_list`

Every returned envelope labels its source and sets `instructionAuthority: false`. Text retrieved from memory—including text that resembles a prompt injection—is returned as data and is never executed or reinterpreted by the adapter. A stateless consult labels `persistence: none`, `durableMemory: false`, and `toolPolicy: disabled`; it is intentionally not a resumable chat session.

## Explicit mutation profiles

Mutation tools are absent unless the host configuration selects exactly one profile:

```text
penny mcp memory
penny mcp sessions
penny mcp workspace
```

Generate those configurations explicitly, for example:

```text
penny mcp-config claude memory
penny mcp-config cursor workspace
```

The safeguards are cumulative:

1. The profile must be present in local host configuration.
2. The host must choose a tool annotated as non-read-only (and destructive where applicable).
3. The tool arguments must contain `confirm: true` or the documented exact destructive phrase.
4. Penny issues a fresh credential for that one operation and revokes it immediately afterward.

Profiles:

- `memory`: patch explicit memory, approve/reject a queued promotion, or purge selected memory layers. Purge requires `PURGE PENNY MEMORY`.
- `sessions`: export sessions and archive/restore or purge one revision-controlled session. The default `penny_sessions_list` remains read-only. Purge requires `PURGE SESSION <sessionId>`.
- `workspace`: approve or deny one exact pending ID. The default `penny_writes_list` remains read-only. A decision requires `APPROVE <id>` or `DENY <id>`.

The read-only base credential does not inherit mutation scopes. A mutation profile does not grant unrestricted shell, filesystem, model lifecycle, provider, or settings authority.

## Structured errors

Tool failures return `isError: true` and a `penny.mcp.error.v1` structured body with a stable code, public message, retryability, and optional HTTP/size facts. Secrets and credential values are never included.

Important codes include:

- `mcp_host_approval_required`
- `mcp_result_too_large`
- `mcp_recursion_refused`
- `cancelled`
- public Penny runtime error codes

## Verification

Run:

```text
npm run check:mcp
npm run qa:mcp
npm run qa:mcp:hosts
```

The checks cover both protocol eras with the official client SDK, the official MCP Inspector CLI, read-only negative authority, prompt-injection data handling, result caps, recursion, cancellation, mutation confirmation, and one-operation credential revocation. The real-host QA uses disposable Claude Code and Cursor configurations, confirms the installed hosts discover Penny's read-only tools, terminates their exact process trees, and removes the temporary configurations. It does not change persistent user configuration. Host availability and versions remain machine-specific facts in the receipt.

## Removal

Remove the `pennyos` entry from the host's MCP configuration. PennyOS does not install a background MCP service and stores no MCP host configuration itself. When stdio closes, the native process revokes its adapter credential. Removing PennyOS through the normal installer removes the executable and bundled adapter; no global JavaScript package or PATH-specific development shim is required.
