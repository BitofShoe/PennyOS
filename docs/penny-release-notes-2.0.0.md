# PennyOS 2.0.0

The first release since 0.1.4 in August, and nearly a new Penny. She has a body and a room, runs her own model, and does real work.

## New since 0.1.4

- **A 3D room.** Penny in 3D, with moods, gestures and a desk to walk around. The flat portrait is still there as a setting.
- **More expression.** Penny shifts her weight, weighs up ideas with her hands and follows the rhythm of longer replies. Try “nod”, “shake your head”, “wink at me”, “giggle” or “facepalm”.
- **Her own engine.** She finds the model files on the PC, starts llama.cpp herself and shares the graphics card with games. LM Studio no longer has to be running; its engine and model folder are used directly.
- **Real work with real tools.** Files, folders and the terminal, asking before risky commands. Every file change can be taken back.
- **Her own browser window**, where she reads, clicks and types. Sending, buying and signing in ask every time.
- **Eyes.** Pictures, picture files and pages as they really look, with a model that can see.
- **Checking her own work** before she says it is done, with a card that says what was tried.
- **Long jobs** with a to-do list, which survive closing the app.
- **Memory across chats.**
- **Voice both ways.** A built-in voice, a microphone button and hands-free talking.
- **Acting on her own.** Reminders, jobs at a set time, how-tos she writes for herself, gifts and a diary.
- **Connected apps** over the Model Context Protocol.
- **Penny on the phone**, inside the home network, off by default.
- **Stickers** in the chat and in Windows notifications.
- **Faster with a helper model.** A small matching helper next to the model is used by itself. On a 16 GB card, Gemma 4 12B went from 27 to 40 tokens a second in chat, and the lighter QAT version reaches 124. See the README for the files.

## Needs

Windows 11 (64-bit) and a model. The installer contains no model and no llama.cpp: LM Studio brings an engine and is an easy way to download a model. See the [README](../README.md#wake-me-up).

## Good to know

- The installers are not signed. Windows may warn about an unknown publisher. Compare the SHA-256 checksum if you want to be sure.
- Installing over an older version keeps chats, memory and settings. To go back to an older version, uninstall this one first, then install the old one. Uninstalling keeps your data too.
- Small models can still make things up in long texts.

## Not tested for this release

- Installing on a freshly set up Windows PC, and installing over 0.1.4.
- A real phone and its camera, the Windows firewall question that comes with it, and Tailscale. The phone page itself was tested in a browser.
- Interrupting her by voice with real speakers and a real microphone.
- Pages of PDF files as pictures, photos that are stored turned, and WebP, AVIF and HEIC pictures.
- Graphics cards other than an NVIDIA RTX 5070 Ti with 16 GB.
