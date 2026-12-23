// How long Penny may think, whether her thoughts are shown, and the line that says
// what she is doing while no words have arrived yet.
const LEVEL_KEY = 'penny:thinking-level';
const SHOW_KEY = 'penny:show-thinking';

export const THINKING_CHOICES = Object.freeze([
  ['auto', 'Auto', 'Chats right away, thinks when she works.'],
  ['off', 'Off', 'Never stops to think. Fastest.'],
  ['low', 'Low', 'A short think before each answer.'],
  ['medium', 'Medium', 'Takes a moment first.'],
  ['high', 'High', 'Thinks hard. Noticeably slower.'],
  ['xhigh', 'Extra high', 'For hard problems. Can take minutes.'],
  ['max', 'Max', 'As long as the model wants.'],
]);
const OLD_CHOICES = { quick: 'off', deep: 'high' };
const nameOf = (level) => ({ none: 'Off', minimal: 'Minimal' }[level] || THINKING_CHOICES.find(([id]) => id === level)?.[1] || '');

export function createThinkingPreference(storage = globalThis.localStorage) {
  const read = (key) => { try { return storage?.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { storage?.setItem(key, value); } catch { /* private window */ } };
  return {
    level: () => {
      const saved = OLD_CHOICES[read(LEVEL_KEY)] || read(LEVEL_KEY);
      return THINKING_CHOICES.some(([id]) => id === saved) ? saved : 'auto';
    },
    setLevel: (level) => { if (THINKING_CHOICES.some(([id]) => id === level)) write(LEVEL_KEY, level); },
    shown: () => read(SHOW_KEY) === '1',
    setShown: (on) => write(SHOW_KEY, on ? '1' : '0'),
  };
}

// What a choice becomes when the model does not have it: '' when it does, or when nobody
// knows. Off on a model that always thinks a little is said as it is.
export function levelInstead(level, uses = {}) {
  const used = uses?.[level] || '';
  if (!used || level === 'auto' || used === level || (level === 'off' && used === 'none')) return '';
  return level === 'off' ? 'This model always thinks a little.' : `Not on this model. Uses ${nameOf(used)}.`;
}

export function createThinkingControl({ preference, modelThinks = () => null, levelUses = () => null, onChange = () => {} }) {
  const button = document.getElementById('thinkingBtn');
  const menu = document.getElementById('thinkingMenu');
  const label = document.getElementById('thinkingLabel');
  const note = document.getElementById('thinkingNote');
  const boxes = [...document.querySelectorAll('[data-show-thinking]')];
  if (!button || !menu) return null;

  const options = THINKING_CHOICES.map(([id, name, hint]) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'thinking-option';
    option.dataset.level = id;
    option.setAttribute('role', 'menuitemradio');
    const title = document.createElement('strong');
    title.textContent = name;
    const copy = document.createElement('small');
    copy.textContent = hint;
    option.append(title, copy);
    option.hint = hint;
    option.addEventListener('click', () => { preference.setLevel(id); toggle(false); button.focus(); render(); onChange(); });
    return option;
  });
  menu.prepend(...options);

  function render() {
    const level = preference.level();
    label.textContent = THINKING_CHOICES.find(([id]) => id === level)[1];
    for (const option of options) {
      const instead = levelInstead(option.dataset.level, levelUses());
      option.setAttribute('aria-checked', String(option.dataset.level === level));
      option.lastElementChild.textContent = instead || option.hint;
      option.classList.toggle('instead', Boolean(instead));
    }
    for (const box of boxes) box.checked = preference.shown();
    note.hidden = modelThinks() !== false;
  }

  function toggle(open = menu.hidden) {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (!open) return;
    render();
    options.find((option) => option.getAttribute('aria-checked') === 'true')?.focus();
  }

  button.addEventListener('click', () => toggle());
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); toggle(false); button.focus(); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) toggle(false); });
  for (const box of boxes) box.addEventListener('change', () => { preference.setShown(box.checked); render(); onChange(); });
  render();
  return { render };
}

// What to call each stage while she has not said anything yet.
export function waitingLabel({ stage = '', label = '' } = {}) {
  if (stage === 'model-loading') return label ? label[0].toUpperCase() + label.slice(1) : 'Waking up her model';
  if (stage === 'thinking') return 'Thinking';
  if (stage === 'tool-followup') return 'Looking at what she found';
  return 'Reading';
}

export function waitingText(waiting, now = Date.now()) {
  if (!waiting?.label) return '';
  const seconds = Math.floor((now - waiting.since) / 1000);
  return seconds < 3 ? waiting.label : `${waiting.label}, ${seconds < 60 ? `${seconds} seconds` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}`;
}

export function thoughtLabel(thinking = {}) {
  const seconds = Math.round((thinking.ms || 0) / 1000);
  if (!seconds) return 'Her thinking';
  return `Thought for ${seconds < 60 ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}`;
}
