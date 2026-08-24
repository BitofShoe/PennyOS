# Penny ACP compatibility contract

`penny acp` is PennyOS's full-fidelity agent transport. It speaks newline-delimited JSON-RPC 2.0 over stdin/stdout and delegates every conversation to the same loopback `penny.client.v1` runtime used by the desktop and native CLI. It does not create another model loop, memory store, transcript store, provider policy, or workspace policy.

## Version pin and upgrade policy

The reviewed compatibility target on 2026-08-24 is stable ACP wire protocol **v1**. The conformance dependency is pinned exactly to `@agentclientprotocol/sdk` **1.4.0** and its peer `zod` **4.4.3** in `package-lock.json`. The SDK is a development-only validator; the shipped adapter is dependency-free and the packaged runtime excludes `node_modules`.

ACP v2 remains draft/experimental and is not a Penny compatibility claim. An ACP upgrade must be explicit: review the upstream protocol and release notes, update the exact SDK/schema pins, rerun the official-SDK and independent raw-client suites, rerun adversarial authority tests, rebuild the consumer package, and record a new compatibility receipt. Semver ranges and silent wire upgrades are not allowed.

Primary current-spec references:

- <https://github.com/agentclientprotocol/agent-client-protocol>
- <https://github.com/agentclientprotocol/typescript-sdk>
- <https://agentclientprotocol.com/updates>

## Supported stable v1 surface

| ACP method or event | Penny mapping | Boundary |
| --- | --- | --- |
| `initialize` | Stable v1 negotiation and explicit capabilities | Returns v1 when the requested version is unsupported so the client can disconnect honestly. |
| `session/new` | Creates a server-owned Penny transcript | MCP servers and additional directories are rejected because they are not advertised. |
| `session/load` | Loads and replays user/assistant chunks | Replay comes from the canonical transcript route. |
| `session/list` | Lists up to 100 current Penny sessions | No cursor is advertised; a supplied cursor fails explicitly. |
| `session/resume` | Reattaches without replay | Does not copy or fork memory. |
| `session/close` | Cancels active work and releases adapter state | Does not delete the transcript. |
| `session/prompt` | Streams through the shared Penny turn route | Text and `resource_link` are accepted; links are labeled but never fetched implicitly. |
| `session/update` | Agent chunks, tool starts, tool completions, mode changes, and transcript replay | Tool provenance is labeled as Penny runtime output. |
| `session/request_permission` | Review of newly staged workspace writes | Offers allow-once or reject-once only. A unique `workspace-approve` credential is issued and revoked around the exact decision. |
| `session/cancel` | Shared turn-registry cancellation | Uses a caller-chosen bounded turn ID and also aborts the loopback stream. |
| `session/set_mode` | Penny local mode | Any unadvertised mode fails with invalid params. |

Penny advertises no client filesystem, terminal, MCP-server, audio, image, embedded-resource, provider-management, or additional-directory authority. Supplying client filesystem or terminal capabilities during initialization does not grant the agent either capability. Unknown and unadvertised methods return standard JSON-RPC method/parameter errors.

## Content and extension metadata

Text blocks enter Penny as explicit user text. A `resource_link` becomes a plainly labeled reference string; Penny does not read its URI. Image, audio, and embedded-resource blocks fail because those ACP prompt capabilities are false. This is intentionally narrower than the native CLI's explicit `--attach` surface until ACP attachment transport has its own bounded persistence and privacy proof.

Penny extension metadata lives below `_meta.pennyos` and labels the loopback boundary, `penny.client.v1` authority, turn ID, runtime readiness where available, and the absence of filesystem/terminal authority. Clients must not treat extension metadata as permission.

## Interoperability evidence and claim limit

`test/penny-acp-adapter.test.js` runs two independent client implementations:

1. the pinned official ACP TypeScript SDK, covering initialize, capability negotiation, new/load/list/resume/close, prompt streaming, mode updates, cancellation, and schema validation;
2. a dependency-free raw JSON-RPC client, covering parse errors, unknown methods, invalid parameters, and attempts to obtain filesystem or terminal authority.

The permission fixture separately proves that a newly staged write remains inert until the client selects allow-once and that the decision uses a distinct action token whose broker revokes it. The native CLI end-to-end test proves `penny acp` launches the packaged script and revokes its least-privilege base credential when stdio closes.

This is a two-client **protocol implementation** claim, not a claim that two third-party graphical ACP products have been certified. Product-specific compatibility must name the exact client and version and receive its own receipt.
