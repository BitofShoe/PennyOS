// The microphone button: press it, talk, and what you said is sent when you stop.
// Hands-free keeps it open, and talking over her makes her stop.
import { RATE, createSpeechDetector, toWav } from './penny-listening.mjs';

const PREFERENCES = 'penny:hearing';
const NOBODY_MS = 12_000;
const LEFT_ON_MS = 10 * 60_000;

export function readHearingPreferences(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(PREFERENCES) || '{}');
    return { handsFree: saved.handsFree === true, sendAtOnce: saved.sendAtOnce !== false };
  } catch { return { handsFree: false, sendAtOnce: true }; }
}

async function openMicrophone(onPiece) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let context = null;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void context?.close().catch(() => {});
  };
  try {
    context = new AudioContext({ sampleRate: RATE });
    await context.audioWorklet.addModule('/js/penny-mic-worklet.js');
    const node = new AudioWorkletNode(context, 'penny-mic', { numberOfInputs: 1, numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => onPiece(data);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    return { close, onLost: (lost) => stream.getTracks()[0]?.addEventListener('ended', lost) };
  } catch (error) { close(); throw error; }
}

const mustAsk = async () => (await navigator.permissions?.query({ name: 'microphone' }).catch(() => null))?.state === 'prompt';

const microphoneProblem = (error) => ({
  NotAllowedError: 'PennyOS may not use the microphone. Allow it for apps in Windows Settings under Privacy, Microphone, then press the button again.',
  NotFoundError: 'No microphone was found. Connect one and press the button again.',
  NotReadableError: 'Another program is holding the microphone. Close it and press the button again.',
})[error?.name] || error?.message || 'The microphone did not start.';

export function createHearing({
  apiFetch, onSaid, onStart = () => {}, onMaybe = () => {}, isSpeaking = () => false, isVoiceOn = () => false, notify = () => {}, onState = () => {}, onMissing = () => {},
  open = openMicrophone, askingFirst = mustAsk, preferences = readHearingPreferences, now = () => Date.now(),
} = {}) {
  const detector = createSpeechDetector();
  let state = 'off'; // off, opening, listening, talking, understanding
  let mic = null;
  let session = 0;
  let heardAt = 0;
  let early = null;
  let waiting = 0;

  function set(next, level = 0) {
    if (state === next && !level) return;
    state = next;
    onState({ state, level });
  }

  async function understand(sound, signal) {
    const response = await apiFetch('/api/penny/hearing/text', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: toWav(sound), signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Penny could not make that out.');
    return String(data.text || '');
  }

  // Work on the words starts at the first pause, and is thrown away if you go on talking.
  function startEarly(sound) {
    dropEarly();
    const stop = new AbortController();
    early = { stop, text: understand(sound, stop.signal) };
    early.text.catch(() => {});
  }
  function dropEarly() { early?.stop.abort(); early = null; }

  async function deliver(text, mine) {
    waiting += 1;
    const handsFree = preferences().handsFree;
    if (!handsFree) shut();
    set('understanding');
    try {
      const said = await text;
      if (mine !== session) return;
      if (said) onSaid(said, { send: preferences().sendAtOnce });
      else if (!handsFree) notify('She heard something, but no words. Try again a little closer to the microphone.');
    } catch (error) {
      if (mine === session && error?.name !== 'AbortError') notify(error?.message || 'Penny could not make that out.', 'warn');
    } finally {
      waiting -= 1;
      if (mine === session && !waiting && state === 'understanding') set(mic ? 'listening' : 'off');
    }
  }

  function hear(piece) {
    if (!mic) return;
    const { level, talking, events } = detector.push(piece, { guarded: isSpeaking() });
    for (const event of events) {
      if (event.type === 'maybe') onMaybe(true);
      if (event.type === 'nobody') onMaybe(false);
      if (event.type === 'start') { heardAt = now(); onStart(); }
      if (event.type === 'pause') startEarly(event.sound);
      if (event.type === 'resume') dropEarly();
      if (event.type === 'end') {
        heardAt = now();
        const text = event.paused && early ? early.text : understand(event.sound);
        early = null;
        void deliver(text, session);
        if (!mic) return;
      }
    }
    if (talking) set('talking', level);
    else if (!waiting) set('listening', level);
    if (isSpeaking() || waiting || talking) heardAt = now();
    const handsFree = preferences().handsFree;
    if (now() - heardAt > (handsFree ? LEFT_ON_MS : NOBODY_MS)) {
      off();
      notify(handsFree ? 'The microphone was open for ten quiet minutes, so it is off now.' : 'Nothing was said, so the microphone is off again.');
    }
  }

  function shut() { mic?.close(); mic = null; detector.reset(); }

  function off() {
    session += 1;
    waiting = 0;
    dropEarly();
    shut();
    set('off');
  }

  async function on() {
    const mine = ++session;
    set('opening');
    try {
      const response = await apiFetch('/api/penny/hearing');
      const status = await response.json().catch(() => ({}));
      if (mine !== session) return;
      if (!status.ready) { set('off'); onMissing(); return; }
      onStart();
      // The recogniser loads while you say your first words.
      void apiFetch(`/api/penny/hearing/warm${isVoiceOn() ? '?voice=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }).catch(() => {});
      const asked = await askingFirst();
      if (mine !== session) return;
      if (asked) notify('Choose Allow in the small question that just opened, so Penny can hear you.');
      const opened = await open(hear);
      if (asked && mine === session) notify('');
      if (mine !== session) { opened.close(); return; }
      mic = opened;
      heardAt = now();
      opened.onLost?.(() => { if (mic === opened) { off(); notify('The microphone was disconnected.', 'warn'); } });
      set('listening');
    } catch (error) {
      if (mine !== session) return;
      off();
      notify(microphoneProblem(error), 'warn');
    }
  }

  // Off: start. In the middle of a sentence: that was all. Otherwise: stop listening.
  function press() {
    if (state === 'off') return on();
    const said = mic ? detector.finish() : null;
    if (!said) { off(); return null; }
    dropEarly();
    return deliver(understand(said), session);
  }

  return { press, off, state: () => state };
}

const LABELS = {
  off: 'Talk to Penny', opening: 'Opening the microphone', listening: 'Listening. Press to stop', talking: 'Listening. Press when you are done', understanding: 'Working out what you said',
};

export function paintMicButton(button, { state = 'off', level = 0 } = {}) {
  if (!button) return;
  button.style.setProperty('--loud', String(Math.min(1, level * 9).toFixed(2)));
  if (button.dataset.hearing === state) return;
  button.dataset.hearing = state;
  button.setAttribute('aria-pressed', String(state !== 'off'));
  button.setAttribute('aria-label', LABELS[state]);
  button.title = LABELS[state];
}

const megabytes = (bytes) => `${Math.round((Number(bytes) || 0) / 1e6)} MB`;

export function createHearingSettings({ apiFetch, storage = globalThis.localStorage, onReady = () => {}, doc = document } = {}) {
  const el = (id) => doc.getElementById(id);
  const parts = { status: el('hearingStatus'), setup: el('hearingSetup'), bar: el('hearingProgress'), handsFree: el('hearingHandsFree'), sendAtOnce: el('hearingSendAtOnce') };
  if (!parts.status) return { refresh: async () => null };
  let timer = 0;
  let last = null;

  function draw(status) {
    const { setup } = status;
    const working = setup?.active === true;
    parts.status.textContent = status.ready ? 'Ready. She listens only while the microphone button is lit.'
      : working ? `Downloading ${megabytes(setup.received)} of ${megabytes(setup.total)}. You can keep using PennyOS.`
        : setup?.error ? `${setup.error} You can try again.`
          : status.canSetUp ? `Needs a one-time download of ${megabytes(status.downloadBytes)}, saved in ${status.folder}.`
            : 'Not available on this computer yet.';
    parts.setup.hidden = status.ready || !status.canSetUp;
    parts.setup.textContent = working ? 'Stop download' : 'Download';
    parts.bar.hidden = !working;
    if (working) { parts.bar.max = setup.total; parts.bar.value = setup.received; }
    for (const box of [parts.handsFree, parts.sendAtOnce]) box.disabled = !status.ready;
    if (status.ready && last && !last.ready) onReady();
    last = status;
    clearTimeout(timer);
    if (working) timer = setTimeout(refresh, 700);
  }

  async function ask(path = '', method = 'GET') {
    try {
      const response = await apiFetch(`/api/penny/hearing${path}`, { method, ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' } }) });
      const status = await response.json();
      if (!response.ok) throw new Error(status.error);
      draw(status);
      return status;
    } catch (error) {
      parts.status.textContent = error?.message || 'Could not check the speech recogniser.';
      return null;
    }
  }
  const refresh = () => ask();

  const saved = readHearingPreferences(storage);
  for (const name of ['handsFree', 'sendAtOnce']) {
    parts[name].checked = saved[name];
    parts[name].addEventListener('change', () => {
      try { storage.setItem(PREFERENCES, JSON.stringify({ handsFree: parts.handsFree.checked, sendAtOnce: parts.sendAtOnce.checked })); } catch { /* keeps for this window */ }
    });
  }
  parts.setup.addEventListener('click', () => ask('/setup', last?.setup?.active ? 'DELETE' : 'POST'));
  void refresh();
  return { refresh };
}
