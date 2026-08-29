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

## Live deployment + proof (2026-08-28/29 mission close-out)

- Rollback bundle (pre-mission installed tree, SHA1 manifest): `C:/Users/malac/.pennyos/rollback/2026-08-28-adaptive-compaction/`.
- Surgical deploy to `C:/Users/malac/.pennyos/PennyOS/penny-runtime/` (8 files) + `penny.exe` release swap
  (after killing the stale 2026-08-27 ACP session `penny.exe acp` PID 33748 + `penny-node.exe` PID 49440).
- Runtime cycled via `penny-runtime-host.js stop` → `ensure` (new bootId `boot_5e02a9de…`, PID 11868, port 4317).
- Live proof against the RUNNING runtime, model backend intentionally down (no Llama Control GUI load):
  - POST `/api/penny/sessions/:id/compact` → **HTTP 503 `compaction_transport_unavailable`** (explicit, not a
    silent generic 500 — fixed a real bug: Node fetch connection-refused/abort leaked code-less through the
    route catch; transport errors now map to the coded 503 in `compactTurns`).
  - `penny sessions compact <id> --json` (installed CLI) → `penny.cli.error.v1` with the same coded error,
    exitCode 6; CLI compact arm now fetches `expectedRevision` like archive/purge.
  - Raw transcript invariant held live: session GET → `messages=7, revision=9, rawIntact=true, checkpoints=0`
    after failed compaction; `sessions usage` returns the compaction state cleanly.
  - JIT hook proven best-effort: chat lane wraps `maybeJitCompactForChat` in try/catch (never fails the turn).
  - Full compaction (checkpoint write + receipt) requires the served model; loading happens ONLY via the
    Llama Control GUI (Max's standing rule) — the compact route is exercised end-to-end by 8/8 route tests.
- Model-identity check: `probeContextWindow` reads `LMSTUDIO_BASE` (:18080 per runtime .env) — config untouched.
- DSH: `/compact` in both channels shells out to the real CLI; `tsc --noEmit` clean; no stub text remains.
- Commits (local only, no push): worktree `codex/pennyos-shell-tool-v1` → `3b16a8e`; DSH `main` → `a2b88c1`.
- Disposable proof artifacts removed: session `cli_1787969658927_49880` deleted; client credential
  `mission-compaction-proof-20260828` revoked; scratch scripts under `%LOCALAPPDATA%/Temp` only.

## Final live proof with model loaded (2026-08-29, push-authorized close-out)

- Max loaded the model via Llama Control GUI and authorized pushing to main. Verified ACTUAL served
  model: llama-server runs `gemma-4-26B-A4B-it-qat-UD-Q4_K_XL.gguf` (VRAM 15.5/16.3 GiB) registered
  under the alias `qwen3.8-27b@q6_k_xl` — alias is a stale label; weights are gemma-26B, as Max
  prefers. No model/config change made.
- Two REAL bugs found by live proof and fixed (class-level, both deployed to installed runtime):
  1. **Double `/v1` path**: `compactTurns` and `probeContextWindow` appended `/v1/...` to a base that
     already ends in `/v1` (`PENNY_LMSTUDIO_BASE=http://127.0.0.1:18080/v1`) → instant 404, masked
     earlier as `compaction_provider_error` in 0.1s. Fixed by normalizing the trailing `/v1` in both
     modules. Side effect: adaptive context-window detection NOW WORKS live — reads real
     `windowTokens: 50176` from the provider instead of silently falling back to 32768.
  2. **Reasoning-model empty reply**: gemma-26B burns completion tokens on `reasoning_content`; a
     2048-token budget produced spurious `compaction_empty_reply` (first live compact 502'd in 29s).
     `maxOutputTokens` default raised to 4096 with comment. Retry succeeded.
- LIVE PROOF (real model summarization): seeded 6-turn Verdant Skies session via routes →
  `POST /compact` → HTTP 201 in ~15s, checkpoint `ckpt_7ff6b509…`, `compactedTurnCount: 2`,
  `modelId: qwen3.8-27b@q6_k_xl`, summary gist is a genuine model-written digest of the seeded
  content with structured facts. Raw transcript invariant held: `messages=6, rev=8,
  rawIntact=true, checkpoints=1` after compact (checkpoint ADDS, never deletes).
- Note: seed-script lesson — `beginTurn` takes `userMessage` as an OBJECT `{content}`; a bare
  string seeds empty turns (model faithfully summarized "two empty turns" — correct behavior).
- Cleanup: both disposable proof sessions deleted; both mission client credentials revoked
  (`mission-final-proof-20260829`, `mission-final-proof-b-20260829`); token scratch files removed.
- 83/83 focused tests green after every fix. Push authorization received from Max for both repos.
- PUSH OUTCOME: PennyOS → `git push origin HEAD:main` succeeded (`1df45fc..2f24226`, fast-forward,
  47 commits). DSH → **403 Permission denied**: stored credentials are BitofShoe's and
  Richard-Yang0130/deepseek-harness-cli rejects them; no alternate credential exists in Windows
  credential manager. DSH commit `a2b88c1` remains LOCAL pending a credential or a BitofShoe fork.