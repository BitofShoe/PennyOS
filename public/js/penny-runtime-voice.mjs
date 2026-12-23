import {
  buildNativeVisemeCueSequence,
  buildAudioAlignedNativeVisemeTimeline,
  buildDurationNativeVisemeTimeline,
  estimateNativeVisemeDurationMs,
  rebindNativeVisemeTimelineGeneration,
} from './penny-viseme-timeline.mjs';
import { closedParts, joinRecordings, settledText, speechParts } from './penny-speech-parts.mjs';

function text(value = '') {
  return String(value || '').trim();
}

function updateText(el, value = '') {
  if (el) el.textContent = value;
}

function setDisabled(el, disabled) {
  if (el) el.disabled = disabled === true;
}

function uniqueTexts(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => text(value))
    .filter(Boolean))];
}

function escapeAttr(value = '') {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');
}

function readConfigFromEls(els = {}) {
  return {
    baseUrl: text(els.voiceBaseUrl?.value),
    model: text(els.voiceModel?.value),
    voice: text(els.voiceName?.value),
    speed: readSpeedFromEls(els),
  };
}

function readGainFromEls(els = {}) {
  const gain = Number(els.voiceGain?.value || 1);
  if (!Number.isFinite(gain)) return 1;
  return Math.max(0.25, Math.min(4, gain));
}

function readSpeedFromEls(els = {}) {
  const speed = Number(els.voiceSpeed?.value || 1);
  if (!Number.isFinite(speed)) return 1;
  return Math.max(0.25, Math.min(4, speed));
}

function describeStatus(status = {}) {
  if (status.provider === 'pocket') return status.ready ? 'Built-in voice ready' : status.error;
  if (status.ready) return 'Speaches voice ready';
  if (status.reachable) return status.error || 'Speaches is reachable, but the configured voice model is not ready';
  return status.error || 'Speaches is not reachable';
}

function describeSetupNote(status = {}, { speaking = false, statusMessage = '' } = {}) {
  const cfg = status.config || {};
  const voice = text(cfg.voice) || 'the configured voice';
  if (status.provider === 'pocket') {
    if (speaking) return 'Penny is generating speech locally.';
    if (statusMessage) return statusMessage;
    return status.ready ? `Penny will read her replies aloud as ${voice.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')}.` : status.error;
  }
  const model = text(cfg.model) || 'the configured model';
  const baseUrl = text(cfg.baseUrl) || 'the configured Speaches URL';
  if (speaking) return 'Generating local voice audio through Speaches.';
  if (statusMessage) return statusMessage;
  if (status.ready) return `Speaches is connected. Penny will speak completed replies with ${voice} on ${model}.`;
  if (status.reachable) return `Speaches is reachable at ${baseUrl}, but ${model} is not ready. Check the model and voice, then refresh.`;
  return `No speech server is answering. Start Speaches on this PC, set its address, model and voice, then refresh.`;
}

const SILENT_PLAYBACK_PRIME_DATA_URL = 'data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA';
const PLAYBACK_START_TIMEOUT_MS = 6000;
const AUDIO_CONTEXT_RESUME_TIMEOUT_MS = 1500;

export function createRuntimeVoiceController({
  els = {},
  apiFetch = globalThis.fetch,
  AudioCtor = globalThis.Audio,
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
  URLApi = globalThis.URL,
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis) || ((callback) => globalThis.setTimeout?.(() => callback(Date.now()), 16)),
  cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis) || ((id) => globalThis.clearTimeout?.(id)),
  onPlaybackEvent = null,
  // Native audio-aligned visemes are a normal desktop capability. Callers
  // may still pass false for an explicit feature-gated/legacy path, but a
  // bare controller must not silently disable the entire mouth timeline.
  audioAlignedVisemesEnabled = true,
  documentRef = globalThis.document,
  logger = console,
} = {}) {
  let desiredEnabled = false;
  let enabled = false;
  let status = { ready: false, reachable: false, config: {} };
  let activeAudio = null;
  let activeUrl = '';
  let lastAudioUrl = '';
  let lastPlaybackRate = 1;
  let lastVoice = '';
  let speech = null; // the reply being read: its parts, and what has been recorded so far
  let pendingSpeech = null;
  let followed = null; // the reply being read while it is written
  let quieter = false;
  let speaking = false;
  let statusMessage = '';
  let activeMeter = null;
  let generationOrdinal = 0;
  let activeGeneration = 0;
  let generationActive = false;
  let nativePreparing = false;
  let playbackUnlocked = false;
  let activeNativeTimeline = null;
  let lastNativeTimeline = null;
  let lastNativeTimelineUrl = '';
  const playbackEvents = [];

  function publishPlayback(type, detail = {}, transient = {}) {
    const event = { type, atMs: Date.now(), ...detail };
    playbackEvents.push(event);
    if (playbackEvents.length > 80) playbackEvents.splice(0, playbackEvents.length - 80);
    try { onPlaybackEvent?.({ ...event, ...transient }); } catch {}
    return event;
  }

  function stopMeter(reason = 'stop', audio = activeAudio, generationId = activeGeneration) {
    const meter = activeMeter;
    if (!meter || meter.audio !== audio) {
      if (audio) publishPlayback(reason, { energy: 0, generationId }, { audio });
      return;
    }
    activeMeter = null;
    try { if (meter.frameId) cancelFrame(meter.frameId); } catch {}
    try { meter.source?.disconnect?.(); } catch {}
    try { meter.analyser?.disconnect?.(); } catch {}
    try { meter.context?.close?.(); } catch {}
    publishPlayback(reason, { energy: 0, analyser: true, generationId }, { audio });
  }

  async function startMeter(audio, generationId) {
    if (!audio || typeof AudioContextCtor !== 'function') {
      publishPlayback('unavailable', { energy: 0, generationId, reason: 'web-audio-unavailable' }, { audio });
      return false;
    }
    let context = null;
    let source = null;
    let analyser = null;
    try {
      context = new AudioContextCtor();
      // Do not create a MediaElementAudioSourceNode until the context is
      // actually running. Creating one reroutes the element through Web
      // Audio; a suspended WebView2 context can otherwise mute otherwise
      // healthy HTMLAudio playback.
      const resumeResult = context.resume?.();
      if (resumeResult && typeof resumeResult.then === 'function') {
        let timeoutId = 0;
        await Promise.race([
          resumeResult,
          new Promise((_, reject) => {
            timeoutId = globalThis.setTimeout?.(
              () => reject(new Error('web-audio-context-resume-timed-out')),
              AUDIO_CONTEXT_RESUME_TIMEOUT_MS,
            );
          }),
        ]).finally(() => {
          if (timeoutId) globalThis.clearTimeout?.(timeoutId);
        });
      }
      if (context.state && context.state !== 'running') throw new Error(`web-audio-context-${context.state}`);
      source = context.createMediaElementSource(audio);
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      analyser.connect(context.destination);
      const meter = { audio, context, source, analyser, frameId: 0, samples: new Uint8Array(analyser.fftSize) };
      activeMeter = meter;
      const sample = () => {
        if (activeMeter !== meter || activeAudio !== audio || activeGeneration !== generationId) return;
        analyser.getByteTimeDomainData(meter.samples);
        let sum = 0;
        for (const value of meter.samples) {
          const normalized = (value - 128) / 128;
          sum += normalized * normalized;
        }
        const energy = Math.sqrt(sum / meter.samples.length);
        publishPlayback('energy', { energy: Number(energy.toFixed(4)), audioTimeMs: Number((Math.max(0, Number(audio.currentTime) || 0) * 1000).toFixed(3)), analyser: true, generationId }, { audio });
        meter.frameId = requestFrame(sample);
      };
      publishPlayback('start', { energy: 0, generationId, analyser: true }, { audio });
      meter.frameId = requestFrame(sample);
      return true;
    } catch (error) {
      if (activeMeter?.audio === audio) activeMeter = null;
      try {
        source?.disconnect?.();
        analyser?.disconnect?.();
        if (context?.state === 'running') source?.connect?.(context.destination);
      } catch {}
      try { await context?.close?.(); } catch {}
      publishPlayback('unavailable', {
        energy: 0,
        generationId,
        reason: error?.message || 'web-audio-attach-failed',
      }, { audio });
      return false;
    }
  }

  function startGeneration() {
    generationOrdinal += 1;
    activeGeneration = generationOrdinal;
    generationActive = true;
    activeNativeTimeline = null;
    return activeGeneration;
  }

  function invalidateGeneration() {
    generationOrdinal += 1;
    activeGeneration = generationOrdinal;
    generationActive = false;
    activeNativeTimeline = null;
    nativePreparing = false;
  }

  async function waitForPlaybackStart(audio, timeoutMs = PLAYBACK_START_TIMEOUT_MS) {
    if (!audio || typeof audio.play !== 'function') throw new Error('Browser audio playback is not available.');
    const playResult = audio.play();
    if (!playResult || typeof playResult.then !== 'function') return;
    let timeoutId = 0;
    try {
      await Promise.race([
        playResult,
        new Promise((_, reject) => {
          timeoutId = globalThis.setTimeout?.(() => reject(new Error('Audio playback start timed out. Click Test voice once, then retry the reply.')), timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutId) globalThis.clearTimeout?.(timeoutId);
    }
  }

  async function playAudio(audio) {
    try {
      await waitForPlaybackStart(audio);
    } catch (firstError) {
      // A muted media element is permitted by browser autoplay policy. If the
      // user gesture did not reach this controller, start muted and unmute
      // immediately so a completed reply does not remain stuck forever.
      try {
        audio.muted = true;
        await waitForPlaybackStart(audio, Math.min(PLAYBACK_START_TIMEOUT_MS, 2500));
        audio.muted = false;
        playbackUnlocked = true;
        publishPlayback('playback-muted-fallback', { reason: firstError?.message || 'autoplay-blocked' }, { audio });
      } catch {
        audio.muted = false;
        throw firstError;
      }
    }
  }

  async function primePlayback() {
    if (playbackUnlocked) return true;
    if (typeof AudioCtor !== 'function') {
      publishPlayback('playback-prime-error', { reason: 'browser-audio-unavailable' });
      return false;
    }
    let primer = null;
    try {
      primer = new AudioCtor(SILENT_PLAYBACK_PRIME_DATA_URL);
      primer.muted = true;
      primer.volume = 0;
      primer.preload = 'auto';
      await waitForPlaybackStart(primer, 1500);
      playbackUnlocked = true;
      try { primer.pause?.(); primer.currentTime = 0; } catch {}
      publishPlayback('playback-primed', { reason: 'user-gesture' });
      return true;
    } catch (error) {
      playbackUnlocked = false;
      publishPlayback('playback-prime-error', { reason: error?.message || 'audio-prime-failed' });
      try { primer?.pause?.(); } catch {}
      return false;
    }
  }

  async function decodeNativeTimeline(blob, phrase, generationId) {
    if (!audioAlignedVisemesEnabled) return null;
    if (typeof AudioContextCtor !== 'function' || typeof blob?.arrayBuffer !== 'function') throw new Error('native-decode-unavailable');
    const context = new AudioContextCtor();
    try {
      const bytes = await blob.arrayBuffer();
      const buffer = await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (callback) => (value) => {
          if (settled) return;
          settled = true;
          callback(value);
        };
        const decodedResult = context.decodeAudioData(bytes, finish(resolve), finish(reject));
        if (decodedResult && typeof decodedResult.then === 'function') decodedResult.then(finish(resolve), finish(reject));
      });
      return buildAudioAlignedNativeVisemeTimeline(
        buildNativeVisemeCueSequence(phrase, { generationId }),
        buffer,
        { generationId },
      );
    } finally {
      try { await context.close?.(); } catch {}
    }
  }

  function durationForNativeFallback(audio, phrase, generationId) {
    const audioDurationMs = Number(audio?.duration) * 1000;
    if (Number.isFinite(audioDurationMs) && audioDurationMs > 0) {
      return {
        durationMs: audioDurationMs,
        durationEstimated: false,
      };
    }
    const sequence = buildNativeVisemeCueSequence(phrase, { generationId });
    return {
      durationMs: estimateNativeVisemeDurationMs(sequence),
      durationEstimated: true,
    };
  }

  function populateVoiceOptions(voices = []) {
    if (!els.voiceOptions) return;
    const options = uniqueTexts(voices);
    els.voiceOptions.innerHTML = options
      .map((voice) => `<option value="${escapeAttr(voice)}"></option>`)
      .join('');
  }

  function updateControls() {
    const ready = status.ready === true;
    setDisabled(els.voiceToggle, !ready);
    if (els.voiceToggle) els.voiceToggle.checked = ready && enabled;
    setDisabled(els.voiceTest, !ready || speaking);
    setDisabled(els.voiceStop, !activeAudio && !pendingSpeech);
    setDisabled(els.voiceReplay, !lastAudioUrl);
    updateText(els.voiceStatus, speaking ? 'Generating voice...' : (statusMessage || describeStatus(status)));
    updateText(els.voiceSetupNote, describeSetupNote(status, { speaking, statusMessage }));
    if (els.voiceStatus?.dataset) {
      els.voiceStatus.dataset.ready = ready ? 'true' : 'false';
      els.voiceStatus.dataset.reachable = status.reachable === true ? 'true' : 'false';
    }
    if (els.voiceSetupNote?.dataset) {
      els.voiceSetupNote.dataset.ready = ready ? 'true' : 'false';
      els.voiceSetupNote.dataset.reachable = status.reachable === true ? 'true' : 'false';
    }
  }

  function populateConfigFields(config = {}) {
    const pocket = config.provider === 'pocket';
    setDisabled(els.voiceBaseUrl, pocket);
    setDisabled(els.voiceModel, pocket);
    if (pocket) {
      if (els.voiceBaseUrl) els.voiceBaseUrl.value = '';
      if (els.voiceModel) els.voiceModel.value = text(config.model);
      if (els.voiceName) els.voiceName.value = text(config.voice);
    }
    if (els.voiceBaseUrl && !text(els.voiceBaseUrl.value)) els.voiceBaseUrl.value = text(config.baseUrl);
    if (els.voiceModel && !text(els.voiceModel.value)) els.voiceModel.value = text(config.model);
    if (els.voiceName && !text(els.voiceName.value)) els.voiceName.value = text(config.voice);
    if (els.voiceSpeed && config.speed !== undefined && config.speed !== null) els.voiceSpeed.value = text(config.speed);
  }

  function setStatus(nextStatus = {}) {
    status = {
      ok: nextStatus.ok !== false,
      provider: nextStatus.provider || 'speaches',
      reachable: nextStatus.reachable === true,
      ready: nextStatus.ready === true,
      config: nextStatus.config || status.config || {},
      availableModels: uniqueTexts(nextStatus.availableModels),
      availableVoices: uniqueTexts(nextStatus.availableVoices),
      engines: Array.isArray(nextStatus.engines) ? nextStatus.engines : [],
      voices: Array.isArray(nextStatus.voices) ? nextStatus.voices : [],
      error: text(nextStatus.error),
    };
    statusMessage = '';
    populateConfigFields(status.config);
    populateVoiceOptions(status.availableVoices);
    lastVoice = text(status.config?.voice) || lastVoice;
    enabled = desiredEnabled && status.ready === true;
    updateControls();
    return status;
  }

  function setEnabled(nextEnabled = false) {
    desiredEnabled = nextEnabled === true;
    enabled = desiredEnabled && status.ready === true;
    if (!enabled) stop();
    updateControls();
    return enabled;
  }

  function revokeUrl(url = '') {
    if (!url || typeof URLApi?.revokeObjectURL !== 'function') return;
    try {
      URLApi.revokeObjectURL(url);
    } catch {}
  }

  function stop({ revoke = false } = {}) {
    const stoppedGeneration = activeGeneration;
    const hadGeneration = generationActive || !!activeAudio || !!activeMeter || nativePreparing;
    pendingSpeech?.abort();
    pendingSpeech = null;
    if (speech) speech.over = true;
    if (followed) followed.off = true;
    quieter = false;
    if (activeAudio) {
      stopMeter('stop', activeAudio, stoppedGeneration);
      try {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {}
    }
    const stoppedUrl = activeUrl;
    activeAudio = null;
    activeUrl = '';
    speaking = false;
    if (hadGeneration) invalidateGeneration();
    if (!revoke) statusMessage = stoppedUrl ? 'Voice stopped' : statusMessage;
    if (revoke) {
      const urls = new Set([stoppedUrl, lastAudioUrl].filter(Boolean));
      lastAudioUrl = '';
      for (const url of urls) revokeUrl(url);
      if (lastNativeTimelineUrl && urls.has(lastNativeTimelineUrl)) {
        lastNativeTimeline = null;
        lastNativeTimelineUrl = '';
      }
    }
    updateControls();
  }

  function finishPlayback(audio, generationId) {
    const more = speech?.hungry === true;
    stopMeter('ended', audio, generationId);
    if (activeUrl !== lastAudioUrl) revokeUrl(activeUrl);
    if (!more) pendingSpeech = null;
    activeAudio = null;
    activeUrl = '';
    speaking = false;
    invalidateGeneration();
    updateControls();
  }

  function attachAudio(url, generationId) {
    if (typeof AudioCtor !== 'function') {
      throw new Error('Browser audio playback is not available.');
    }
    const audio = new AudioCtor(url);
    audio.volume = quieter ? 0.12 : 1;
    audio.addEventListener?.('ended', () => {
      if (activeAudio === audio && activeGeneration === generationId) {
        if (speech && !speech.over && speech.at + 1 < speech.parts.length) { void continueSpeech(speech); return; }
        // She has read everything that is written so far. The next sentence carries on.
        if (speech && !speech.over && speech.done === false) speech.hungry = true;
        finishPlayback(audio, generationId);
      }
    });
    audio.addEventListener?.('error', () => {
      if (activeAudio === audio && activeGeneration === generationId) {
        stopMeter('error', audio, generationId);
        if (speech) speech.over = true;
        pendingSpeech?.abort();
        pendingSpeech = null;
        activeAudio = null;
        activeUrl = '';
        speaking = false;
        statusMessage = 'Voice playback failed';
        invalidateGeneration();
        updateControls();
      }
    });
    activeAudio = audio;
    activeUrl = url;
    return audio;
  }

  async function prepareNativeTimeline({ blob = null, phrase = '', generationId, audio, url = '', cachedTimeline = null } = {}) {
    if (!audioAlignedVisemesEnabled) return false;
    nativePreparing = true;
    let fallbackReason = '';
    try {
      let timeline = cachedTimeline
        ? rebindNativeVisemeTimelineGeneration(cachedTimeline, generationId)
        : await decodeNativeTimeline(blob, phrase, generationId);
      if (!timeline) throw new Error('native-decode-or-timeline-failed');
      if (!generationActive || activeGeneration !== generationId || activeAudio !== audio) throw new Error('native-generation-invalidated');
      activeNativeTimeline = timeline;
      if (!cachedTimeline) {
        lastNativeTimeline = timeline;
        lastNativeTimelineUrl = url;
      }
      publishPlayback('native-timeline-ready', { generationId, timeline, alignment: 'audio-envelope' }, { audio });
      return true;
    } catch (error) {
      if (error?.message === 'native-generation-invalidated' || !generationActive || activeGeneration !== generationId || activeAudio !== audio) {
        if (generationActive && activeGeneration === generationId && activeAudio === audio) {
          publishPlayback('native-fallback', { generationId, reason: 'generation-invalidated' }, { audio });
        }
        return false;
      }
      try {
        const sequence = buildNativeVisemeCueSequence(phrase, { generationId });
        const { durationMs, durationEstimated } = durationForNativeFallback(audio, phrase, generationId);
        const timeline = buildDurationNativeVisemeTimeline(sequence, {
          generationId,
          durationMs,
          durationEstimated,
        });
        if (!timeline) throw new Error('native-duration-fallback-unavailable');
        if (!generationActive || activeGeneration !== generationId || activeAudio !== audio) throw new Error('native-generation-invalidated');
        fallbackReason = error?.message || 'native-decode-or-timeline-failed';
        activeNativeTimeline = timeline;
        if (!cachedTimeline) {
          lastNativeTimeline = timeline;
          lastNativeTimelineUrl = url;
        }
        publishPlayback('native-timeline-ready', { generationId, timeline, alignment: 'duration-timed-fallback', fallbackReason }, { audio });
        return true;
      } catch (fallbackError) {
        if (generationActive && activeGeneration === generationId && activeAudio === audio) {
          publishPlayback('native-fallback', {
            generationId,
            reason: fallbackError?.message === 'native-generation-invalidated' ? 'generation-invalidated' : 'native-duration-fallback-failed',
            sourceError: error?.message || 'native-decode-or-timeline-failed',
          }, { audio });
        }
        return false;
      }
    } finally {
      nativePreparing = false;
    }
  }

  async function refreshStatus() {
    try {
      const res = await apiFetch('/api/penny/voice/status');
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `Voice status failed: ${res.status}`);
      return setStatus(data);
    } catch (error) {
      setStatus({
        ok: false,
        reachable: false,
        ready: false,
        config: status.config || {},
        error: error?.message || 'Speaches is not reachable',
      });
      return status;
    }
  }

  async function saveConfig() {
    const payload = readConfigFromEls(els);
    const res = await apiFetch('/api/penny/voice/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || `Voice config failed: ${res.status}`);
    return setStatus(data.status || data);
  }

  function currentVoice() {
    return text(els.voiceName?.value) || text(status.config?.voice) || lastVoice;
  }

  async function record(phrase, signal) {
    const res = await apiFetch('/api/penny/voice/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        text: phrase,
        voice: currentVoice(),
        gain: readGainFromEls(els),
        speed: readSpeedFromEls(els),
      }),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const payload = await res.json();
        detail = payload?.error || '';
      } catch {}
      throw new Error(detail || `Voice request failed: ${res.status}`);
    }
    return res.blob();
  }

  // Records the part after the one that is playing, so there is no gap between them.
  function recordAhead(current) {
    const next = current.at + 1;
    if (next >= current.parts.length || current.ahead) return;
    current.ahead = record(current.parts[next], current.signal);
    current.ahead.catch(() => { /* reported when its turn comes */ });
  }

  async function continueSpeech(current) {
    const before = activeAudio;
    if (activeMeter?.audio === before) stopMeter('part-ended', before);
    try {
      const blob = await current.ahead;
      if (current.over || speech !== current) return;
      current.ahead = null;
      current.at += 1;
      current.blobs.push(blob);
      const url = URLApi.createObjectURL(blob);
      const spent = activeUrl;
      const generationId = startGeneration();
      const audio = attachAudio(url, generationId);
      if (spent && spent !== lastAudioUrl) revokeUrl(spent);
      audio.playbackRate = lastPlaybackRate;
      recordAhead(current);
      await playAudio(audio);
      if (current.over || speech !== current) return;
      publishPlayback('start', { generationId, energy: 0, analyser: false }, { audio });
      await Promise.allSettled([
        audioAlignedVisemesEnabled ? null : startMeter(audio, generationId),
        prepareNativeTimeline({ blob, phrase: current.parts[current.at], generationId, audio, url }),
      ]);
    } catch (error) {
      if (current.over || speech !== current) return;
      publishPlayback('request-error', { generationId: activeGeneration, reason: error?.message || 'Voice request failed' }, { audio: before });
      stop();
      statusMessage = error?.message || 'Voice failed';
      logger?.warn?.(`[penny voice] ${error?.message || error}`);
      updateControls();
    }
  }

  async function speak(value = '', { force = false, test = false } = {}) {
    if ((!enabled && !force) || status.ready !== true) return { ok: false, skipped: true };
    return begin({ parts: speechParts(value), done: true }, { test });
  }

  async function begin(current, { test = false, follow = null } = {}) {
    const { parts } = current;
    const phrase = parts[0];
    if (!phrase) return { ok: false, skipped: true };
    stop({ revoke: true });
    if (follow) { follow.off = false; followed = follow; }
    const generationId = startGeneration();
    const generation = new AbortController();
    pendingSpeech = generation;
    Object.assign(current, { at: 0, blobs: [], signal: generation.signal, ahead: null, over: false, started: false, hungry: false });
    speech = current;
    speaking = true;
    statusMessage = test ? 'Generating test voice...' : 'Generating voice...';
    updateControls();
    try {
      const blob = await record(phrase, generation.signal);
      if (!generationActive || activeGeneration !== generationId) {
        publishPlayback('speak-skipped', { generationId, reason: 'generation-invalidated' });
        return { ok: false, skipped: true };
      }
      if (typeof URLApi?.createObjectURL !== 'function') {
        throw new Error('Browser object URL support is not available.');
      }
      const url = URLApi.createObjectURL(blob);
      current.blobs.push(blob);
      lastAudioUrl = url;
      lastPlaybackRate = status.provider === 'pocket' ? readSpeedFromEls(els) : 1;
      const audio = attachAudio(url, generationId);
      audio.playbackRate = lastPlaybackRate;
      current.started = true;
      recordAhead(current);
      await playAudio(audio);
      publishPlayback('start', { generationId, energy: 0, analyser: false }, { audio });
      await Promise.allSettled([
        audioAlignedVisemesEnabled
          ? Promise.resolve(publishPlayback('meter-skipped', { generationId, reason: 'native-viseme-timeline' }, { audio }))
          : startMeter(audio, generationId),
        prepareNativeTimeline({ blob, phrase, generationId, audio, url }),
      ]);
      if (!generationActive || activeGeneration !== generationId) return { ok: false, skipped: true };
      speaking = false;
      statusMessage = test ? 'Playing test voice' : 'Playing voice';
      updateControls();
      return { ok: true };
    } catch (error) {
      if (generation.signal.aborted) return { ok: false, skipped: true };
      publishPlayback('request-error', {
        generationId,
        reason: error?.message || 'Voice request failed',
      });
      stop();
      speaking = false;
      statusMessage = error?.message || 'Voice failed';
      logger?.warn?.(`[penny voice] ${error?.message || error}`);
      updateControls();
      return { ok: false, error };
    } finally {
      if (pendingSpeech === generation && (current.over || (current.done && current.parts.length === 1))) {
        pendingSpeech = null;
        updateControls();
      }
    }
  }

  // Reads a reply while it is still being written. `id` is the turn: once she was stopped
  // or interrupted, the rest of that turn stays silent.
  function follow(id, value = '', { done = false } = {}) {
    if (!enabled || status.ready !== true) return;
    if (followed?.id !== id) followed = { id, off: false, before: [], current: null };
    const mine = followed;
    if (mine.off) return;
    let parts = null;
    if (value !== null) {
      const { parts: closed, rest } = closedParts(done ? value : settledText(value));
      const taken = mine.current ? mine.current.at + 1 + (mine.current.ahead ? 1 : 0) - mine.before.length : 0;
      parts = [...mine.before, ...(mine.current?.parts.slice(mine.before.length, mine.before.length + Math.max(0, taken)) || []), ...closed.slice(Math.max(0, taken))];
      if (done && rest) {
        const free = closed.length > Math.max(0, taken);
        if (free && rest.length < 24) parts[parts.length - 1] += ` ${rest}`;
        else parts.push(rest);
      }
    }
    if (!mine.current) {
      if (!parts?.length) return;
      mine.current = { parts, done };
      void begin(mine.current, { follow: mine });
      return;
    }
    const { current } = mine;
    if (current.over) return;
    if (parts) current.parts = parts;
    current.done = done;
    if (!current.started) return;
    recordAhead(current);
    if (!current.hungry) return;
    if (current.at + 1 < current.parts.length) { current.hungry = false; void continueSpeech(current); } else if (done) { current.hungry = false; pendingSpeech = null; updateControls(); }
  }

  // The draft was withdrawn for another step. What she already said stays said.
  function followAgain(id) {
    if (followed?.id !== id || !followed.current) return;
    const { current } = followed;
    if (!current.started && !current.over) { current.parts = current.parts.slice(0, 1); followed.before = [...current.parts]; return; }
    current.parts = current.parts.slice(0, current.at + 1 + (current.ahead ? 1 : 0));
    followed.before = [...current.parts];
  }

  // Someone may be talking: she lowers her voice until that is certain.
  function lower(on) {
    quieter = on === true;
    if (activeAudio) activeAudio.volume = quieter ? 0.12 : 1;
  }

  function testSpeak(value = 'Testing the selected Penny voice.') {
    return speak(value, { force: true, test: true });
  }

  async function replay() {
    if (!lastAudioUrl) return { ok: false, skipped: true };
    stop();
    const spoken = speech;
    speech = null;
    const generationId = startGeneration();
    let phrase = '';
    let blob = null;
    try {
      if (spoken?.blobs.length > 1) {
        blob = await joinRecordings(spoken.blobs);
        if (!generationActive || activeGeneration !== generationId) return { ok: false, skipped: true };
        phrase = spoken.parts.slice(0, spoken.blobs.length).join(' ');
        revokeUrl(lastAudioUrl);
        lastAudioUrl = URLApi.createObjectURL(blob);
      }
      const replayUrl = lastAudioUrl;
      const audio = attachAudio(replayUrl, generationId);
      audio.playbackRate = lastPlaybackRate;
      await playAudio(audio);
      publishPlayback('start', { generationId, energy: 0, analyser: false }, { audio });
      await Promise.allSettled([
        audioAlignedVisemesEnabled
          ? Promise.resolve(publishPlayback('meter-skipped', { generationId, reason: 'native-viseme-timeline' }, { audio }))
          : startMeter(audio, generationId),
        prepareNativeTimeline({ blob, phrase, generationId, audio, url: replayUrl, cachedTimeline: lastNativeTimelineUrl === replayUrl ? lastNativeTimeline : null }),
      ]);
      statusMessage = 'Replaying voice';
      updateControls();
      return { ok: true };
    } catch (error) {
      stop();
      statusMessage = error?.message || 'Voice replay failed';
      updateControls();
      return { ok: false, error };
    }
  }

  const onVisibilityChange = () => {
    // She keeps talking when her window is covered or in the tray: that is when it helps most.
    if (documentRef?.visibilityState !== 'hidden') publishPlayback('visibility-resumed', { generationId: activeGeneration });
  };
  documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);

  updateControls();

  return {
    refreshStatus,
    saveConfig,
    setStatus,
    setEnabled,
    speak,
    follow,
    followAgain,
    isFollowing: () => Boolean(followed?.current && !followed.off),
    lower,
    testSpeak,
    stop,
    replay,
    destroy() {
      stop({ revoke: true });
      documentRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
    },
    debugTriggerActiveAudioError() {
      try {
        const hadAudio = Boolean(activeAudio);
        activeAudio?.dispatchEvent?.(new Event('error'));
        return hadAudio;
      } catch { return false; }
    },
    getStatus: () => ({ ...status }),
    getPlaybackDiagnostics: () => ({
      active: !!activeAudio,
      speaking,
      generationActive,
      meterActive: !!activeMeter,
      playbackUnlocked,
      generationId: activeGeneration,
      nativeEnabled: audioAlignedVisemesEnabled,
      nativePreparing,
      nativeActive: !!activeNativeTimeline,
      timeline: activeNativeTimeline ? {
        generationId: activeNativeTimeline.generationId,
        durationMs: activeNativeTimeline.durationMs,
        cueCount: activeNativeTimeline.cues?.length || 0,
        voicedRegionCount: activeNativeTimeline.voicedRegions?.length || 0,
        clock: activeNativeTimeline.clock,
        cueSource: activeNativeTimeline.cueSource,
        durationEstimated: activeNativeTimeline.diagnostics?.durationEstimated === true,
        envelopeEstimated: activeNativeTimeline.diagnostics?.envelopeEstimated === true,
      } : null,
      phrasePersisted: false,
      events: [...playbackEvents],
    }),
    getLayeredMotionPlaybackBridge() {
      if (!generationActive && !activeAudio) return null;
      const generationId = activeGeneration;
      const start = {
        type: 'start',
        generationId,
        energy: 0,
        analyser: false,
        audio: activeAudio || undefined,
      };
      if (!activeAudio) return { start, timelineReady: null };
      if (activeNativeTimeline) {
        return {
          start: { ...start, audio: activeAudio },
          timelineReady: {
            type: 'native-timeline-ready',
            generationId,
            timeline: activeNativeTimeline,
            audio: activeAudio,
            alignment: activeNativeTimeline.cueSource === 'native-duration-timed-fallback'
              ? 'duration-timed-fallback'
              : 'audio-envelope',
          },
        };
      }
      return { start: { ...start, audio: activeAudio }, timelineReady: null };
    },
    isEnabled: () => enabled,
    primePlayback,
  };
}
