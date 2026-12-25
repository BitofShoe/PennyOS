// The model manager: which models are on this PC, which one is running, and how
// its memory is split between the graphics card and the rest of the computer.
const GIB = 1024;
const CONTEXT_STEPS = [4096, 8192, 16384, 32768, 49152, 65536, 98304, 131072, 196608, 262144, 524288, 1048576];

const gb = (mib) => (mib >= GIB ? `${(mib / GIB).toFixed(1)} GB` : `${Math.round(mib)} MB`);
const tokens = (count) => (count >= 1048576 ? `${Math.round(count / 1048576)}M` : `${Math.round(count / 1024)}K`);

export function contextStops(limit = 0) {
  const max = Number(limit) || 131072;
  const stops = CONTEXT_STEPS.filter((step) => step <= max);
  if (!stops.includes(max)) stops.push(max);
  return stops;
}

// A rough picture of where the weights land. The engine makes the real decision
// when it loads, so this is always presented as an estimate.
export function estimateSplit(model, settings, gpu) {
  const total = Math.round((Number(model.bytes) || 0) / 1048576);
  if (!gpu) return { total, gpu: 0, ram: total };
  let onGpu;
  if (settings.gpuLayers === 'auto') {
    onGpu = Math.min(total, Math.max(0, gpu.freeMiB - settings.reserveMiB));
  } else {
    const share = model.layers ? Math.min(1, Number(settings.gpuLayers) / model.layers) : 1;
    const experts = model.experts && model.layers ? Math.min(1, settings.cpuMoeLayers / model.layers) * 0.85 : 0;
    onGpu = Math.round(total * share * (1 - experts));
  }
  return { total, gpu: onGpu, ram: total - onGpu };
}

function node(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element && key !== 'list') element[key] = value;
    else element.setAttribute(key, value);
  }
  element.append(...children.filter((child) => child != null && child !== false));
  return element;
}

export function createEnginePanel({ apiFetch, onModelChanged = () => {} }) {
  const el = (id) => document.getElementById(id);
  const list = el('engineList');
  if (!list) return null;
  let status = null;
  const openedAt = Date.now();
  let timer = 0;
  let openModel = '';
  let visible = false;
  const drafts = new Map();

  async function call(path, body) {
    const response = await apiFetch(`/api/penny/engine${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || 'The engine did not answer.');
    return data;
  }

  function note(text = '', tone = 'muted') {
    el('engineNote').textContent = text;
    el('engineNote').dataset.tone = tone;
  }

  const draftFor = (model) => {
    if (!drafts.has(model.id)) drafts.set(model.id, { ...model.settings });
    return drafts.get(model.id);
  };

  // Memory the graphics card would have if Penny's own model were not on it.
  function gpuRoom() {
    if (!status?.gpu) return null;
    const free = Math.max(0, status.gpu.totalMiB - status.gpu.usedMiB);
    const running = status.models.find((model) => model.id === status.running.modelId);
    const own = ['ready', 'loading'].includes(status.running.state) && running
      ? Math.min(status.gpu.usedMiB, Math.round(running.bytes / 1048576)) : 0;
    return { ...status.gpu, freeMiB: Math.min(status.gpu.totalMiB, free + own) };
  }

  function splitBar(model, settings) {
    const split = estimateSplit(model, settings, gpuRoom());
    const share = split.total ? Math.round((split.gpu / split.total) * 100) : 0;
    const bar = node('div', { class: 'split-bar', role: 'img',
      'aria-label': `About ${share}% on the graphics card and ${100 - share}% in system memory` },
    node('span', { class: 'split-gpu' }), node('span', { class: 'split-ram' }));
    bar.firstChild.style.width = `${share}%`;
    const legend = node('div', { class: 'split-legend' },
      node('span', { class: 'is-gpu', text: `Graphics card about ${gb(split.gpu)}` }),
      node('span', { class: 'is-ram', text: split.ram > 64 ? `System memory about ${gb(split.ram)}` : 'Fits on the graphics card' }));
    return node('div', { class: 'split' }, bar, legend);
  }

  function range({ label, hint, min, max, step = 1, value, format, onInput }) {
    const output = node('output', { text: format(value) });
    const input = node('input', { class: 'input-lite', type: 'range', min, max, step, 'aria-label': label });
    input.value = String(value);
    input.addEventListener('input', () => { output.textContent = format(Number(input.value)); onInput(Number(input.value)); });
    return node('label', { class: 'field' }, node('span', { class: 'field-head' }, node('b', { text: label }), output), input,
      hint && node('small', { class: 'field-hint', text: hint }));
  }

  function choice({ label, hint, value, options, onChange }) {
    const select = node('select', { class: 'input-lite' }, ...options.map(([id, text]) => node('option', { value: id, text })));
    select.value = String(value);
    select.addEventListener('change', () => onChange(select.value));
    return node('label', { class: 'field' }, node('span', { class: 'field-head' }, node('b', { text: label })), select,
      hint && node('small', { class: 'field-hint', text: hint }));
  }

  function settingsForm(model) {
    const draft = draftFor(model);
    const holder = node('div', { class: 'engine-form' });
    const split = node('div');
    const redrawSplit = () => split.replaceChildren(splitBar(model, draft));
    const rebuild = () => holder.replaceChildren(...build());
    const set = (key, value, { again = false } = {}) => { draft[key] = value; if (again) rebuild(); else redrawSplit(); };

    function build() {
      const stops = contextStops(model.contextLength);
      const contextIndex = Math.max(0, stops.findIndex((stop) => stop >= draft.contextSize));
      const auto = draft.gpuLayers === 'auto';
      const drafting = [['auto', 'Automatic'], ['off', 'Off']];
      if (model.draftLayers) drafting.push(['built-in', 'Built into this model']);
      if (model.companions.length) drafting.push(['companion', 'With a small helper model']);
      drafting.push(['repeat', 'From repeated text']);
      redrawSplit();
      return [
        split,
        range({ label: 'Context', hint: 'How much of the chat and files she can keep in mind at once. More uses more memory.',
          min: 0, max: stops.length - 1, value: contextIndex, format: (index) => `${tokens(stops[index])} tokens`, onInput: (index) => set('contextSize', stops[index]) }),
        choice({ label: 'Memory split', value: auto ? 'auto' : 'manual',
          options: [['auto', 'Automatic: fill the graphics card, put the rest in system memory'], ['manual', 'Choose it myself']],
          onChange: (value) => set('gpuLayers', value === 'auto' ? 'auto' : (model.layers || 0), { again: true }) }),
        auto
          ? range({ label: 'Leave free on the graphics card', hint: 'Room for Windows, Penny’s 3D room and other apps. Too little makes everything slow.',
            min: 0, max: 8192, step: 128, value: draft.reserveMiB, format: gb, onInput: (value) => set('reserveMiB', value) })
          : range({ label: 'Layers on the graphics card', hint: 'The remaining layers run from system memory, which is slower but lets bigger models fit.',
            min: 0, max: model.layers || 99, value: Number(draft.gpuLayers) || 0, format: (value) => `${value} of ${model.layers || '?'}`, onInput: (value) => set('gpuLayers', value) }),
        !auto && model.experts > 0 && range({ label: 'Expert layers kept in system memory', hint: 'This model only uses a few experts at a time, so moving them costs less speed than moving whole layers.',
          min: 0, max: model.layers || 99, value: draft.cpuMoeLayers, format: (value) => `${value} of ${model.layers || '?'}`, onInput: (value) => set('cpuMoeLayers', value) }),
        node('details', { class: 'settings-details' }, node('summary', { text: 'Speed and more' }), node('div', { class: 'settings-details-body' },
          choice({ label: 'Drafting ahead', value: draft.speculation, options: drafting, onChange: (value) => set('speculation', value, { again: true }),
            hint: model.draftLayers || model.companions.length
              ? 'Guesses a few words ahead and checks them together. Only words she would have written anyway are kept. Automatic uses the drafter made for this model.'
              : 'This model has no built-in drafter, and no matching helper model is in your folders.' }),
          draft.speculation === 'companion' && choice({ label: 'Helper model', value: draft.draftModel, onChange: (value) => set('draftModel', value),
            options: [['', 'Best match'], ...model.companions.map((item) => [item.id, `${item.label} (${gb(item.bytes / 1048576)})`])] }),
          ['built-in', 'companion'].includes(draft.speculation) && range({ label: 'Words to draft', min: 1, max: 8, value: draft.draftTokens, format: String, onInput: (value) => set('draftTokens', value) }),
          choice({ label: 'How freely she picks her words', value: draft.sampling, onChange: (value) => set('sampling', value, { again: true }),
            options: [['auto', `What its maker recommends (temperature ${model.recommended.temperature}, top K ${model.recommended.top_k}, top P ${model.recommended.top_p})`], ['own', 'Choose it myself']],
            hint: 'Some makers recommend other numbers while a model is thinking; those are used by themselves.' }),
          draft.sampling === 'own' && range({ label: 'Temperature', hint: 'Low is steady and predictable, high is lively and surprising.', min: 0, max: 2, step: 0.05, value: draft.temperature, format: (value) => value.toFixed(2), onInput: (value) => set('temperature', value) }),
          draft.sampling === 'own' && range({ label: 'Top K', hint: 'How many words she may choose from each time. 0 means all of them.', min: 0, max: 200, value: draft.topK, format: String, onInput: (value) => set('topK', value) }),
          draft.sampling === 'own' && range({ label: 'Top P', hint: 'Leaves out unlikely words. Lower is stricter.', min: 0.05, max: 1, step: 0.05, value: draft.topP, format: (value) => value.toFixed(2), onInput: (value) => set('topP', value) }),
          choice({ label: 'Context memory quality', value: draft.cacheType, onChange: (value) => set('cacheType', value),
            options: [['f16', 'Full (most memory)'], ['q8_0', 'High (recommended)'], ['q4_0', 'Compact (least memory)']] }),
          model.hasVision && node('label', { class: 'check-row compact' }, (() => {
            const box = node('input', { type: 'checkbox' }); box.checked = draft.vision === true;
            box.addEventListener('change', () => set('vision', box.checked)); return box;
          })(), node('span', { text: 'Let her see images (uses 1 to 2 GB more; a model too big for your graphics card reads them on the processor, about 15 seconds each)' })),
          node('label', { class: 'field' }, node('span', { class: 'field-head' }, node('b', { text: 'Extra llama.cpp options' })),
            node('input', { class: 'input-lite', type: 'text', value: draft.extraArgs || '', spellcheck: false, placeholder: '--threads 8', oninput: (event) => { draft.extraArgs = event.target.value; } })))),
        node('div', { class: 'settings-action-row' },
          node('button', { class: 'secondary-btn primary', type: 'button', text: status.running.modelId === model.id && status.running.state === 'ready' ? 'Restart with these' : 'Start with these', onclick: () => start(model) }),
          node('button', { class: 'secondary-btn', type: 'button', text: 'Save for later', onclick: () => save(model) })),
      ].filter(Boolean);
    }
    rebuild();
    return holder;
  }

  function modelRow(model) {
    const running = status.running.modelId === model.id && status.running.state !== 'stopped';
    const mib = model.bytes / 1048576;
    const room = gpuRoom();
    const place = !room ? '' : mib + 1500 < room.freeMiB ? 'Fits on the graphics card' : 'Shares with system memory';
    const facts = [gb(mib), place, model.supportsTools ? '' : 'Chat only', model.hasVision ? 'Can see images' : '', model.draftLayers ? 'Drafts ahead' : ''].filter(Boolean);
    const open = openModel === model.id;
    const action = !model.openable
      ? node('span', { class: 'engine-blocked', text: model.complete ? 'Needs a newer engine' : 'Still downloading' })
      : running && status.running.state === 'ready'
        ? node('button', { class: 'secondary-btn', type: 'button', text: 'Stop', onclick: stop })
        : node('button', { class: 'secondary-btn primary', type: 'button', text: running && status.running.state === 'loading' ? 'Loading…' : 'Start', disabled: running && status.running.state === 'loading', onclick: () => start(model) });
    return node('article', { class: `engine-model${running ? ' is-running' : ''}` },
      node('div', { class: 'engine-model-head' },
        node('div', { class: 'engine-model-copy' }, node('strong', { text: model.label, title: model.location }), node('small', { text: facts.join('  /  ') })),
        model.openable && node('button', { class: 'secondary-btn quiet', type: 'button', 'aria-expanded': String(open), text: open ? 'Close' : 'Adjust', onclick: () => { openModel = open ? '' : model.id; render(); } }),
        action),
      open && settingsForm(model));
  }

  function renderNow() {
    const { running, connection, gpu, otherServers } = status;
    const parts = [];
    if (running.state === 'loading') parts.push(node('strong', { text: `Loading ${running.modelLabel}…` }), node('small', { text: 'Big models can take half a minute.' }), node('div', { class: 'loading-strip' }));
    else if (running.state === 'ready') parts.push(node('strong', { text: `${running.modelLabel} is running` }), node('small', { text: `${tokens(running.contextPerTurn || running.settings.contextSize)} tokens of context, loaded in ${running.loadSeconds} seconds` }));
    else if (running.state === 'failed') parts.push(node('strong', { text: 'That model did not start' }), node('small', { text: running.error }));
    else if (connection.source === 'server') parts.push(node('strong', { text: `Using ${connection.modelId || 'another server'}` }), node('small', { text: 'Served by another app on this PC.' }));
    else parts.push(node('strong', { text: 'No model is running here' }), node('small', { text: 'Press Start on one below. Penny also wakes the last one when you message her.' }));
    if (gpu) {
      const used = Math.round((gpu.usedMiB / gpu.totalMiB) * 100);
      const meter = node('div', { class: 'split-bar', role: 'img', 'aria-label': `${gpu.name}: ${used}% of memory used` }, node('span', { class: 'split-gpu' }));
      meter.firstChild.style.width = `${used}%`;
      parts.push(node('div', { class: 'split' }, meter, node('div', { class: 'split-legend' }, node('span', { text: gpu.name }), node('span', { text: `${gb(gpu.usedMiB)} of ${gb(gpu.totalMiB)} in use` }))));
    }
    for (const server of otherServers) {
      const current = connection.source === 'server' && connection.baseUrl === server.baseUrl;
      parts.push(node('div', { class: 'engine-server' }, node('span', { text: `${server.label} is running ${server.models[0]}` }),
        node('button', { class: 'secondary-btn tiny', type: 'button', text: current ? 'Stop using it' : 'Use it', onclick: () => run(() => call('/use-server', current ? {} : { baseUrl: server.baseUrl, model: server.models[0] }), 'Switched.') })));
    }
    el('engineNow').dataset.state = running.state;
    el('engineNow').replaceChildren(...parts);
  }

  function render() {
    if (!status) return;
    renderNow();
    const chat = status.models.filter((model) => model.kind === 'chat');
    list.replaceChildren(...chat.map(modelRow));
    if (!chat.length) list.append(node('p', { class: 'setup-hint', text: 'No models found yet. Download one in LM Studio, or add the folder where you keep GGUF files below.' }));
    el('engineAutoStart').checked = status.autoStart;
    el('engineMemoryModel').checked = status.memoryModel;
    el('engineRest').value = [...el('engineRest').options].some((option) => option.value === String(status.restAfterMinutes)) ? String(status.restAfterMinutes) : '0';
    el('engineFolders').replaceChildren(...status.modelFolders.map((folder) => node('li', { text: folder })));
    const engines = el('enginePath');
    if (document.activeElement !== engines) {
      engines.replaceChildren(...status.engines.map((item) => node('option', { value: item.path, text: item.label })));
      engines.value = status.enginePath;
      if (!status.engines.length) engines.append(node('option', { value: '', text: 'No llama.cpp engine found' }));
    }
  }

  // Rebuilding the list under the user's cursor would throw away what they are
  // dragging, so background refreshes only repaint when nothing is being edited.
  const editing = () => list.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);

  async function refresh({ quiet = false } = {}) {
    try {
      const before = JSON.stringify([status?.running?.state, status?.running?.modelId, status?.connection]);
      const next = await call('/status');
      const changed = JSON.stringify([next.running.state, next.running.modelId, next.connection]) !== before;
      const known = new Set((status?.models || []).map((model) => model.id));
      const fresh = status ? next.models.filter((model) => model.kind === 'chat' && !known.has(model.id)) : [];
      status = next;
      if (fresh.length) note(`Found a new model: ${fresh[0].label}.`, 'good');
      if (editing()) renderNow(); else render();
      if (changed) onModelChanged(status);
    } catch (error) {
      if (!quiet) note(error.message, 'warn');
    }
    schedule();
  }

  function schedule() {
    window.clearTimeout(timer);
    const loading = status?.running?.state === 'loading';
    // Right after the app opens, her last model is about to start on its own.
    const waking = Date.now() - openedAt < 45_000 && status?.autoStart !== false && status?.running?.state !== 'ready';
    if (visible || loading || waking) timer = window.setTimeout(() => refresh({ quiet: true }), loading ? 1000 : waking ? 1500 : 6000);
  }

  async function run(work, done = '') {
    note('');
    try { await work(); note(done, 'good'); } catch (error) { note(error.message, 'warn'); }
    await refresh({ quiet: true });
  }

  const start = (model) => { openModel = ''; return run(() => call('/start', { modelId: model.id, settings: draftFor(model) })); };
  const save = (model) => run(() => call('/settings', { modelId: model.id, settings: draftFor(model) }), 'Saved. It applies the next time this model starts.');
  const stop = () => run(() => call('/stop', {}), 'Stopped. Its memory is free again.');

  el('engineAutoStart').addEventListener('change', (event) => run(() => call('/options', { autoStart: event.target.checked }), 'Saved.'));
  el('engineMemoryModel').addEventListener('change', (event) => run(() => call('/options', { memoryModel: event.target.checked }), 'Saved.'));
  el('engineRest').addEventListener('change', (event) => run(() => call('/options', { restAfterMinutes: Number(event.target.value) }), 'Saved.'));
  el('engineAddFolderBtn').addEventListener('click', () => run(async () => { await call('/options', { addFolder: el('engineAddFolder').value }); el('engineAddFolder').value = ''; }, 'Folder added.'));
  el('enginePath').addEventListener('change', (event) => run(() => call('/options', { enginePath: event.target.value }), 'Penny will use that engine next time a model starts.'));
  el('engineLog').closest('details').addEventListener('toggle', async (event) => {
    if (event.target.open) el('engineLog').textContent = (await call('/log').catch(() => ({ lines: [] }))).lines.join('\n') || 'Nothing logged yet.';
  });

  void refresh({ quiet: true });
  return {
    refresh,
    setVisible(next) { visible = next; if (visible) void refresh({ quiet: true }); else schedule(); },
    // Penny can wake the last model by herself, so sending is fine even when nothing is loaded.
    canServe: () => Boolean(status && (status.connection.source !== 'configured' || ['ready', 'loading'].includes(status.running.state)
      || (status.lastModelId && status.models.some((model) => model.id === status.lastModelId && model.openable)))),
    summary: () => status && { state: status.running.state, label: status.running.modelLabel, connection: status.connection, thinks: status.running.state === 'ready' ? status.running.thinks : null,
      thinkingUses: status.running.state === 'ready' && status.connection.source === 'engine' ? status.running.thinkingUses : null },
  };
}
