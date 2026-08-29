# Penny Adaptive Context + Durable Compaction — Requirement Ledger

Mission: implement REAL, model-adaptive context management and durable server-owned
compaction in the Penny runtime/native CLI, superseding the trim-oldest-turns token-gate.
Date: 2026-08-28. Branch: `codex/pennyos-shell-tool-v1` (worktree `pennyos-shell-tools`).

## Acceptance criteria (from brief)
1. Context-window changes are detected **without Penny restart** — budget adapts to the
   **currently served model's** n_ctx (LM Studio / llama.cpp `GET /v1/models`), never a
   hard assumption (40k, 50k, 50176, …).
2. **Chat and tool requests share one adaptive policy** (same detector + same budget).
3. **Real durable compaction exists**: a server-owned derived checkpoint that preserves the
   important state of older turns while the **raw transcript stays intact**.
4. The **same currently loaded chat model** performs compaction — no load/unload/swap/config
   change of any model.
5. **Manual native CLI compaction works** (`penny sessions compact`).
6. **Active DSH `/compact` no longer displays the stub warning** ("is a Penny-server concern in this slice").
7. **Automatic / just-in-time compaction is proven** (JIT when a turn nears the provider window,
   with a durable receipt and no silent oldest-turn dropping).
8. **Emergency trimming is explicit, not silent** (labeled, auditable, never the normal path).

## Design decisions
- New `lib/penny-context-window.js`: probe provider for the served model's `n_ctx` (with
  `n_ctx_train` fallback and conservative override env), cache with TTL, expose an **adaptive
  budget** ≈ 0.8 × window for chat + tool lanes. Used by server.js AND pen-ToolLoop.
- New `lib/penny-compaction.js`: durable compaction checkpoint builder. The chat model itself
  summarizes older turns into a structured `checkpoint` (facts/decisions/open-threads + one-line
  gist per turn), compiled from an explicitly-marked transcript slice; returns
  `{ checkpoint, replacedTurnIds, marker }`. No model load/unload/swap; same `LMSTUDIO_BASE`.
- Session store gains `compaction` state per session: `{ checkpoints: [...], rawIntact: true }`.
  The raw `messages`/`turns` arrays are NEVER truncated by compaction — raw transcript remains
  intact by construction; the prompt-builder reads the checkpoint + recent tail when present.
- New routes: `POST /api/penny/sessions/:id/compact` (manual/JIT trigger, revision-required,
  durable receipt, idempotent), `GET .../compaction` (read checkpoint state).
- server.js chat + JIT hook: before assembling the prompt, resolve the adaptive budget; if the
  assembled history (minus system) would exceed the window, compact the oldest eligible turns to
  a checkpoint **through the chat model** and rebuild; only if compaction itself is unavailable
  does an **explicit, logged** emergency trim run (never silent).
- Rust CLI: `penny sessions compact <ID>` (+ `compact-last` convenience) mapping to the new route.
- DSH: `PennyChannel.compact()` and `PennyChannelAcp.compact()` call the server compaction
  endpoint (via admin/HTTP client) and report the receipt — no stub warning.

## Explicit non-goals (mission constraints)
- Do NOT fix the configured-Gemma/served-Qwen compatibility fallback (provider fallback out of scope).
- Do NOT alter the loaded model or any context configuration; do NOT start/stop/reload LM Studio.
- Do NOT push or merge anything; local commits only (`Max <max@pennyos.local>`).
- Canonical Penny memory and advisory archive are untouched.
- Rollback bundle must exist before any Penny restart; surgical deploy only.

## Verification plan
- Node `--check` on every edited file; JS unit tests for context-window + compaction + store + routes;
  `cargo build` for `src-cli`; DSH `npm run verify:*` + a new `/compact` verify script.
- Live proofs against the running Penny + llama.cpp 18080 (served `qwen3.8-27b@q6_k_xl`, n_ctx 50176):
  1. detector returns the served window and budget adapts when the override changes (no restart);
  2. `penny sessions compact` on a disposable session returns a durable receipt and raw transcript
     remains byte-intact;
  3. JIT compaction fires on a near-window turn (or is proven by a bounded synthetic window) with
     receipt + `rawIntact: true`;
  4. DSH `/compact` reports the server receipt with no stub warning.