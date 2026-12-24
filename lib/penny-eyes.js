'use strict';

// Penny's eyes: opens a picture on this PC, or takes one of a page she made, and hands it to
// the model as something it can see. Windows itself does the decoding, so nothing extra is needed.

const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tagTrouble } = require('./penny-syntax-check');

const PICTURES = /\.(?:png|jpe?g|jfif|gif|bmp|webp|avif|heic|heif|tiff?|ico)$/i;
const PAGES = /\.(?:html?|svg)$/i;
const MOST_BYTES = 60 * 1024 * 1024;
const LONGEST_EDGE = 1600;
const SENT_AS_IT_IS = 2 * 1024 * 1024;
const PARTS = ['whole', 'top left', 'top', 'top right', 'left', 'middle', 'right', 'bottom left', 'bottom', 'bottom right'];
const KEPT_CHATS = 12;
const BLIND = 'The model you are running on cannot see pictures, so you do not know what this one shows. Tell the user that plainly; they can choose a model that sees under Settings, Model. Never guess what is on it.';

const EYES_TOOLS = [{
  type: 'function',
  function: {
    name: 'look_at_picture',
    description: 'See a picture file on this PC with your own eyes: photo, screenshot, drawing, chart. Also shows you how an HTML or SVG file you made really looks, and lists errors in its code. Only you see it: when the user wants a page opened or wants to watch, use open_page.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Full path, or relative to the working folder. "attached" is the last picture the user sent in this chat.' },
        part: { type: 'string', enum: PARTS, description: 'Only this part, larger, to read small things. Leave out for the whole picture.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
}];

// What the first bytes say, without decoding: kind, size, and whether it has to be converted.
function inspect(bytes) {
  if (bytes.length > 26 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), alpha: [4, 6].includes(bytes[25]) || bytes.subarray(0, 4096).includes('tRNS') };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let turned = false;
    for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
      const mark = bytes[at + 1];
      const size = bytes.readUInt16BE(at + 2);
      if (mark === 0xe1 && bytes.subarray(at + 4, at + 8).toString('latin1') === 'Exif') turned = true; // It may lie on its side.
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { type: 'image/jpeg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5), turned };
      at += 2 + size;
    }
  }
  return null;
}

// Decodes whatever Windows can, turns a photo upright, cuts out a part, puts it on white.
const CONVERT = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase
$s=[Console]::OpenStandardInput();$m=New-Object IO.MemoryStream;$s.CopyTo($m);$m.Position=0
$d=[Windows.Media.Imaging.BitmapDecoder]::Create($m,'IgnoreColorProfile','OnLoad')
$f=$d.Frames|Sort-Object {$_.PixelWidth} -Descending|Select-Object -First 1
if($d -is [Windows.Media.Imaging.GifBitmapDecoder]){$f=$d.Frames[0]}
$turn=0;try{$turn=@{3=180;6=90;8=270}[[int]$f.Metadata.GetQuery('System.Photo.Orientation')]}catch{}
$i=[Windows.Media.Imaging.BitmapSource]$f
if($turn){$i=New-Object Windows.Media.Imaging.TransformedBitmap($i,(New-Object Windows.Media.RotateTransform($turn)))}
$w=$i.PixelWidth;$h=$i.PixelHeight
$x=[double]$env:PENNY_PIC_X;$y=[double]$env:PENNY_PIC_Y;$p=[double]$env:PENNY_PIC_SHARE;$edge=[double]$env:PENNY_PIC_EDGE
$cw=[Math]::Max(1.0,[Math]::Round($w*$p));$ch=[Math]::Max(1.0,[Math]::Round($h*$p))
$most=1.0;if($p -lt 1){$most=3.0};$k=[Math]::Min($most,[double]($edge/[Math]::Max($cw,$ch)))
$ow=[int][Math]::Max(1.0,[Math]::Round($cw*$k));$oh=[int][Math]::Max(1.0,[Math]::Round($ch*$k))
$v=New-Object Windows.Media.DrawingVisual;[Windows.Media.RenderOptions]::SetBitmapScalingMode($v,'HighQuality')
$c=$v.RenderOpen()
$c.DrawRectangle([Windows.Media.Brushes]::White,$null,(New-Object Windows.Rect(0,0,$ow,$oh)))
$c.DrawImage($i,(New-Object Windows.Rect((-$x*$w*$k),(-$y*$h*$k),($w*$k),($h*$k))))
$c.Close()
$r=New-Object Windows.Media.Imaging.RenderTargetBitmap($ow,$oh,96,96,'Pbgra32');$r.Render($v)
$e=New-Object Windows.Media.Imaging.JpegBitmapEncoder;$e.QualityLevel=90
$e.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($r))
$o=New-Object IO.MemoryStream;$e.Save($o)
[Console]::Out.Write("$w $h $($d.Frames.Count) "+[Convert]::ToBase64String($o.ToArray()))`;

function convert(bytes, { part = 'whole', edge = LONGEST_EDGE, spawn = cp.spawn, signal } = {}) {
  const at = PARTS.indexOf(part) - 1;
  const [column, row] = at < 0 ? [0, 0] : [at % 3, Math.floor(at / 3)];
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(CONVERT, 'utf16le').toString('base64')], {
      windowsHide: true, timeout: 40_000, signal, stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, PENNY_PIC_X: String(column / 4), PENNY_PIC_Y: String(row / 4), PENNY_PIC_SHARE: at < 0 ? '1' : '0.5', PENNY_PIC_EDGE: String(edge) },
    });
    const out = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stdin.on('error', () => {});
    child.once('error', reject);
    child.once('close', () => {
      const [, width, height, frames, data] = Buffer.concat(out).toString('latin1').match(/^(\d+) (\d+) (\d+) ([\w+/=]+)$/) || [];
      if (data) resolve({ width: Number(width), height: Number(height), frames: Number(frames), url: `data:image/jpeg;base64,${data}` });
      else reject(new Error('Windows could not open this picture. The file may be damaged, or of a kind this PC has no reader for.'));
    });
    child.stdin.end(bytes);
  });
}

function createEyes({ resolveFile, explainMissing = null, canSee = () => null, photograph = null, spawn = cp.spawn, platform = process.platform } = {}) {
  // The pictures the user sent, so she can look again later in the same chat. Memory only.
  const sent = new Map();

  async function show(bytes, { part = 'whole', signal } = {}) {
    const known = inspect(bytes);
    const plain = known && !known.alpha && !known.turned && part === 'whole' && bytes.length <= SENT_AS_IT_IS && Math.max(known.width, known.height) <= LONGEST_EDGE;
    if (plain) return { ...known, frames: 1, url: `data:${known.type};base64,${bytes.toString('base64')}` };
    if (platform !== 'win32') {
      if (known && part === 'whole') return { ...known, frames: 1, url: `data:${known.type};base64,${bytes.toString('base64')}` };
      throw new Error('Only whole PNG and JPEG pictures can be opened on this system.');
    }
    return convert(bytes, { part, signal, spawn });
  }

  async function look({ path: wanted, part: asked }, { sessionId = '', signal } = {}) {
    const part = PARTS.includes(String(asked || '').toLowerCase().replace('center', 'middle')) ? String(asked).toLowerCase().replace('center', 'middle') : 'whole';
    const blind = canSee() === false;
    const raw = String(wanted || '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!raw) throw new Error('look_at_picture needs a path.');
    if (/^https?:/i.test(raw)) throw new Error('That is a web address, not a file. Open it with open_page, then use look_at_page with picture true.');
    let bytes;
    let name = '';
    let more = '';
    let errors = [];
    if (blind && !PAGES.test(raw)) throw new Error(BLIND);
    if (/^attached$/i.test(raw)) {
      const last = sent.get(sessionId);
      if (!last) throw new Error('They have not sent a picture in this chat since the app was started. Ask them to send it again.');
      bytes = Buffer.from(last.split(',')[1], 'base64');
      name = 'the picture they sent';
    } else {
      const file = resolveFile(raw);
      name = path.basename(file);
      const stat = await fs.promises.stat(file).catch(async (error) => { throw explainMissing ? await explainMissing(error, file) : new Error(`There is no ${file}.`); });
      if (stat.isDirectory()) throw new Error(`${file} is a folder. list_project_files shows what is in it.`);
      if (PAGES.test(file)) {
        if (!photograph) throw new Error('No browser was found on this PC to show that page with.');
        const taken = await photograph(file, { signal });
        bytes = taken.picture;
        more = taken.notes;
        errors = taken.errors || [];
        const tags = /\.html?$/i.test(file) ? tagTrouble(await fs.promises.readFile(file, 'utf8')) : null;
        if (tags) { errors = [...errors, ...tags.split('\n')]; more = `Broken tags in it:\n${tags}\n${more}`; } else if (tags === '') more = more.replace('Its code gave no errors.', 'Its code gave no errors, and every tag in it is complete and closed.');
        if (blind) return { ok: true, label: `checked ${name}`, data: { modelText: `You opened ${name}.\n${more}\nHow it looks you do not know: the model you are running on cannot see pictures. Tell the user that plainly.`, errors } };
      } else {
        if (!PICTURES.test(file)) throw new Error(`${name} is not a picture. ${/\.pdf$/i.test(file) ? 'Open a PDF with open_page.' : 'read_project_file reads text files.'}`);
        if (stat.size > MOST_BYTES) throw new Error(`${name} is too large to open (${Math.round(stat.size / 1048576)} MB).`);
        bytes = await fs.promises.readFile(file);
      }
    }
    const seen = await show(bytes, { part, signal });
    const text = [`You looked at ${name}${part === 'whole' ? '' : ` (${part})`}, ${seen.width} x ${seen.height} pixels${seen.frames > 1 ? `, the first of ${seen.frames} frames` : ''}.`, more].filter(Boolean).join('\n');
    return { ok: true, label: `looked at ${name}`, data: { modelText: text, ...(errors.length ? { errors } : {}), pictures: [{ name: part === 'whole' ? name : `${name}, ${part}`, url: seen.url }] } };
  }

  return {
    tools: {
      names: new Set(['look_at_picture']),
      work: true,
      async run(_name, args = {}, context = {}) {
        try { return await look(args, context); } catch (error) {
          if (error?.name === 'AbortError') throw error;
          return { ok: false, label: canSee() === false ? 'cannot see pictures with this model' : 'could not open that picture', data: { error: String(error?.message || error) } };
        }
      },
    },
    definitions: () => EYES_TOOLS,
    show,
    canSee,
    keep(sessionId, images) {
      const last = [].concat(images || []).filter((url) => /^data:image\//.test(url)).at(-1);
      if (!sessionId || !last) return;
      sent.delete(sessionId);
      sent.set(sessionId, last);
      while (sent.size > KEPT_CHATS) sent.delete(sent.keys().next().value);
    },
    hasKept: (sessionId) => sent.has(sessionId),
  };
}

module.exports = { BLIND, EYES_TOOLS, PARTS, convert, createEyes, inspect };
