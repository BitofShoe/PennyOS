# PennyOS with DeepSeek Harness

## Supported fidelity

The supported DSH integration is **Penny as a bounded read-only companion over MCP**. DeepSeek Harness remains the conversation and agent-loop owner. Penny remains the only authority for Penny memory, sessions, model state, and tool policy.

This is not full Penny UI, persona, transcript, web, approval, or session parity. Use the native `penny` CLI for those surfaces.

## Proven installed versions

The Phase 8 compatibility receipt covers DSH Desktop 0.5.0, DeepSeek Harness 0.1.1-rc.1, and `@deepseek-ai/dsh-mcp-client` 0.1.1-rc.1 on Windows. Re-run the compatibility proof after a DSH upgrade.

The installed desktop exposes its own agents through ACP-oriented packages and examples, but it does not contain an arbitrary external-agent ACP client surface. Penny therefore integrates in the supported MCP client direction. A custom model provider or OpenAI-compatible base URL is a reduced-fidelity fallback and is not used by this integration.

## Generate the profile patch

From the installed PennyOS CLI:

```text
penny mcp-config dsh read-only > penny-dsh.patch.json
```

The generated patch uses the canonical absolute path of that installed `penny.exe` and the supported DSH `@deepseek-ai/dsh-mcp-client` stdio bridge. It does not expose a repository checkout or JavaScript adapter path.

Launch a DSH profile through its normal patch mechanism:

```text
dsh --profile web --patch C:\path\to\penny-dsh.patch.json
```

DSH Desktop installations that manage their profile through the graphical plugin/configuration UI may add the same generated entry to the web profile's user patch layer. Preserve unrelated entries and keep the generated entry identifiable by `id: pennyos-mcp`.

## Safety boundary

Only `read-only` is supported. These commands fail with a policy refusal:

```text
penny mcp-config dsh memory
penny mcp-config dsh sessions
penny mcp-config dsh workspace
```

DSH's MCP bridge registers model-callable tools but does not carry Penny's native mutation approval panels. Refusing those profiles prevents silent memory, session, settings, or workspace mutations.

## Removal

Stop DSH, then remove the single `pennyos-mcp` patch entry or stop passing the generated patch file. No Penny memory or model data is copied into DSH. Removal must leave all unrelated DSH bundles and Penny data unchanged.

## Compatibility proof

Run from the PennyOS source tree on a machine with the supported DSH Desktop installation:

```text
npm run qa:dsh
```

The proof uses the installed DSH package and supported patch mechanism, invokes Penny through DSH's real MCP bridge, compares frozen native and DSH reads, checks canonical memory/session hashes, disposes the bridge, restores the prior DSH profile byte-for-byte, and removes its disposable fixture.
