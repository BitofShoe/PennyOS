'use strict';

/**
 * Penny vision-input pre-processor.
 *
 * The hosted vision endpoint rejects payloads over roughly 600 KB with HTTP
 * 413, and a single phone screenshot travels as a multi-megabyte data URL —
 * the request dies before the model ever sees it. This module shrinks oversized
 * images BEFORE the provider send, at the single chokepoint every input
 * builder already funnels through (normalizeImageDataUrls in server.js).
 *
 * The recipe is the proven one from the 413 investigations: longest edge to
 * 1280 px, JPEG quality 72 (alpha-bearing images stay PNG, re-encoded only if
 * they still exceed the trigger). It runs as a one-shot Python/PIL helper —
 * zero new Node dependencies, the same pattern as the engine-check's
 * execFileSync usage — and degrades loudly-but-safely: if Python or PIL is
 * missing, the ORIGINAL bytes go through untouched. Vision turns then fail
 * exactly as they do today; nothing silently loses detail.
 */

const { execFileSync: defaultExecFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

// Data URLs past this byte length get the shrink pass. The endpoint starts
// throwing 413 around ~600 KB total payload; a 500 KB image alone leaves no
// room for the prompt, so anything this big must come down first.
const SHRINK_TRIGGER_BYTES = 500 * 1024;
// Longest-edge cap after which detail is re-encoded, not preserved (proved
// plenty for screenshots at the 413 endpoint).
const MAX_EDGE_PX = 1280;
const JPEG_QUALITY = 72;
// The helper keeps a cascade of (edge, quality) attempts and returns the
// FIRST result whose base64 fits this budget, so one Python call is enough
// even for photos that survive q72 at full edge.
const TARGET_B64_CHARS = Math.floor((SHRINK_TRIGGER_BYTES - 1024) * 0.75);
// A pathological 50-megapixel image can need a second pass at the same cap.
const MAX_PASSES = 2;
// Shrunk results memoized per (length, prefix) key so a persisted history
// doesn't re-pay the shrink cost on every replay. Null entries cache failure.
const SHRINK_CACHE_MAX = 8;
const SHRINK_CACHE = new Map();
// The helper is a ~30-line PIL script; give it room on a cold Python start
// without letting a wedged interpreter stall the turn forever.
const HELPER_TIMEOUT_MS = 20000;

// Python source is passed via -c; the image itself rides stdin as RAW bytes
// (already decoded from the data URL by the caller) so no base64 round-trip
// crosses the pipe and argv quoting never touches either. The cascade tries
// the preferred (edge, quality) first and only degrades further when the
// encoded result still busts the budget — a normal screenshot exits pass 1.
const PIL_HELPER = `
import sys, io, base64
from PIL import Image, ImageOps

raw = sys.stdin.buffer.read()
img = Image.open(io.BytesIO(raw))
img = ImageOps.exif_transpose(img)
has_alpha = img.mode in ('RGBA', 'LA', 'PA') or (
    img.mode == 'P' and 'transparency' in img.info)
budget = ${TARGET_B64_CHARS}
cascade = [(${MAX_EDGE_PX}, ${JPEG_QUALITY}), (1024, 60), (800, 50), (640, 40)]
best = None
for edge, quality in cascade:
    work = img.copy()
    work.thumbnail((edge, edge), Image.LANCZOS)
    out = io.BytesIO()
    if has_alpha:
        # flatten: JPEG has no alpha and the endpoint prefers one frame
        background = Image.new('RGB', work.size, (255, 255, 255))
        rgba = work.convert('RGBA')
        background.paste(rgba, mask=rgba.split()[-1])
        work = background
    work.convert('RGB').save(out, format='JPEG', quality=quality)
    body = out.getvalue()
    best = body
    if len(base64.b64encode(body)) <= budget:
        break
sys.stdout.buffer.write(b'jpeg')
sys.stdout.buffer.write(b'\\x00')
sys.stdout.buffer.write(best)
`;

function findPython(execFileSync) {
  const candidates = [process.env.PENNY_PYTHON, 'python', 'python3', 'py'].filter(Boolean);
  for (const exe of candidates) {
    try {
      const probe = String(execFileSync(exe, ['-c', 'import PIL;print("ok")'], {
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
      })).trim();
      if (probe === 'ok') return exe;
    } catch {
      // next candidate
    }
  }
  return null;
}

function dataUrlParts(dataUrl) {
  const m = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1].toLowerCase(), base64: m[2] };
}

/**
 * Shrink ONE data URL through PIL. Returns a new data URL, or null when the
 * helper could not run / could not improve the image. Never throws.
 */
function shrinkDataUrl(dataUrl, { execFileSync = defaultExecFileSync, python = findPython(execFileSync) } = {}) {
  if (!python) return null;
  if (!dataUrlParts(dataUrl)) return null;
  // History replays re-normalize the same stored data URL every turn; a small
  // bounded cache keeps a big image from re-paying the PIL cost per turn.
  // Key is a full-content hash: length+prefix collides across same-size
  // JPEGs (their headers are near-identical), which would serve wrong pixels.
  const cacheKey = createHash('sha256').update(dataUrl).digest('base64url');
  const cached = SHRINK_CACHE.get(cacheKey);
  if (cached !== undefined) {
    if (cached === null) return null;
    return cached;
  }
  const result = shrinkDataUrlUncached(dataUrl, execFileSync, python);
  if (SHRINK_CACHE.size >= SHRINK_CACHE_MAX) SHRINK_CACHE.delete(SHRINK_CACHE.keys().next().value);
  SHRINK_CACHE.set(cacheKey, result);
  return result;
}

function shrinkDataUrlUncached(dataUrl, execFileSync, python) {
  let current = dataUrl;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const cur = dataUrlParts(current);
    if (!cur || cur.base64.length + 64 <= SHRINK_TRIGGER_BYTES) return current;
    let outBuf;
    try {
      outBuf = execFileSync(python, ['-c', PIL_HELPER], {
        encoding: 'buffer',
        input: Buffer.from(cur.base64, 'base64'),
        timeout: HELPER_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      return null; // helper unavailable/crashed — caller keeps the original
    }
    const sep = outBuf.indexOf(0);
    if (sep <= 0) return null;
    const fmt = outBuf.subarray(0, sep).toString('utf8');
    const body = outBuf.subarray(sep + 1).toString('base64');
    if (!body.length) return null;
    const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
    const next = `data:${mime};base64,${body}`;
    // No progress this pass (tiny-but-dense image): stop, keep original.
    if (next.length >= current.length) return pass === 0 ? null : current;
    current = next;
  }
  return current;
}

/**
 * Normalize + preprocess in one step: keep the server.js filter semantics
 * exactly (data:image/*;base64 only), and shrink anything oversized. Returns
 * { urls, shrank } so callers can log honestly; behavior on shrink failure is
 * "original bytes through" — never a drop, never a silent degrade.
 */
function preprocessImageDataUrls(value, options = {}) {
  const values = Array.isArray(value) ? value : (value ? [value] : []);
  let shrank = 0;
  const urls = [];
  for (const item of values) {
    const s = String(item || '').trim();
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(s)) continue;
    if (s.length <= SHRINK_TRIGGER_BYTES) {
      urls.push(s);
      continue;
    }
    const shrunk = shrinkDataUrl(s, options);
    if (shrunk && shrunk.length < s.length) {
      shrank += 1;
      urls.push(shrunk);
    } else {
      urls.push(s);
    }
  }
  return { urls, shrank };
}

module.exports = {
  SHRINK_TRIGGER_BYTES,
  MAX_EDGE_PX,
  JPEG_QUALITY,
  preprocessImageDataUrls,
  shrinkDataUrl,
  dataUrlParts,
  // scratch helper for tests: write a throwaway image file under tmp
  tmpPathFor(name) {
    return path.join(os.tmpdir(), `penny-image-preprocess-${name}`);
  },
};
