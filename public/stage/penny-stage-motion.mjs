import * as T from './engine.mjs?v=19';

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
  return clips;
}
