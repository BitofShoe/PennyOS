# Her eyes

Penny can open a picture and see it (`lib/penny-eyes.js`), not only the ones the user attaches.

- **One tool,** `look_at_picture`: a picture file on this PC, an HTML or SVG file as it really looks, or `attached` for the
  last picture the user sent in this chat. `part` shows one part of it larger, to read small things.
- **Pages.** `look_at_page` with `picture` shows her the page that is open in her browser. HTML and SVG files she looks at
  with `look_at_picture` are opened in a second browser without a window, with a profile of its own. For pages on this PC she
  also gets the errors in their code.
- **Decoding** is done by Windows (WIC, through PowerShell), so nothing has to be installed. Small PNG and JPEG files go as
  they are. Photos are turned upright, see-through pictures are put on white, and nothing is sent larger than 1600 pixels.
- **Not filling her context.** The newest two pictures she opened or was sent stay in view, also for the next messages. Older
  ones become one line that says a picture was there. Pictures are never written into chats or records.
- **A model that cannot see.** Her own engine says whether it can. With any other server it is tried once per answer. If it
  cannot, she is told so in place of the picture and tells the user.
- Files follow the same rules as reading a file: the folder of the chat, or anywhere with full access.
