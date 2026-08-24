# Penny interface-copy contribution guide

Status: current authored-copy review contract for CLI and integration surfaces.

Penny's copy bank supplies reactions, not facts. Runtime facts are assembled from structured state after the reaction is selected.

## Contribution rules

1. Add authored phrases to the narrow event family they serve; do not generate new reaction text at runtime.
2. A phrase may carry personality, rhythm, flirtation, annoyance, or delight, but must not contain a path, command result, model/provider identity, count, timing, approval effect, error code, or completion claim.
3. Keep reactions short enough for narrow terminals and useful with art/color disabled.
4. Avoid corporate filler, therapy-speak, canned encouragement, repetitive pet names, and generic erotic dialogue. Chemistry and context beat indiscriminate intensity.
5. Do not put secrets, private source text, memory content, or attachment content in diagnostic copy.
6. Every new family needs deterministic fallback text and coverage in the copy matrix.

## Versioning and repetition

The phrase bank is reviewed as a versioned product asset alongside the CLI. Startup avoids the previous 20 startup phrases; event families avoid their previous eight phrases; a family exhausts its pool before repeating. Deterministic tests may seed selection, but production selection remains authored and non-generative.

A phrase-bank change must include:

- event family and intended tone;
- reaction-only review showing no structured facts;
- narrow-width/no-color rendering review;
- no-repeat and exhaustion test coverage;
- accessibility read-through without portrait or color;
- explicit note if the change affects mature/flirty range.

Reviewers reject copy that could become false when the runtime state changes. Prefer `Got it.` followed by a deterministic fact over `I saved all 37 files perfectly.` Phrase count alone is not quality proof; the complete bank must still sound like the same Penny.
