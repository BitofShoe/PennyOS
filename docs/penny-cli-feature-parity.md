# Penny CLI feature parity

This matrix is the release contract for desktop-to-CLI parity. Both clients call the same loopback Penny routes and stores; the CLI does not own another agent loop, transcript, memory store, approval policy, or provider policy.

`penny status --json` returns the authoritative `/api/penny/status` object unchanged under `status`. `penny memory inspect --json` returns the authoritative `/api/penny/memory/inspector` object unchanged under `result`, including `inspector.runtime.readiness`, `inspector.routing`, runtime artifacts, evidence, and provenance. The desktop inspector consumes those same two routes.

| Capability | Desktop authority | Native CLI | Machine output | Parity |
| --- | --- | --- | --- | --- |
| Runtime and model readiness | `/api/penny/status` | `penny status` | `penny status --json` | Same structured status; human view keeps runtime and model labels separate. |
| Deep routing and provenance inspector | `/api/penny/memory/inspector` | `penny memory inspect` or `/memory` | `penny memory inspect --json` | Same inspector payload and authority labels. |
| Conversation and streaming | session turn routes | `penny`, `penny ask` | `--json`, `--json-stream` | Same session, turn, tool, cancellation, and receipt authority. |
| Session lifecycle | session CRUD/export routes | `penny sessions list/new/resume/rename/archive/unarchive/export/purge/delete` | `--json` | Same transcript store; purge/delete explicitly distinguish memory and archive. |
| Canonical memory inspection/export | memory read/inspector/export routes | `penny memory inspect/export` | `--json` | Same canonical/advisory/transcript boundaries. |
| Canonical memory mutation/review/purge | memory mutation/review/purge routes | `penny memory add/remove/review/purge --force` | `--json --force` | Same server mutation; one-use `memory-write` scope, immediately revoked. |
| Web settings | `/api/penny/web-settings` | `penny web status/enable/disable/mode` | `--json` | Same persisted setting; mutations use one-use `settings` scope. |
| Web search and source reading | Penny `search_web` and `read_web_page` tools | `penny web search/read` | `--json` | Existing non-paid path; tool names, source title, URL, and evidence survive output. |
| Current-turn text/image attachments | session turn attachment payload | `--attach`, `/attach`, `/attachments`, `/detach` | `penny ask --attach ... --json` | Same model turn; bounded raw bytes are not retained in transcript or memory. |
| Pending workspace writes | workspace-write list/decision routes | `penny writes list/show/approve/deny`, `/writes` | `--json` | Exact patch details and neutral decision; one-use `workspace-approve` scope. |
| Provider status, local discovery, and cloud/local configuration | provider routes plus bounded loopback discovery | `penny provider status/detect-local/connect-local/connect-openai/reset-local` | `--json` | Discovery is read-only `GET /v1/models`; connection is explicit, and external model lifecycle is never mutated. Cloud secrets come from stdin with explicit disclosure. |
| Model status and preferences | LM Studio status/model-preference routes | `penny model status/select` | `--json` | Preference selection only; no implicit load, unload, or model preparation. |
| Voice runtime status/configuration | voice status/config routes | `penny voice status/configure` or `/voice` | `--json` | Same runtime facts; configuration uses one-use `settings` scope. |
| Speech output | voice speech route | `penny voice speak --out <path>` | `--json` | Same synthesis; explicit file destination and confirmed overwrite. |
| Shell completion and PATH repair | installer/runtime authority | `penny completion`, `penny path` | command-specific JSON where applicable | CLI-only ergonomic surface; does not change Penny semantics. |
| Agent Client Protocol | shared session/turn/write-approval routes | `penny acp` | stable ACP v1 NDJSON on stdio | Same transcript, streaming, cancellation, and staged-write policy; no filesystem or terminal authority. |
| Avatar animation and desktop motion | desktop visual renderer | marker/register labels and eight authored terminal atlases | no-art fallback | Visual-only adaptation, explicitly not pixel parity. Operational facts do not depend on art. |
| Drag-and-drop attachment chrome | desktop visual renderer | typed path plus bounded preview | attachment metadata in turn receipt | Visual-only adaptation; attachment semantics and limits are shared. |
| Memory graph and inspector diagrams | desktop visual renderer | structured inspector JSON | full inspector payload | Visual-only adaptation; no graph is claimed in terminal. |
| In-app audio playback controls | desktop visual renderer | explicit synthesized audio file | speech receipt | Visual-only adaptation; CLI does not claim desktop playback chrome. |
| Push-to-talk / microphone input | privacy-reviewed desktop path | unsupported | unsupported | Intentionally omitted from the first parity release; the CLI never opens an ambient microphone. |

Sensitive CLI mutations return `approval_required` with exit code 4 until the exact command includes `--force`. `--json` and noninteractive execution do not weaken this rule. The default durable CLI credential has no approval or settings scope; action credentials are unique, single-scope, and immediately revoked.

The eight terminal moods are calm, thinking, annoyed, happy, excited, surprised, flirty, and smug. They use separately authored 18x14 logical-pixel geometry with marker-only fallbacks when art is disabled or too narrow. Machine tests prove dimensions, cowlick/orange identity anchors, and pairwise expression-geometry differences. Normal-size human recognition remains a release acceptance gate, not a machine claim.
