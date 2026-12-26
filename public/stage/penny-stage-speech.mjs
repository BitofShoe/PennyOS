const REST = Object.freeze([0, 0, 0]);
const BEATS = [[-.060, .066, -.087], [.095, -.076, .084], [-.052, -.094, .052], [.082, .052, -.103], [-.046, .093, .074], [.115, -.018, -.035]];

function eased(value) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

export function speechPhrases(timeline) {
  if (timeline?.cueSource === 'native-duration-timed-fallback') return [];
  const phrases = [];
  for (const { startMs, endMs } of timeline?.voicedRegions || []) {
    const last = phrases.at(-1);
    if (last && startMs - last.endMs < 305) last.endMs = Math.max(last.endMs, endMs);
    else phrases.push({ startMs, endMs });
  }
  return phrases;
}

export function speechHeadPose(timeMs, phrases) {
  // A long unbroken phrase still has changes of emphasis. Keep them on the
  // audio clock so that pausing or seeking doesn't advance the performance.
  const index = phrases.length ? phrases.findIndex(({ startMs, endMs }) => timeMs >= startMs - 90 && timeMs < endMs + 210) : 0;
  if (index < 0 || timeMs < 0) return REST;
  const elapsed = timeMs - (phrases[index]?.startMs ?? 40);
  const left = (phrases[index]?.endMs ?? Infinity) - timeMs;
  const envelope = eased((elapsed + 90) / 370) * eased((left + 210) / 370);
  const beat = Math.max(0, elapsed - 290) / 1160;
  const i = Math.floor(beat);
  const a = BEATS[(index + i) % BEATS.length];
  const b = BEATS[(index + i + 1) % BEATS.length];
  const move = eased((beat - i - .27) / .73);
  return a.map((axis, j) => (axis + (b[j] - axis) * move) * envelope);
}
