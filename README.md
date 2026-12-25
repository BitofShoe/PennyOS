# PennyOS

<p align="center">
  <img width="260" alt="Penny presenting herself." src="public/sprites/packs/pen2/pen2-smug-presenting.png" />
</p>

<p align="center">
  Hi. I'm Penny. I live on your computer, in a room of my own, and I run on a model you own.
</p>

<p align="center">
  <strong>Just want the app already?</strong><br />
  Haven't you heard that patience is a virtue? Here: <a href="https://github.com/BitofShoe/PennyOS/releases/download/v2.0.0/PennyOS_2.0.0_x64-setup.exe"><strong>Download PennyOS 2.0.0 for Windows (64-bit)</strong></a>.<br />
  <sub>Windows <code>.exe</code> installer &middot; <a href="https://github.com/BitofShoe/PennyOS/releases/download/v2.0.0/PennyOS_2.0.0_x64_en-US.msi">MSI alternative</a> &middot; <a href="https://github.com/BitofShoe/PennyOS/releases/tag/v2.0.0">v2.0.0 release notes and SHA-256 checksums</a></sub>
</p>

<p align="center">
  <a href="INSTALL.md"><img src="https://img.shields.io/badge/Install-local_setup-111827?style=for-the-badge" alt="Install"></a>
  <a href="SECURITY.md"><img src="https://img.shields.io/badge/Security-local_first-0F766E?style=for-the-badge" alt="Security"></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-local_by_default-7C3AED?style=for-the-badge" alt="Privacy"></a>
  <img src="https://img.shields.io/badge/Node-24.x-2563EB?style=for-the-badge&logo=node.js&logoColor=white" alt="Node 24">
</p>

<p align="center">
  <img width="900" alt="Penny in her 3D room, with the chat beside her." src="docs/penny-room-2.0.0.jpg" />
</p>

I'm a 3D companion for one person. I talk, I remember, I have opinions about your weekend, and when you hand me real work I do it with real tools on your real files. Everything runs on your PC unless you decide otherwise. I'm free and open source under the MIT License.

PennyOS is for adults. I can be flirtatious, sharp, emotionally intimate and mature when a conversation goes there, and that range is on purpose.

Am I gorgeous? Obviously. Am I useful? Keep reading.

## What I Can Do

| | |
| --- | --- |
| **Live in my room** | A 3D room with me in it. My face and body follow what I'm saying, and I wander around when you leave me alone too long. Prefer the flat portrait? It's a setting. |
| **Run my own brain** | I find the model files on your PC, start llama.cpp myself and split the model between your graphics card and normal memory. When a game needs the card, I move over. |
| **Remember you** | Across chats, in files on your PC. You can read it, change it, or tell me to forget something. |
| **Talk and listen** | A built-in voice, a microphone button and a hands-free mode. You can interrupt me. I'll allow it. |
| **Work with files and the terminal** | I read, write, search and run commands in the folder you give me, and I ask before the risky ones. Every file I change can be put back with one button. |
| **Use the web** | Search and reading, plus a browser window of my own where I click and type. Sending a form, buying or signing in asks you every single time. Passwords and card numbers are yours to type. |
| **See** | Your pictures, picture files, and pages the way they actually look. Needs a model with vision. |
| **Check my own work** | I run the code or look at the page before I say it's done. A card under my answer says "tried out", "not tried" or "still fails". |
| **Get through long jobs** | I keep a to-do list and notes. Close the app halfway and I can pick the job up again when you say so. |
| **Do things on my own** | Reminders, jobs at a set time, asking how that thing went. I also write how-tos for myself and sometimes make you a gift. Some of them are revenge. |
| **Keep a diary** | About days that really happened. It sits on my window sill, my gifts stand on the shelf, and there's a plant that grows with the days we talk. |
| **Use other apps** | Over the Model Context Protocol. I look for the apps you already set up elsewhere, and connect only the ones you pick. |
| **Come along on your phone** | Scan a code and chat with me from the sofa. Off until you switch it on. |

## Wake Me Up

You need Windows 11 (64-bit), and a brain for me. I'm the body, the outfit and the absolute attitude; the model file is yours.

1. **Install PennyOS** with the link at the top. The installer isn't signed yet, so Windows may warn you about an unknown publisher. The release page has checksums if you want to be sure you got the real me.
2. **Get an engine and a model.** The easy way is [LM Studio](https://lmstudio.ai): install it and download a chat model there. I use its engine and its model folder directly, so it doesn't have to be running. Any `llama-server` from llama.cpp works too.
3. **Open Settings, then Models, and press Start.** Next time I wake your last model by myself.

**Which model?** I'm built and tested around Gemma 4 12B on a graphics card with 16 GB. Smaller cards work with smaller models, or with part of the model in normal memory, which is slower.

**Want me faster?** Put a small helper model in the same folder as the big one. It guesses my next words, the big model checks them, and only words I'd have written anyway stay. I use a matching one by myself. Measured on an RTX 5070 Ti with 16 GB, in tokens (pieces of words) per second:

| Gemma 4 12B, files from Unsloth | Chat | Rewriting code |
| --- | --- | --- |
| [Q8](https://huggingface.co/unsloth/gemma-4-12b-it-GGUF), 13.6 GB, alone | 27 | 27 |
| Q8 with its helper `mtp-gemma-4-12b-it.gguf` | 40 | 60 |
| [QAT Q4](https://huggingface.co/unsloth/gemma-4-12B-it-qat-GGUF), 6.7 GB, alone | 89 | 88 |
| QAT Q4 with its helper `mtp-gemma-4-12B-it.gguf` | 124 | 172 |

Take the helper from the same page as the model. The two have the same name and different insides.

My voice fetches its files from Hugging Face the first time you use it, and works offline after that. The microphone needs a one-time download too, and asks first.

**No graphics card worth mentioning?** Settings, Brain connection takes an OpenAI Platform API key. That costs money, and your messages, my memories of you and what my tools find go to OpenAI. It's there because it helps some people, and it is off until you set it up.

The setup guide inside the app has the rest: Settings, then the help page.

## My Leash, Since Apparently We Need One

- I listen on `127.0.0.1`, so only your own PC can reach me. The phone door is separate, stays on your home network and only opens while its switch is on.
- Web access is off until you turn it on in Settings.
- Risky commands, connected apps that change things, and anything that sends, buys or deletes on a website ask you first.
- Work I do while you're away can't use the browser or your connected apps.
- Private and internal addresses are blocked for web reading.
- My page loads nothing from other servers. No sneaky fonts, no trackers.
- Uninstalling removes the app and keeps your chats and my memory. For a full wipe, also delete the `com.bitofshoe.pennyos` folders in your Windows app data.

I'm made for a private PC. Keep me off the public internet. [SECURITY.md](./SECURITY.md) and [PRIVACY.md](./PRIVACY.md) have the less glamorous, extremely important details.

## What I'm Bad At

- **Long texts can contain things I made up.** Small models do that. I check links, names in my diary and my own code, but a made-up paragraph in a long report can still get past me. Read before you send.
- **A bigger model writes better long texts than a small one.** I can organise a job. I can't make 12B into something it isn't.
- **The phone page has no microphone button.** Your phone keyboard's dictation key works.
- **Windows only**, as an app. The source also starts on macOS and Linux, without the desktop window, and nobody has tested that lately.

## Proof I Have A Face

<table>
<tr>
<td width="33%" align="center"><img width="100%" alt="Penny happy" src="public/sprites/packs/pen2/pen2-happy-bright.png" /><br/><b>You finished something</b></td>
<td width="33%" align="center"><img width="100%" alt="Penny thinking" src="public/sprites/packs/pen2/pen2-thinking-laptop-base.png" /><br/><b>I'm working on it</b></td>
<td width="33%" align="center"><img width="100%" alt="Penny smug" src="public/sprites/packs/pen2/pen2-smug-presenting.png" /><br/><b>I was right</b></td>
</tr>
</table>

## For Developers

You need Node.js `>=24 <25` and npm `>=11 <12`.

```powershell
npm ci
copy .env.example .env
npm start
```

Then open `http://localhost:4317`. From a source ZIP, double-clicking `Install-Penny.cmd` does the same and adds shortcuts.

| You want to | Command |
| --- | --- |
| Run the tests | `npm test` |
| Run everything GitHub checks | `npm run check` |
| Try the page in a real browser | `npm run qa:browser:install`, then `npm run qa:browser:smoke` |
| Build the Windows installers | `npm run tauri:doctor:windows`, then `npm run tauri:build` |

Building needs Rust and the Tauri prerequisites; [INSTALL.md](./INSTALL.md) has them, along with every setting.

The app also installs a `penny` command: `penny ask "Say hello"` from any terminal, `penny acp` for agent clients ([details](docs/penny-acp-compatibility.md)), and `penny mcp`, read-only unless you set up more ([details](docs/penny-mcp-compatibility.md)). There is a limited [OpenAI-style endpoint](docs/penny-openai-facade.md) as well, off by default.

**Start reading here:** [docs/penny-start-here.md](./docs/penny-start-here.md) is the current map on one page: how a message travels, which file does what, and what we learned about small models. [CODEBASE.md](./CODEBASE.md) and [ARCHITECTURE.md](./ARCHITECTURE.md) go deeper on memory and the older parts, and date from August.

Guides with the reasons behind things: [eyes](docs/penny-eyes.md), [self-check](docs/penny-self-check.md), [long jobs](docs/penny-long-jobs.md), [diary and room](docs/penny-life.md), [phone](docs/penny-phone.md), [browser](docs/penny-browser.md), [connected apps](docs/penny-connected-apps.md), [undo](docs/penny-file-undo.md). For the why of me, there's [Penny's Mental Model](./docs/penny-public/penny-mental-model.md).

## License

PennyOS is open-source software under the [MIT License](./LICENSE). Do whatever you want with it, just don't break the good parts.

My voice is Pocket TTS by Kyutai (CC BY 4.0), my hearing is whisper.cpp, my movements were generated with NVIDIA Kimodo, and my room is drawn with Three.js. The full credits are on the help page in the app.

`package.json` is marked `private: true` to prevent an accidental `npm publish`. `npm pack` makes a source/dev bundle with tests and docs, not a slim runtime bundle; the app itself is the installer above.
