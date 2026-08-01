import {
  buildNativeVisemeCueSequence,
  buildAudioAlignedNativeVisemeTimeline,
  rebindNativeVisemeTimelineGeneration,
} from './penny-viseme-timeline.mjs';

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
  if (status.ready) return 'Speaches voice ready';
  if (status.reachable) return status.error || 'Speaches is reachable, but the configured voice model is not ready';
  return status.error || 'Speaches is not reachable';
}

function describeSetupNote(status = {}, { speaking = false, statusMessage = '' } = {}) {
  const cfg = status.config || {};
  const voice = text(cfg.voice) || 'the configured voice';
  const model = text(cfg.model) || 'the configured model';
  const baseUrl = text(cfg.baseUrl) || 'the configured Speaches URL';
  if (speaking) return 'Generating local voice audio through Speaches.';
  if (statusMessage) return statusMessage;
  if (status.ready) return `Speaches is connected. Penny will speak completed replies with ${voice} on ${model}.`;
  if (status.reachable) return `Speaches is reachable at ${baseUrl}, but ${model} is not ready. Check the model and voice, then refresh.`;
  return `Speaches is not bundled with PennyOS. Start it locally, set this URL/model/voice, then refresh.`;
}

export function createRuntimeVoiceController({
  els = {},
  apiFetch = globalThis.fetch,
  AudioCtor = globalThis.Audio,
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
  URLApi = globalThis.URL,
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis) || ((callback) => globalThis.setTimeout?.(() => callback(Date.now()), 16)),
  cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis) || ((id) => globalThis.clearTimeout?.(id)),
  onPlaybackEvent = null,
  audioAlignedVisemesEnabled = false,
  documentRef = globalThis.document,
  logger = console,
} = {}) {
  let desiredEnabled = false;
  let enabled = false;
  let status = { ready: false, reachable: false, config: {} };
  let activeAudio = null;
  let activeUrl = '';
  let lastAudioUrl = '';
  let lastVoice = '';
  let speaking = false;
  let statusMessage = '';
  let activeMeter = null;
  let generationOrdinal = 0;
  let activeGeneration = 0;
  let generationActive = false;
  let nativePreparing = false;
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
      source = context.createMediaElementSource(audio);
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      analyser.connect(context.destination);
      const meter = { audio, context, source, analyser, frameId: 0, samples: new Uint8Array(analyser.fftSize) };
      activeMeter = meter;
      await context.resume?.();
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
    } catch {
      if (activeMeter?.audio === audio) activeMeter = null;
      try {
        source?.disconnect?.();
        analyser?.disconnect?.();
        source?.connect?.(context?.destination);
      } catch {}
      publishPlayback('unavailable', { energy: 0, generationId, reason: 'web-audio-attach-failed' }, { audio });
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
    setDisabled(els.voiceStop, !activeAudio);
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

  function attachAudio(url, generationId) {
    if (typeof AudioCtor !== 'function') {
      throw new Error('Browser audio playback is not available.');
    }
    const audio = new AudioCtor(url);
    audio.volume = 1;
    audio.addEventListener?.('ended', () => {
      if (activeAudio === audio && activeGeneration === generationId) {
        stopMeter('ended', audio, generationId);
        activeAudio = null;
        activeUrl = '';
        speaking = false;
        invalidateGeneration();
        updateControls();
      }
    });
    audio.addEventListener?.('error', () => {
      if (activeAudio === audio && activeGeneration === generationId) {
        stopMeter('error', audio, generationId);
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
    try {
      const timeline = cachedTimeline
        ? rebindNativeVisemeTimelineGeneration(cachedTimeline, generationId)
        : await decodeNativeTimeline(blob, phrase, generationId);
      if (!timeline || !generationActive || activeGeneration !== generationId || activeAudio !== audio) throw new Error('native-generation-invalidated');
      activeNativeTimeline = timeline;
      if (!cachedTimeline) {
        lastNativeTimeline = timeline;
        lastNativeTimelineUrl = url;
      }
      publishPlayback('native-timeline-ready', { generationId, timeline }, { audio });
      return true;
    } catch (error) {
      if (generationActive && activeGeneration === generationId && activeAudio === audio) {
        publishPlayback('native-fallback', { generationId, reason: error?.message === 'native-generation-invalidated' ? 'generation-invalidated' : 'native-decode-or-timeline-failed' }, { audio });
      }
      return false;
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

  async function speak(value = '', { force = false, test = false } = {}) {
    const phrase = text(value);
    if (!phrase || (!enabled && !force) || status.ready !== true) return { ok: false, skipped: true };
    stop({ revoke: true });
    const generationId = startGeneration();
    speaking = true;
    statusMessage = test ? 'Generating test voice...' : 'Generating voice...';
    updateControls();
    try {
      const res = await apiFetch('/api/penny/voice/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      const blob = await res.blob();
      if (!generationActive || activeGeneration !== generationId) return { ok: false, skipped: true };
      if (typeof URLApi?.createObjectURL !== 'function') {
        throw new Error('Browser object URL support is not available.');
      }
      const url = URLApi.createObjectURL(blob);
      lastAudioUrl = url;
      const audio = attachAudio(url, generationId);
      await audio.play();
      publishPlayback('start', { generationId, energy: 0, analyser: false }, { audio });
      await Promise.allSettled([
        startMeter(audio, generationId),
        prepareNativeTimeline({ blob, phrase, generationId, audio, url }),
      ]);
      speaking = false;
      statusMessage = test ? 'Playing test voice' : 'Playing voice';
      updateControls();
      return { ok: true };
    } catch (error) {
      stop();
      speaking = false;
      statusMessage = error?.message || 'Voice failed';
      logger?.warn?.(`[penny voice] ${error?.message || error}`);
      updateControls();
      return { ok: false, error };
    }
  }

  function testSpeak(value = 'Testing the selected Penny voice.') {
    return speak(value, { force: true, test: true });
  }

  async function replay() {
    if (!lastAudioUrl) return { ok: false, skipped: true };
    stop();
    const generationId = startGeneration();
    try {
      const replayUrl = lastAudioUrl;
      const audio = attachAudio(replayUrl, generationId);
      await audio.play();
      publishPlayback('start', { generationId, energy: 0, analyser: false }, { audio });
      await Promise.allSettled([
        startMeter(audio, generationId),
        prepareNativeTimeline({ generationId, audio, url: replayUrl, cachedTimeline: lastNativeTimelineUrl === replayUrl ? lastNativeTimeline : null }),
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
    if (documentRef?.visibilityState === 'hidden' && activeAudio) stop();
    else if (documentRef?.visibilityState !== 'hidden') publishPlayback('visibility-resumed', { generationId: activeGeneration });
  };
  documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);

  updateControls();

  return {
    refreshStatus,
    saveConfig,
    setStatus,
    setEnabled,
    speak,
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
      meterActive: !!activeMeter,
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
      } : null,
      phrasePersisted: false,
      events: [...playbackEvents],
    }),
    isEnabled: () => enabled,
  };
}
