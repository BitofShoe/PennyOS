const STORAGE_KEY = 'penny.stage.layout.v1';
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function storedPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY));
    // 3D unless the flat portrait was picked in settings. Older copies also saved a
    // plain Esc press as that choice, so what they stored under another name is ignored.
    return { flat: value?.flat === true, glass: value?.glass === true,
      x: Number.isFinite(value?.x) ? value.x : 1, y: Number.isFinite(value?.y) ? value.y : 0 };
  } catch {
    return { flat: false, glass: false, x: 1, y: 0 };
  }
}

export function createDesktopStage({ documentRef = document, getVoicePlayback, getMotionMode, onKeepsake = () => {} }) {
  const el = id => documentRef.getElementById(id);
  const shell = el('shell');
  const stage = el('pennyStage');
  const host = el('pennyStageCanvas');
  const chat = el('pennyConversation');
  const open = el('openPennyStage');
  const look = el('pennyLook');
  const chatToggle = el('pennyStageChat');
  const coffee = el('pennyStageCoffee');
  const replay = el('pennyStageReplay');
  const move = el('pennyStageMove');
  const glass = el('pennyStageGlass');
  const status = el('pennyStageStatus');
  if (!shell || !stage || !host || !chat || !open) return null;

  const layout = stage.parentElement;
  const preferences = storedPreferences();
  let active = false;
  let showChat = true;
  let renderer = null;
  let opening = null;
  let drag = null;

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)); } catch {}
  }

  let view = 'chat';
  // What the two of you have, as the server tells it, and the little tag with a thing's name.
  let things = { plant: 3 };
  const tag = documentRef.createElement('div');
  tag.className = 'stage-tag';
  tag.hidden = true;
  stage.append(tag);
  function name(thing) {
    tag.hidden = !thing;
    if (!thing) return;
    tag.textContent = thing.text;
    const half = Math.min(150, tag.offsetWidth / 2) + 8;
    tag.style.left = `${Math.max(railWidth() + half, Math.min(stage.clientWidth - half, thing.left))}px`;
    tag.style.top = `${Math.max(64, thing.top)}px`;
  }
  const railWidth = () => (layout.clientWidth > 720 ? layout.querySelector('.penny-rail')?.offsetWidth || 0 : 0);

  function movableArea() {
    return { width: Math.max(1, layout.clientWidth - railWidth() - chat.offsetWidth - 36),
      height: Math.max(1, layout.clientHeight - chat.offsetHeight - 94) };
  }

  // Keep Penny in the middle of whatever part of the room is not covered: where its middle is,
  // and how much of the width it takes.
  function freeSpot() {
    const width = Math.max(1, stage.clientWidth);
    const start = railWidth();
    if ((!showChat && view === 'chat') || layout.clientWidth <= 720) return { focus: (start + width) / 2 / width, free: (width - start) / width };
    const left = chat.offsetLeft;
    const right = left + chat.offsetWidth;
    const roomLeft = left - start;
    const roomRight = width - right;
    return roomLeft >= roomRight ? { focus: (start + left) / 2 / width, free: roomLeft / width } : { focus: (right + width) / 2 / width, free: roomRight / width };
  }

  function updateLayout() {
    if (!active) return;
    shell.dataset.stageChat = showChat ? 'shown' : 'hidden';
    const { width, height } = movableArea();
    shell.style.setProperty('--penny-chat-x', `${railWidth() + 18 + width * preferences.x}px`);
    shell.style.setProperty('--penny-chat-y', `${76 + height * preferences.y}px`);
    shell.style.setProperty('--penny-chat-right', 'auto');
    shell.dataset.stageGlass = String(preferences.glass);
    chatToggle.textContent = showChat ? 'Hide chat' : 'Show chat';
    chatToggle.setAttribute('aria-expanded', String(showChat));
    glass.setAttribute('aria-pressed', String(preferences.glass));
    renderer?.resize({ chat: showChat || view !== 'chat', ...freeSpot() });
    renderer?.visitShelf(view === 'shelf');
  }

  function turn() {
    if (!active) return;
    renderer?.react({ reaction: shell.dataset.pennyReaction || 'idle', mood: shell.dataset.mood || 'calm',
      speaking: shell.dataset.pennySpeaking === '1', work: shell.dataset.pennyWork || '' });
  }

  function say(message) {
    status.hidden = !message;
    status.textContent = message;
  }

  function showPortrait() {
    active = false;
    renderer?.pause();
    stage.hidden = true;
    delete shell.dataset.pennyStage;
  }

  async function openStage(focus = true) {
    active = true;
    stage.hidden = false;
    shell.dataset.pennyStage = 'open';
    updateLayout();
    if (focus) chatToggle.focus({ preventScroll: true });
    try {
      if (!renderer) {
        say('Opening Penny’s room…');
        if (!opening) opening = import('/stage/penny-stage-renderer.mjs?v=26')
          .then(module => module.createPennyStageRenderer({ host, stage, getMotionMode,
            onCoffeeAvailability: available => { coffee.disabled = !available; }, onKeepsake, onPointAt: name }));
        renderer = await opening;
      }
      if (!active) return;
      say('');
      renderer.keepsakes(things);
      updateLayout();
      renderer.resume();
      if (replay) replay.disabled = false;
      const playback = getVoicePlayback?.();
      if (playback?.start?.audio) renderer.voice(playback.start);
      if (playback?.timelineReady) renderer.voice(playback.timelineReady);
      turn();
    } catch (error) {
      opening = null;
      if (!active) return;
      console.warn('Penny’s 3D stage could not open.', error);
      stage.dataset.ready = 'failed';
      showPortrait(); // for now only: the choice stays 3D
    }
  }

  function shift(dx, dy) {
    const { width, height } = movableArea();
    preferences.x = Math.max(0, Math.min(1, preferences.x + dx / width));
    preferences.y = Math.max(0, Math.min(1, preferences.y + dy / height));
    updateLayout();
  }

  function choose(flat, focus = false) {
    preferences.flat = flat;
    save();
    if (look) look.value = flat ? 'portrait' : 'room';
    if (flat) showPortrait(); else void openStage(focus);
  }

  open.addEventListener('click', () => choose(false, true));
  look?.addEventListener('change', () => choose(look.value === 'portrait'));
  coffee.addEventListener('click', () => renderer?.coffee());
  replay?.addEventListener('click', () => renderer?.replayMood(shell.dataset.mood || 'calm'));
  chatToggle.addEventListener('click', () => { showChat = !showChat; updateLayout(); });
  glass.addEventListener('click', () => { preferences.glass = !preferences.glass; updateLayout(); save(); });
  move.addEventListener('keydown', event => {
    const direction = ARROWS[event.key];
    if (!direction) return;
    event.preventDefault();
    shift(direction[0] * 28, direction[1] * 28);
    save();
  });
  move.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    move.setPointerCapture(event.pointerId);
  });
  move.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    shift(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  move.addEventListener('lostpointercapture', () => { drag = null; save(); });
  chat.addEventListener('input', event => { if (active && event.target.matches('textarea')) renderer?.listen(); });
  window.addEventListener('resize', updateLayout);
  chat.addEventListener('transitionend', event => { if (event.target === chat) updateLayout(); });
  new MutationObserver(turn).observe(shell, { attributes: true, attributeFilter: ['data-penny-reaction', 'data-penny-speaking', 'data-penny-work', 'data-mood'] });

  // Hidden in the tray, she does not need the graphics card for this window.
  window.addEventListener('penny:window', event => {
    if (!active || !renderer) return;
    if (event.detail?.visible) { updateLayout(); renderer.resume(); } else renderer.pause();
  });

  if (look) look.value = preferences.flat ? 'portrait' : 'room';
  if (!preferences.flat) void openStage(false);
  return {
    showView(next) {
      if (next !== view) name(null);
      view = next;
      if (next !== 'chat') showChat = true;
      updateLayout();
    },
    keepsakes(state) { if (!state) return; things = state; renderer?.keepsakes(state); },
    voice(event) { if (active) renderer?.voice(event); },
    // `request` is what you asked: "take a sip" gets the sip as well as the answer.
    reply(request = '') {
      if (!active || !renderer) return;
      turn();
      if (!renderer.act(request)) renderer.replayMood(shell.dataset.mood || 'calm');
    },
  };
}
