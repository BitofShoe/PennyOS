const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const cli = fs.readFileSync(path.join(ROOT, 'src-cli', 'src', 'main.rs'), 'utf8');
const desktop = [
  fs.readFileSync(path.join(ROOT, 'public', 'js', 'penny-app.js'), 'utf8'),
  fs.readFileSync(path.join(ROOT, 'public', 'js', 'penny-runtime-voice.mjs'), 'utf8'),
].join('\n');
const doc = fs.readFileSync(path.join(ROOT, 'docs', 'penny-cli-feature-parity.md'), 'utf8');

test('desktop and native CLI consume the same readiness, inspector, settings, and approval routes', () => {
  const sharedRoutes = [
    '/api/penny/status',
    '/api/penny/memory/inspector',
    '/api/penny/web-settings',
    '/api/penny/provider/status',
    '/api/penny/lmstudio/status',
    '/api/penny/voice/status',
    '/api/penny/voice/config',
    '/api/penny/voice/speech',
    '/api/penny/workspace-writes',
  ];
  for (const route of sharedRoutes) {
    assert.match(desktop, new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `desktop missing ${route}`);
    assert.match(cli, new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `CLI missing ${route}`);
  }
});

test('parity contract labels terminal adaptations and privacy omissions instead of claiming visual identity', () => {
  for (const label of [
    'Visual-only adaptation',
    'Push-to-talk / microphone input',
    'Intentionally omitted',
    'no-art fallback',
    'Normal-size human recognition remains a release acceptance gate',
  ]) assert.match(doc, new RegExp(label));
  assert.match(doc, /approval_required/);
  assert.match(doc, /exit code 4/);
  assert.match(doc, /immediately revoked/);
});

test('parity contract covers every Phase 5 command family and all eight terminal moods', () => {
  for (const command of ['memory', 'web', 'writes', 'provider', 'model', 'voice']) {
    assert.match(doc, new RegExp(`penny ${command}`));
  }
  for (const mood of ['calm', 'thinking', 'annoyed', 'happy', 'excited', 'surprised', 'flirty', 'smug']) {
    assert.match(doc, new RegExp(`\\b${mood}\\b`));
  }
});
