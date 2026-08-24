# PennyOS 0.1.4 supported-platform matrix

Status: current release contract. Update this file only with installed-package evidence.

## Supported release target

PennyOS 0.1.4 supports Windows 11 x64 on a normal per-user install with Microsoft WebView2 available. The release floor is Windows 11 build 22621 (22H2). Windows on Arm, Windows 10, Windows Server, Wine, and non-Windows desktop packages are not claimed by this release until each has its own clean-machine receipt.

The native CLI is supported from:

| Shell/host | Support level | Required release proof |
| --- | --- | --- |
| Windows PowerShell 5.1 | supported | resolve `penny` from an unrelated directory and run the installed binary |
| PowerShell 7+ | supported | resolve `penny` from an unrelated directory and run the installed binary |
| `cmd.exe` | supported | `where penny` and `penny --version` from an unrelated directory |
| Windows Terminal 1.20+ hosting PowerShell or cmd | supported host | the shell checks above plus actual 60/80/120-column screenshots at normal font size |
| redirected/non-TTY pipelines | supported deterministic mode | JSON/JSONL, no-color, Unicode fallback, broken-pipe, and exit-code tests |

Git Bash, WSL shells, ConPTY hosts other than Windows Terminal, and third-party terminals are compatibility targets, not supported release claims for 0.1.4.

## Current evidence boundary

The 0.1.4 release candidate has machine proof on Windows 11 Home x64 build 26200 with Windows PowerShell 5.1, PowerShell 7.6.4, `cmd.exe`, and Windows Terminal 1.24 installed. CMD and both PowerShell families resolve and execute the installed CLI outside the repository. Hermetic terminal tests cover 60/80/120-column layouts, resize, Unicode/no-color fallbacks, redirected output, cleanup, one-live-region behavior, and bounded scrollback.

This developer-machine evidence does not substitute for the remaining clean-user/non-builder Windows 11 run or the master plan's actual Windows Terminal screenshot and human normal-font review. Those gates must stay labeled pending until performed; HTML, SVG, headless browser, and Ratatui buffer snapshots cannot close them.

## Lifecycle matrix

| Scenario | Automated evidence | External installed gate |
| --- | --- | --- |
| clean install and uninstall | packaged sidecars, PATH/shortcut lifecycle, shared runtime, retained data | repeat on a clean non-builder Windows user |
| upgrade | byte-distinct package replacement and byte-exact session/memory preservation | repeat from the last publicly trusted signed package |
| repair | controlled installed-CLI corruption followed by exact hash restoration | Windows repair UI wording review |
| rollback | stop, uninstall current with data retained, install prior trusted package | signed prior/current package pair |
| crash, stale manifest, collision, offline, provider down | disposable process/runtime matrix | observe consumer wording in installed UI/terminal |
| sleep/resume, logoff, firewall prompt | safe restart/offline substitutions only | actual OS event observation required |

Rollback is uninstall-current-then-install-prior. Never overlay an older installer onto a newer package: the older uninstaller cannot know which newer-only files must be removed.
