const REST = Object.freeze([0, 0, 0]);
const BEATS = [[-.022, .026, -.036], [.030, -.033, .046], [-.030, -.021, .022], [.024, .028, -.046]];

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
  const sections = phrases.length ? phrases : [{ startMs: 40, endMs: 1180 }];
  const index = sections.findIndex(({ startMs, endMs }) => timeMs >= startMs - 120 && timeMs <= endMs + 310);
  if (index < 0) return REST;
  const { startMs, endMs } = sections[index];
  const opening = eased((timeMs - startMs + 120) / 370);
  const close = 1 - eased((timeMs - endMs + 55) / 365);
  const stress = 1 - .62 * eased((timeMs - startMs - 270) / 650);
  return BEATS[index % BEATS.length].map(axis => axis * opening * close * stress);
}
