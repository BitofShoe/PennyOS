# Penny native CLI reference

Status: current release reference for the installed `penny` executable.

## Quick start

Install PennyOS, open Settings -> CLI and integrations, review the current-user PATH dry-run, then choose **Enable CLI on PATH**. Open a new PowerShell, cmd, or Windows Terminal window:

```powershell
penny --version
penny status
penny ask "Give me a short hello"
penny
```

`penny` opens interactive chat. `penny ask` performs one turn. Both attach to the same verified loopback runtime, session store, memory policy, provider policy, and approval queue as the desktop. Neither command loads, unloads, downloads, or swaps a model.

## Global options

| Option | Effect |
| --- | --- |
| `--session <ID>` | Resume one server-owned session. |
| `--new-session` | Start a new session; cannot be combined with `--session`. |
| `--attach <PATH>` | Attach a bounded image or text/code file for this turn only; repeatable. |
| `--out <PATH>` | Explicit destination for a support bundle, export, or synthesized audio. |
| `--secret-stdin` | Read a provider secret from redirected standard input. Secrets are never positional arguments. |
| `--force` | Confirm the named mutation or overwrite. Machine mode does not imply confirmation. |
| `--idempotency-key <KEY>` | Use a stable retry key for a turn. |
| `--timeout-ms <MS>` | Bound an operation. |
| `--json` | Emit one deterministic JSON value. |
| `--json-stream` | Emit newline-delimited `penny.cli.event.v1` records. |
| `-v`, `--verbose` | Print content-free protocol/session/turn correlation IDs to stderr. |
| `--no-color` | Disable terminal color. Also honors `NO_COLOR`. |
| `--no-art` | Disable the terminal portrait while retaining semantic labels. |

## Command families

| Command | Actions and examples | Mutation boundary |
| --- | --- | --- |
| `penny`, `penny chat` | Interactive conversation; `/help` lists typed fallbacks and shortcuts. | Turns persist to the selected shared transcript. |
| `penny ask <PROMPT>` | `penny ask "Summarize this" --attach .\notes.md --json` | Persists one turn unless invoked through MCP's stateless consult tool. |
| `penny status` | `penny status --json` | Read-only runtime/model readiness. |
| `penny doctor [status]` | Checks runtime, protocol, PATH, and adapter posture without fixing anything. | Diagnostic-only. |
| `penny doctor bundle` | Preview contents; add `--out support.json` to write. Existing files need `--force`. | Explicit export; no memory/transcript/attachment content. |
| `penny sessions` | `list`, `new [TITLE]`, `resume [ID|last]`, `rename ID TITLE`, `archive ID`, `unarchive ID`, `export ID`, `purge ID`, `delete ID`. | Purge/delete require the current revision and an explicit action; transcript operations do not delete canonical memory or the advisory archive. |
| `penny memory` | `inspect`, `export`, `add`, `remove`, `review`, `purge`. Use `--session ID`. | Add/remove/review/purge require `--force` and a one-use `memory-write` credential. |
| `penny web` | `status`, `enable [model|direct]`, `disable`, `mode <model|direct>`, `search QUERY`, `read URL`. | Setting changes require `--force`; public web access remains opt-in. |
| `penny writes` | `list`, `show [ID]`, `approve [ID]`, `deny [ID]`. | Approval uses a unique one-use `workspace-approve` credential. Interactive focus starts on details, never approve. |
| `penny voice` | `status`, `configure key=value...`, `speak TEXT --out reply.wav`. | Configure requires `--force`; audio overwrite requires `--force`. No microphone is opened. |
| `penny model` | `status`, `select chat MODEL tool MODEL embed MODEL fallback enabled|disabled`. | Selection requires `--force`; it stores preferences but never manages external model state. |
| `penny provider` | `status`; read-only `detect-local`; `connect-local detected --force`; explicit `connect-local baseUrl=... chatModel=... --force`; `connect-openai key=value... --secret-stdin`; `reset-local key=value...`. | Detection uses bounded loopback `GET /v1/models` probes only. Connections require `--force` and never load, unload, restart, or switch an external model. Cloud disclosure is explicit and the secret comes from stdin. |
| `penny runtime` | `start`, `status`, `logs`, `restart`, `stop`. | Exact manifest/PID/executable identity is revalidated; forced stop is explicit. |
| `penny path` | `status`, `enable`, `disable`. | Current-user only, exact/idempotent/reversible, unrelated PATH entries preserved. Memory/app data are untouched. |
| `penny completion` | `powershell`, `bash`, `zsh`, `fish`. | Prints a completion script; does not install it. |
| `penny acp` | Stable ACP v1 over stdio. | Shared Penny policy; staged writes request allow-once/reject-once permission. |
| `penny mcp [PROFILE]` | Profiles: `read-only` (default), `memory`, `sessions`, `workspace`. | Mutation profiles are opt-in and still require exact per-call confirmation. |
| `penny mcp-config [HOST] [PROFILE]` | Hosts: `json`, `claude`, `cursor`, `dsh`. | Prints installed-path configuration; never edits host config by itself. |

Sensitive noninteractive operations return `approval_required` and exit code 4 until the exact command contains `--force`. Other stable public families map to invalid input (2), runtime/protocol unavailable (3), provider unavailable (5), interrupted transport (6), policy refusal (7), and degraded result (8).

## Interactive keys and typed fallbacks

- Enter sends a one-line draft. Alt+Enter or the multiline preview sends multiline input; pasted multiline text is never executed as commands.
- Ctrl+C requests cancellation; a second Ctrl+C exits. Escape closes panels without mutation.
- Ctrl+O opens receipt details. Typed `/details` is the accessibility fallback.
- `/sessions`, `/memory`, `/writes`, `/voice`, `/attach <path>`, `/attachments`, `/detach`, `/retry`, `/new`, `/help`, and `/exit` expose the major interactive actions without requiring chords.
- At narrow widths, portrait art disappears before facts, approvals, or provenance. Redirected output is plain and deterministic.

See [CLI feature parity](./penny-cli-feature-parity.md), [ACP compatibility](./penny-acp-compatibility.md), [MCP compatibility](./penny-mcp-compatibility.md), and [data and diagnostics](./penny-data-diagnostics.md).
