# Compression-Threshold Parity Audit — 2026-08-28

Slice 4 of the approved post-toolcards plan. Question: does the new 100k
auto-compression line (set during the 413 mitigation) actually match the
context math of every surface that carries Penny?

Verdict up front: **the 100k line is correct for the surface it was set on
(Hermes desktop), and irrelevant to the two Penny-native surfaces — which
have their own, very different context laws. No code change is justified
today; one capacity decision belongs to Max (Llama Control profile).**

All numbers below were read live today, not from memory.

## 1. Hermes desktop (this chat surface — remote B.AI/GLM route)

- `config.yaml:172` → `compression.threshold_tokens: 100000` ✔ (the lowered
  line; was 120k)
- Route context lengths: 262144 and 120000 (`config.yaml:16,25,34`).
- Parity: **OK.** 100k fires with ≥20k headroom on the smallest route before
  any provider-side overflow. The 413s Max saw were request-payload limits
  (per-message body), not window exhaustion — compression helps because it
  trims what gets re-sent every turn, which is exactly the right lever.
- No action.

## 2. Penny runtime → local llama.cpp (Llama Control stack)

Read live:
- `GET :18080/props` → `n_ctx = 50176`, `total_slots = 2` (profile
  `contextSize: 50000`, `parallel: 2`), `modalities.vision = false`.
- Runtime `.env`: backend `llama_cpp`, base `:18080/v1` (unchanged law).
- Penny does **no token-based compression at all.** Its context law is
  count-based windowing: `PENNY_CHAT_HISTORY_LIMIT=6`,
  `TOOL_CHAT_HISTORY_LIMIT=6`, `TOOL_DIRECT_HISTORY_LIMIT=4` messages, plus
  latency-class budgets (`lib/penny-latency-budget.js`:
  `recentHistoryCount` 6–10). Output caps: 8192/4096/2048
  (`lib/penny-lmstudio-token-limits.js`).

Parity findings:
- **The 100k line does not apply here.** The binding ceiling is llama.cpp's
  50176-token window. With `parallel: 2` the KV is split per slot: a single
  request gets ≈25k tokens, NOT 50k. A 6-message window of chatty turns fits
  comfortably; a few huge pasted files or long tool outputs can still bust a
  slot and the turn dies with a llama.cpp slot/context error — Penny has no
  graceful degrade there (grep-confirmed: no context-overflow handling in
  `lib/penny-lmstudio-transports.js`).
- Mitigations that already exist and work: tool outputs are tail-bounded at
  the source (4 KiB/2 KiB event builder, 8 KiB/4 KiB runShellTool — toolcards
  slice), so history can't smuggle megabytes per message.
- `modalities.vision = false` on the loaded profile means image turns to the
  LOCAL model fail at the model stage regardless of payload size. The
  slice-3 pre-processor still matters: it keeps the runtime→provider request
  small for whenever a vision-capable profile is loaded, and its 413-protection
  is payload-level, which is the law on every endpoint.

**Max's decision (profile-owned, Llama Control GUI only):** if single-slot
context ever becomes the pain, `parallel: 1` restores the full ≈50k to one
request (cost: no concurrent chat+tool slot), or raise `contextSize` toward
64k as his earlier LM Studio sizing proved feasible — his call, his GUI. Not
touched by code.

## 3. Penny CLI DSH/TUI

- The Penny leaf wires **no compaction service** (`grep`: zero
  `compaction/Compaction` hits in `src/penny-adapter/*`), so `/compact`
  no-ops by design; the minimal preset composes none.
- There is no DSH-side token threshold to audit: the TUI transcript grows
  freely, and the MODEL never sees more than the runtime's window from §2 —
  ACP `prompt` carries the current turn; history lives runtime-side.
- Parity: **structurally consistent** — one windowing authority (the runtime),
  no second threshold to drift. If per-turn ACP payloads ever grow (multi-image
  history replay), §2's slot math is the thing to watch, and the slice-3
  shrinker + shrink cache now cap that growth.

## 4. Cross-surface parity table

| Surface                | Authority            | Window      | Fires at          | Status        |
|------------------------|----------------------|-------------|-------------------|---------------|
| Hermes desktop chat    | Hermes compression   | 120k–262k   | 100k tokens       | ✔ correct     |
| Penny runtime → local  | count-window         | 50176 n_ctx | ~6–10 msgs        | ✔ fits; watch parallel=2 (≈25k/slot) |
| DSH TUI                | runtime window (§2)  | n/a own     | n/a               | ✔ single authority, no drift |

## 5. Recommendations (in priority order, none executed)

1. **Do nothing to thresholds.** Current settings are coherent per surface.
2. If local turns ever die with llama.cpp context/slot errors: first move is
   `parallel: 1` (or bigger `contextSize`) in a Llama Control profile — Max's
   GUI, per the standing law. Not code.
3. Optional hardening (cheap, next runtime slice): catch llama.cpp
   slot-overflow responses and retry the turn ONE time with
   `recentHistoryCount` halved — turns a dead turn into a degraded answer.
   Left unimplemented here because no such failure has been observed yet.
4. Keep the 413 laws: hosted vision endpoint caps at ~600 KB payload → the
   slice-3 pre-processor (commit `81eae06`) enforces it at the one image
   chokepoint; Hermes-side, the 100k line + "never Retry a stale card" law
   stay as settled.
