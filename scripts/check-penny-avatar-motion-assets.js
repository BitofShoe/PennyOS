const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PACK_URL_ROOT = '/sprites/packs/penny-2d25d-motion-gate-a1.1-v1/';
const DEFAULT_PACK_ROOT = path.join(ROOT, 'public', 'sprites', 'packs', 'penny-2d25d-motion-gate-a1.1-v1');

const EXPECTED_ASSETS = Object.freeze([
  ['back-hair', 'physical-layer', 'layers/01_back_hair_mass.png', 177182, 'b259c23e74b45193c401e6279a7fbbf3d1f88cccdbd05b69993452e4d6ec05e4'],
  ['torso', 'physical-layer', 'layers/02_torso_jacket_base.png', 225122, 'e70709d99386967dc87fd8d4eb8abfa04942ebccdd214f49fc9fc42fbf396929'],
  ['head-face', 'physical-layer', 'layers/03_head_face_base.png', 106084, 'a27b4dae614693d860ddbabf4bedb3f77566547bc6f3dd9eabfdfd2db69ec202'],
  ['neck-headphones-choker', 'physical-layer', 'layers/04_neck_headphones_choker.png', 102039, 'e00641a517db727af17f6a5515bed6847d4e723aacbca959d588b1bff3fb8c11'],
  ['front-hair', 'physical-layer', 'layers/05_front_hair_tufts_clip.png', 388875, '74d16dcd384c8250ee178aef147b9277c205f1cf69f4b7cccc75a2ace98b60c2'],
  ['calm-overlay', 'v1.4-mood-overlay', 'overlays/calm.png', 8104, '8fc1faf68639d335b74f39901e50aa40209eaf2b82912e40e1af8145d0b5faef'],
  ['eyes-open', 'blink-control', 'controls/eyes_open.png', 57331, '4646fa46a109e83ee5a902a057cc511abd723c92da1fe0a350b4ce5f40f6feeb'],
  ['eyes-half', 'blink-control', 'controls/eyes_half.png', 26946, 'b79096332b1a61d01076367bc121a6acbd9cc425b4f47030874d62f8efd6b665'],
  ['eyes-closed', 'blink-control', 'controls/eyes_closed.png', 30076, 'fa6591b96acbeacc4d2ea38240e620487f1e363391664cdb459b464f302cd537'],
  ['gaze-center', 'gaze-control', 'controls/gaze_center.png', 41686, '4561b846e0cd127369efb2cbae66310c203c3f03075ccbd350c8396a8c9df870'],
  ['gaze-left', 'gaze-control', 'controls/gaze_left.png', 37778, '177b9f563b0b249832c6751524a949ea5e92f8650ba500443949a31d8e1af7d4'],
  ['gaze-right', 'gaze-control', 'controls/gaze_right.png', 37579, '4d623cc772deddac33a25e9b645627ce51684d1686798ebda9554cdb8ece4d6c'],
  ['mouth-small', 'amplitude-mouth-control', 'controls/mouth_small.png', 8242, '1650a90e96d8bf2080f6b48db86c44a0c29b30bd1dbb0de5756213baa1afc332'],
  ['mouth-wide', 'amplitude-mouth-control', 'controls/mouth_wide.png', 9596, 'd0d84cbf40df6d61bd62310e7bb46cbe9d78cebedcdd693f36064419b398072d'],
]);
const EXPECTED_ORDER = Object.freeze([
  'back-hair', 'torso', 'head-face', 'calm-overlay', 'eyes', 'gaze', 'mouth-small', 'mouth-wide', 'neck-headphones-choker', 'front-hair',
]);

function fail(message) { throw new Error(message); }

function readJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (error) { fail(`${path.relative(ROOT, filePath)} is not valid JSON: ${error.message}`); }
}

function readPngReceipt(filePath) {
  const bytes = fs.readFileSync(filePath);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature) || bytes.subarray(12, 16).toString('ascii') !== 'IHDR') fail(`${filePath} is not a PNG`);
  return {
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colorType: bytes[25],
  };
}

function listFilesRecursive(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) return listFilesRecursive(full);
    if (entry.isFile()) return [full];
    fail(`Unexpected non-file entry: ${full}`);
  });
}

function checkMotionPack({ packRoot = DEFAULT_PACK_ROOT } = {}) {
  const manifest = readJson(path.join(packRoot, 'manifest.json'));
  const errors = [];
  const assert = (condition, message) => { if (!condition) errors.push(message); };
  assert(manifest.id === 'penny-registered-layered-motion-gate-a1.1-v1', `Unexpected motion pack id: ${manifest.id}`);
  assert(manifest.schemaVersion === 1, `Unexpected motion schema: ${manifest.schemaVersion}`);
  assert(manifest.renderMode === 'registered-layered', `Unexpected motion render mode: ${manifest.renderMode}`);
  assert(manifest.defaultEnabled === false, 'Layered motion must remain default-off');
  assert(manifest.desktopVessel === 'D', 'Layered motion must remain Vessel-D-only');
  assert(manifest.canvas?.width === 1024 && manifest.canvas?.height === 1024 && JSON.stringify(manifest.canvas?.origin) === '[0,0]' && manifest.canvas?.color === 'RGBA', 'Canvas registration differs');
  assert(manifest.sources?.gateA11?.sha256 === '708ed5db0daf34c8d9de2604b68ebcfd570651dab8bc51c4a63620c233381217', 'Gate A.1.1 source archive differs');
  assert(manifest.sources?.eightMoodV14?.sha256 === 'f7ae7631b76bcc4a5a9afee4e1e1b9e9ca128842ef8ac27eda31f181828238c7', 'v1.4 source archive differs');
  assert(manifest.fallback?.composite === '/sprites/packs/penny-2d25d-v1.4/composites/calm.png', 'Composite fallback differs');
  assert(manifest.fallback?.legacy === '/sprites/decor/chibi-avatar-calm.png', 'Legacy fallback differs');
  assert(JSON.stringify(manifest.layerOrder) === JSON.stringify(EXPECTED_ORDER), 'Layer order differs');
  assert(manifest.scope?.approvedMood === 'calm', 'Only calm may use the layered motion path');
  for (const excluded of ['phoneme-lip-sync', 'unapproved-eight-mood-face-art', 'mesh-deformation', 'webcam-tracking']) {
    assert(manifest.scope?.explicitlyExcluded?.includes(excluded), `Scope exclusion missing: ${excluded}`);
  }
  assert(manifest.motion?.mouth?.closedMaxRms === 0.08, 'Mouth closed threshold differs');
  assert(manifest.motion?.mouth?.smallMaxRms === 0.34, 'Mouth small threshold differs');
  assert(manifest.motion?.mouth?.debounceMs === 60, 'Mouth debounce differs');
  const publicMoods = ['calm', 'happy', 'excited', 'thinking', 'surprised', 'flirty', 'smug', 'annoyed'];
  assert(Object.keys(manifest.moodPolicy || {}).length === publicMoods.length, 'Mood policy key count differs');
  for (const mood of publicMoods) {
    const policy = manifest.moodPolicy?.[mood];
    const isCalm = mood === 'calm';
    assert(!!policy, `Mood policy missing: ${mood}`);
    assert(policy?.renderer === (isCalm ? 'registered-layered' : 'registered-composite'), `Mood renderer policy differs: ${mood}`);
    assert(policy?.blink === isCalm && policy?.gaze === isCalm && policy?.mouth === isCalm, `Mood control policy differs: ${mood}`);
    assert(policy?.timingProfile === (isCalm ? 'calm' : 'static'), `Mood timing policy differs: ${mood}`);
  }

  const byId = new Map((Array.isArray(manifest.assets) ? manifest.assets : []).map((asset) => [asset?.id, asset]));
  assert(byId.size === EXPECTED_ASSETS.length, `Expected ${EXPECTED_ASSETS.length} uniquely named assets, got ${byId.size}`);
  const receipts = {};
  for (const [id, role, relative, expectedBytes, expectedHash] of EXPECTED_ASSETS) {
    const asset = byId.get(id);
    assert(!!asset, `Missing asset: ${id}`);
    if (!asset) continue;
    const expectedUrl = `${PACK_URL_ROOT}${relative}`;
    assert(asset.role === role, `${id} role differs`);
    assert(asset.src === expectedUrl, `${id} runtime URL differs`);
    assert(asset.bytes === expectedBytes, `${id} manifest byte count differs`);
    assert(asset.sha256 === expectedHash, `${id} manifest sha256 differs`);
    const filePath = path.join(packRoot, relative);
    assert(fs.existsSync(filePath), `${id} asset is missing from pack`);
    if (!fs.existsSync(filePath)) continue;
    const receipt = readPngReceipt(filePath);
    receipts[id] = receipt;
    assert(receipt.bytes === expectedBytes, `${id} byte count differs`);
    assert(receipt.sha256 === expectedHash, `${id} sha256 differs`);
    assert(receipt.width === 1024 && receipt.height === 1024 && receipt.bitDepth === 8 && receipt.colorType === 6, `${id} PNG registration differs`);
  }
  const expectedFiles = new Set(['manifest.json', ...EXPECTED_ASSETS.map(([, , relative]) => relative)]);
  const actualFiles = listFilesRecursive(packRoot).map((file) => path.relative(packRoot, file).split(path.sep).join('/'));
  assert(actualFiles.length === expectedFiles.size, `Unexpected motion pack file count: ${actualFiles.length}`);
  for (const file of actualFiles) assert(expectedFiles.has(file), `Unexpected motion pack file: ${file}`);
  const totalBytes = Object.values(receipts).reduce((sum, receipt) => sum + receipt.bytes, 0);
  assert(totalBytes === 1256640, `Unexpected motion asset byte total: ${totalBytes}`);
  if (errors.length) fail(errors.map((error) => `- ${error}`).join('\n'));
  return { ok: true, packRoot, assetCount: EXPECTED_ASSETS.length, totalBytes, receipts };
}

function main() {
  try {
    const result = checkMotionPack();
    console.log(`Penny registered layered motion asset check passed (${result.assetCount} assets, ${result.totalBytes} bytes).`);
  } catch (error) {
    console.error('Penny registered layered motion asset check failed:');
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { DEFAULT_PACK_ROOT, EXPECTED_ASSETS, checkMotionPack, readPngReceipt };
