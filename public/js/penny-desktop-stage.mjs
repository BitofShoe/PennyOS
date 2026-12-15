const STORAGE_KEY = 'penny.stage.layout.v1';
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function storedPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return { active: value?.active ?? !!value, glass: value?.glass === true,
      x: Number.isFinite(value?.x) ? value.x : 1, y: Number.isFinite(value?.y) ? value.y : 0 };
  } catch {
    return { active: false, glass: false, x: 1, y: 0 };
  }
}

export function createDesktopStage({ documentRef = document, getVoicePlayback, getMotionMode }) {
  const el = id => documentRef.getElementById(id);
  const shell = el('shell');
  const stage = el('pennyStage');
  const host = el('pennyStageCanvas');
  const chat = el('pennyConversation');
  const open = el('openPennyStage');
  const close = el('pennyStageClose');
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

  function movableArea() {
    return { width: Math.max(1, layout.clientWidth - chat.offsetWidth - 36),
      height: Math.max(1, layout.clientHeight - chat.offsetHeight - 94) };
  }

  function updateLayout() {
    if (!active) return;
    shell.dataset.stageChat = showChat ? 'shown' : 'hidden';
    const { width, height } = movableArea();
    shell.style.setProperty('--penny-chat-x', `${18 + width * preferences.x}px`);
    shell.style.setProperty('--penny-chat-y', `${76 + height * preferences.y}px`);
    shell.style.setProperty('--penny-chat-right', 'auto');
    shell.dataset.stageGlass = String(preferences.glass);
    chatToggle.textContent = showChat ? 'Hide chat' : 'Show chat';
    chatToggle.setAttribute('aria-expanded', String(showChat));
    glass.setAttribute('aria-pressed', String(preferences.glass));
    renderer?.resize({ chat: showChat, side: preferences.x });
  }

  function turn() {
    if (!active) return;
    renderer?.react({ reaction: shell.dataset.pennyReaction || 'idle', mood: shell.dataset.mood || 'calm',
      speaking: shell.dataset.pennySpeaking === '1' });
  }

  function say(message) {
    status.hidden = !message;
    status.textContent = message;
  }

  function closeStage() {
    active = false;
    preferences.active = false;
    save();
    renderer?.pause();
    stage.hidden = true;
    delete shell.dataset.pennyStage;
    open.focus({ preventScroll: true });
  }

  async function openStage(focus = true) {
    active = true;
    preferences.active = true;
    save();
    stage.hidden = false;
    shell.dataset.pennyStage = 'open';
    updateLayout();
    if (focus) close.focus({ preventScroll: true });
    try {
      if (!renderer) {
        say('Opening Penny’s room…');
        if (!opening) opening = import('/stage/penny-stage-renderer.mjs?v=10')
          .then(module => module.createPennyStageRenderer({ host, stage, getMotionMode,
            onCoffeeAvailability: available => { coffee.disabled = !available; } }));
        renderer = await opening;
      }
      if (!active) return;
      say('');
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
      say('The 3D room couldn’t open. Exit stage to return to the portrait.');
    }
  }

  function shift(dx, dy) {
    const { width, height } = movableArea();
    preferences.x = Math.max(0, Math.min(1, preferences.x + dx / width));
    preferences.y = Math.max(0, Math.min(1, preferences.y + dy / height));
    updateLayout();
  }

  open.addEventListener('click', () => { void openStage(); });
  close.addEventListener('click', closeStage);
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
  documentRef.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active && !chat.contains(documentRef.activeElement)) closeStage();
  });
  window.addEventListener('resize', updateLayout);
  new MutationObserver(turn).observe(shell, { attributes: true, attributeFilter: ['data-penny-reaction', 'data-penny-speaking', 'data-mood'] });

  if (preferences.active) void openStage(false);
  return {
    voice(event) { if (active) renderer?.voice(event); },
    reply() {
      if (!active || !renderer) return;
      turn();
      renderer.replayMood(shell.dataset.mood || 'calm');
    },
  };
}
