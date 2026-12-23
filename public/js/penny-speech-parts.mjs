// What a written reply sounds like, and how it is cut up so she starts talking after
// one sentence instead of after the whole reply has been turned into sound.

export function spokenText(value = '') {
  return String(value || '')
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/(?:www\.)?([^\s/:)]+)[^\s)]*/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?=\S)/gm, '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_](\S[^*_\n]*?)[*_](?=[\s).,!?;:]|$)/gm, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/[ \t]*\|[ \t]*/g, ', ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ ,]*\n[ ,]*|^[ ,]+|[ ,]+$/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// Short enough to start quickly, long enough to sound like one breath. Later parts are
// longer because the part before them is still playing.
const LEAST = [36, 90, 170];
const MOST = 320;

function pieces(text) {
  const found = [];
  for (const line of text.split('\n')) {
    // A heading or list item has no full stop, but it is still read as a sentence.
    const said = line.trim();
    if (!said) continue;
    const rest = /[.!?…:;,"”'’)]$/.test(said) ? said : `${said}.`;
    for (const match of rest.matchAll(/[^.!?…]*(?:[.!?…]+["'”’)\]]*(?=\s|$)|[.!?…]+(?=\S)|$)/g)) {
      const bit = match[0];
      if (!bit) continue;
      // "3.5" and "e.g." are not the end of a sentence.
      const last = found.at(-1);
      if (last && last.line === line && !/\s$/.test(last.text) && !/^\s/.test(bit)) last.text += bit;
      else found.push({ line, text: bit });
    }
  }
  return found.map((item) => item.text.trim()).filter(Boolean).flatMap((sentence) => {
    const cut = [];
    let rest = sentence;
    while (rest.length > MOST) {
      const head = rest.slice(0, MOST);
      const at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      const end = at > 80 ? at + 1 : (head.lastIndexOf(' ') > 80 ? head.lastIndexOf(' ') : MOST);
      cut.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    return rest ? [...cut, rest] : cut;
  });
}

// The parts that are long enough to be read, and what is left over. More text after `value`
// only ever adds to this, so a reply can be read while it is still being written.
export function closedParts(value = '') {
  const parts = [];
  let part = '';
  for (const sentence of pieces(spokenText(value))) {
    if (part && part.length + sentence.length > MOST + 60) { parts.push(part); part = ''; }
    part = part ? `${part} ${sentence}` : sentence;
    if (part.length >= LEAST[Math.min(parts.length, LEAST.length - 1)]) { parts.push(part); part = ''; }
  }
  return { parts, rest: part };
}

// As much of an unfinished reply as is certain: whole sentences, outside a code block.
export function settledText(value = '') {
  const text = String(value || '');
  const fences = [...text.matchAll(/```/g)];
  const open = fences.length % 2 ? text.slice(0, fences.at(-1).index) : text;
  const ends = [...open.matchAll(/[.!?…]["'”’)\]*_]*(?=\s)|\n/g)];
  return ends.length ? open.slice(0, ends.at(-1).index + ends.at(-1)[0].length) : '';
}

export function speechParts(value = '') {
  const { parts, rest: part } = closedParts(value);
  if (part) {
    // A last word on its own sounds clipped.
    if (parts.length > 1 && part.length < 24) parts[parts.length - 1] += ` ${part}`;
    else parts.push(part);
  }
  return parts;
}

// One recording out of the parts, for "replay". WAV parts share one header.
export async function joinRecordings(blobs = []) {
  if (blobs.length < 2) return blobs[0] || null;
  const files = await Promise.all(blobs.map(async (blob) => new Uint8Array(await blob.arrayBuffer())));
  const sound = files.map((bytes) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (bytes.length < 44 || tag(0) !== 'RIFF') return null;
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = view.getUint32(at + 4, true);
      if (tag(at) === 'data') return { head: bytes.slice(0, at + 8), data: bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + size)) };
      at += 8 + size + (size % 2);
    }
    return null;
  });
  const type = blobs[0].type || 'audio/wav';
  if (sound.some((item) => !item)) return new Blob(files, { type });
  const length = sound.reduce((sum, item) => sum + item.data.length, 0);
  const head = sound[0].head;
  const view = new DataView(head.buffer);
  view.setUint32(4, head.length - 8 + length, true);
  view.setUint32(head.length - 4, length, true);
  return new Blob([head, ...sound.map((item) => item.data)], { type });
}
