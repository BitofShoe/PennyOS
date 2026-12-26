// Small performances on top of her recorded movements. Times are seconds.
// Eyes lead, the head follows, then the weight shifts through her shoulders.
import * as T from './engine.mjs?v=26';

const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
function pulse(t, start, peak, end) {
  return t < peak ? ease((t - start) / (peak - start)) : ease((end - t) / (end - peak));
}

// Pitch, turn, tilt and forward lean in radians. Returns to the underlying
// take between gestures. No displacement of the hips or planted feet.
export function actingPose(kind, t, side = 1) {
  const beat = (a, b, c) => pulse(t, a, b, c);
  switch (kind) {
    case 'listen': {
      const lean = beat(0, .75, 2.55);
      const nod = beat(.55, .82, 1.24) + .52 * beat(1.18, 1.43, 1.82);
      return [.14 * nod - .045 * lean, .055 * side * lean, -.115 * side * lean, .074 * lean];
    }
    case 'question': {
      const tip = beat(.16, .74, 2.28);
      return [.07 * tip, -.10 * side * tip, .18 * side * tip, .055 * tip];
    }
    case 'surprised': {
      const recoil = beat(0, .22, .77);
      const check = beat(.58, 1.1, 1.94);
      return [-.15 * recoil + .06 * check, .095 * check, -.105 * check, -.078 * recoil + .05 * check];
    }
    case 'delight': {
      const laugh = beat(.08, .36, .66) + .7 * beat(.57, .79, 1.16);
      return [-.10 * laugh, .05 * laugh, .105 * beat(.4, .92, 1.88), .07 * laugh];
    }
    case 'no': {
      const turn = beat(.08, .35, .64) - .89 * beat(.62, .88, 1.21) + .4 * beat(1.16, 1.41, 1.79);
      return [-.045 * beat(.24, .73, 1.7), .23 * turn, -.055 * turn, -.037 * turn];
    }
    case 'yes': {
      const nod = beat(.14, .42, .82) + .68 * beat(.8, 1.04, 1.46);
      return [.22 * nod, -.04 * nod, .05 * nod, .065 * nod];
    }
    case 'shy': {
      const away = beat(.24, .89, 2.36);
      return [.12 * away, -.18 * away, -.11 * away, -.04 * away];
    }
    case 'consider': {
      const up = beat(.06, .78, 2.08);
      return [-.12 * up + .085 * beat(1.85, 2.18, 2.65), .14 * side * up, .095 * side * up, -.05 * up];
    }
    default: return [0, 0, 0, 0];
  }
}

// Upper-body rotations kept separate from the mixer. Two short, cascaded
// filters ease the sharp reversals when a new clip interrupts a raised arm.
// Restore the exact mixer pose before its next tick, even on a held frame.
export function createUpperBody(root) {
  const joints = [];
  root.traverse(bone => {
    if (!bone.isBone) return;
    const name = bone.name.replace(/[:_]/g, '').replace(/^mixamorig/, '');
    if (!/^(Spine[12]?|(Left|Right)(Shoulder|Arm|ForeArm|Hand))$/.test(name)) return;
    joints.push({ bone, name, rest: bone.quaternion.clone(), mid: bone.quaternion.clone(), out: bone.quaternion.clone() });
  });
  const turn = new T.Quaternion();
  const angles = new T.Euler();
  let active = false;
  let ready = false;
  let weight = 0;
  return {
    restore() {
      if (active) for (const j of joints) j.bone.quaternion.copy(j.rest);
      active = false;
    },
    reset() { ready = false; weight = 0; },
    apply(dt, free, lean, twist, tilt) {
      weight += (Number(free) - weight) * (1 - Math.exp(-dt * 13));
      const blend = 1 - Math.exp(-dt * 29);
      for (const j of joints) {
        const q = j.bone.quaternion;
        j.rest.copy(q);
        // Quantized tracks can be just over unit length. Otherwise a tiny
        // turn can round up to a dot product of one and stall the filter.
        q.normalize();
        if (j.name === 'Spine1' || j.name === 'Spine2') {
          const w = .5 * weight;
          q.multiply(turn.setFromEuler(angles.set(lean * w, twist * w, tilt * w)));
        }
        if (!ready || dt > .16) { j.mid.copy(q); j.out.copy(q); }
        j.mid.slerp(q, blend);
        j.out.slerp(j.mid, blend);
        q.slerp(j.out, weight);
      }
      active = ready = true;
    },
  };
}
