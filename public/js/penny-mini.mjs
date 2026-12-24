// The small window: a view of the main window's conversation, with Penny in it.
import { MINI_CHANNEL } from './penny-mini-link.mjs';
import { renderTranscriptContentHtml } from './penny-transcript-ui.mjs';
import { paintMicButton } from './penny-hearing.mjs';
import { waitingText } from './penny-thinking-ui.mjs';
import { inDesktopApp, shellCall } from './penny-shell.mjs';

const el = (id) => document.getElementById(id);
const root = el('mini');
const talk = el('miniTalk');
const text = el('miniText');
const status = el('miniStatus');
const doing = el('miniDoing');
const askBox = el('miniAsk');
const stage = el('miniStage');
const channel = new BroadcastChannel(MINI_CHANNEL);
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const DRAFT = 'penny:mini-draft';

let state = null;
let heardAt = 0;
let shown = !document.hidden;
let renderer = null;
let opening = null;
let sending = null;
let told = false;
let note = '';
let noteTimer = 0;
const rows = new Map();

const post = (message) => channel.postMessage(message);
const connected = () => state && Date.now() - heardAt < 12_000;

// ---- the conversation ----
function row(message, fresh) {
  const node = document.createElement('div');
  node.className = `msg ${message.role}${fresh ? ' fresh' : ''}`;
  return { node, key: '' };
}

function fill(node, message) {
  if (message.waiting || (message.streaming && !message.content)) {
    node.innerHTML = '<span class="wait"><i></i><i></i><i></i><span class="wait-text"></span></span>';
    node.querySelector('.wait-text').textContent = message.step?.state === 'running' ? message.step.text : waitingText(message.waiting);
    return;
  }
  node.innerHTML = renderTranscriptContentHtml(message.content, { streaming: message.streaming });
  const extra = message.extras ? `${message.extras} ${message.extras === 1 ? 'attachment' : 'attachments'}`
    : (!message.streaming && message.steps ? `${message.steps} ${message.steps === 1 ? 'step' : 'steps'}` : '');
  if (extra) node.append(Object.assign(document.createElement('small'), { textContent: extra }));
}

function drawTalk() {
  const list = state?.messages || [];
  const atEnd = talk.scrollHeight - talk.clientHeight - talk.scrollTop < 60;
  const first = rows.size === 0;
  const mine = list.at(-2)?.role === 'user' && !rows.has(list.at(-2).id);
  const ids = new Set(list.map((message) => message.id));
  for (const [id, item] of rows) if (!ids.has(id)) { item.node.remove(); rows.delete(id); }
  talk.querySelector('.empty')?.remove();
  list.forEach((message, index) => {
    let item = rows.get(message.id);
    if (!item) { item = row(message, !first); rows.set(message.id, item); }
    const key = JSON.stringify(message);
    if (item.key !== key) { item.key = key; fill(item.node, message); }
    if (talk.children[index] !== item.node) talk.insertBefore(item.node, talk.children[index] || null);
  });
  if (!list.length) {
    talk.append(Object.assign(document.createElement('p'), { className: 'empty',
      textContent: connected() ? 'Say something. She answers here and in the main window.' : 'Penny is not open yet.' }));
  }
  if (atEnd || first || mine) talk.scrollTop = talk.scrollHeight;
}

function tick() {
  const last = state?.messages?.at(-1);
  const line = rows.get(last?.id)?.node.querySelector('.wait-text');
  if (line && last.step?.state !== 'running') line.textContent = waitingText(last.waiting);
}

// ---- what she is up to ----
function mode() {
  if (!connected()) return 'away';
  if (state.approval) return 'asking';
  if (state.reaction === 'working') return 'working';
  if (state.loading) return 'thinking';
  return state.ready ? 'ready' : 'away';
}

function drawStatus() {
  const now = mode();
  const last = state?.messages?.at(-1);
  const step = last?.streaming && last.step?.state === 'running' ? last.step.text : '';
  const line = { away: connected() ? state.notice || 'No model running' : 'Looking for PennyOS…', asking: 'Needs your OK', working: step || 'Working',
    thinking: last?.content ? 'Answering' : 'Thinking', ready: state?.speaking ? 'Talking' : 'Ready' }[now];
  root.dataset.state = now;
  if (status.textContent !== (note || line)) status.textContent = note || line;
  // The room says which step she is on; the bar and the bubble cover the rest.
  doing.classList.toggle('on', now === 'working' && Boolean(step));
  if (step) doing.textContent = step;
  const busy = Boolean(connected() && state.loading);
  el('miniStop').hidden = !busy;
  el('miniSend').hidden = busy;
  el('miniSend').disabled = !text.value.trim() || !connected() || Boolean(sending);
  paintMicButton(el('miniMic'), { state: (connected() && state.hearing) || 'off' });
  el('miniMic').disabled = !connected();
  el('miniVoice').setAttribute('aria-pressed', String(state?.voiceOn === true));
  el('miniVoice').hidden = state?.voiceReady !== true;
}

function say(message, ms = 6000) {
  note = message;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note = ''; drawStatus(); }, ms);
  drawStatus();
}

let asking = '';
function drawAsk() {
  const request = connected() ? state.approval : null;
  const nudge = connected() && !request ? state.nudge : null;
  if ((request?.id || nudge?.id || '') === asking) return;
  asking = request?.id || nudge?.id || '';
  askBox.hidden = !asking;
  askBox.classList.toggle('nudge', Boolean(nudge));
  if (!asking) { askBox.replaceChildren(); return; }
  const make = (tag, value, className = '') => Object.assign(document.createElement(tag), { textContent: value, className });
  const buttons = document.createElement('div');
  if (nudge) {
    for (const [choice, label] of nudge.answers) {
      const button = make('button', label, buttons.children.length ? '' : 'yes');
      button.type = 'button';
      button.addEventListener('click', () => {
        // Chats and gifts open in the main window.
        if (choice === 'reply' || choice === 'open') openMain();
        post({ type: 'nudge', id: nudge.id, choice });
      });
      buttons.append(button);
    }
    askBox.replaceChildren(make('strong', nudge.heading), make('p', nudge.say), buttons);
    return;
  }
  for (const [decision, label, className] of [['once', request.app ? 'Allow it' : 'Run it', 'yes'], ['deny', request.app ? 'Don’t allow' : 'Don’t run', '']]) {
    const button = make('button', label, className);
    button.type = 'button';
    button.addEventListener('click', () => {
      for (const other of buttons.children) other.disabled = true;
      post({ type: 'answer', id: request.id, decision });
    });
    buttons.append(button);
  }
  askBox.replaceChildren(make('strong', request.title || 'Penny wants to run a command'), make('code', request.command),
    ...(request.detail ? [make('p', request.detail)] : []), buttons);
}

// ---- Penny herself ----
async function openRoom() {
  if (renderer || opening) return;
  opening = import('/stage/penny-stage-renderer.mjs?v=25').then((module) => module.createPennyStageRenderer({
    host: el('miniCanvas'), stage, getMotionMode: () => (calm.matches ? 'off' : state?.motion || 'full') }));
  try {
    renderer = await opening;
    renderer.resize({ chat: true, close: true });
    react();
    if (shown) renderer.resume();
  } catch (error) {
    console.warn('Penny’s 3D view could not open.', error);
    stage.dataset.ready = 'failed';
  } finally { opening = null; }
}

let reacted = '';
function react() {
  if (!renderer || !state) return;
  const next = { reaction: state.reaction || 'idle', mood: state.mood || 'calm', speaking: state.speaking === true, work: state.work || '' };
  const key = JSON.stringify(next);
  if (key === reacted) return;
  reacted = key;
  renderer.react(next);
}

// The sound plays in the main window; this clock follows it so her mouth does too.
let clock = null;
function voice(event) {
  if (!clock || clock.id !== event.generationId) {
    if (!['start', 'native-timeline-ready'].includes(event.type)) return;
    clock = { id: event.generationId, base: event.at, since: performance.now(), audio: { paused: false, muted: false, ended: false, volume: 1,
      get currentTime() { return clock.base + (performance.now() - clock.since) / 1000; } } };
    renderer?.voice({ type: 'start', audio: clock.audio, generationId: clock.id });
  }
  if (Math.abs(clock.audio.currentTime - event.at) > .06) { clock.base = event.at; clock.since = performance.now(); }
  clock.audio.paused = event.silent;
  if (event.type !== 'start') renderer?.voice({ ...event, audio: clock.audio });
  if (['stop', 'ended', 'error', 'request-error'].includes(event.type)) clock = null;
}

// ---- the main window ----
function draw() { drawTalk(); drawStatus(); drawAsk(); react(); }

channel.onmessage = ({ data }) => {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'main-ready') { if (shown) post({ type: 'hello' }); return; }
  heardAt = Date.now();
  if (data.type === 'state') { state = data.state; draw(); void openRoom(); }
  if (data.type === 'voice') voice(data.event);
  if (data.type === 'act' && renderer && !renderer.act(data.text)) renderer.replayMood(state?.mood || 'calm');
  if (data.type === 'sent' && sending?.key === data.key) settle(data.ok, data.reason);
};

function settle(ok, reason = '') {
  clearTimeout(sending?.timer);
  const sent = sending;
  sending = null;
  if (ok) {
    if (text.value.trim() === sent.text) { text.value = ''; keepDraft(); fit(); }
    note = '';
  } else say(reason || 'That did not go through. Try again.');
  drawStatus();
}

function setShown(next) {
  if (next === shown) return;
  shown = next;
  if (next) { post({ type: 'hello' }); renderer?.resize({ chat: true, close: true }); renderer?.resume(); text.focus(); }
  else { post({ type: 'bye' }); renderer?.pause(); clock = null; }
}

// ---- writing ----
function keepDraft() { try { localStorage.setItem(DRAFT, text.value); } catch { /* private window */ } }
function fit() { text.style.height = 'auto'; text.style.height = `${Math.min(110, text.scrollHeight)}px`; }

function send() {
  const value = text.value.trim();
  if (!value || sending || !connected() || state.loading) return;
  sending = { key: `${Date.now()}-${Math.random()}`, text: value, timer: setTimeout(() => settle(false), 15_000) };
  told = false;
  post({ type: 'send', text: value, key: sending.key });
  drawStatus();
}

text.addEventListener('input', () => {
  fit();
  keepDraft();
  drawStatus();
  renderer?.listen();
  if (!told) { told = true; post({ type: 'typing' }); }
});
text.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); }
});
el('miniForm').addEventListener('submit', (event) => { event.preventDefault(); send(); });
el('miniStop').addEventListener('click', () => { post({ type: 'stop' }); text.focus(); });
el('miniNew').addEventListener('click', () => { post({ type: 'new' }); text.focus(); });
// The main window does the listening. It comes forward when Windows still has to ask you.
el('miniMic').addEventListener('click', async () => {
  const allowed = await navigator.permissions?.query({ name: 'microphone' }).catch(() => null);
  if (allowed && allowed.state !== 'granted') openMain();
  post({ type: 'listen' });
});
el('miniVoice').addEventListener('click', () => post({ type: 'voice', on: state?.voiceOn !== true }));
const openMain = () => { if (inDesktopApp) void shellCall('main_show'); else window.open('/', 'penny-main'); };
const hide = () => { if (inDesktopApp) void shellCall('mini_hide'); else window.close(); };
el('miniOpen').addEventListener('click', openMain);
el('miniHide').addEventListener('click', hide);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.isComposing) hide(); });
el('miniBar').addEventListener('pointerdown', (event) => {
  if (event.button === 0 && !event.target.closest('button')) void shellCall('mini_drag');
});
window.addEventListener('resize', () => renderer?.resize({ chat: true, close: true }));
document.addEventListener('visibilitychange', () => setShown(!document.hidden));
// The desktop app says so itself: a hidden window is not always a hidden page.
window.addEventListener('penny:window', (event) => setShown(event.detail?.visible === true));
window.addEventListener('pagehide', () => post({ type: 'bye' }));

try { text.value = localStorage.getItem(DRAFT) || ''; } catch { /* private window */ }
fit();
draw();
if (shown) post({ type: 'hello' });
text.focus();
setInterval(() => { if (shown) tick(); }, 1000);
setInterval(() => {
  if (!shown) return;
  if (Date.now() - heardAt > 4000) post({ type: 'hello' });
  if (!connected()) draw();
}, 2000);
