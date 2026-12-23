const END_OF_PLAYBACK = new Set(['ended', 'stop', 'error', 'request-error']);

function smooth(value) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

function speechPose(time, phrases) {
  const index = phrases.findIndex(({ startMs, endMs }) => time >= startMs && time < endMs + 180);
  if (index < 0) return [0, 0, 0];
  const { startMs, endMs } = phrases[index];
  const sinceStart = time - startMs;
  const onset = smooth(sinceStart / 210);
  const fade = 1 - smooth((time - endMs) / 180);
  const lift = onset * (1 - .70 * smooth((sinceStart - 230) / 700)) * fade;
  const direction = index % 3 === 1 ? -1 : 1;
  return [direction * 2.1 * lift, -1.8 * lift, direction * 2.8 * lift];
}

function phraseSpans(timeline) {
  if (timeline?.cueSource === 'native-duration-timed-fallback') return [];
  const spans = [];
  for (const region of timeline?.voicedRegions || []) {
    const last = spans.at(-1);
    if (last && region.startMs - last.endMs < 230) last.endMs = region.endMs;
    else spans.push({ startMs: region.startMs, endMs: region.endMs });
  }
  return spans;
}

function hasConfirmedResult(meta) {
  const receipt = meta?.toolOutcome;
  return Number(receipt?.confirmedWriteCount) > 0
    && !receipt.failureReason && !receipt.interrupted && !meta?.responseLimit?.hit;
}

// What sort of work a tool is, so she can be seen doing that and not just "something".
const WORK_KINDS = [
  ['web', /web|browse|browser|fetch|url|http/],
  ['command', /command|terminal|shell|bash|exec|process|script/],
  ['memory', /memor|recall|remember|journal|conversation/],
  ['code', /file|write|edit|patch|read|list|grep|search|code|dir|glob|note|doc/],
];
export function workKindFor(name) {
  const text = String(name || '').toLowerCase();
  return WORK_KINDS.find(([, pattern]) => pattern.test(text))?.[0] || 'tool';
}

export function createPennyPerformance({ shell, windowRef, canMove }) {
  let turn = null;
  let cue = '';
  let cueTimer = 0;
  let workPulse = 0;
  let attentionVariant = 0;
  let playback = null;
  let animation = 0;

  function publish() {
    shell.dataset.pennyReaction = cue || (turn?.tools.size || workPulse ? 'working' : turn ? 'thinking' : 'idle');
    shell.dataset.pennySpeaking = playback ? '1' : '0';
  }

  function clearCue() {
    windowRef.clearTimeout(cueTimer);
    cue = '';
  }

  function clearWorkPulse() {
    windowRef.clearTimeout(workPulse);
    workPulse = 0;
  }

  function accent(next, duration) {
    clearCue();
    cue = next;
    publish();
    cueTimer = windowRef.setTimeout(() => { cue = ''; publish(); }, duration);
  }

  function setPose(x, y, roll) {
    shell.style.setProperty('--penny-head-x', `${x.toFixed(2)}px`);
    shell.style.setProperty('--penny-head-y', `${y.toFixed(2)}px`);
    shell.style.setProperty('--penny-head-roll', `${roll.toFixed(2)}deg`);
  }

  function drawSpeech() {
    animation = 0;
    if (!playback) return;
    if (!canMove()) {
      setPose(0, 0, 0);
      animation = windowRef.requestAnimationFrame(drawSpeech);
      return;
    }
    const { audio, phrases } = playback;
    const time = Math.max(0, (Number(audio.currentTime) || 0) * 1000);
    // Keep the opening lift while decoding. Durational fallback data has no acoustic pauses.
    const pose = speechPose(time, phrases.length ? phrases : [{ startMs: 0, endMs: 1000 }]);
    setPose(...(audio.paused || audio.muted || audio.volume === 0 ? [0, 0, 0] : pose));
    animation = windowRef.requestAnimationFrame(drawSpeech);
  }

  function stopSpeech() {
    if (animation) windowRef.cancelAnimationFrame(animation);
    animation = 0;
    playback = null;
    setPose(0, 0, 0);
    publish();
  }

  publish();
  return {
    attention() {
      if (cue.startsWith('attention')) return;
      stopSpeech();
      accent(attentionVariant++ % 2 ? 'attention-tilt' : 'attention-nod', 1050);
    },
    start(id) {
      turn = { id, tools: new Set() };
      clearCue();
      clearWorkPulse();
      stopSpeech();
    },
    reset(id) {
      if (turn?.id !== id) return;
      turn.tools.clear();
      clearWorkPulse();
      publish();
    },
    tool(id, data) {
      if (turn?.id !== id || !data) return;
      const key = data.callId ? `call:${data.callId}` : `name:${data.name || ''}`;
      if (data.state === 'running') {
        turn.tools.add(key);
        shell.dataset.pennyWork = workKindFor(data.name);
        clearWorkPulse();
        // Back-to-back start/done events can otherwise disappear between paints.
        workPulse = windowRef.setTimeout(() => { workPulse = 0; publish(); }, 280);
      }
      if (data.state === 'done') turn.tools.delete(key);
      publish();
    },
    complete(id, meta) {
      if (turn?.id !== id) return;
      turn = null;
      if (hasConfirmedResult(meta)) {
        clearWorkPulse();
        accent('verified', 1350);
      }
      else publish();
    },
    fail(id) {
      if (turn?.id !== id) return;
      turn = null;
      clearWorkPulse();
      accent('blocked', 1050);
    },
    approved(write) {
      if (write?.applied === true) accent('verified', 1350);
    },
    cancel() {
      turn = null;
      clearCue();
      clearWorkPulse();
      stopSpeech();
    },
    voice(event, activePlayback) {
      const { type, audio, generationId, timeline } = event;
      const isCurrent = audio && activePlayback?.audio === audio && activePlayback.generationId === generationId;
      const isPlaying = isCurrent && !audio.paused && !audio.muted && !audio.ended && audio.volume !== 0;
      if (type === 'start' && isPlaying && playback?.audio !== audio) {
        stopSpeech();
        playback = { audio, generationId, phrases: [] };
        publish();
        drawSpeech();
      }
      if (playback?.audio !== audio || playback?.generationId !== generationId) return;
      if (type === 'native-timeline-ready' && isCurrent) playback.phrases = phraseSpans(timeline);
      if (END_OF_PLAYBACK.has(type)) stopSpeech();
    },
  };
}
