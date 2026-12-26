// Decides what Penny does next. No rendering here, so it can be tested on its own.

const IDLE = ['idle', 'idle-shift', 'idle-look', 'idle-look-2', 'idle-hip', 'idle-sway', 'idle-heels', 'idle-bored', 'idle-behind', 'idle-clasp', 'idle-cross'];

// What standing around looks like in each mood.
export const IDLE_POOLS = Object.freeze({
  calm: IDLE,
  happy: ['idle-behind', 'idle-heels', 'idle-sway', 'idle-clasp', 'idle-look', 'idle-groove', 'idle-hip'],
  excited: ['idle-heels', 'idle-groove', 'idle-sway', 'idle-shift', 'idle-look-2'],
  surprised: ['idle-clasp', 'idle-look', 'idle-look-2', 'idle-shift'],
  flirty: ['idle-behind', 'idle-hip', 'idle-sway', 'idle-heels', 'idle-clasp'],
  smug: ['idle-cross', 'idle-hip', 'steeple', 'idle-look', 'idle-behind'],
  annoyed: ['idle-cross', 'idle-bored', 'idle-hip', 'idle-look-2'],
  thinking: ['idle-look', 'steeple', 'idle-cross', 'idle-bored'],
});

// The bigger things she does when nothing is happening for a while.
export const HABITS = Object.freeze({
  calm: ['toss', 'coffee', 'game', 'water', 'idle-stretch', 'window', 'idle-dance', 'dust', 'type', 'cooler', 'console', 'idle-dance-2'],
  happy: ['idle-dance', 'game', 'coffee', 'water', 'idle-party-2', 'toss', 'cooler', 'idle-dance-2', 'window', 'dust', 'idle-stretch', 'console'],
  excited: ['idle-party', 'game', 'idle-dance', 'toss', 'cooler', 'coffee', 'idle-party-2', 'console'],
  surprised: ['idle-stretch', 'coffee', 'window', 'console'],
  flirty: ['idle-dance', 'coffee', 'toss', 'window', 'idle-stretch'],
  smug: ['toss', 'coffee', 'game', 'dust', 'idle-stretch', 'idle-dance'],
  annoyed: ['game', 'coffee', 'window', 'idle-stretch', 'console'],
  thinking: ['window', 'coffee', 'type', 'console', 'toss', 'idle-stretch'],
});

// What a kind of work looks like. The app says which kind; she picks how.
export const WORK_POOLS = Object.freeze({
  code: ['type', 'type-2'],
  command: ['hack'],
  web: ['holo', 'holo-2'],
  memory: ['holo-2', 'holo'],
  tool: ['working'],
});
// On a long job she moves on to the next one of these now and then.
const WORK_ROUND = ['code', 'command', 'web'];
export function workKind(kind, spent, { compact = false } = {}) {
  let now = WORK_POOLS[kind] ? kind : 'tool';
  if (spent > 34) {
    const from = Math.max(0, WORK_ROUND.indexOf(now));
    now = WORK_ROUND[(from + Math.floor(spent / 34)) % WORK_ROUND.length];
  }
  // A small view has no room to walk about in.
  return compact && (now === 'command' || now === 'tool') ? 'code' : now;
}

// Sitting around, on her own or with you.
export const SEATED_IDLE = ['sit-lean', 'sit-chat-2', 'sit-swing', 'sit-chin', 'seat-idle-look', 'seat-idle-shift'];
export const SEATED_LISTEN = ['sit-lean', 'seat-listen', 'sit-chin', 'seat-listen-2', 'seat-listen-open'];
const SEATED_TALK = ['sit-chat', 'sit-chat-2'];

// Where a clip happens and whether she sits, kneels or stands for it.
const PLACES = { coffee: 'home', hack: 'hatch', water: 'sill', window: 'window', working: 'console', cooler: 'cooler', dust: 'card' };
export function clipNeeds(name) {
  if (/^(sit-(chat|lean|chin|swing)|seat-|type|game)/.test(name)) return { posture: 'sit', spot: 'home' };
  if (name === 'hack') return { posture: 'kneel', spot: 'hatch' };
  return { posture: 'stand', spot: PLACES[name] || '' };
}
export const CHANGES = Object.freeze({ sit: { in: 'sit-down', out: 'sit-up' }, kneel: { in: 'hack-down', out: 'hack-up' } });

// The steps from how she is now to doing `name`: get up, walk, sit down, do it.
export function planSteps(name, { posture = 'stand', spot = 'home' } = {}) {
  const needs = clipNeeds(name);
  const steps = [];
  const moves = !!needs.spot && needs.spot !== spot;
  if (posture !== 'stand' && (posture !== needs.posture || moves)) steps.push({ clip: CHANGES[posture].out });
  if (moves) steps.push({ walk: needs.spot });
  if (needs.posture !== 'stand' && (posture !== needs.posture || moves)) steps.push({ clip: CHANGES[needs.posture].in });
  steps.push({ clip: name });
  return steps;
}

export const MOOD_CLIPS = Object.freeze({
  calm: ['idle-hip', 'idle-shift', 'idle-look'],
  happy: ['happy', 'happy-pump', 'excited-2', 'guns'],
  excited: ['excited', 'excited-3', 'excited-2', 'happy-pump'],
  surprised: ['surprised'],
  flirty: ['flirty', 'guns'],
  smug: ['smug', 'steeple', 'guns'],
  annoyed: ['idle-cross', 'annoyed', 'annoyed-2'],
  thinking: ['thinking', 'scratch', 'thinking-2'],
});

export const TALK_POOLS = Object.freeze({
  calm: ['talk-1', 'talk-2', 'talk-3', 'talk-4', 'talk-6', 'talk-weigh', 'talk-offer', 'talk-heart'],
  happy: ['talk-5', 'talk-1', 'guns', 'talk-4', 'talk-2', 'talk-6', 'talk-heart', 'talk-offer'],
  excited: ['talk-5', 'talk-4', 'talk-1', 'talk-6', 'happy-pump'],
  surprised: ['talk-5', 'talk-3', 'talk-1'],
  flirty: ['talk-heart', 'talk-3', 'wave-small', 'talk-6', 'idle-sway'],
  smug: ['smug', 'talk-3', 'steeple', 'shrug', 'talk-6', 'talk-offer'],
  annoyed: ['annoyed-2', 'talk-4', 'idle-cross', 'annoyed', 'talk-3'],
  thinking: ['talk-3', 'thinking-2', 'talk-6', 'talk-weigh'],
});

export const REACTION_POOLS = Object.freeze({
  'attention-nod': ['listen', 'listen-2'],
  'attention-tilt': ['listen-2', 'listen-open', 'listen'],
  thinking: ['thinking', 'thinking-2', 'scratch'],
  working: ['working'],
  verified: ['verified'],
  blocked: ['blocked', 'facepalm'],
});
// Things you can simply ask her to do. This only adds a performance on top of her
// answer: it never replaces the reply or decides what a message means.
const ACTS = [
  ['yes', /^(?:please |can you )?(?:nod|give me a nod)(?: your head| yes| at me)?[?!. ]*$/],
  ['no', /^(?:please |can you )?shake your head(?: no)?[?!. ]*$/],
  ['wink', /^(?:please |can you )?wink(?: at me| for me)?[?!. ]*$/],
  ['laugh', /^(?:please |can you )?(?:laugh|giggle)(?: for me)?[?!. ]*$/],
  ['facepalm', /^(?:please |can you )?(?:do a )?facepalm[?!. ]*$/],
  ['coffee', /\b(?:(?:take|have|get|grab|try)\s+(?:a|another|some|your)\s+(?:little\s+|quick\s+|big\s+)?(?:sip|drink|coffee)|sip\s+(?:your|some|that|the)\b|drink\s+(?:your|some|that|the)\s+(?:coffee|mug|cup)|coffee\s+break)/],
  ['dance', /\b(?:do|show)\s+(?:me\s+)?(?:a|your)\s+(?:little\s+)?dance|\bdance\s+(?:for|with)\s+me|^(?:please\s+)?dance(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$|\b(?:can|could|will|would)\s+you\s+dance\b/],
  ['cooler', /\b(?:wave\s+at|say\s+(?:hi|hello)\s+to|check\s+on)\s+(?:the|your)\s+(?:cooler|pump|little\s+screen)\b/],
  ['wave', /\bwave\s+(?:at|to|hello|hi|bye|goodbye)\b|\bgive\s+(?:me|us)\s+a\s+wave\b|^(?:hi|hey|hello|hiya|good\s+(?:morning|evening|afternoon)|bye|goodbye|good\s*night)\b[^?]{0,14}$/],
  ['stretch', /\b(?:have|take|do)\s+a\s+(?:little\s+|quick\s+|good\s+)?stretch\b|^(?:please\s+)?stretch(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$/],
  ['bow', /\b(?:take|do|give\s+(?:me|us))\s+a\s+(?:little\s+)?bow\b/],
  ['jump', /^(?:please\s+)?(?:jump|hop)\s+(?:up|for\s+(?:joy|me)|around)\b[^?]{0,12}$|\bdo\s+a\s+(?:little\s+)?jump\b|^(?:please\s+)?jump(?:\s+(?:for\s+me|please|penny|now|again))*[\s!.~]*$/],
  ['shrug', /\bshrug\s+(?:for|at)\b|\bgive\s+(?:me|us)\s+a\s+shrug\b/],
  ['stand', /\b(?:stand|get)\s+up\b[^?]{0,14}$|\bon\s+your\s+feet\b/],
  ['sit', /\b(?:sit\s+(?:down|with\s+me)|take\s+a\s+seat|have\s+a\s+seat)\b|^(?:please\s+)?sit(?:\s+(?:please|penny|now))*[\s!.~]*$/],
  ['game', /\bplay\s+(?:a|your|some|with\s+your)\s+(?:little\s+|video\s+|hand\s*held\s*)?(?:games?|console|handheld)\b/],
  ['water', /\bwater\s+(?:the|your)\s+(?:little\s+)?plant\b/],
  ['dust', /\b(?:dust|clean|wipe)\s+(?:off\s+)?(?:the|your)\s+(?:gpu|graphics\s+card|card|shelf)\b/],
  ['window', /\blook\s+out\s+(?:of\s+)?(?:the|your)\s+window\b/],
  ['toss', /\b(?:flip|toss)\s+(?:a|the|your)\s+coin\b/],
  ['laptop', /\b(?:use|open|grab|get\s+on)\s+your\s+laptop\b/],
  ['hack', /\bhack\s+(?:into\s+)?(?:the|your)\s+(?:gpu|graphics\s+card|mainframe|floor)\b/],
  ['salute', /\bsalute\b[^?]{0,14}$/],
  ['clap', /^(?:please\s+)?clap\b[^?]{0,16}$|\bgive\s+(?:me|us)\s+a\s+(?:round\s+of\s+applause|clap)\b/],
  ['console', /\b(?:go|walk|head)\s+(?:over\s+)?to\s+(?:your|the)\s+(?:console|computer|workstation|station|other\s+desk)\b/],
];
const ACT_CLIPS = { wave: ['wave', 'wave-small'], yes: ['listen'], no: ['idle-shift'], wink: ['flirty'], dance: ['idle-party', 'idle-party-2'], stretch: ['idle-stretch'], jump: ['excited-3'], sit: ['sit-chat-2', 'sit-lean'], stand: ['idle-shift'], laptop: ['type'] };
export function requestedAct(text) {
  const line = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!line || line.length > 160 || /\b(?:don't|do not|stop|never)\b/.test(line)) return '';
  return ACTS.find(([, pattern]) => pattern.test(line))?.[0] || '';
}
export const actClips = act => ACT_CLIPS[act] || [act];

const ONCE = new Set(['verified', 'blocked']);
const LISTEN = ['listen', 'listen-2', 'listen-open', 'idle-look'];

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
  'wave-small': [['soften', .35, .88], ['wink', 1.32, .72], ['grin', 2.25, .9]],
  'happy-pump': [['beam', .18, .8], ['laugh', 1.05, 1.23], ['proudSmile', 2.33, 1]],
  'listen-open': [['curious', .63, 1.52], ['soften', 2.82, 1.45]],
  'talk-heart': [['soften', .43, 1.35], ['brow', 2.9, .94]],
  'talk-offer': [['brow', .43, 1.05], ['soften', 2.77, 1.18]],
  'talk-weigh': [['glance', .58, .86], ['curious', 1.78, .95], ['brow', 3.33, 1.08]],
  surprised: [['gasp', .01, .67], ['unsure', 1.45, 1.38]],
  'annoyed-2': [['dubious', .52, 1.4], ['hmph', 2.28, 1.25]],
  thinking: [['search', .66, 1.6], ['squint', 3.28, 1.25]],
  'thinking-2': [['squint', .48, 1.14], ['search', 2.35, 1.8]],
  scratch: [['unsure', .42, 1.65], ['brow', 2.5, 1.16]],
  blocked: [['wince', .23, .85], ['unsure', 1.55, 1.6]],
  verified: [['relief', .38, .82], ['proudSmile', 1.4, 1.7]],
  'idle-bored': [['heavy', 1.67, 2.05], ['glance', 4.45, 1.1]],
  wave: [['soften', .3, 1.6], ['grin', 2.1, .87]],
  salute: [['proudSmile', .36, 1.85]],
  shrug: [['dubious', .58, 1.4]],
  'type-2': [['scan', 1.08, 1.35], ['squint', 4.5, 1.2]],
  type: [['scan', 2.15, 1.4], ['brow', 5.28, 1.26]],
  holo: [['search', 1.2, 1.48], ['scan', 4.37, 1.24]],
  'holo-2': [['squint', .97, 1.22], ['search', 3.15, 1.32]],
  'idle-stretch': [['yawn', 1.0, 2.3]],
  'idle-dance': [['content', 1.4, 2.6], ['content', 5.2, 1.7]],
  'idle-dance-2': [['content', 2.2, 3.0]],
  'idle-party': [['content', 1.2, 1.8], ['content', 4.6, 2.2]],
  'idle-party-2': [['content', 2.0, 1.6], ['content', 5.0, 2.0]],
  'idle-groove': [['content', 2.6, 1.8]],
  laugh: [['grin', .12, .53], ['laugh', .65, 1.51], ['grin', 2.16, .47], ['laugh', 2.63, 1.07], ['soften', 3.7, .75]],
  happy: [['laugh', .5, 1.7]],
  flirty: [['wink', 1.15, .95]],
  facepalm: [['shut', .8, 1.9]],
  bow: [['content', .6, 1.9]],
  toss: [['content', 5.7, 1.2]],
  water: [['content', 2.4, 1.9]],
  clap: [['laugh', .4, 2.0]],
  guns: [['wink', .75, .7], ['grin', 1.5, 1.2]],
  steeple: [['grin', 1.2, 2.4]],
  cooler: [['grin', .6, 2.0]],
  dust: [['hum', 1.2, 2.6]],
  coffee: [['sip', 2.75, 1.25], ['content', 4.15, 1.2]],
});

export function createDirector({ random = Math.random } = {}) {
  const recent = [];
  let habitAt = 24;
  let habitCount = 0;
  // Left alone she sits for a while, then stands for a while.
  let spell = { seated: false, until: 38 + random() * 30 };
  let linger = { pool: null, until: 0 };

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
    work: kind => pick(WORK_POOLS[kind] || WORK_POOLS.tool),
    linger(pool, until) { linger = { pool, until }; },
    // `seated` is true in conversation: she stays on her seat and faces you.
    next({ reaction = 'idle', mood = 'calm', talking = false, listening = false, subtle = false, seconds = 0, playedReaction = '', seated = false, compact = false }) {
      if (reaction !== 'idle' && REACTION_POOLS[reaction] && !(ONCE.has(reaction) && playedReaction === reaction)) return pick(REACTION_POOLS[reaction]);
      if (seated && !subtle) {
        linger.pool = null;
        spell = { seated: true, until: seconds + 14 + random() * 14 };
        if (talking) return random() < .20 ? pick(SEATED_TALK) : pick(TALK_POOLS[mood] || TALK_POOLS.calm);
        return pick(listening ? SEATED_LISTEN : SEATED_IDLE);
      }
      if (talking) return pick(TALK_POOLS[mood] || TALK_POOLS.calm);
      if (listening) return pick(LISTEN);
      if (subtle) return pick(['idle', 'idle-look', 'idle-shift']);
      if (linger.pool && seconds < linger.until) return pick(linger.pool);
      linger.pool = null;
      if (seconds >= habitAt) {
        const habits = (HABITS[mood] || HABITS.calm).filter(name => !compact || !/^(water|window|console|cooler|dust)$/.test(name));
        habitAt = seconds + 24 + random() * 20;
        const habit = habits[habitCount++ % habits.length];
        if (habit === 'game') linger = { pool: ['game'], until: seconds + 20 };
        if (habit === 'type') linger = { pool: ['type', 'type-2'], until: seconds + 18 };
        spell = { seated: clipNeeds(habit).posture === 'sit', until: seconds + 26 + random() * 26 };
        return habit;
      }
      if (seconds >= spell.until) spell = { seated: !spell.seated, until: seconds + 30 + random() * 34 };
      if (spell.seated) return pick(SEATED_IDLE);
      return pick(IDLE_POOLS[mood] || IDLE_POOLS.calm);
    },
  };
}
