# Her own browser

Penny can open a browser window, read what is on the page, click and type (`lib/penny-browser.js`; what runs
inside a page and the permission rules are in `lib/penny-browser-page.js`).

- **No download, no port.** It starts Chrome, Edge or Brave from this PC over `--remote-debugging-pipe`, so no other
  program can connect to it. The profile is Penny's own (`browser/` in the data folder); the user's browser is not touched.
- **Three tools.** `open_page`, `look_at_page`, `use_page`. The model gets the visible words of the page with a number on
  everything that can be used, and after an action only what changed.
- **Seeing it.** `look_at_page` with `picture` shows her how the page looks; see [penny-eyes.md](penny-eyes.md).
- **What asks** (`weigh`): reading, links, opening menus and searching are free. Other clicks and typing ask once per website.
  Sending a form, buying, deleting, accepting, signing in and the page's own "are you sure?" ask every time, and the card
  shows what would be sent. Downloads ask too, and wait outside the user's folders until then.
- **What she never does:** fill in passwords, one-time codes or card details, or pick a file to upload.
- **Where she cannot go:** Penny's own address, on any host name, since its page has the buttons that say yes for the user.
  Devices on the user's network ask first. Files open only through `open_page`, under the same rules as reading a file.
- **Unattended work** (reminders and jobs) cannot use the browser.
- `test/penny-browser.test.js` drives a real browser without a window and is skipped where there is none.
