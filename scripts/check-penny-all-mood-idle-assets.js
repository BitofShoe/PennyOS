const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const COMPOSITION_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-motion-m5.1-v1');
const IDLE_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-idle-m5.2-v1');
const MOODS = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
function assert(value, message) { if (!value) throw new Error(message); }
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function png(file) { const data = fs.readFileSync(file); assert(data.subarray(1, 4).toString('ascii') === 'PNG', `${file} is not PNG`); return [data.readUInt32BE(16), data.readUInt32BE(20), data[25]]; }
function safe(value) { return typeof value === 'string' && !value.includes('\\') && !/[?#]/.test(value) && !value.split('/').some((part) => !part || part === '.' || part === '..'); }
function checkAllMoodIdlePack({ idleRoot = IDLE_ROOT, compositionRoot = COMPOSITION_ROOT } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(idleRoot, 'manifest.json'), 'utf8'));
  assert(manifest.id === 'penny-registered-layered-all-mood-idle-m5.2-v1' && manifest.schemaVersion === 1, 'Unexpected all-mood idle manifest');
  assert(manifest.defaultEnabled === true && manifest.desktopVessel === 'D' && manifest.scope?.tier === 'M5.2' && manifest.scope?.autonomousIdleOnly === true && manifest.scope?.staticRestFallback === true && manifest.scope?.normalDesktopDefaultOn === true, 'All-mood idle must remain default-on, desktop-only, and autonomous-idle-only');
  assert(manifest.compositionPack?.id === 'penny-registered-layered-all-mood-composition-m5.1-v1' && manifest.compositionPack?.assetRoot === '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/', 'M5.1 composition fallback receipt differs');
  assert(manifest.sources?.gateA11?.sha256 === '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217' && manifest.sources?.eightMoodV14?.sha256 === 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7', 'All-mood idle source receipt differs');
  const controls = new Set();
  for (const entry of manifest.controls || []) { assert(entry && !controls.has(entry.id) && safe(entry.src), `Unsafe idle control: ${entry?.id || 'unknown'}`); const file = path.join(compositionRoot, entry.src); assert(fs.existsSync(file), `Missing idle control: ${entry.id}`); assert(fs.statSync(file).size === entry.bytes && sha(file) === entry.sha256 && JSON.stringify(png(file)) === '[1024,1024,6]', `Idle control receipt differs: ${entry.id}`); controls.add(entry.id); }
  assert(controls.size === 6, 'All-mood idle control count differs');
  for (const mood of MOODS) { const policy = manifest.moodPolicy?.[mood]; assert(policy?.physical === true && typeof policy.blink === 'boolean' && ['wander', 'rest-locked'].includes(policy.gaze) && ['none', 'sparkle', 'wink-rest-locked'].includes(policy.accent), `Unsafe idle policy: ${mood}`); }
  assert(Object.keys(manifest.moodPolicy || {}).length === MOODS.length, 'All-mood idle policy count differs');
  assert(manifest.moodPolicy.flirty.accent === 'wink-rest-locked' && manifest.moodPolicy.excited.accent === 'sparkle' && manifest.moodPolicy.surprised.accent === 'sparkle', 'Required explicit accent policy differs');
  assert(manifest.scope.explicitlyExcluded.includes('mouth') && manifest.scope.explicitlyExcluded.includes('voice'), 'Idle scope must exclude mouth and voice');
  return { ok: true, moods: MOODS, controlCount: controls.size };
}
if (require.main === module) { try { const result = checkAllMoodIdlePack(); console.log(`Penny all-mood idle asset check passed (${result.moods.length} moods, ${result.controlCount} control receipts).`); } catch (error) { console.error(`Penny all-mood idle asset check failed: ${error.message}`); process.exitCode = 1; } }
module.exports = { checkAllMoodIdlePack, IDLE_ROOT, COMPOSITION_ROOT };
