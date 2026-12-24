'use strict';

// A QR code for a short text: bytes, error correction M, versions 1 to 10. Follows ISO/IEC 18004.

// per version: codewords for error correction in each block, then [blocks, data codewords in each]
const BLOCKS = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorWords(data, count) {
  let divisor = [1];
  for (let i = 0; i < count; i += 1) {
    const next = new Array(divisor.length + 1).fill(0);
    divisor.forEach((value, at) => { next[at] ^= value; next[at + 1] ^= times(value, EXP[i]); });
    divisor = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i += 1) { const lead = rest[i]; if (lead) divisor.forEach((value, at) => { rest[i + at] ^= times(value, lead); }); }
  return rest.slice(data.length);
}

function codewords(bytes, version) {
  const [ecc, ...groups] = BLOCKS[version];
  const room = groups.reduce((sum, [count, size]) => sum + count * size, 0);
  const bits = [];
  const push = (value, long) => { for (let i = long - 1; i >= 0; i -= 1) bits.push((value >> i) & 1); };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  if (bits.length > room * 8) return null;
  push(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const blocks = [];
  let at = 0;
  for (const [count, size] of groups) for (let i = 0; i < count; i += 1) { blocks.push(data.slice(at, at + size)); at += size; }
  const checks = blocks.map((block) => errorWords(block, ecc));
  const out = [];
  for (let i = 0; i < Math.max(...blocks.map((block) => block.length)); i += 1) for (const block of blocks) if (i < block.length) out.push(block[i]);
  for (let i = 0; i < ecc; i += 1) for (const check of checks) out.push(check[i]);
  return out;
}

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
function withCheck(value, long, generator, checkLong) {
  let rest = value << checkLong;
  for (let i = long - 1; i >= 0; i -= 1) if ((rest >> (i + checkLong)) & 1) rest ^= generator << i;
  return (value << checkLong) | rest;
}

function draw(version, words, mask) {
  const size = 17 + version * 4;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { dark[y][x] = Boolean(on); fixed[y][x] = true; } };
  for (let i = 0; i < size; i += 1) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) { const far = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, far !== 2 && far !== 4); }
  const spots = ALIGN[version];
  spots.forEach((cy, j) => spots.forEach((cx, i) => {
    if ((i === 0 && j === 0) || (i === 0 && j === spots.length - 1) || (i === spots.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  // Level M is written as 00.
  const format = withCheck(mask, 5, 0x537, 10) ^ 0x5412;
  const bit = (value, i) => (value >> i) & 1;
  for (let i = 0; i <= 5; i += 1) set(8, i, bit(format, i));
  set(8, 7, bit(format, 6)); set(8, 8, bit(format, 7)); set(7, 8, bit(format, 8));
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(format, i));
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(format, i));
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(format, i));
  set(8, size - 8, true);
  if (version >= 7) {
    const long = withCheck(version, 6, 0x1f25, 12);
    for (let i = 0; i < 18; i += 1) { const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, bit(long, i)); set(b, a, bit(long, i)); }
  }
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) for (let j = 0; j < 2; j += 1) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (fixed[y][x]) continue;
      const on = at < words.length * 8 ? (words[at >> 3] >> (7 - (at & 7))) & 1 : 0;
      at += 1;
      dark[y][x] = Boolean(on) !== (MASKS[mask](x, y) === 0);
    }
  }
  return dark;
}

function penalty(dark) {
  const size = dark.length;
  let score = 0;
  const line = (get) => {
    for (let a = 0; a < size; a += 1) {
      let run = 0; let last = null; let text = '';
      for (let b = 0; b < size; b += 1) {
        const on = get(a, b);
        text += on ? 1 : 0;
        run = on === last ? run + 1 : 1; last = on;
        if (run === 5) score += 3; else if (run > 5) score += 1;
      }
      for (const pattern of ['10111010000', '00001011101']) for (let i = text.indexOf(pattern); i >= 0; i = text.indexOf(pattern, i + 1)) score += 40;
    }
  };
  line((a, b) => dark[a][b]);
  line((a, b) => dark[b][a]);
  let count = 0;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    if (dark[y][x]) count += 1;
    if (x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) score += 3;
  }
  return score + Math.floor(Math.abs(count * 20 - size * size * 10) / (size * size)) * 10;
}

// Rows of true (dark) and false, without the quiet edge around it.
function qrCode(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  for (let version = 1; version < BLOCKS.length; version += 1) {
    const words = codewords(bytes, version);
    if (!words) continue;
    return MASKS.map((_, mask) => draw(version, words, mask)).reduce((best, rows) => (!best || penalty(rows) < penalty(best) ? rows : best), null);
  }
  throw new Error('That is too long for a QR code.');
}
// The same as one path for an SVG of the given size, quiet edge included.
function qrPath(text) {
  const rows = qrCode(text);
  let path = '';
  rows.forEach((row, y) => row.forEach((on, x) => { if (on) path += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  return { size: rows.length + 8, path };
}

module.exports = { qrCode, qrPath };
