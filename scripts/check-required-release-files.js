const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const REQUIRED = [
  '.env.example',
  'README.md',
  'INSTALL.md',
  'SECURITY.md',
  'PRIVACY.md',
  'LICENSE',
  'Install-Penny.ps1',
  'Install-Penny.cmd',
  'start-penny.ps1',
  'stop-penny.ps1',
  'server.js',
  'public/index.html',
  'public/sprites/packs/penny-2d25d-v1.4/manifest.json',
  'public/sprites/packs/penny-2d25d-v1.4/integrity.json',
  'public/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/manifest.json',
  'public/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/manifest.json',
  'public/sprites/packs/penny-2d25d-all-mood-idle-m5.2-v1/manifest.json',
  'public/sprites/packs/penny-2d25d-all-mood-mouth-vocabulary-m5.3-v1/manifest.json',
  'public/sprites/packs/penny-2d25d-all-mood-audio-aligned-visemes-m5.5-v1/manifest.json',
  'public/sprites/packs/penny-2d25d-personality-motion-m5.6-v1/manifest.json',
  'docs/penny-public/README.md',
  'docs/penny-public/penny-mental-model.md',
  'docs/penny-public/pennyos-user-guide.md',
  'docs/sidecars/penny-sidecar-productized-workflows.md',
  'penny-voice/runtime/penny-operational-blend.md',
  'data/penny-memory.seed.json',
  'data/penny-memory-books.seed.json',
  'lib/penny-runtime-contract-receipt.js',
  'lib/penny-client-protocol.js',
  'lib/penny-client-sse.js',
  'lib/penny-turn-cancellation.js',
  'lib/penny-turn-registry.js',
  'lib/penny-session-store.js',
  'lib/penny-session-routes.js',
  'lib/penny-client-credentials.js',
  'lib/penny-client-routes.js',
  'lib/penny-runtime-host.js',
  'lib/penny-runtime-manifest.js',
  'lib/penny-runtime-routes.js',
  'public/js/penny-shared-session-client.mjs',
  'schemas/penny.client.v1/index.json',
  'fixtures/penny-client-v1/capabilities.json',
  'fixtures/penny-client-v1/compatibility-goldens.json',
  'fixtures/penny-client-v1/current-route-inventory.json',
  'docs/penny-client-protocol-v1.md',
  'docs/penny-runtime-host-v1.md',
  'scripts/penny-runtime-host.js',
  'scripts/qa-penny-runtime-coexistence.ps1',
  'scripts/qa-penny-client-protocol-v1.js',
  'test/penny-client-protocol-v1.test.js',
  'test/penny-client-protocol-blackbox.test.js',
  'test/penny-session-store.test.js',
  'test/penny-session-routes.test.js',
  'test/penny-session-http.test.js',
  'test/penny-turn-registry.test.js',
  'test/penny-client-credentials.test.js',
  'test/penny-runtime-host.test.js',
  'src-tauri/windows/hooks.nsh',
  'test/penny-shared-session-client.test.js',
  'scripts/check-penny-runtime-contract-receipts.js',
  'test/penny-runtime-contract-receipt.test.js',
  'test/penny-runtime-contract-receipts-check.test.js',
  'lib/penny-p0-eval-pack.js',
  'scripts/eval-penny-p0-fixture-pack.js',
  'scripts/check-penny-expression-assets.js',
  'test/penny-expression-assets.test.js',
  'scripts/check-penny-avatar-motion-assets.js',
  'scripts/check-penny-all-mood-composition-assets.js',
  'scripts/check-penny-all-mood-idle-assets.js',
  'scripts/check-penny-all-mood-mouth-vocabulary-assets.js',
  'scripts/qa-penny-all-mood-idle.js',
  'scripts/qa-penny-all-mood-composition.js',
  'scripts/qa-penny-all-mood-mouth-vocabulary.js',
  'scripts/qa-penny-audio-aligned-visemes.js',
  'scripts/qa-penny-personality-motion.js',
  'scripts/qa-penny-avatar-motion.js',
  'public/js/penny-all-mood-composition.mjs',
  'public/js/penny-all-mood-idle.mjs',
  'public/js/penny-all-mood-mouth-vocabulary.mjs',
  'public/js/penny-audio-aligned-viseme.mjs',
  'public/js/penny-animation-policy.mjs',
  'public/js/penny-personality-motion.mjs',
  'test/penny-avatar-motion.test.js',
  'test/penny-all-mood-mouth-vocabulary.test.js',
  'test/penny-audio-aligned-viseme.test.js',
  'test/penny-animation-policy.test.js',
  'test/penny-personality-motion.test.js',
  'test/penny-p0-eval-pack.test.js',
];

function main() {
  const missing = REQUIRED.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  if (missing.length) {
    console.error('Required release files are missing:');
    for (const rel of missing) console.error(`- ${rel}`);
    process.exit(1);
  }
  console.log(`Required release file check passed (${REQUIRED.length} files).`);
}

if (require.main === module) main();

module.exports = { REQUIRED };
