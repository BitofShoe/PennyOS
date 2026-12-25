// Penny's stickers: which one fits the moment, and how it moves. The pictures are cut from
// her own sprites; the ones with a prop were drawn over them.
import { workKindFor } from './penny-performance.mjs';

const ROOT = '/sprites/stickers/';
const KEY = 'penny:stickers';

// A sticker is one picture, or up to three that take turns. `move` is a style in penny-home.css.
export const STICKERS = Object.freeze({
  wake: { pictures: ['blanket'], move: 'sway' },
  think: { pictures: ['plot-0', 'plot-1', 'plot-2'], move: 'lean' },
  read: { pictures: ['book'], move: 'nod' },
  work: { pictures: ['laptop-0', 'laptop-1'], move: 'nod' },
  found: { pictures: ['found'], move: 'pop' },
  web: { pictures: ['binoculars'], move: 'lean' },
  ask: { pictures: ['sign'], move: 'pop' },
  done: { pictures: ['cheer'], move: 'hop' },
  broke: { pictures: ['panic-0', 'panic-1', 'panic-2'], move: 'shake' },
  undone: { pictures: ['bonk'], move: 'bonk' },
  annoyed: { pictures: ['puff'], move: 'pop' },
  surprised: { pictures: ['shock'], move: 'shake' },
  flirty: { pictures: ['kiss'], move: 'pop' },
  smug: { pictures: ['smug'], move: 'pop' },
  excited: { pictures: ['cheer'], move: 'hop' },
  gift: { pictures: ['parcel'], move: 'hop' },
});

const WORK = { web: 'web', memory: 'read', command: 'work', code: 'work', tool: 'work' };
const READS = /^(read|list|search|grep|find|glob|look)/;

// What she is doing right now, for the line that says so.
export function liveSticker({ waiting = null, steps = [] } = {}) {
  const running = steps.find((step) => step.kind === 'tool' && step.state === 'running');
  if (running) {
    const kind = workKindFor(running.name);
    return kind === 'code' && READS.test(String(running.name).toLowerCase()) ? 'read' : WORK[kind];
  }
  if (waiting?.stage === 'model-loading') return 'wake';
  if (waiting?.stage === 'tool-followup') return 'found';
  return 'think';
}

// What a finished answer leaves behind. An everyday answer leaves nothing.
export function restSticker(message = {}) {
  if (message.role !== 'assistant' || message.streaming) return '';
  if (message.changes?.undone) return 'undone';
  if (message.broke) return 'broke';
  const tools = (message.steps || []).filter((step) => step.kind === 'tool');
  if (message.changes || (tools.length > 2 && tools.at(-1).state === 'done')) return 'done';
  return ['annoyed', 'surprised', 'flirty', 'smug', 'excited'].includes(message.mood) ? message.mood : '';
}

// Never the same one twice in a row, or the chat reads like a rubber stamp.
export function restStickers(messages = []) {
  let last = '';
  return messages.map((message) => {
    const name = restSticker(message);
    if (!name || (name === last && name !== 'undone' && name !== 'broke')) return '';
    last = name;
    return name;
  });
}

// The close-up beside a Windows notification.
export function toastSticker(kind, mood = '') {
  const fixed = { ask: 'sign', broke: 'panic', gift: 'parcel', job: 'cheer', missed: 'puff', remind: 'peace', unfinished: 'book' }[kind];
  return fixed || { annoyed: 'puff', surprised: 'shock', flirty: 'kiss', smug: 'smug', excited: 'cheer' }[mood] || 'peace';
}

export function stickerElement(doc, name, { still = false } = {}) {
  const sticker = STICKERS[name];
  if (!sticker) return null;
  const box = doc.createElement('span');
  box.className = `sticker sticker-${sticker.move}${still ? ' still' : ''}`;
  box.dataset.sticker = name;
  box.dataset.pictures = String(sticker.pictures.length);
  // The words next to it already say what is going on.
  box.setAttribute('aria-hidden', 'true');
  for (const picture of sticker.pictures) {
    const image = doc.createElement('img');
    image.src = `${ROOT}${picture}.webp`;
    image.alt = '';
    image.draggable = false;
    box.appendChild(image);
  }
  return box;
}

export function createStickerPreference(storage = globalThis.localStorage) {
  return {
    on: () => { try { return storage?.getItem(KEY) !== '0'; } catch { return true; } },
    set: (on) => { try { storage?.setItem(KEY, on ? '1' : '0'); } catch { /* private window */ } },
  };
}

// The live sticker changes with what she does, but no faster than you can look at it.
export function createLiveSticker({ hold = 1400, now = () => Date.now() } = {}) {
  let name = '';
  let since = 0;
  return {
    pick(wanted) {
      const fresh = wanted !== name && (!name || now() - since >= hold);
      if (fresh) { name = wanted; since = now(); }
      return { name, fresh };
    },
    clear() { name = ''; },
  };
}

// Left alone for a while she looks over the message box; the first sign of you and she ducks.
export function createPeek({ host, allowed, after = 4 * 60_000, doc = document, view = window }) {
  if (!host) return null;
  let timer = 0;
  let box = null;
  const hide = () => {
    if (!box) return;
    const old = box;
    box = null;
    old.classList.remove('up');
    view.setTimeout(() => old.remove(), 260);
  };
  const show = () => {
    if (box || !allowed()) { wait(); return; }
    box = doc.createElement('span');
    box.className = 'sticker-peek';
    box.setAttribute('aria-hidden', 'true');
    const image = doc.createElement('img');
    image.src = `${ROOT}peek.webp`;
    image.alt = '';
    box.append(image);
    host.append(box);
    view.setTimeout(() => box?.classList.add('up'), 60);
  };
  function wait() { view.clearTimeout(timer); timer = view.setTimeout(show, after); }
  const back = () => { hide(); wait(); };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) doc.addEventListener(type, back, { passive: true });
  wait();
  return { show, hide };
}
