// What Penny brings up by herself (the bubble next to her) and where her things are kept:
// reminders and jobs, gifts, skills.
import { changeCard } from './penny-changes.mjs';
import { createStickerPreference, stickerElement } from './penny-stickers.mjs';

const SHELF = '/api/penny/shelf';
const LOOK_MS = 5000;

const make = (tag, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const button = (label, className, onClick) => {
  const node = make('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
};

// What each kind of card can be answered with. The first one is the main one.
export const NUDGE_ANSWERS = Object.freeze({
  remind: [['done', 'Got it'], ['later', 'In 10 minutes'], ['reply', 'Reply']],
  job: [['reply', 'Read it'], ['done', 'Dismiss']],
  ask: [['reply', 'Tell her'], ['done', 'Not now']],
  gift: [['open', 'Open it'], ['done', 'Later']],
  missed: [['done', 'OK'], ['reply', 'Reply']],
  unfinished: [['reply', 'Show me'], ['done', 'Later']],
});
const KICKERS = { remind: 'Reminder', job: 'Done for you', ask: 'Penny wonders', gift: 'A gift from Penny', missed: 'Did not work out', unfinished: 'Not finished' };

export function nudgeHeading(nudge = {}) {
  const kicker = KICKERS[nudge.kind] || 'Penny';
  if (nudge.kind === 'remind' && nudge.late) return `${kicker}, was due ${nudge.when}`;
  return kicker;
}

export function createShelf({ apiFetch, onNew = () => {}, openChat = () => {}, onError = () => {}, onNudges = () => {}, onRoom = () => {}, changes = null, doc = document } = {}) {
  const bubble = doc.getElementById('nudges');
  const view = doc.getElementById('shelfView');
  const dialog = doc.getElementById('giftDialog');
  if (!bubble || !view) return null;
  let nudges = [];
  let drawn = '';
  let making = null;

  async function ask(path = '', method = 'GET', body = null) {
    const response = await apiFetch(`${SHELF}${path}`, { method, ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' } }), ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'That did not work.');
    return data;
  }
  const trying = (work) => async () => { try { await work(); } catch (error) { onError(error); } };

  // ---- the bubble ----
  async function answer(id, choice) {
    const nudge = nudges.find((item) => item.id === id);
    if (!nudge) return;
    nudges = nudges.filter((item) => item !== nudge);
    drawNudges();
    if (choice === 'open') { showGift(nudge.giftId, nudge.what); await ask(`/nudges/${id}/done`, 'POST'); return; }
    const { sessionId } = await ask(`/nudges/${id}/${choice}`, 'POST');
    if (choice === 'reply' && sessionId) openChat(sessionId);
  }

  function drawNudges() {
    const key = nudges.map((item) => item.id).join();
    if (key === drawn) return;
    drawn = key;
    onNudges(nudges);
    bubble.hidden = !nudges.length;
    bubble.replaceChildren();
    const nudge = nudges[0];
    if (!nudge) return;
    const buttons = make('div', 'nudge-answers');
    for (const [choice, label] of NUDGE_ANSWERS[nudge.kind] || NUDGE_ANSWERS.missed) {
      buttons.append(button(label, buttons.children.length ? 'secondary-btn tiny' : 'secondary-btn tiny primary', trying(() => answer(nudge.id, choice))));
    }
    const sticker = nudge.kind === 'gift' && createStickerPreference().on() ? stickerElement(doc, 'gift') : null;
    if (sticker) bubble.append(sticker);
    bubble.append(make('p', 'nudge-kicker', nudgeHeading(nudge)), make('p', 'nudge-say', nudge.say));
    if (nudge.kind === 'job') bubble.append(make('p', 'nudge-more', nudge.what));
    bubble.append(buttons);
    if (nudges.length > 1) bubble.append(make('p', 'nudge-more', `${nudges.length - 1} more after this`));
  }

  async function look() {
    try {
      const data = await ask(`/nudges${doc.visibilityState === 'visible' ? '?here=1' : ''}`);
      nudges = data.nudges;
      onRoom(data.room);
      drawNudges();
      if (making === true && !data.making && view.closest('.active')) void refresh();
      making = data.making;
      const fresh = nudges.find((item) => !item.announced);
      if (fresh) { fresh.announced = true; await ask(`/nudges/${fresh.id}/seen`, 'POST'); onNew(fresh); }
    } catch { /* the server is starting or resting; the next look finds it */ }
  }

  // ---- a gift ----
  function showGift(id, title = 'A gift from Penny') {
    const frame = make('iframe');
    // No same-origin: a gift can never reach her app, your chats or the internet.
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = title;
    frame.src = `${SHELF}/gifts/${encodeURIComponent(id)}/page`;
    const close = button('Close', 'secondary-btn', () => dialog.close());
    const head = make('header');
    head.append(make('strong', '', title), close);
    dialog.setAttribute('aria-label', 'A gift from Penny');
    dialog.replaceChildren(head, frame);
    dialog.showModal();
    close.focus();
  }
  // ---- her diary ----
  const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  function drawDiary(data, note = '') {
    const close = button('Close', 'secondary-btn', () => dialog.close());
    const write = button('Write a page now', 'secondary-btn', async () => {
      write.disabled = true;
      write.textContent = 'She is writing…';
      try { drawDiary(await ask('/diary/write', 'POST')); } catch (error) { drawDiary(data, error.message); }
    });
    const head = make('header');
    const tools = make('div', 'diary-tools');
    tools.append(write, close);
    head.append(make('strong', '', 'Penny’s diary'), tools);
    const book = make('div', 'diary-book');
    book.tabIndex = 0;
    if (note) book.append(make('p', 'diary-note', note));
    let day = '';
    for (const page of data.diary) {
      const part = make('article');
      if (page.day !== day) part.append(make('h3', '', dayName(page.day)));
      day = page.day;
      for (const text of page.text.split(/\n{2,}/)) part.append(make('p', '', text));
      const foot = make('footer');
      foot.append(make('span', '', new Date(page.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })), button('Tear out', 'diary-tear', async () => {
        if (!window.confirm('Tear this page out? It cannot be brought back, and she will not write it again.')) return;
        try { drawDiary(await ask(`/diary/${page.id}`, 'DELETE')); } catch (error) { drawDiary(data, error.message); }
      }));
      part.append(foot);
      book.append(part);
    }
    if (!data.diary.length) book.append(make('p', 'diary-note', 'Nothing in it yet. She writes when it is quiet, about what really happened that day.'));
    dialog.setAttribute('aria-label', 'Penny’s diary');
    dialog.replaceChildren(head, book);
    if (!dialog.open) dialog.showModal();
    close.focus();
    onRoom(data.room);
  }
  async function showDiary() { drawDiary(await ask()); onRoom((await ask('/diary/read', 'POST')).room); }

  // Something in her room was clicked.
  function openThing(thing) {
    if (thing.kind === 'gift') { showGift(thing.id, thing.title); return true; }
    if (thing.kind === 'diary') { void trying(showDiary)(); return true; }
    return false;
  }
  dialog?.addEventListener('close', () => { dialog.replaceChildren(); if (view.closest('.active')) void refresh(); });
  dialog?.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  // ---- the page ----
  function section(title, note, rows, empty) {
    const part = make('section', 'shelf-part');
    part.append(make('h3', '', title), make('p', 'card-note', note));
    if (rows.length) { const list = make('ul', 'shelf-list'); list.append(...rows); part.append(list); } else part.append(make('p', 'shelf-empty', empty));
    return part;
  }
  const removal = (label, question, path) => button(label, 'secondary-btn quiet tiny', trying(async () => {
    if (question && !window.confirm(question)) return;
    draw(await ask(path, 'DELETE'));
  }));

  let lastChanges = [];
  function draw(answer) {
    const data = { ...answer, changes: lastChanges };
    const plans = data.items.map((item) => {
      const row = make('li');
      const text = make('div');
      text.append(make('strong', '', item.what), make('small', '', [item.when, item.repeat === 'none' ? '' : `repeats ${item.repeat}`, item.kind === 'job' ? 'Penny does this herself' : '', item.running ? 'working on it now' : ''].filter(Boolean).join(' · ')));
      row.append(text, removal('Cancel', '', `/plans/${item.id}`));
      return row;
    });
    const gifts = data.gifts.map((gift) => {
      const row = make('li', gift.opened ? '' : 'is-new');
      const open = button('', 'shelf-gift', () => showGift(gift.id, gift.title));
      open.append(make('strong', '', gift.opened ? gift.title : 'Not opened yet'), make('small', '', `${gift.kind === 'revenge' ? 'Revenge' : gift.kind[0].toUpperCase() + gift.kind.slice(1)} · ${new Date(gift.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`));
      row.append(open, removal('Delete', `Delete “${gift.title}”? It cannot be brought back.`, `/gifts/${gift.id}`));
      return row;
    });
    const skills = data.skills.map((skill) => {
      const row = make('li');
      const more = make('details');
      const head = make('summary');
      head.append(make('strong', '', skill.name), make('small', '', `${skill.when}${skill.madeBy === 'penny' ? ' She picked this up by herself.' : ''}`));
      more.append(head, make('pre', '', skill.steps));
      row.append(more, removal('Delete', `Delete the skill “${skill.name}”?`, `/skills/${skill.id}`));
      return row;
    });
    const files = (data.changes || []).map((set) => {
      const row = make('li');
      const card = changeCard(doc, set, async (one, way) => { await changes.move(one, way); void refresh(); });
      const asked = make('small', '', `${new Date(set.at).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}${set.asked ? ` · “${set.asked.replace(/\s+/g, ' ').trim().replace(/^(.{80}).{4,}$/, '$1…')}”` : ''}`);
      card.firstChild.append(asked);
      row.append(card);
      return row;
    });
    const choices = make('section', 'shelf-part');
    choices.append(make('h3', '', 'What she may do by herself'));
    for (const [key, label] of [['asks', 'Ask how things went, like an interview you mentioned'], ['gifts', 'Surprise me with a gift now and then'], ['diary', 'Write in her diary'], ['learnSkills', 'Keep a skill when she worked out how to do something']]) {
      const row = make('label', 'check-row compact');
      const box = make('input');
      box.type = 'checkbox';
      box.checked = data.preferences[key] === true;
      box.addEventListener('change', trying(async () => draw(await ask('/preferences', 'POST', { [key]: box.checked }))));
      row.append(box, make('span', '', label));
      choices.append(row);
    }
    const pages = data.diary.length ? [make('li')] : [];
    if (pages.length) {
      const open = button('', 'shelf-gift', trying(showDiary));
      open.append(make('strong', '', data.diary.some((page) => !page.read) ? 'There is a new page' : 'Read her diary'), make('small', '', `${data.diary.length} ${data.diary.length === 1 ? 'page' : 'pages'}, the last one from ${dayName(data.diary[0].day)}`));
      pages[0].append(open);
    }
    const books = data.room.books.map((book) => {
      const row = make('li');
      const text = make('div');
      text.append(make('strong', '', book.name), make('small', '', `${book.days} ${book.days === 1 ? 'day' : 'days'} of work since ${new Date(book.first).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`));
      row.append(text, removal('Take away', `Take the book “${book.name}” off her shelf? The folder itself is not touched, and the book does not come back.`, `/books/${book.id}`));
      return row;
    });
    onRoom(data.room);
    view.replaceChildren(
      section('Coming up', 'Ask her: “remind me at six to call Sam”, or “every morning, look up the weather and tell me”. It works while PennyOS is open or in the tray.', plans, 'Nothing is planned.'),
      section('Her diary', 'She writes it herself when it is quiet, from what really happened. You can read it and tear pages out.', pages, 'Nothing in it yet.'),
      section('Gifts', 'Little things she made for you. They stand in her room too, where you can click them.', gifts, data.making ? 'She is making something right now.' : 'Nothing yet. She makes one now and then, or ask her for one.'),
      section('Skills', 'How-tos she keeps and reuses. Ask her to remember how to do something, and it ends up here.', skills, 'None yet.'),
      ...(books.length ? [section('Books on her shelf', 'One for each folder you worked in together. The coins on her windowsill are jobs she finished, and the plant grows with the days you talk.', books, '')] : []),
      ...(changes ? [section('Files she changed', 'From the last 30 days. Undo puts a file back exactly as it was, unless it was changed again since.', files, 'Nothing yet.')] : []),
      choices,
    );
  }
  async function refresh() { try { lastChanges = await changes?.list().catch(() => []) || []; draw(await ask()); } catch (error) { view.replaceChildren(make('p', 'shelf-empty', error.message)); } }

  const timer = window.setInterval(look, LOOK_MS);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') void look(); });
  void look();
  return { refresh, openThing, answer: (id, choice) => trying(() => answer(id, choice))(), nudges: () => nudges, stop: () => window.clearInterval(timer) };
}
