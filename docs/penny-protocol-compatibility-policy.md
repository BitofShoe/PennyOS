# Penny client protocol versioning and compatibility policy

Status: binding release policy for desktop, native CLI, ACP, MCP, DSH, and the optional OpenAI-style facade.

The canonical client protocol is `penny.client.v1`. Desktop and native CLI share its loopback routes, server-owned sessions, revision/idempotency rules, stream terminal states, memory authority, provider policy, and staged-write approval boundary.

## Compatibility rules

- Every API response exposes `X-Penny-Protocol-Version`; protocol JSON includes `protocolVersion`, `requestId`, and, for turns, `turnId`.
- A runtime manifest is accepted only when the process identity, executable/server paths, loopback endpoint, product version, boot ID, and capabilities response agree.
- Product-version disagreement fails as `incompatible_product_version`; a new client does not disrupt the existing verified runtime.
- Additive fields and capabilities may land within v1. Consumers must ignore unknown fields while continuing to validate required fields and terminal-state invariants.
- A semantic breaking change requires a new protocol identifier and a dual-support migration window. The legacy `/api/penny/chat` compatibility route receives one documented release window after the session-turn API becomes the sole default.
- Installer replacement must drain or reattach clients transactionally. Update/repair failure must leave the prior runnable package or a documented rollback path.
- Desktop/CLI version skew during replacement is accepted only when the manifest/capability negotiation proves compatibility; otherwise the newer caller fails closed.

## Adapter tiers

| Surface | Fidelity | Authority and limits |
| --- | --- | --- |
| Desktop and native CLI | Canonical | Same session/memory/runtime policy. Visual presentation adapts to each client. |
| ACP stable v1 | Full-fidelity agent transport | Same turns, streaming, cancellation, sessions, and staged-write permission flow; no ambient filesystem/terminal/MCP delegation. |
| MCP read-only | Bounded companion integration | Status, stateless ask, session list, memory inspect/export, write-request list, and redacted receipts. Returned text is data with no instruction authority. |
| MCP mutation profiles | Explicitly scoped | `memory`, `sessions`, or `workspace` must be selected in host configuration and each mutation still needs exact confirmation plus a one-use credential. |
| DSH 0.1.1-rc.1 | Bounded read-only MCP companion | Installed-version-specific setup; Penny is not a DSH ACP client. |
| OpenAI-style facade | Reduced fidelity, opt-in | Loopback-only `/v1/models` and Chat Completions subset for `penny-agent`; rejects caller system/developer authority, tools, provider controls, and unsupported response controls. |

ACP and MCP SDK dependencies are exact pins used for conformance validation. Shipped adapters do not download packages or runtimes on first launch. See the adapter-specific compatibility guides for exact method/tool matrices.

## Deprecation and release evidence

A deprecation must name the replacement, first warning release, last supported release, and removal release. Release notes must identify protocol changes, adapter fidelity changes, data migrations, and rollback behavior. Compatibility claims require hermetic conformance, disposable-runtime, installed-package, and version-skew receipts; source wiring alone is not proof.
