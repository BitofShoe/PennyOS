# Start here

The short map of PennyOS as it is today (24 December 2026). If you are new here, person or agent, read this first.

`CODEBASE.md`, `ARCHITECTURE.md` and the two section maps were last brought up to date in August. They still explain memory, provenance and the older turn path well, but they do not know the agent loop, the built-in engine, the 3D room or anything in the table below. Where they disagree with this page, trust this page. Where this page disagrees with the code, trust the code and fix the page.

## Still to do: her README

Whoever works on Penny next: please bring [`README.md`](../README.md) up to date as well, and take this section out when it is done. It is from August 2026.

- **Missing:** the 3D room, her own model engine, her browser and undo for file changes, seeing pictures and pages, checking her own work, long jobs, diary, gifts and skills, connected apps, the phone.
- **Outdated:** LM Studio as the usual way to run a model. "Current Runtime Note" and "What Ships" need a fresh look, and so do the pictures.
- **Check:** the download links still point to v0.1.4. Do not promise there what only a newer build can do. A new release is the owner's decision.
- **Keep:** it is written by Penny, in her own voice. Read `penny-voice/runtime/penny-chat-directives.md` first. Only claim what you have seen working.

## What Penny is

A 3D companion for one person that lives in a Windows app, runs on local models and does real work with real tools. Two things matter equally: she stays Penny, and what she says she did really happened. She is built for small models (Gemma 4 12B on a 16 GB card), so the app does the counting, checking and remembering that a small model is bad at.

## How one message travels

1. The page (`public/js/penny-app.js`) sends it to `server.js`.
2. `runAgentLocalTurn` in `server.js` collects memory, the moment and the tools, and calls the agent loop.
3. `lib/penny-agent-loop.js` asks the model, runs the tools it calls, and repeats until there is an answer.
4. The answer streams back, `public/stage/` moves her face and body, and the voice reads it out.
5. In quiet moments afterwards: memory review, chat summary, diary, gifts, reminders.

`server.js` wires everything together. Look for `createAgentLoopApi({` to see what the loop gets, and for `create...({` in general.

`PENNY_HARNESS=legacy` brings back the older path (`lib/penny-tool-loop.js`). It is kept as a way back and gets no new features.

## Where things are

| You want to change | Look in |
| --- | --- |
| Her character and manner of speaking | `penny-voice/runtime/`, above all `penny-chat-directives.md` |
| The prompt for a turn | `lib/penny-agent-prompt.js` |
| The work loop, making room, steps and limits | `lib/penny-agent-loop.js` |
| Which tools she has | `lib/penny-agent-tools.js`; parts of her own bring theirs along (`ownTools` in `server.js`) |
| Files, folders, commands | `lib/penny-project-tools.js`; taking changes back: `lib/penny-file-history.js` |
| Models on this PC, starting and stopping llama.cpp | `lib/penny-local-engine.js`, `lib/penny-gguf.js`, `lib/penny-endpoint-switch.js` |
| How long she thinks, how freely she picks words | `lib/penny-thinking.js`, `lib/penny-sampling.js` |
| Long jobs, the to-do list, going on after a crash | `lib/penny-jobs.js` |
| Checking her own work | `lib/penny-proof.js`, `lib/penny-syntax-check.js` |
| Long texts, links that must be real | `lib/penny-length.js`, `lib/penny-links.js` |
| Seeing pictures and pages | `lib/penny-eyes.js` |
| Her own browser | `lib/penny-browser.js`, `lib/penny-browser-page.js` |
| Other apps (MCP) | `lib/penny-connections.js` |
| Memory of the person | `lib/penny-memory*.js`, `lib/penny-shared-facts.js`, `lib/penny-past-chats.js` |
| Reminders, skills, gifts, diary | `lib/penny-plans.js`, `lib/penny-skills.js`, `lib/penny-gifts.js`, `lib/penny-diary.js` |
| The 3D room and her body | `public/stage/`: `engine.mjs`, then `penny-stage-*.mjs`; what the room shows of the two: `lib/penny-room.js` |
| Her stickers in the chat and in Windows notifications | `public/js/penny-stickers.mjs` (which one fits when), pictures in `public/sprites/stickers/`, `sticker_url` in `src-tauri/src/desktop.rs` |
| Voice out, voice in | `lib/penny-pocket-voice.js`, `lib/penny-hearing.js`, `public/js/penny-listening.mjs` |
| The phone | `lib/penny-phone.js`, `lib/penny-qr.js`, `public/js/penny-phone.mjs` |
| The Windows program and the `penny` command | `src-tauri/`, `src-cli/` |

Most of these files begin with a few lines saying what they are for. Guides with the reasons behind them: [eyes](penny-eyes.md), [self-check](penny-self-check.md), [long jobs](penny-long-jobs.md), [diary and room](penny-life.md), [phone](penny-phone.md), [browser](penny-browser.md), [connected apps](penny-connected-apps.md), [undo](penny-file-undo.md).

## Where her data is

| Which Penny | Folder |
| --- | --- |
| The installed app | `%APPDATA%\com.bitofshoe.pennyos` |
| Started from the source | `data/` in this folder, or `PENNY_DATA_DIR` |

Never test against the installed app's folder. Set `PENNY_DATA_DIR`, `PENNY_FILES_FOLDER` and `PENNY_LOCAL_ENGINE_FILE` to a temporary folder instead.

## Working on her

| Step | Command |
| --- | --- |
| Tests | `npm test`, or one file: `node --test test/penny-links.test.js` |
| Everything GitHub checks | `npm run check` |
| Bring the installed app up to date | `npm run app:update` |
| Compare only | `npm run app:check` |

`app:update` copies what changed into the installed app and then compares every file. It says so when the Windows program itself has to be built again, which only changes in `src-tauri` or `src-cli` need.

A new required file belongs in `scripts/check-required-release-files.js`. If it is a guide in `docs/`, it also needs a line in `.gitattributes`; a test reminds you.

GitHub runs the same checks on Windows after every push. Look at the result, the push alone says nothing.

## What we learned about small models

- **Do not ask her whether she did it. Look.** Reminders that go by what happened (a file written, a command run) work. Questions to her own judgement do not.
- **Never claim that something is wrong unless it was measured.** She will find a mistake because she was told there is one.
- **Asking for reasons makes her invent some.** Ask for what is in the source.
- **Hold a doubtful step back once, with the reason. The second time it is hers.** That stops slips without locking her in.
- **Give the fact with the reminder.** "Add links" does little, "these three belong to what you wrote" works.
- **Silence is not thinking.** Look at what the engine really produces (`/slots`) before believing that she needs more time.
- **Replay real jobs.** A job that was done before, with its result, shows more than any made-up test.
- **Check texts for names as well as numbers.** A made-up section can have every number right.
