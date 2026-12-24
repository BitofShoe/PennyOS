# Her diary, her shelf, her room

What Penny and the user do together leaves marks. Everything here comes from something that really happened; nothing appears at random.

## The diary

She writes it herself, about a day, when it has been quiet for ten minutes. A page needs enough to tell (a few messages, a finished job, a gift), and there are at least three hours between two. **Shelf, Her diary** opens it. There she can also be asked to write a page now, and a page can be torn out. A torn-out page is gone and is not written again. "Write in her diary" on the Shelf page switches it off.

She only gets what was said and done since the last page. The app then checks what she wrote: names, numbers and quotes that are in none of it send the page back once, and after that the sentence is dropped. When she is told to forget something, the pages about it go too. A deleted chat is not used for new pages; a page that was already written stays until it is torn out.

`lib/penny-diary.js`, `data/penny-diary/diary.json`.

## The room

| In the room | Comes from |
| --- | --- |
| A thing on the shelf, one shape per kind of gift | A gift she made. A click opens it |
| A wrapped parcel on the window sill | A gift that was not opened yet |
| The book next to the plant | Her diary |
| Books | Folders she worked in |
| Coins | Finished jobs |
| The plant | The number of days you talked: it grows in eight steps, up to 120 days |

`lib/penny-room.js` keeps the count in `data/penny-room/room.json`. At its first start it looks at the chats and file changes that are there already. `public/stage/penny-stage-keepsakes.mjs` builds the things.
