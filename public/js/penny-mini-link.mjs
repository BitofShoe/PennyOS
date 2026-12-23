// The line between the main window and the small one. The main window stays the only
// place where a conversation happens; the small one shows it and passes on what you type.
export const MINI_CHANNEL = 'penny-mini';
export const MINI_KEEPS = 24;

export function miniMessage(message = {}, stripMood = (text) => text) {
  const role = message.role === 'assistant' ? 'assistant' : 'user';
  const streaming = message.streaming === true;
  const step = streaming ? (message.steps || []).findLast?.((item) => item.kind === 'tool') : null;
  return {
    id: String(message.id || ''),
    role,
    content: streaming ? stripMood(String(message.content || '')) : String(message.content || ''),
    streaming,
    waiting: streaming && !message.content ? message.waiting || null : null,
    step: step ? { text: String(step.text || ''), state: step.state } : null,
    steps: (message.steps || []).filter((item) => item.kind === 'tool').length,
    extras: (message.images?.length || 0) + (message.file ? 1 : 0),
  };
}

// One line about a finished reply, for the Windows notification.
export function notificationText(text = '') {
  const line = String(text).replace(/```[\s\S]*?```/g, ' (code) ').replace(/[*_#>`~|]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  return line.length > 170 ? `${line.slice(0, 167).trimEnd()}…` : line;
}

export function createMiniLink({ channel = new BroadcastChannel(MINI_CHANNEL), snapshot, actions, delay = 50 }) {
  let timer = 0;
  let watching = false;
  const post = (message) => { if (watching) channel.postMessage(message); };

  function publish() {
    if (!watching || timer) return;
    timer = setTimeout(() => { timer = 0; post({ type: 'state', state: snapshot() }); }, delay);
  }

  // The small window keeps your words until they are in the conversation.
  async function pass(text, key) {
    let accepted = false;
    const accept = () => { accepted = true; channel.postMessage({ type: 'sent', key, ok: true }); };
    let reason = '';
    try { if (text) reason = await actions.send(text, accept); } catch (error) { reason = error?.message || ''; }
    if (!accepted) channel.postMessage({ type: 'sent', key, ok: false, reason: String(reason || '') });
  }

  channel.onmessage = ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'hello') { watching = true; channel.postMessage({ type: 'state', state: snapshot() }); actions.hello?.(); return; }
    if (data.type === 'bye') { watching = false; return; }
    if (data.type === 'send') { void pass(String(data.text || '').trim().slice(0, 20000), data.key); return; }
    if (data.type === 'stop') actions.stop?.();
    if (data.type === 'new') actions.fresh?.();
    if (data.type === 'voice') actions.voice?.(data.on === true);
    if (data.type === 'nudge') actions.nudge?.(String(data.id || ''), String(data.choice || ''));
    if (data.type === 'listen') actions.listen?.();
    if (data.type === 'typing') actions.typing?.();
    if (data.type === 'answer' && ['once', 'session', 'deny'].includes(data.decision)) actions.answer?.(data.id, data.decision);
  };
  // A small window that was already open finds the main one again after a reload.
  channel.postMessage({ type: 'main-ready' });

  return {
    publish,
    // Voice events carry a live <audio>; the small window only needs to know where it is.
    voice(event = {}) {
      if (!watching) return;
      const { type, audio, generationId, timeline, energy } = event;
      if (!['start', 'native-timeline-ready', 'energy', 'stop', 'ended', 'error', 'request-error'].includes(type)) return;
      post({ type: 'voice', event: { type, generationId, timeline, energy, at: Number(audio?.currentTime) || 0, silent: !audio || audio.paused || audio.muted || audio.volume === 0 } });
    },
    act(text) { post({ type: 'act', text }); },
  };
}
