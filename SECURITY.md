# Security

## Supported Model

Penny is a local companion app. It is not designed to be hosted on the public internet.

## Defaults

- Server bind host: `127.0.0.1`
- LAN sharing: off
- Phone access: off; when on, a separate port for paired phones only, home network only, without access to settings ([docs/penny-phone.md](./docs/penny-phone.md))
- API token: required for LAN mode and sensitive local mutations
- Host and Origin validation: enabled for `/api/*`
- JSON content type required for API mutations
- Workspace writes: pending approval by default
- Memory read/inspector/export routes: local token required by default
- Memory mutation/review/purge/consolidation routes: local token required by default
- OpenAI provider setup routes: local token required by default, API key redacted from responses
- Model changes and voice generation routes: local token required by default
- CLI integration PATH changes: exact bundled executable, settings scope, short-lived one-use dry-run confirmation
- Secret-bearing project file reads: blocked by default, while `.env.example` remains readable
- Web reading/search: off by default
- Private-network web fetches: blocked by default
- Frontend third-party asset calls: blocked by guard

## Security-Relevant Environment Variables

- `PENNY_LAN_SHARE=1` binds to `0.0.0.0` and prints LAN URLs.
- `PENNY_API_TOKEN` sets the token required for LAN API calls.
- `PENNY_ALLOWED_HOSTS` adds comma-separated allowed Host names.
- `PENNY_REQUIRE_API_TOKEN=1` requires the API token for all `/api/*` routes.
- `PENNY_API_ALLOW_LOCAL_NO_TOKEN=1` deliberately keeps loopback API routes tokenless even when they would normally require the configured local token. Leave it off for consumer builds.
- `PENNY_OPENAI_FACADE=1` enables the reduced-fidelity `/v1/models`, `/v1/chat/completions`, and warning routes. They always require a Penny token and independently require a loopback socket, Host, and Origin.
- `PENNY_ENABLE_DIRECT_WORKSPACE_WRITES=1` lets write tools apply bytes directly.
- `PENNY_WEB_SEARCH_ENABLED=1` enables public web search/read tools.
- `PENNY_WEB_ALLOW_PRIVATE_NET=1` allows deliberate local/private network web fetches.
- `PENNY_MODEL_PROVIDER=openai_cloud` plus `PENNY_LMSTUDIO_API_KEY` routes model calls through the OpenAI API. This is opt-in cloud mode, not the local/private default.

Pending workspace edits are stored only in ignored local state at `data/penny-pending-workspace-writes.json`. They remain approval-gated, expire by TTL, and re-check the base file hash before applying.

Structured turn and approval receipts are content-free by construction. They may contain non-secret correlation IDs, component versions, lane/provider/model labels, tool name/status, timing, terminal state, and approval decision, but exclude prompts, replies, patches, paths, attachment content, memory text, and secrets. `penny doctor bundle` separately previews every support-bundle category before export. See [data and diagnostics](docs/penny-data-diagnostics.md).

## Loopback Trust Boundary

By default, Penny trusts localhost only for ordinary non-sensitive local GET routes. Memory reads, memory inspector, memory export, memory mutations/review/purge/consolidation, workspace-write approvals, model changes, provider setup, and voice generation require the local token by default. LAN clients do not get loopback trust: `PENNY_LAN_SHARE=1` requires a token for every `/api/*` route.

The browser gets that token through an HttpOnly loopback bootstrap cookie. This is a web/origin and accidental-local-access boundary, not a malware boundary: software already running as you on the same machine can still interact with local loopback services. If you do not want any localhost API route trusted without a token, set `PENNY_REQUIRE_API_TOKEN=1` so every `/api/*` route requires the token too. This protects against curious local processes better, but it also makes direct API poking less convenient.

The optional OpenAI-style facade never inherits the ordinary loopback no-token exception. It requires bearer or Penny token authentication, refuses non-loopback peers even when the main UI is shared over LAN, rejects caller system/developer authority and caller-owned tools, and logs only content-free fidelity receipts. The value used as a client `apiKey` is a local Penny credential; never reuse an OpenAI Platform or other provider secret.

`PENNY_API_ALLOW_LOCAL_NO_TOKEN=1` deliberately bypasses those strong local route token checks for loopback callers only. Keep it off for consumer builds unless you are doing controlled local diagnostics.

## Cloud Provider Boundary

OpenAI cloud setup writes the API key through token-gated `/api/penny/provider/*` routes. Do not paste API keys into LAN clients you do not control, screenshots, issue reports, logs, or public docs. Cloud mode can send prompt, memory, and tool context off-device; local mode is the recommended default when privacy is the priority.

## Reporting Issues

Open a private security report through the repository's private security-reporting channel when available; otherwise contact the project maintainer privately before opening a public issue. Include:

- affected version or commit
- reproduction steps
- expected and actual behavior
- whether LAN sharing, direct writes, or private web fetches were enabled
