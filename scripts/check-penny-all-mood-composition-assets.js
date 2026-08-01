const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PACK_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-motion-m5.1-v1');
const MOODS = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
const REST = ['back-hair', 'torso', 'head-face', 'neck-headphones-choker', 'front-hair', 'overlay-{mood}'];
function assert(value, message) { if (!value) throw new Error(message); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function pngSize(file) { const bytes = fs.readFileSync(file); assert(bytes.subarray(1, 4).toString('ascii') === 'PNG', `${file} is not PNG`); return [bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[25]]; }
function safeRelative(value) { return typeof value === 'string' && !value.includes('\\') && !/[?#]/.test(value) && !value.split('/').some((part) => !part || part === '.' || part === '..'); }
function checkAllMoodCompositionPack({ packRoot = DEFAULT_PACK_ROOT } = {}) {
  const manifest = readJson(path.join(packRoot, 'manifest.json'));
  assert(manifest.id === 'penny-registered-layered-all-mood-composition-m5.1-v1', 'Unexpected all-mood composition pack id');
  assert(manifest.defaultEnabled === true && manifest.desktopVessel === 'D' && manifest.scope?.staticRestOnly === true && manifest.scope?.normalDesktopDefaultOn === true, 'All-mood composition must remain default-on, Vessel-D-only, and rest-static');
  assert(manifest.canvas?.width === 1024 && manifest.canvas?.height === 1024 && JSON.stringify(manifest.canvas?.origin) === '[0,0]' && manifest.canvas?.color === 'RGBA', 'Composition registration differs');
  assert(manifest.sources?.gateA11?.sha256 === '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217', 'Gate A.1.1 source receipt differs');
  assert(manifest.sources?.eightMoodV14?.sha256 === 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7', 'v1.4 source receipt differs');
  const assets = new Map();
  for (const asset of manifest.assets || []) {
    assert(asset && !assets.has(asset.id) && safeRelative(asset.src), `Unsafe or duplicate composition asset: ${asset?.id || 'unknown'}`);
    const target = path.join(packRoot, asset.src);
    assert(fs.existsSync(target), `Missing composition asset: ${asset.id}`);
    assert(fs.statSync(target).size === asset.bytes, `${asset.id} byte count differs`);
    assert(sha(target) === asset.sha256, `${asset.id} sha256 differs`);
    assert(JSON.stringify(pngSize(target)) === '[1024,1024,6]', `${asset.id} PNG registration differs`);
    assets.set(asset.id, asset);
  }
  assert(assets.size === 13, 'Composition asset count differs');
  for (const mood of MOODS) {
    const entry = manifest.moods?.[mood]; const expected = REST.map((id) => id.replace('{mood}', mood));
    assert(entry && JSON.stringify(entry.restLayerOrder) === JSON.stringify(expected), `${mood} rest layer order differs`);
    assert(entry.fallback === `/sprites/packs/penny-2d25d-v1.4/composites/${mood}.png`, `${mood} fallback differs`);
    assert(entry.controlsBackToFront?.includes(entry.restMouth), `${mood} rest mouth is not registered`);
    for (const id of entry.controlsBackToFront || []) { const relative = manifest.registeredControls?.[id]; assert(safeRelative(relative) && fs.existsSync(path.join(packRoot, relative)), `${mood} has missing/unregistered control: ${id}`); assert(JSON.stringify(pngSize(path.join(packRoot, relative))) === '[1024,1024,6]', `${mood}/${id} registration differs`); }
  }
  assert(Object.keys(manifest.moods || {}).length === MOODS.length && Object.keys(manifest.moods).every((mood) => MOODS.includes(mood)), 'Unexpected composition mood');
  return { ok: true, assetCount: assets.size, controlCount: Object.keys(manifest.registeredControls || {}).length, moods: MOODS };
}
if (require.main === module) { try { const result = checkAllMoodCompositionPack(); console.log(`Penny all-mood composition asset check passed (${result.assetCount} rest assets, ${result.controlCount} registered controls).`); } catch (error) { console.error(`Penny all-mood composition asset check failed: ${error.message}`); process.exitCode = 1; } }
module.exports = { checkAllMoodCompositionPack, DEFAULT_PACK_ROOT };
