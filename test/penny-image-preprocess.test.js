'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');


const {
  SHRINK_TRIGGER_BYTES,
  MAX_EDGE_PX,
  preprocessImageDataUrls,
  shrinkDataUrl,
  dataUrlParts,
} = require('../lib/penny-image-preprocess');

// --- pure helpers ----------------------------------------------------------

test('dataUrlParts keeps only data:image/*;base64 shapes', () => {
  assert.equal(dataUrlParts('http://example.com/a.png'), null);
  assert.equal(dataUrlParts('data:text/plain;base64,AAA'), null);
  const p = dataUrlParts('data:image/png;base64,QUJD');
  assert.equal(p.mime, 'png');
  assert.equal(Buffer.from(p.base64, 'base64').toString(), 'ABC');
});

test('preprocess keeps small data urls byte-identical and drops non-images', () => {
  const small = `data:image/png;base64,${Buffer.from('tiny').toString('base64')}`;
  const { urls, shrank } = preprocessImageDataUrls([small, 'https://x/y.png', '', null]);
  assert.deepEqual(urls, [small]);
  assert.equal(shrank, 0);
});

test('preprocess passes a single (non-array) value through the same filter', () => {
  const small = `data:image/jpeg;base64,${Buffer.from('j').toString('base64')}`;
  const { urls, shrank } = preprocessImageDataUrls(small);
  assert.deepEqual(urls, [small]);
  assert.equal(shrank, 0);
});

// --- shrink decision, with a faked helper (no Python needed) ---------------

const fakePng = (bytes) => `data:image/png;base64,${Buffer.alloc(bytes, 7).toString('base64')}`;

test('shrink failure degrades to ORIGINAL bytes (loud-but-safe law)', () => {
  const big = fakePng(SHRINK_TRIGGER_BYTES + 1024);
  const exec = () => { throw new Error('no python here'); };
  const { urls, shrank } = preprocessImageDataUrls([big], { execFileSync: exec, python: 'python' });
  assert.deepEqual(urls, [big], 'original must survive intact');
  assert.equal(shrank, 0);
});

test('no python found → originals untouched, helper never invoked', () => {
  let calls = 0;
  const exec = () => { calls += 1; throw new Error('must not run'); };
  const big = fakePng(SHRINK_TRIGGER_BYTES + 1024);
  const { urls } = preprocessImageDataUrls([big], { execFileSync: exec, python: null });
  assert.deepEqual(urls, [big]);
  assert.equal(calls, 0);
});

test('helper output smaller than input is adopted; oversized stays oversized after MAX_PASSES', () => {
  // payload 2x trigger → base64 2.67x trigger; halving per pass needs 2 passes
  // to drop under trigger (512000 chars).
  const big = fakePng(SHRINK_TRIGGER_BYTES * 2);
  let n = 0;
  // faked PIL: returns 'jpeg\\0' + body that shrinks 2x per pass (still >trigger
  // for pass 1, under it after pass 2)
  const exec = (_exe, _args, opts) => {
    n += 1;
    const input = opts.input.toString('base64');
    const half = Buffer.from(input.slice(0, Math.floor(input.length / 2)), 'base64');
    return Buffer.concat([Buffer.from('jpeg\0', 'binary'), half]);
  };
  const out = shrinkDataUrl(big, { execFileSync: exec, python: 'python' });
  assert.match(out, /^data:image\/jpeg;base64,/);
  assert.ok(out.length < big.length);
  assert.equal(n, 2, 'runs MAX_PASSES while still over trigger');
});

test('helper producing a LARGER payload is rejected (original kept)', () => {
  const big = fakePng(SHRINK_TRIGGER_BYTES + 1024);
  const exec = (_e, _a, opts) =>
    Buffer.concat([Buffer.from('png\0', 'binary'), Buffer.alloc(big.length, 9)]);
  const out = shrinkDataUrl(big, { execFileSync: exec, python: 'python' });
  assert.equal(out, null, 'no progress → caller keeps original');
});

// --- real end-to-end against the actual PIL helper (skips without PIL) -----

test('real PIL pass: >trigger noise PNG shrinks under trigger at ≤MAX_EDGE', (t) => {
  const { execFileSync } = require('node:child_process');
  // Noise image via PIL itself (compresses poorly → reliably over trigger).
  const genPy = [
    'import sys, base64, io, os',
    'from PIL import Image',
    'im = Image.frombytes("RGB", (1900, 1400), os.urandom(1900 * 1400 * 3))',
    'b = io.BytesIO()',
    'im.save(b, "PNG")',
    'sys.stdout.buffer.write(base64.b64encode(b.getvalue()))',
  ].join('\n')
  let b64
  try {
    b64 = execFileSync('python', ['-c', genPy], {
      encoding: 'buffer', maxBuffer: 64e6, windowsHide: true, timeout: 60000,
    }).toString()
  } catch {
    t.skip('python unavailable on this host')
    return
  }
  const big = `data:image/png;base64,${b64}`
  assert.ok(big.length > SHRINK_TRIGGER_BYTES, 'fixture must exceed trigger')
  const { urls, shrank } = preprocessImageDataUrls([big])
  if (shrank === 0) {
    t.diagnostic('PIL unavailable — degrade path exercised instead')
    assert.deepEqual(urls, [big], 'original must survive when helper cannot run')
    return
  }
  const out = urls[0]
  assert.match(out, /^data:image\/jpeg;base64,/)
  assert.ok(out.length <= SHRINK_TRIGGER_BYTES, `shrunk payload ${out.length} must be ≤ trigger ${SHRINK_TRIGGER_BYTES}`)
  // decode dims through PIL: the payload must be a real image at ≤MAX_EDGE
  const dimPy = 'import sys\nfrom PIL import Image\nim = Image.open(__import__("io").BytesIO(sys.stdin.buffer.read()))\nprint(im.format, max(im.size))\n'
  const dim = execFileSync('python', ['-c', dimPy], {
    input: Buffer.from(out.split(',', 2)[1], 'base64'),
    encoding: 'utf8', timeout: 30000, windowsHide: true,
  }).trim()
  const [fmt, edge] = dim.split(' ')
  assert.equal(fmt, 'JPEG')
  assert.ok(Number(edge) <= MAX_EDGE_PX, `edge ${edge} must be ≤ ${MAX_EDGE_PX}`)
})
