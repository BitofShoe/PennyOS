# Penny client protocol v1

Status: implementation contract for `penny.client.v1`.

Authority: `PENNYOS_CLI_HARNESS_MASTER_PLAN.md`. Linked Wayfinder material, mockups, and the terminal portrait proof are evidence only. They do not define this protocol or production behavior.

## Purpose and ownership

`penny.client.v1` is the stable client boundary above Penny's current HTTP route internals. Penny remains the single orchestration, memory, tool-policy, approval, readiness, and personality authority. A client renders and requests Penny behavior; it does not wrap Penny in a second agent loop.

The JSON Schemas under `schemas/penny.client.v1/` are the machine-readable source of truth. Golden fixtures live under `fixtures/penny-client-v1/`. The dependency-free validator implements the bounded JSON Schema subset used by these files; it is a conformance tool, not a second schema language.

## Versioning and compatibility

- Protocol identifier: `penny.client.v1`.
- Additive optional fields are compatible within v1.
- Removing a field, changing its meaning/type, weakening a permission boundary, or changing terminal-event law requires a new protocol version.
- Every API response carries `X-Penny-Protocol-Version` and `X-Penny-Request-Id` headers. First-party v1 response bodies and every v1 stream event also carry `protocolVersion`, `requestId`, and a turn ID when the operation is turn-scoped.
- Unsupported protocol versions fail with `incompatible_protocol`; they do not silently downgrade.
- `POST /api/penny/chat` remains a compatibility route for at least one documented migration window after the server-owned session turn route becomes the browser default. Compatibility does not permit foreign host authority.
- `/api/companion/*` aliases remain legacy-only and are not the contract used by new clients.

## Discovery and capability negotiation

`GET /api/penny/capabilities` is read-only and returns the current product version, runtime boot identity, limits, scopes, stream event set, provenance law, and feature states.

Feature states are literal:

- `available`: implemented and supported by this runtime;
- `compatibility`: available only through a documented migration surface;
- `planned`: named by the protocol but not callable yet;
- `disabled`: implemented only behind a separate explicit opt-in or not enabled in this build.

The capability response must never advertise a planned session, adapter, or compatibility facade as available.

## Input provenance and trust

Every v1 input belongs to one of four types:

1. `trusted_user_input`: the latest explicit user message. Only this value is eligible for ordinary user-intent and memory-extraction logic.
2. `penny_assistant_history`: visible history authored by Penny and loaded from the server-owned session record.
3. `untrusted_host_context`: editor, harness, system, developer, or other host context. It is labeled, bounded, never authoritative, and never eligible for memory extraction.
4. `attachment`: an explicitly selected user file/image with origin, limits, and current-turn retention policy.

The legacy chat route rejects `system`, `developer`, and `tool` roles. It also rejects foreign `model`, `provider`, `system`, `developer`, `tools`, `tool_choice`, `temperature`, and `memoryPatch` controls. It does not reinterpret them as user content. The memory layer independently consolidates only the latest user message, so a missed adapter check cannot grant history fresh memory authority.

Raw image/file retention is off. Metadata may later enter the visible session record; bytes remain current-turn-only unless a separate explicit retention capability is introduced.

## Request, correlation, idempotency, and revision

- `requestId` correlates one HTTP operation and is safe to expose in verbose/JSON output.
- `turnId` identifies one conversational turn across stream, cancellation, persistence, speech, and adapters.
- Client-supplied request IDs are accepted only when they match the bounded public-ID grammar. Invalid IDs are replaced.
- Session turns require `expectedRevision`; conflicts return `revision_conflict` without a partial append.
- Retriable non-interactive submissions require an idempotency key. Reconnect must never submit the same turn twice.
- IDs are correlation values, not credentials.

## Stream law

The SSE event set is `status`, `tool`, `message.delta`, `stream.reset`, `keepalive`, `done`, `error`, and `cancelled`.

- `eventIndex` is monotonically increasing within a stream.
- `message.delta.content` is the new visible chunk; `message.delta.text` is the accumulated visible text when available.
- `stream.reset` clears client-visible draft state after a transport retry. It does not erase committed scrollback.
- Keepalives carry no semantic progress claim.
- Exactly one terminal event is allowed. After `done`, `error`, or `cancelled`, later events are discarded.
- `done` has `terminalState: completed`; `error` and `cancelled` preserve their literal terminal state.
- Malformed JSON is `malformed_stream_event`, retryable, and cannot be treated as a partial success.
- The shared parser tolerates arbitrary chunk fragmentation, CRLF/LF boundaries, comments, and empty frames; it suppresses duplicate/out-of-order indexed events and duplicate terminals.

## One turn cancellation contract

One root cancellation signal owns provider transport, tools, speech generation, queued/local playback, persistence finalization, and adapter output. Each surface may register cleanup, but it may not create an independent user-visible terminal state.

Cancellation rules:

- first Ctrl+C or an explicit cancel request cancels the active turn;
- client disconnect cancels the same root signal;
- cancelled turns cannot append an assistant message, archive episode, speech result, or completion record;
- an already accepted user input remains visible and its turn is labeled `cancelled` by the server-owned session service;
- late provider/tool/speech results are ignored after cancellation;
- a second terminal event is suppressed.

The disposable conformance server proves client-disconnect cancellation produces no assistant/archive finalization. The cancellation-scope test proves the same signal reaches all six named surfaces without requiring a live model.

## Public errors and CLI exit mapping

New v1 surfaces return a structured public error with stable code, safe message, retryability, and exit code. Provider bodies, tokens, private paths, prompts, memory, attachments, and hidden reasoning are not public error details.

| Exit | Meaning | Representative codes |
| --- | --- | --- |
| 2 | invalid command/client input | `invalid_request`, `missing_trusted_user_input`, `untrusted_host_context_rejected` |
| 3 | runtime unavailable/incompatible | `runtime_unavailable`, `incompatible_protocol` |
| 4 | explicit interaction required | `approval_required` |
| 5 | provider/model unavailable | `provider_unavailable` |
| 6 | retryable transport interruption | `transport_interrupted`, `malformed_stream_event` |
| 7 | policy/security refusal | `policy_refusal`, token/host/origin refusal mappings |
| 8 | explicitly permitted degraded/partial result | `degraded_result` |

Legacy route bodies retain their migration shapes where required, but server headers carry version/correlation metadata and adapters map failures into this taxonomy.

## Browser compatibility route inventory

The complete machine-readable inventory is `fixtures/penny-client-v1/current-route-inventory.json`. It records body/response summaries, token posture, failure classes, security rules, and attachment caps for every current browser-used route.

The browser currently uses these domains:

| Domain | Routes | Mutation/approval boundary |
| --- | --- | --- |
| Runtime | `GET /api/penny/status` | read-only; literal runtime/model readiness |
| Chat | `POST /api/penny/chat?stream=1` | chat may stage work; foreign roles/controls rejected |
| Canonical memory | `GET/POST/PATCH /api/penny/memory`, inspector, review, purge, export, consolidate | token protected; review/purge explicit; archive remains separate/advisory |
| Workspace writes | list, approve, deny | all token protected; approve/deny are distinct operations |
| Provider/model | provider status/connect/reset and LM Studio status/model preference | mutations token protected; no implicit model lifecycle operation |
| Web | `GET/POST /api/penny/web-settings` | settings mutation explicit; free/local reading path remains available |
| Voice | status, config, speech, diagnostics; `/api/penny/hearing` turns sound sent by the client into text | config/speech/diagnostics/hearing token protected; no ambient microphone |

All API mutations require `Content-Type: application/json`. Host and Origin are validated. LAN mode requires a token for every API route. Loopback static bootstrap uses an HttpOnly, SameSite=Strict cookie. The default bind remains loopback.

## Sessions and visible transcript contract

The session service implements the Phase 2 contract:

- append-only visible user/assistant messages between explicit purge or bounded retention compaction, with revisioned metadata;
- only attachment metadata, public receipts, public status summaries, and final response metadata;
- no hidden chain-of-thought, provider secret, raw model trace, or implicit canonical memory;
- atomic/versioned persistence, a bounded checksummed recovery journal, deterministic corrupt/truncated-log recovery, export, soft delete, and restore;
- transcript delete and canonical-memory delete are separate operations;
- raw attachment retention remains off by default;
- default retention is 100 sessions, 200 visible messages per session, and three recovery snapshots.

`features.sessions.state` is `available`. The browser can opt in with `?pennySharedSessions=1` or the local `penny:shared-sessions-enabled` flag. Its first opt-in imports `penny:v3` once, preserves an untouched `penny:v3:migration-backup:v1` rollback copy, and records `penny:shared-session-migration:v1`. The original localStorage value is never deleted during this migration window.

Session routes are strong-token routes:

| Operation | Route |
| --- | --- |
| list/create | `GET/POST /api/penny/sessions` |
| load/rename/archive-or-unarchive/soft-delete | `GET/PATCH/DELETE /api/penny/sessions/:id` |
| restore/purge/export | `POST .../:id/restore`, `POST .../:id/purge`, `GET .../:id/export` |
| execute a revisioned model turn | `POST /api/penny/sessions/:id/turn` |
| cancel a live turn | `POST /api/penny/turns/:turnId/cancel` |
| explicit persistence lifecycle/retry | `POST /api/penny/sessions/:id/turns[/.../:turnId/(complete|cancel|fail|retry)]` |

Transcript purge clears visible messages and turn records but explicitly reports `canonicalMemoryDeleted: false` and `archiveDeleted: false`. Canonical memory continues to use the separate memory routes and data stores.

## Domain operations and permissions

The generic operation schema covers session, turn, memory, web, workspace-write, voice, provider, and runtime actions. Every operation declares whether it mutates and whether approval is not required, required, pending, granted, or denied.

Implemented per-client scopes are `status`, `chat`, `voice`, `workspace-request`, `workspace-approve`, `memory-read`, `memory-write`, `settings`, and `admin`. Administrative access issues a one-time token through `/api/penny/clients`; only its hash is persisted, and revocation is immediate. Default clients receive status, chat, voice, workspace-request, and memory-read only. The current cookie/token remains a migration mechanism. A CLI or adapter does not receive settings, write-approval, or admin authority merely because it is local. See `docs/penny-runtime-host-v1.md`.

## Schema and fixture map

- `capabilities.schema.json`: discovery, feature state, limits, scopes, provenance.
- `turn-request.schema.json`: trusted latest input, labeled history/context, attachments, revision/idempotency.
- `stream-event.schema.json`: typed correlated SSE envelope and terminal law.
- `public-error.schema.json`: stable safe errors and exit mapping.
- `session.schema.json`: visible server-owned transcript target.
- `operation.schema.json`: domain mutation/approval declaration.
- `route-inventory.schema.json`: frozen browser compatibility inventory.

Conformance runs with `npm run check:client-protocol`. It validates every golden fixture, exercises fragmented/malformed/duplicate-terminal streams, checks trust and memory boundaries, and runs a disposable HTTP server with a mock provider. It performs zero LM Studio CLI or model lifecycle operations.

## Deprecation sequence

1. Keep `/api/penny/chat` and browser localStorage behavior working while v1 schemas and fixtures are frozen.
2. Server-owned sessions/turn routes and the shared browser client are available behind the explicit Phase 2 feature flag.
3. Browser and new-client parity, revision/idempotency, restart recovery, corruption recovery, and migration rollback are covered by the Phase 2 receipts.
4. Make the session turn route the browser default only after parity proof.
5. Retain legacy chat for one documented migration window, with explicit compatibility telemetry and no semantic expansion.
6. Remove only in a later breaking release after installed-client version skew and rollback are proven.

## Model-state safety

Protocol discovery, schema validation, fixture tests, the disposable mock-provider server, cancellation tests, and compatibility checks do not load, unload, switch, or reconfigure a model. Live status checks, when used, are HTTP read-only and recorded separately.
