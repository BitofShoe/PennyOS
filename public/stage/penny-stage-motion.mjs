import * as T from './engine.mjs?v=26';

// Body clips live in one compact file: rotations for each bone plus the hips'
// travel, all in the rig's own proportions.
export async function loadMotion(url, root) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Motion file: ${response.status}`);
  const buffer = await response.arrayBuffer();
  const size = new DataView(buffer).getUint32(0, true);
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  const nodes = new Map();
  root.traverse(node => { if (node.isBone) nodes.set(node.name.replace(/[:_]/g, ''), node); });
  const bones = info.bones.map(name => nodes.get(name.replace(/[:_]/g, '')));
  const hips = bones[0];
  const rest = hips.userData.stageRest || (hips.userData.stageRest = hips.position.clone());
  const clips = new Map();
  for (const clip of info.clips) {
    const count = clip.frames;
    const turns = new Int16Array(buffer.slice(4 + size + clip.offset, 4 + size + clip.offset + count * (bones.length * 4 + 3) * 2));
    const times = Float32Array.from({ length: count }, (_, frame) => frame / clip.fps);
    const tracks = [];
    for (const [index, bone] of bones.entries()) {
      if (!bone) continue;
      const values = new Float32Array(count * 4);
      for (let frame = 0; frame < count; frame++) {
        for (let axis = 0; axis < 4; axis++) values[frame * 4 + axis] = turns[(frame * bones.length + index) * 4 + axis] / 32767;
      }
      tracks.push(new T.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values));
    }
    const base = count * bones.length * 4;
    const path = new Float32Array(count * 3);
    for (let frame = 0; frame < count; frame++) {
      path[frame * 3] = rest.x + turns[base + frame * 3] / 32767;
      path[frame * 3 + 1] = rest.y + turns[base + frame * 3 + 1] / 32767;
      path[frame * 3 + 2] = rest.z + turns[base + frame * 3 + 2] / 32767;
    }
    tracks.push(new T.VectorKeyframeTrack(`${hips.name}.position`, times, path));
    clips.set(clip.name, Object.assign(new T.AnimationClip(clip.name, (count - 1) / clip.fps, tracks), { groundSpeed: clip.speed || 0 }));
  }
  seatClips(clips, name => nodes.get(`mixamorig${name}`)?.name);
  return clips;
}

// Whatever she can do with her upper body she can also do sitting down: the legs and
// hips come from a seated take, the rest from the standing one.
export const SEATABLE = ['idle', 'idle-shift', 'idle-look', 'idle-look-2', 'idle-sway', 'idle-groove', 'idle-bored', 'idle-stretch', 'talk-1', 'talk-2', 'talk-3', 'talk-4', 'talk-5', 'talk-6',
  'talk-weigh', 'talk-offer', 'talk-heart', 'happy-pump', 'wave-small', 'listen-open',
  'shrug', 'listen', 'listen-2', 'happy', 'excited', 'excited-2', 'surprised', 'flirty', 'smug', 'annoyed', 'annoyed-2', 'thinking', 'thinking-2', 'scratch', 'wave', 'verified', 'blocked', 'laugh',
  'facepalm', 'point', 'clap', 'salute', 'guns', 'steeple', 'idle-cross'];
// Sitting tips her hips back; her back stays as straight as it was standing.
function upright(spine, standing, sitting, hipsName) {
  const from = standing.tracks.find(track => track.name === hipsName);
  const to = sitting.tracks.find(track => track.name === hipsName);
  const values = new Float32Array(spine.values.length);
  const [a, b, c] = [new T.Quaternion(), new T.Quaternion(), new T.Quaternion()];
  for (let frame = 0; frame * 4 < values.length; frame++) {
    const at = frame * 4;
    b.fromArray(from.values, at);
    c.fromArray(to.values, Math.min(at, to.values.length - 4)).invert();
    a.fromArray(spine.values, at).premultiply(b).premultiply(c).normalize().toArray(values, at);
  }
  return new T.QuaternionKeyframeTrack(spine.name, spine.times, values);
}
function seatClips(clips, boneName) {
  const chair = clips.get('sit-chat');
  if (!chair) return;
  const low = new Set(['Hips', ...['Left', 'Right'].flatMap(side => ['UpLeg', 'Leg', 'Foot', 'ToeBase'].map(part => side + part))].map(boneName));
  const isLow = track => low.has(track.name.slice(0, track.name.lastIndexOf('.')));
  const legs = chair.tracks.filter(isLow);
  for (const name of SEATABLE) {
    const clip = clips.get(name);
    if (!clip) continue;
    const upper = clip.tracks.filter(track => !isLow(track)).map(track => (track.name === `${boneName('Spine')}.quaternion` ? upright(track, clip, chair, `${boneName('Hips')}.quaternion`) : track));
    clips.set(`seat-${name}`, new T.AnimationClip(`seat-${name}`, Math.min(clip.duration, chair.duration), [...upper, ...legs]));
  }
}
