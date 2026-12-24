# Penny checks her own work

When Penny makes or changes something, she tries it out before she says it is done.

## What she does

- **Code**: she runs it, or a test that uses it, and compares what came out with what should.
- **Pages, drawings, pictures**: she looks at how they turned out. If she wants to answer without having looked, the app opens the file for her right then.
- **What went wrong is hers to fix.** A failed run or a page with errors stays open until a later try goes right.
- **What she could not try, she says.** The card under her answer says it too: "tried out", "not tried" or "still fails".

Small talk, questions and plain text files need no trial, so they stay as fast as they were. "Don't run it" is respected.

## How it works

| Where | What |
| --- | --- |
| `lib/penny-proof.js` | Keeps track of what was changed, run and looked at in one answer. It goes only by what happened, not by words in the question. At most three reminders, then she has to say plainly what is untried. |
| `lib/penny-agent-loop.js` | Feeds it, puts its short notes under tool results, and opens a page for her when only a look is missing. |
| `lib/penny-syntax-check.js` | Python, JSON and HTML files are parsed after every edit. For HTML it names tags that are broken, or says that all are fine. |
| `lib/penny-browser-page.js`, `flaws` | Measures what is certain on a page of her own: words in the colour of their background, words that are cut off, a page wider than its window. |
| `lib/penny-project-tools.js` | Saving the same text again is answered with "nothing changed", so she looks for the cause somewhere else. |
| `lib/penny-gifts.js` | A gift page is opened once before she hands it over. If it is broken she gets one more try. |

## Why facts and not only pictures

Gemma sometimes sees mistakes that are not there. Asked to "fix what is wrong", it was sure that its closing tags had lost their `>`, and wrote the same file again and again. So the notes never claim that something is wrong, and what can be measured is measured.
