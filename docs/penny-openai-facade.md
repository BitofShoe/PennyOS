# Penny OpenAI-compatible facade

Penny's OpenAI-compatible facade is an optional, loopback-only, reduced-fidelity fallback for text clients that can speak only the Chat Completions protocol. It is not Penny's internal transport and is disabled by default.

The facade advertises one agent identity, `penny-agent`. It never exposes the underlying local or cloud model ID. Every accepted request creates one canonical Penny session and one canonical Penny turn; the facade does not own another transcript, memory store, model loop, persona, or approval policy.

## Enable it explicitly

Set both values in Penny's local `.env`, then restart Penny:

```dotenv
PENNY_OPENAI_FACADE=1
PENNY_API_TOKEN=replace-with-a-long-random-local-token
```

Use the following client settings:

```text
base URL: http://127.0.0.1:4317/v1
model: penny-agent
API key: the local PENNY_API_TOKEN value
```

That API key is a local Penny credential, not an OpenAI Platform key. Do not reuse a cloud-provider secret. A separately issued Penny client credential with `status` and `chat` scopes is also accepted.

Setting `PENNY_LAN_SHARE=1`, binding Penny to a LAN address, or sending a non-loopback `Host`/`Origin` does not make these routes remotely available. The facade checks the socket peer, Host, and Origin independently and refuses non-loopback access.

## Supported subset

- `GET /v1/models`
- `GET /v1/models/penny-agent`
- `POST /v1/chat/completions`
- `GET /v1/penny/capabilities`
- text-only `user` and `assistant` messages
- one choice
- streaming and non-streaming replies
- cancellation when the client disconnects the HTTP transport

Successful responses include `X-Penny-Fidelity`, `X-Penny-Capabilities`, `X-Penny-Correlation-Id`, and `X-Penny-Session-Id` headers. Non-streaming responses and the first streaming chunk also contain a documented top-level `penny` extension object.

## Required limitations

The capability endpoint is the machine-readable authority. In particular:

- `system` and `developer` messages are refused; callers cannot replace Penny's identity or truth policy;
- caller-owned `tools`, `tool_choice`, legacy functions, and parallel tool ownership are refused; use ACP or MCP where tool and approval semantics matter;
- Penny approvals and memory review do not fit Chat Completions and are not exposed;
- each request creates a session, but Chat Completions does not expose Penny's session list/resume/retry/export/delete lifecycle;
- a Penny `stream.reset` cannot retract already emitted Chat Completions deltas, so the stream terminates with `penny_stream_reset_unsupported` instead of silently duplicating text;
- transport disconnect cancels the canonical turn, but there is no OpenAI-compatible explicit cancel route;
- images, audio, log probabilities, multiple choices, and caller-controlled response formats are outside the proven subset.
- caller sampling, token-budget, usage, service-tier, metadata, and user-tracking parameters do not replace Penny runtime policy; supplied fields are ignored and named in `penny.ignoredParameters`.

Each request emits a content-free `penny.openai-facade.receipt.v1` record to Penny's bounded runtime log. It includes the adapter tier, correlation/session identifiers, stream flag, terminal state, and public code; it does not include prompt or reply content.

## Conformance claim

`npm run check:openai-facade` exercises the translator, loopback/authentication boundary, canonical session persistence, standard errors, streaming, stream-reset refusal, and disconnect cancellation. `npm run qa:openai-facade` additionally runs the current exact `openai` Node client against a disposable Penny runtime and mock provider. No loaded local model is queried or changed.

This proves only the documented text subset. It is not complete Penny compatibility, and a client that can consume ACP or MCP should use those higher-fidelity paths instead.
