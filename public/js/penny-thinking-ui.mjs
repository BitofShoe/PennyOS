// How long Penny may think, whether her thoughts are shown, and the line that says
// what she is doing while no words have arrived yet.
const LEVEL_KEY = 'penny:thinking-level';
const SHOW_KEY = 'penny:show-thinking';

export const THINKING_CHOICES = Object.freeze([
  ['auto', 'Auto', 'Answers small talk right away. Thinks when she works with files or the web.'],
  ['quick', 'Quick', 'Never stops to think. Fastest, best for chatting.'],
  ['medium', 'Medium', 'Thinks before every answer.'],
  ['deep', 'Deep', 'Thinks as long as she wants. Slowest, best for hard problems.'],
]);

export function createThinkingPreference(storage = globalThis.localStorage) {
  const read = (key) => { try { return storage?.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { storage?.setItem(key, value); } catch { /* private window */ } };
  return {
    level: () => (THINKING_CHOICES.some(([id]) => id === read(LEVEL_KEY)) ? read(LEVEL_KEY) : 'auto'),
    setLevel: (level) => { if (THINKING_CHOICES.some(([id]) => id === level)) write(LEVEL_KEY, level); },
    shown: () => read(SHOW_KEY) === '1',
    setShown: (on) => write(SHOW_KEY, on ? '1' : '0'),
  };
}

export function createThinkingControl({ preference, modelThinks = () => null, onChange = () => {} }) {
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
    option.addEventListener('click', () => { preference.setLevel(id); toggle(false); button.focus(); render(); onChange(); });
    return option;
  });
  menu.prepend(...options);

  function render() {
    const level = preference.level();
    label.textContent = THINKING_CHOICES.find(([id]) => id === level)[1];
    for (const option of options) option.setAttribute('aria-checked', String(option.dataset.level === level));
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
