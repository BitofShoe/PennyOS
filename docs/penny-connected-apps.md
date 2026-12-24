# Connected apps

Penny can use other programs through the Model Context Protocol (MCP). This is the other
direction from [penny-mcp-compatibility.md](penny-mcp-compatibility.md), where other programs use Penny.

- **Finding them.** `lib/penny-connection-finder.js` reads the MCP lists of Claude, Claude Code, Codex, Cursor,
  LM Studio, VS Code, Windsurf, Gemini, OpenCode and Zed on this PC. Nothing is connected until the user presses Connect.
- **Two tools, however many apps.** The model gets `look_at_app` and `use_app` (`lib/penny-connections.js`),
  and only when an app is connected. A tool per action would fill a small model's context.
- **Permission.** Actions the app marks as read-only run at once. Everything else asks through the same card as terminal
  commands, and "always allow" covers that one action in that one chat. Each app can be set to always or never ask.
  The read-only mark is the app's own word, so apps that are not fully trusted should be set to always ask.
- **Unattended work** (reminders and jobs) cannot use connected apps.
- **Where things are kept.** `penny-connections.json` holds the list, `penny-connections-keys.json` the keys and sign-ins.
  The second file is never sent to the page or the model.
- **Signing in** opens the service's page in the browser and listens on `127.0.0.1` for the answer, for five minutes at most.
- **The client** is the official SDK, bundled by `scripts/build-penny-mcp-server.js` into `lib/penny-mcp-client.bundle.cjs`,
  since the installed app has no `node_modules`.
