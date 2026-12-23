// Decides when someone starts and stops talking, from how loud the last moments were
// compared with the room. Works on 20 ms pieces of 16 kHz sound.
export const RATE = 16000;
const PIECE_MS = 20;
const BEFORE = 20; // pieces kept from before the first word, so it is not cut off
const LONGEST = 60_000 / PIECE_MS;

export function createSpeechDetector({ pauseMs = 480, endMs = 1150 } = {}) {
  let room = 0.003;
  let recent = [];
  let kept = [];
  let run = 0;
  let voiced = 0;
  let quiet = 0;
  let talking = false;
  let paused = false;
  let lately = [];
  let doubt = null; // she is speaking, and this may be someone else

  const reset = () => { recent = []; kept = []; run = 0; voiced = 0; quiet = 0; talking = false; paused = false; lately = []; doubt = null; };
  const sound = () => {
    const all = new Float32Array(kept.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of kept) { all.set(piece, at); at += piece.length; }
    return all;
  };

  // `guarded`: she is speaking herself. Taking her own voice out of the microphone also takes
  // out most of yours, so a few loud moments only give a "maybe". She lowers her voice for
  // it, and whoever is still talking then really is.
  function push(piece, { guarded = false } = {}) {
    let sum = 0;
    for (const sample of piece) sum += sample * sample;
    const level = Math.sqrt(sum / piece.length);
    const loud = level > Math.max(room * 3, 0.007) * (guarded && !talking ? 1.5 : 1);
    room = level < room ? room * 0.9 + level * 0.1 : Math.min(0.03, room * (talking ? 1.0008 : 1.004));
    const events = [];

    if (!talking) {
      recent.push(piece);
      if (recent.length > BEFORE + 20) recent.shift();
      run = loud ? run + 1 : Math.max(0, run - 2);
      if (guarded) {
        lately.push(loud);
        if (lately.length > 30) lately.shift();
        if (lately.filter(Boolean).length >= 6) {
          talking = true;
          kept = recent;
          recent = [];
          doubt = { pieces: 0, loud: 0 };
          events.push({ type: 'maybe' });
        }
      } else if (run >= 5) {
        talking = true;
        kept = recent;
        recent = [];
        voiced = run;
        quiet = 0;
        events.push({ type: 'start' });
      }
    } else if (doubt) {
      kept.push(piece);
      doubt.pieces += 1;
      if (loud && doubt.pieces > 10) doubt.loud += 1;
      if (doubt.loud >= 10) {
        voiced = doubt.loud;
        quiet = 0;
        doubt = null;
        events.push({ type: 'start' });
      } else if (doubt.pieces >= 60) {
        events.push({ type: 'nobody' });
        reset();
      }
    } else {
      kept.push(piece);
      if (loud) { voiced += 1; quiet = 0; if (paused) { paused = false; events.push({ type: 'resume' }); } } else quiet += 1;
      const enough = voiced >= 8;
      if (!paused && enough && quiet * PIECE_MS >= pauseMs) { paused = true; events.push({ type: 'pause', sound: sound() }); }
      if (quiet * PIECE_MS >= endMs || kept.length >= LONGEST) {
        events.push(enough ? { type: 'end', sound: sound(), paused } : { type: 'nothing' });
        reset();
      }
    }
    return { level, talking: talking && !doubt, events };
  }

  // Pressing the button ends a sentence at once.
  function finish() {
    const said = talking && !doubt && voiced >= 5 ? sound() : null;
    reset();
    return said;
  }
  return { push, finish, reset };
}

export function toWav(sound, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44 + sound.length * 2));
  const word = (at, value) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, 36 + sound.length * 2, true); word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, 'data'); view.setUint32(40, sound.length * 2, true);
  sound.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 32767, true));
  return view.buffer;
}
