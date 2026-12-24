# Long jobs

A job may be bigger than what Penny can keep in view, and it may outlive the app being closed.

## What you see

- For a longer job she keeps a **to-do list and notes**. They stand under her answer while she works and stay there afterwards.
- When her view gets full she **writes down where she is** and goes on from that. Nothing is simply cut off.
- If the app was closed or crashed in the middle, a card says so. It opens the chat, and there **Go on** picks the job up again and **Leave it** drops it. She never starts again by herself.

## The job book

One file per chat in `data/penny-jobs/`. It goes when the chat is deleted. A small job leaves nothing behind.

| In it | Who writes it |
| --- | --- |
| To-do list and notes | Penny, with `keep_notes` |
| Summary of the part that was put away | Penny, when the app asks for it |
| Every step that really happened | The app, before and after each one |

## Making room

At 80% of the room for the conversation the app asks her for a summary, then puts everything but the newest step away. Her list, her notes and the app's own record of what happened go along with it. When a command or a web page takes a while at 60% or more, she writes during that wait, so there is none later. The question is added to the end of what the engine has already read, so only the writing takes time.

If there is no summary for some reason, old results are shortened as before (`fitMessages`).

## Nothing twice

A step that changes something is written down before it starts. After a restart, or when it is out of her view, exactly the same step is held back once, with a note that it was already done. If she makes the same call again she means it, and it runs. A step that was going on when the app stopped is marked as unknown, so she checks first. Running a test again after a change is ordinary work and is not held back.

This covers the same call, letter for letter. For a step that is worded differently she has the list of what was done.

## Not done too early

Before she says a long job is finished, the app looks at three facts: open points on her list, files in a folder she went through that she never opened, and files she wrote piece by piece and never read in one go. If there are any she is told, and goes on or says plainly what is missing. "I'll keep going with the rest" without doing it counts as not finished too.

When they ask for something long and in depth, or name a number of words, the app counts the words of the texts she writes and tells her when they come out short. She then adds sections while the sources are in view, as long as there is something true to add. Rewriting her own text from memory into a shorter one is held back once. `lib/penny-length.js`. Links that were asked for are checked too, and an address that was in nothing she opened is held back before it gets into a text (`lib/penny-links.js`). She is told to take only what the sources say; a small model still smooths over a gap with a sentence of its own now and then, so read important texts yourself.

The time limit of 30 minutes (`PENNY_LMSTUDIO_TIMEOUT_MS`) is for one step, not for the job.

A step in which she writes the same thing over and over is stopped after a while, and she makes it again. Gemma can also get stuck in empty thoughts that the engine hides; the engine ends that itself (`stopFields` in `lib/penny-thinking.js`).

## Where

`lib/penny-jobs.js` (the book, `keep_notes`, routes), `makeRoom` and `writeDown` in `lib/penny-agent-loop.js`, `public/js/penny-jobs.mjs` (the card). With open points on her list she may take five times as many steps as usual.
