// Decides what Penny does next. No rendering here, so it can be tested on its own.

const IDLE = ['idle', 'idle-shift', 'idle-look', 'idle-look-2', 'idle-hip', 'idle-sway', 'idle-heels', 'idle-bored'];

// What standing around looks like in each mood.
export const IDLE_POOLS = Object.freeze({
  calm: IDLE,
  happy: ['idle-heels', 'idle-sway', 'idle-shift', 'idle-look', 'idle-groove', 'idle-hip'],
  excited: ['idle-heels', 'idle-groove', 'idle-sway', 'idle-shift', 'idle-look-2'],
  surprised: ['idle', 'idle-look', 'idle-look-2', 'idle-shift'],
  flirty: ['idle-hip', 'idle-sway', 'idle-shift', 'idle-heels'],
  smug: ['idle-hip', 'idle-shift', 'idle-look', 'idle-bored'],
  annoyed: ['idle-bored', 'idle-hip', 'idle-shift', 'idle-look-2'],
  thinking: ['idle-look', 'idle-shift', 'idle-bored', 'idle'],
});

// The bigger things she does when nothing is happening for a while.
export const HABITS = Object.freeze({
  calm: ['idle-stretch', 'coffee', 'idle-dance', 'console', 'idle-dance-2'],
  happy: ['idle-dance', 'coffee', 'idle-party-2', 'idle-dance-2', 'idle-stretch', 'console'],
  excited: ['idle-party', 'idle-dance', 'coffee', 'idle-party-2', 'console'],
  surprised: ['idle-stretch', 'coffee', 'console'],
  flirty: ['idle-dance', 'coffee', 'idle-stretch'],
  smug: ['coffee', 'idle-stretch', 'idle-dance'],
  annoyed: ['coffee', 'idle-stretch', 'console'],
  thinking: ['coffee', 'console', 'idle-stretch'],
});

export const MOOD_CLIPS = Object.freeze({
  calm: ['idle-hip', 'idle-shift', 'idle-look'],
  happy: ['happy', 'excited-2'],
  excited: ['excited', 'excited-3', 'excited-2'],
  surprised: ['surprised'],
  flirty: ['flirty'],
  smug: ['smug', 'shrug'],
  annoyed: ['annoyed', 'annoyed-2', 'facepalm'],
  thinking: ['thinking', 'scratch', 'thinking-2'],
});

export const TALK_POOLS = Object.freeze({
  calm: ['talk-1', 'talk-2', 'talk-3', 'talk-4', 'talk-6', 'idle-hip'],
  happy: ['talk-5', 'talk-1', 'talk-4', 'talk-2', 'talk-6'],
  excited: ['talk-5', 'talk-4', 'talk-1', 'talk-6'],
  surprised: ['talk-5', 'talk-3', 'talk-1'],
  flirty: ['idle-hip', 'talk-3', 'talk-6', 'idle-sway'],
  smug: ['smug', 'talk-3', 'shrug', 'talk-6', 'idle-hip'],
  annoyed: ['annoyed-2', 'talk-4', 'annoyed', 'talk-3'],
  thinking: ['talk-3', 'thinking-2', 'talk-6'],
});

export const REACTION_POOLS = Object.freeze({
  'attention-nod': ['listen', 'listen-2'],
  'attention-tilt': ['listen-2', 'listen'],
  thinking: ['thinking', 'thinking-2', 'scratch'],
  working: ['working'],
  verified: ['verified'],
  blocked: ['blocked', 'facepalm'],
});
// Things you can simply ask her to do. This only adds a performance on top of her
// answer: it never replaces the reply or decides what a message means.
const ACTS = [
  ['coffee', /\b(?:(?:take|have|get|grab|try)\s+(?:a|another|some|your)\s+(?:little\s+|quick\s+|big\s+)?(?:sip|drink|coffee)|sip\s+(?:your|some|that|the)\b|drink\s+(?:your|some|that|the)\s+(?:coffee|mug|cup)|coffee\s+break)/],
  ['dance', /\b(?:do|show)\s+(?:me\s+)?(?:a|your)\s+(?:little\s+)?dance|\bdance\s+(?:for|with)\s+me|^(?:please\s+)?dance(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$|\b(?:can|could|will|would)\s+you\s+dance\b/],
  ['wave', /\bwave\s+(?:at|to|hello|hi|bye|goodbye)\b|\bgive\s+(?:me|us)\s+a\s+wave\b|^(?:hi|hey|hello|hiya|good\s+(?:morning|evening|afternoon)|bye|goodbye|good\s*night)\b[^?]{0,14}$/],
  ['stretch', /\b(?:have|take|do)\s+a\s+(?:little\s+|quick\s+|good\s+)?stretch\b|^(?:please\s+)?stretch(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$/],
  ['bow', /\b(?:take|do|give\s+(?:me|us))\s+a\s+(?:little\s+)?bow\b/],
  ['jump', /^(?:please\s+)?(?:jump|hop)\s+(?:up|for\s+(?:joy|me)|around)\b[^?]{0,12}$|\bdo\s+a\s+(?:little\s+)?jump\b|^(?:please\s+)?jump(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$/],
  ['shrug', /\bshrug\s+(?:for|at)\b|\bgive\s+(?:me|us)\s+a\s+shrug\b/],
  ['console', /\b(?:go|walk|head)\s+(?:over\s+)?to\s+(?:your|the)\s+(?:console|computer|workstation|station|other\s+desk)\b/],
];
const ACT_CLIPS = { dance: ['idle-party', 'idle-party-2'], stretch: ['idle-stretch'], jump: ['excited-3'] };
export function requestedAct(text) {
  const line = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!line || line.length > 160 || /\b(?:don't|do not|stop|never)\b/.test(line)) return '';
  return ACTS.find(([, pattern]) => pattern.test(line))?.[0] || '';
}
export const actClips = act => ACT_CLIPS[act] || [act];

const ONCE = new Set(['verified', 'blocked']);
const LISTEN = ['listen', 'listen-2', 'idle-look'];

// Faces that belong to an activity rather than to a mood.
export const REACTION_FACES = Object.freeze({ thinking: 'thinking', working: 'focus', verified: 'proud', blocked: 'stuck' });

// Strong expressions settle after a while, the way a person's would.
const SETTLE = { excited: [9, 'happy'], surprised: [5, 'calm'], annoyed: [26, 'calm'], flirty: [16, 'smug'], happy: [40, 'calm'], thinking: [14, 'calm'] };
export function settledMood(mood, seconds) {
  const rule = SETTLE[mood];
  if (!rule || seconds < rule[0]) return mood || 'calm';
  return settledMood(rule[1], seconds - rule[0]);
}

// Short facial beats that ride on a body clip: [name, starts at, lasts].
export const CLIP_BEATS = Object.freeze({
  'idle-stretch': [['yawn', 1.0, 2.3]],
  'idle-dance': [['content', 1.4, 2.6], ['content', 5.2, 1.7]],
  'idle-dance-2': [['content', 2.2, 3.0]],
  'idle-party': [['content', 1.2, 1.8], ['content', 4.6, 2.2]],
  'idle-party-2': [['content', 2.0, 1.6], ['content', 5.0, 2.0]],
  'idle-groove': [['content', 2.6, 1.8]],
  laugh: [['laugh', .3, 3.8]],
  happy: [['laugh', .5, 1.7]],
  flirty: [['wink', 1.15, .95]],
  facepalm: [['shut', .8, 1.9]],
  bow: [['content', .6, 1.9]],
  coffee: [['sip', 2.75, 1.25], ['content', 4.15, 1.2]],
});

export function createDirector({ random = Math.random } = {}) {
  const recent = [];
  let habitAt = 24;
  let habitCount = 0;

  function pick(pool) {
    const fresh = pool.filter(name => !recent.includes(name));
    const list = fresh.length ? fresh : pool.filter(name => name !== recent.at(-1));
    const choice = (list.length ? list : pool)[Math.floor(random() * (list.length || pool.length)) % (list.length || pool.length)];
    recent.push(choice);
    if (recent.length > 3) recent.shift();
    return choice;
  }

  return {
    pick,
    moodClip: mood => pick(MOOD_CLIPS[mood] || MOOD_CLIPS.calm),
    // Something happened, so the next big idle action waits its turn again.
    settle(seconds) { habitAt = seconds + 20 + random() * 16; },
    next({ reaction = 'idle', mood = 'calm', talking = false, listening = false, subtle = false, seconds = 0, playedReaction = '' }) {
      if (reaction !== 'idle' && REACTION_POOLS[reaction] && !(ONCE.has(reaction) && playedReaction === reaction)) return pick(REACTION_POOLS[reaction]);
      if (talking) return pick(TALK_POOLS[mood] || TALK_POOLS.calm);
      if (listening) return pick(LISTEN);
      if (subtle) return pick(['idle', 'idle-look', 'idle-shift']);
      if (seconds >= habitAt) {
        const habits = HABITS[mood] || HABITS.calm;
        habitAt = seconds + 26 + random() * 22;
        return habits[habitCount++ % habits.length];
      }
      return pick(IDLE_POOLS[mood] || IDLE_POOLS.calm);
    },
  };
}
