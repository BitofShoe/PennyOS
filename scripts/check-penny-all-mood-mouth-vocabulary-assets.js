const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const PACK_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-mouth-vocabulary-m5.3-v1');
const CONTROL_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-all-mood-motion-m5.1-v1');
const MOODS = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
const POSES = ['closed', 'narrow', 'open', 'round'];
function assert(value, message) { if (!value) throw new Error(message); }
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function png(file) { const data = fs.readFileSync(file); assert(data.subarray(1, 4).toString('ascii') === 'PNG', `${file} is not PNG`); return [data.readUInt32BE(16), data.readUInt32BE(20), data[25]]; }
function safe(value) { return typeof value === 'string' && !value.includes('\\') && !/[?#]/.test(value) && !value.split('/').some((part) => !part || part === '.' || part === '..'); }
function checkAllMoodMouthVocabularyPack({ packRoot = PACK_ROOT, controlRoot = CONTROL_ROOT } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(packRoot, 'manifest.json'), 'utf8'));
  assert(manifest.id === 'penny-registered-layered-all-mood-mouth-vocabulary-m5.3-v1' && manifest.schemaVersion === 1, 'Unexpected all-mood mouth vocabulary manifest');
  assert(manifest.defaultEnabled === true && manifest.desktopVessel === 'D' && manifest.scope?.tier === 'M5.3' && manifest.scope?.normalDesktopDefaultOn === true && manifest.scope?.staticRestFallback === true && manifest.scope?.exactRestRestoration === true, 'Mouth vocabulary must remain default-on, desktop-only, and rest-safe');
  assert(manifest.compositionPack?.id === 'penny-registered-layered-all-mood-composition-m5.1-v1' && manifest.compositionPack?.assetRoot === '/sprites/packs/penny-2d25d-all-mood-motion-m5.1-v1/' && manifest.idlePack?.id === 'penny-registered-layered-all-mood-idle-m5.2-v1', 'Mouth vocabulary dependency receipt differs');
  assert(manifest.sources?.expressionSheet3dPreproductionV11?.file === 'PENNY_EIGHT_MOOD_EXPRESSION_SHEET.png' && manifest.sources.expressionSheet3dPreproductionV11.sha256 === 'b7aa79c032eb911b1074c4faa2766d2aae2405eebc2c6d20a271e115282f7fb9', 'Mouth vocabulary fang reference receipt differs');
  const poses = new Map();
  for (const entry of manifest.poses || []) { assert(entry && POSES.includes(entry.id) && !poses.has(entry.id) && safe(entry.src), `Unsafe mouth vocabulary pose: ${entry?.id || 'unknown'}`); const target = path.join(controlRoot, entry.src); assert(fs.existsSync(target) && fs.statSync(target).size === entry.bytes && sha(target) === entry.sha256 && JSON.stringify(png(target)) === '[1024,1024,6]', `Mouth vocabulary receipt differs: ${entry.id}`); poses.set(entry.id, entry); }
  assert(poses.size === POSES.length, 'Mouth vocabulary pose count differs');
  assert(poses.get('open')?.sourceControl === 'mouth_open_fangs', 'Open mouth must preserve Penny canonical upper fangs');
  for (const mood of MOODS) { const policy = manifest.moodPolicy?.[mood]; assert(policy && typeof policy.restSource === 'string' && JSON.stringify(policy.poses) === JSON.stringify(POSES), `Unsafe mouth vocabulary policy: ${mood}`); }
  assert(Object.keys(manifest.moodPolicy || {}).length === MOODS.length && manifest.scope.explicitlyExcluded.includes('voice-ownership') && manifest.scope.explicitlyExcluded.includes('lip-sync-claim'), 'Mouth vocabulary scope differs');
  return { ok: true, moods: MOODS, poses: POSES };
}
if (require.main === module) { try { const result = checkAllMoodMouthVocabularyPack(); console.log(`Penny all-mood mouth vocabulary asset check passed (${result.moods.length} moods, ${result.poses.length} poses).`); } catch (error) { console.error(`Penny all-mood mouth vocabulary asset check failed: ${error.message}`); process.exitCode = 1; } }
module.exports = { checkAllMoodMouthVocabularyPack, PACK_ROOT, CONTROL_ROOT };
