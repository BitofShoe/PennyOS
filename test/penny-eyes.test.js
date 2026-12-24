'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createBrowser, findBrowsers } = require('../lib/penny-browser');
const { convert, createEyes, inspect } = require('../lib/penny-eyes');

const windows = process.platform === 'win32';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// A picture whose left half is red and right half blue; with `alpha` it is all see-through.
function png(width, height, { alpha = false } = {}) {
  const size = alpha ? 4 : 3;
  const row = Buffer.alloc(1 + width * size);
  for (let x = 0; x < width; x += 1) if (!alpha) row[1 + x * size + (x < width / 2 ? 0 : 2)] = 255;
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = alpha ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const sizeOf = (url) => { const { width, height } = inspect(Buffer.from(url.split(',')[1], 'base64')); return [width, height]; };

function room(options = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-eyes-'));
  const eyes = createEyes({ resolveFile: (file) => path.resolve(folder, file), ...options });
  const look = (args, context) => eyes.tools.run('look_at_picture', args, context);
  return { folder, eyes, look, put: (name, data) => { fs.writeFileSync(path.join(folder, name), data); return name; } };
}

test('a small ordinary picture goes to the model as it is', async () => {
  const { look, put } = room();
  const { ok, data } = await look({ path: put('a.png', png(40, 20)) });
  assert.equal(ok, true);
  assert.match(data.modelText, /looked at a\.png, 40 x 20/);
  assert.match(data.pictures[0].url, /^data:image\/png;base64,/);
});

test('what is not there, not a picture or a folder is said in words', async () => {
  const { folder, look, put } = room();
  fs.mkdirSync(path.join(folder, 'things'));
  assert.match((await look({ path: 'no.png' })).data.error, /There is no/);
  assert.match((await look({ path: 'things' })).data.error, /is a folder/);
  assert.match((await look({ path: put('notes.txt', 'hi') })).data.error, /not a picture/);
  assert.match((await look({ path: 'attached' }, { sessionId: 's' })).data.error, /not sent a picture/);
});

test('a model without eyes gets told so, and nothing is opened', async () => {
  const { look, put } = room({ canSee: () => false });
  const { ok, data } = await look({ path: put('a.png', png(4, 4)) });
  assert.equal(ok, false);
  assert.match(data.error, /cannot see pictures/);
  assert.equal(data.pictures, undefined);
});

test('the picture the user sent can be opened again, in that chat only', async () => {
  const { eyes, look } = room();
  eyes.keep('one', [`data:image/png;base64,${png(30, 30).toString('base64')}`]);
  assert.match((await look({ path: 'attached' }, { sessionId: 'one' })).data.modelText, /picture they sent, 30 x 30/);
  assert.equal((await look({ path: 'attached' }, { sessionId: 'two' })).ok, false);
});

test('large, see-through and partial pictures are converted by Windows', { skip: !windows && 'Windows only', timeout: 120_000 }, async () => {
  const large = await convert(png(3200, 800));
  assert.deepEqual([large.width, large.height], [3200, 800]);
  assert.deepEqual(sizeOf(large.url), [1600, 400]);
  const { look, put } = room();
  const seen = await look({ path: put('clear.png', png(300, 100, { alpha: true })), part: 'Top Right' });
  assert.match(seen.data.modelText, /top right\), 300 x 100/);
  assert.deepEqual(sizeOf(seen.data.pictures[0].url), [450, 150], 'a part is made larger');
  await assert.rejects(convert(Buffer.from('not a picture at all')), /could not open/);
});

test('a page she made is shown as it looks, with the errors in its code', { skip: !findBrowsers().length && 'no browser here', timeout: 120_000 }, async (t) => {
  const { folder, put } = room();
  const camera = createBrowser({ dataDir: path.join(folder, 'camera'), filesFolder: folder, headless: true, resolveFile: (file) => file });
  t.after(() => camera.close());
  const eyes = createEyes({ resolveFile: (file) => path.resolve(folder, file), photograph: camera.photograph });
  const look = async (file) => (await eyes.tools.run('look_at_picture', { path: file })).data;
  const broken = await look(put('page.html', '<h1>Hi</h1>\n<script>\nconsole.log(1);\nmissingThing();\n</script>'));
  assert.match(broken.modelText, /missingThing is not defined \(page\.html line 4\)/);
  assert.equal(broken.pictures.length, 1);
  const good = await look(put('fine.html', `<body style="margin:0"><div style="height:1500px;background:teal">Hi</div></body>`));
  assert.match(good.modelText, /gave no errors/);
  assert.match(good.modelText, /x 1500 pixels/);
  assert.match(good.modelText, /every tag in it is complete/);
  const poor = await look(put('poor.html', `<style>body{margin:0;background:#fff}.box{background:#fff;color:#222}.price{color:#fefefe}.tight{width:60px;overflow:hidden;white-space:nowrap}.sky{background:linear-gradient(#fff,#eee);color:#fff}</style>
<div class="box">Tea <span class="price">2.20</span><div class="tight">a very long name for a cake</div></div><div class="sky">on a gradient, nobody can tell</div><div style="width:3000px">wide</div></b>`));
  assert.match(poor.modelText, /Nobody can read "2\.20" in span\.price: the words are rgb\(254, 254, 254\) on rgb\(255, 255, 255\)/);
  assert.match(poor.modelText, /"a very long name for a cake" in div\.tight is cut off/);
  assert.match(poor.modelText, /pixels wider than its window/);
  assert.match(poor.modelText, /<\/b> closes nothing/);
  assert.doesNotMatch(poor.modelText, /gradient/);
  assert.doesNotMatch(good.modelText, /Measured/);
  const drawing = await look(put('cat.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><circle cx="50" cy="50" r="40"/></svg>'));
  assert.equal(drawing.pictures.length, 1, drawing.error);
});
