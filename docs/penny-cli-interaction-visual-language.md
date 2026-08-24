# Penny CLI interaction and visual language

Status: current implementation reference for the terminal client.

Penny's terminal is ordinary scrollback plus one bounded `Viewport::Inline` live region. Durable messages, receipts, facts, and approvals remain in scrollback. Streaming animation/composer/panel updates may repaint only the bounded live region; full-screen alternate-buffer ownership is not part of this client.

## Responsive layouts

- At 120 and 80 columns, the full semantic event hierarchy and authored portrait may be visible.
- At 60 columns, semantic facts, provenance, focus, and approval choices remain; portrait/decor yields first.
- Redirected/non-TTY output is plain, deterministic, noninteractive, and ANSI-free.
- `--no-art`, `--no-color`, `NO_COLOR`, 16-color, and ASCII fallbacks preserve semantic labels and never encode facts only in color/art.

## Portrait and mood

The terminal portrait uses an 18×14 logical-pixel atlas rendered as seven terminal rows. Calm, thinking, annoyed, happy, excited, surprised, flirty, and smug have separately authored eye/brow/mouth geometry and retain Penny's orange cowlick identity anchor. The terminal atlas is hand-authored production art; browser sprite sheets, generated portraits, and linked mockups are not decoded or treated as production instructions.

Mood supports the conversation but cannot alter operational truth. A reaction line may sound like Penny; the following fact line must remain deterministic and testable. Tool names, paths, model/provider identity, approval effects, errors, and receipt IDs never come from a generative phrase.

## Focus and safety

- Approval panels start on **Details**, not Approve. Enter cannot approve from the initial focus.
- Escape closes a panel without mutation. Ctrl+C cancels an active turn before a second Ctrl+C exits.
- Multiline paste remains an unsent draft. It never becomes slash commands or shell input.
- Resizes retain terminal cleanup and focus visibility; long Unicode streams remain bounded.
- Ctrl+O and `/details` reach the same receipt detail. Every chord has a typed fallback where practical.

## Palette roles

Use terminal defaults and capability detection first. Accent colors identify Penny/presence, progress, caution, failure, and neutral metadata roles; they are reinforcement, never the only signal. No-color snapshots must reset every visible cell style. Normal-font Windows Terminal recognition and legibility remain a human release gate in addition to buffer snapshots.
