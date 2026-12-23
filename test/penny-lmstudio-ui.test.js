const test = require('node:test');
const assert = require('node:assert/strict');

const helpersPromise = import('../public/js/penny-lmstudio-ui.js');

function buildEls() {
  return {
    backendReachability: { textContent: '' },
    backendModel: { textContent: '' },
    backendToolModel: { textContent: '' },
    modelSetupPanel: { hidden: false, dataset: {}, className: '' },
    modelSetupStatus: { textContent: '' },
    modelSetupHint: { textContent: '' },
    modelSetupEmbedding: { textContent: '' },
    embedModelSelect: { innerHTML: '', value: '' },
    modelSetupFallback: { checked: false },
  };
}

test('updateBackendStatusUi renders warm cached readiness from primary status payload', async () => {
  const { updateBackendStatusUi } = await helpersPromise;
  const els = buildEls();
  const state = {};

  updateBackendStatusUi({
    els,
    state,
    status: {
      localLlmTransport: 'chat',
      readiness: {
        chatModelReady: true,
        toolModelReady: true,
        embeddingReady: true,
        fallbackActive: false,
        warmState: 'warm',
        cacheAgeMs: 12000,
        cacheHit: true,
      },
      lmStudio: {
        reachable: true,
        resolvedChatModel: 'unsloth/gemma-4-31b-it@q6_k',
        resolvedToolModel: 'google/gemma-4-e4b',
      },
    },
  });

  assert.match(els.backendReachability.textContent, /ready \/ chat \/ warm \/ 12s old/i);
  assert.equal(els.backendModel.textContent, 'unsloth/gemma-4-31b-it@q6_k');
  assert.equal(els.backendToolModel.textContent, 'google/gemma-4-e4b');
  assert.equal(state.backendStatus.lmStudio.reachable, true);
});

test('updateBackendStatusUi keeps offline cold states explicit', async () => {
  const { updateBackendStatusUi } = await helpersPromise;
  const els = buildEls();

  updateBackendStatusUi({
    els,
    status: {
      readiness: {
        warmState: 'cold',
      },
      lmStudio: {
        reachable: false,
        error: 'not detected',
        toolPreferredModel: 'google/gemma-4-e4b',
      },
    },
  });

  assert.equal(els.backendReachability.textContent, 'offline / cold');
  assert.equal(els.backendModel.textContent, 'not detected');
  assert.equal(els.backendToolModel.textContent, 'google/gemma-4-e4b');
});

test('summarizeShellModelConnection tells first-run users when no model is connected', async () => {
  const { summarizeShellModelConnection } = await helpersPromise;

  const summary = summarizeShellModelConnection({
    lmStudio: {
      reachable: true,
      resolvedChatModel: '',
      hint: 'LM Studio is reachable, but no usable chat model is currently loaded.',
    },
  });

  assert.equal(summary.ready, false);
  assert.equal(summary.statusText, 'no model');
  assert.match(summary.noticeText, /Open Settings > Models and press Start/i);
  assert.match(summary.failurePrefix, /No model is running yet/i);
});

test('summarizeShellModelConnection treats resolved local models as ready', async () => {
  const { summarizeShellModelConnection } = await helpersPromise;

  const summary = summarizeShellModelConnection({
    lmStudio: {
      reachable: true,
      resolvedChatModel: 'unsloth/gemma-4-31b-it',
    },
  });

  assert.equal(summary.ready, true);
  assert.equal(summary.statusText, 'live');
  assert.equal(summary.noticeText, '');
});

test('formatLastLane explains model fallback without raw jargon', async () => {
  const { formatLastLane } = await helpersPromise;

  assert.equal(formatLastLane({ localLane: 'tool', laneFallback: true }), 'tools path using best loaded model');
  assert.equal(formatLastLane({ localLane: 'chat', laneFallback: false }), 'conversation path');
});

test('findBestModelMatch treats UD quant suffixes as model-family aliases', async () => {
  const { findBestModelMatch } = await helpersPromise;

  const match = findBestModelMatch(
    ['unsloth/qwen3.6-35b-a3b@ud-q4_k_xl'],
    'qwen3.6-35b-a3b',
  );

  assert.equal(match, 'unsloth/qwen3.6-35b-a3b@ud-q4_k_xl');
});

test('model setup dropdown prefers the resolved loaded chat model over stale runtime preference', async () => {
  const { buildFirstRunModelSetupViewModel } = await helpersPromise;

  const viewModel = buildFirstRunModelSetupViewModel({
    lmStudio: {
      reachable: true,
      availableModels: ['google/gemma-4-31b-qat', 'google/gemma-4-e4b'],
      installedModels: ['unsloth/gemma-4-31b-it', 'google/gemma-4-31b-qat'],
      resolvedChatModel: 'google/gemma-4-31b-qat',
      resolvedToolModel: 'google/gemma-4-31b-qat',
      runtimePreferredChatModel: 'unsloth/gemma-4-31b-it',
      chatPreferredModel: 'unsloth/gemma-4-31b-it',
      toolPreferredModel: 'google/gemma-4-31b-qat',
    },
    semanticMemory: {
      ready: true,
      mode: 'semantic',
      configuredModel: 'text-embedding-nomic-embed-text-v1.5',
    },
  });

  assert.equal(viewModel.selectedChatModel, 'google/gemma-4-31b-qat');
  assert.equal(viewModel.selectedToolModel, 'google/gemma-4-31b-qat');
});

test('model setup exposes a selectable embedding lane and prefers a loaded embedding model over a missing default', async () => {
  const { buildFirstRunModelSetupViewModel } = await helpersPromise;

  const viewModel = buildFirstRunModelSetupViewModel({
    lmStudio: {
      reachable: true,
      availableModels: ['unsloth/gemma-4-31b-it'],
      nativeAvailableModels: ['unsloth/gemma-4-31b-it', 'text-embedding-embeddinggemma-300m@f32'],
      loadedModels: ['text-embedding-embeddinggemma-300m@f32'],
      installedModels: ['text-embedding-nomic-embed-text-v1.5', 'text-embedding-embeddinggemma-300m@f32'],
      resolvedChatModel: 'unsloth/gemma-4-31b-it',
      resolvedToolModel: 'unsloth/gemma-4-31b-it',
      embedPreferredModel: 'text-embedding-nomic-embed-text-v1.5',
    },
    semanticMemory: {
      ready: false,
      mode: 'keyword',
      configuredModel: 'text-embedding-nomic-embed-text-v1.5',
    },
  });

  assert.deepEqual(viewModel.embeddingModels, [
    'text-embedding-embeddinggemma-300m@f32',
    'text-embedding-nomic-embed-text-v1.5',
  ]);
  assert.equal(viewModel.selectedEmbedModel, 'text-embedding-embeddinggemma-300m@f32');
  assert.match(viewModel.embeddingText, /basic keyword search/i);
});

test('buildFirstRunModelSetupViewModel turns missing loaded models into a clear setup checklist', async () => {
  const { buildFirstRunModelSetupViewModel } = await helpersPromise;

  const viewModel = buildFirstRunModelSetupViewModel({
    lmStudio: {
      reachable: true,
      installedModels: ['unsloth/gemma-4-31b-it', 'google/gemma-4-e4b', 'text-embedding-nomic-embed-text-v1.5'],
      availableModels: [],
      resolvedChatModel: '',
      resolvedToolModel: '',
      chatPreferredModel: 'google/gemma-4-31b',
      toolPreferredModel: 'google/gemma-4-e4b',
      hint: 'LM Studio is reachable, but no usable chat model is currently loaded.',
      modelFallbackDisabled: false,
    },
    semanticMemory: {
      ready: false,
      mode: 'keyword',
      configuredModel: 'text-embedding-nomic-embed-text-v1.5',
    },
    readiness: {
      fallbackActive: true,
      warmState: 'degraded',
    },
  });

  assert.equal(viewModel.visible, true);
  assert.equal(viewModel.severity, 'needs-setup');
  assert.match(viewModel.statusText, /LM Studio is reachable/i);
  assert.match(viewModel.hintText, /load one in LM Studio/i);
  assert.match(viewModel.embeddingText, /optional/i);
  assert.equal(viewModel.fallbackEnabled, true);
  assert.deepEqual(viewModel.chatModels, ['unsloth/gemma-4-31b-it', 'google/gemma-4-e4b', 'google/gemma-4-31b']);
  assert.deepEqual(viewModel.toolModels, ['unsloth/gemma-4-31b-it', 'google/gemma-4-e4b']);
});

test('buildFirstRunModelSetupViewModel uses the configured local runtime label', async () => {
  const { buildFirstRunModelSetupViewModel } = await helpersPromise;

  const viewModel = buildFirstRunModelSetupViewModel({
    localLlmBackend: 'llama_cpp',
    localRuntimeLabel: 'llama.cpp',
    localEndpointBase: 'http://127.0.0.1:18080/v1',
    lmStudio: {
      localLlmBackend: 'llama_cpp',
      localRuntimeLabel: 'llama.cpp',
      localEndpointBase: 'http://127.0.0.1:18080/v1',
      reachable: true,
      availableModels: [],
      installedModels: ['qwen2.5-coder-7b-instruct'],
      resolvedChatModel: '',
      resolvedToolModel: '',
      chatPreferredModel: 'qwen2.5-coder-7b-instruct',
      toolPreferredModel: 'qwen2.5-coder-7b-instruct',
      hint: 'llama.cpp is reachable, but no usable chat model is currently loaded.',
    },
    semanticMemory: { ready: false, mode: 'keyword' },
    readiness: { fallbackActive: true, warmState: 'degraded' },
  });

  assert.equal(viewModel.localRuntimeLabel, 'llama.cpp');
  assert.match(viewModel.statusText, /llama\.cpp is reachable/i);
  assert.match(viewModel.hintText, /load one in llama\.cpp/i);
  assert.doesNotMatch(viewModel.statusText, /LM Studio/i);
  assert.doesNotMatch(viewModel.hintText, /LM Studio/i);
});

test('updateModelSetupUi renders fallback and embedding status without hiding successful setup', async () => {
  const { updateModelSetupUi } = await helpersPromise;
  const els = buildEls();

  const viewModel = updateModelSetupUi({
    els,
    status: {
      lmStudio: {
        reachable: true,
        resolvedChatModel: 'unsloth/gemma-4-31b-it',
        resolvedToolModel: 'google/gemma-4-e4b',
        modelFallbackDisabled: true,
      },
      semanticMemory: {
        ready: true,
        mode: 'semantic',
        configuredModel: 'text-embedding-nomic-embed-text-v1.5',
      },
      readiness: {
        warmState: 'warm',
        fallbackActive: false,
      },
    },
  });

  assert.equal(viewModel.visible, false);
  assert.equal(els.modelSetupPanel.dataset.severity, 'ready');
  assert.match(els.modelSetupStatus.textContent, /ready/i);
  assert.match(els.modelSetupEmbedding.textContent, /memory search is ready/i);
  assert.match(els.embedModelSelect.innerHTML, /text-embedding-nomic-embed-text-v1\.5/);
  assert.equal(els.embedModelSelect.value, 'text-embedding-nomic-embed-text-v1.5');
  assert.equal(els.modelSetupFallback.checked, false);
});
