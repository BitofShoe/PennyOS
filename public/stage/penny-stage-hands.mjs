import * as T from './engine.mjs?v=21';

// Puts her hands on things. The clips bring her arms close; from there each wrist is
// placed on the prop itself and every finger closes until its tip touches the surface,
// so nothing is held by eye and nothing passes through.

const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
const SHARE = [.44, .36, .20];
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const hash = n => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

// How far one finger is off its key at this moment: up, down on the key, rest. In bursts,
// with pauses in between, and never the same finger pattern twice in a row.
export function keyLift(time, finger, sideOf) {
  const burst = time % 4.6 < 3.7 ? 1 : 0;
  const rate = 3.1 + hash(finger * 3 + sideOf) * 1.2;
  const beat = time * rate + hash(finger + sideOf * 7) * 5;
  const cell = Math.floor(beat);
  if (!burst || hash(cell * 1.7 + finger * 11 + sideOf * 31) < .48) return .0016;
  const t = beat - cell;
  return .0016 * (1 - smooth(t * 3)) + .0115 * Math.sin(Math.min(1, t / .62) * Math.PI) * (t < .62 ? 1 : 0);
}

export function createHands(mesh) {
  const bones = new Map(mesh.skeleton.bones.map((bone, i) => [bone.name.replace(/[:_]/g, '').replace('mixamorig', ''), { bone, i }]));
  const restOf = name => { const { i } = bones.get(name); return mesh.skeleton.boneInverses[i].clone().invert(); };
  const split = matrix => { const p = new T.Vector3(); const q = new T.Quaternion(); matrix.decompose(p, q, new T.Vector3()); return { p, q }; };
  const touched = [];

  // The outermost points of skin around a finger joint, as that bone carries them.
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const carriedBy = new Map();
  for (let v = 0; v < position.count; v++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(v, k) > skinWeight.getComponent(v, best)) best = k;
    const bone = skinIndex.getComponent(v, best);
    if (/Hand(Thumb|Index|Middle|Ring|Pinky)[23]/.test(mesh.skeleton.bones[bone].name)) { if (!carriedBy.has(bone)) carriedBy.set(bone, []); carriedBy.get(bone).push(v); }
  }
  const skinOf = name => {
    const { i } = bones.get(name);
    const points = (carriedBy.get(i) || []).map(v => new T.Vector3().fromBufferAttribute(position, v).applyMatrix4(mesh.skeleton.boneInverses[i]));
    const chosen = new Set();
    for (let k = 0; k < 14 && points.length; k++) {
      const y = 1 - 2 * (k + .5) / 14;
      const turn = k * 2.399963;
      const way = new T.Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
      chosen.add(points.reduce((far, point) => (point.dot(way) > far.dot(way) ? point : far)));
    }
    return [...chosen];
  };

  const sides = ['Left', 'Right'].map((name, index) => {
    const out = index ? -1 : 1;
    const get = part => bones.get(name + part).bone;
    const rest = part => split(restOf(name + part));
    const hand = rest('Hand');
    const along = rest('HandMiddle1').p.sub(hand.p).normalize();
    const palm = new T.Vector3(-out, 0, 0);
    palm.addScaledVector(along, -palm.dot(along)).normalize();
    const basis = new T.Matrix4().makeBasis(along, palm, new T.Vector3().crossVectors(along, palm));
    // the hand bone as seen from the direction it points and the way its palm faces
    const fromBasis = new T.Quaternion().setFromRotationMatrix(basis).invert().multiply(hand.q);
    const digit = finger => {
      const joints = [1, 2, 3].map(i => {
        const own = rest(`Hand${finger}${i}`);
        const parent = i === 1 ? hand : rest(`Hand${finger}${i - 1}`);
        return { bone: get(`Hand${finger}${i}`), local: parent.q.clone().invert().multiply(own.q), rest: own, skin: i > 1 ? skinOf(`${name}Hand${finger}${i}`) : [] };
      });
      const run = joints[1].rest.p.clone().sub(joints[0].rest.p).normalize();
      const inward = finger === 'Thumb' ? new T.Vector3(-out, 0, -.9) : new T.Vector3(-out, 0, .15);
      const hinge = new T.Vector3().crossVectors(run, inward).normalize();
      const end = rest(`Hand${finger}4`).p;
      joints.forEach((joint, i) => {
        joint.hinge = hinge.clone().applyQuaternion(joint.rest.q.clone().invert());
        joint.next = (i < 2 ? joints[i + 1].rest.p : end).clone().sub(joint.rest.p).applyQuaternion(joint.rest.q.clone().invert());
      });
      joints[0].from = joints[0].rest.p.clone().sub(hand.p).applyQuaternion(hand.q.clone().invert());
      return joints;
    };
    const side = { out, index, arm: get('Arm'), fore: get('ForeArm'), hand: get('Hand'), fromBasis, digits: FINGERS.map(digit), thumb: digit('Thumb') };
    touched.push(side.arm, side.fore, side.hand, ...side.digits.flat().map(j => j.bone), ...side.thumb.map(j => j.bone));
    return side;
  });
  const kept = touched.map(() => new T.Quaternion());
  let active = false;

  const [S, E, W, G, E2, d, pole, a, b, tip] = Array.from({ length: 10 }, () => new T.Vector3());
  const [q1, q2, qa, qf, qh, want, parent, spin] = Array.from({ length: 8 }, () => new T.Quaternion());
  const m = new T.Matrix4();
  const world = [new T.Quaternion(), new T.Quaternion(), new T.Quaternion()];
  const joints = [new T.Vector3(), new T.Vector3(), new T.Vector3(), new T.Vector3()];

  // two bones and a wrist: `goal` in the room, `dir` where the hand points, `facing` where its palm looks
  function reach(side, goal, dir, facing, out, weight) {
    side.arm.getWorldPosition(S); side.fore.getWorldPosition(E); side.hand.getWorldPosition(W);
    side.arm.getWorldQuaternion(qa); side.fore.getWorldQuaternion(qf); side.hand.getWorldQuaternion(qh);
    const l1 = S.distanceTo(E);
    const l2 = E.distanceTo(W);
    G.lerpVectors(W, goal, weight);
    d.subVectors(G, S);
    const far = clamp(d.length(), Math.abs(l1 - l2) + .004, (l1 + l2) * .985);
    d.normalize();
    pole.subVectors(E, S).normalize().lerp(out, weight);
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    const x = (l1 * l1 - l2 * l2 + far * far) / (2 * far);
    E2.copy(S).addScaledVector(d, x).addScaledVector(pole, Math.sqrt(Math.max(l1 * l1 - x * x, 0)));
    G.copy(S).addScaledVector(d, far);
    q1.setFromUnitVectors(a.subVectors(E, S).normalize(), b.subVectors(E2, S).normalize());
    q2.setFromUnitVectors(a.subVectors(W, E).normalize(), b.subVectors(G, E2).normalize());
    side.arm.parent.getWorldQuaternion(parent);
    qa.premultiply(q1);
    side.arm.quaternion.copy(parent).invert().multiply(qa);
    qf.premultiply(q2);
    side.fore.quaternion.copy(qa).invert().multiply(qf);
    // the hand, square to what it holds
    a.copy(dir).normalize();
    b.copy(facing).addScaledVector(a, -facing.dot(a)).normalize();
    m.makeBasis(a, b, d.crossVectors(a, b));
    want.setFromRotationMatrix(m).multiply(side.fromBasis);
    qh.premultiply(q2).slerp(want, weight);
    side.hand.quaternion.copy(qf).invert().multiply(qh);
    return { at: G, turn: qh };
  }

  // where a finger's tip ends up when it is curled this far
  function follow(digit, at, turn, curl, splay, axis) {
    joints[0].copy(digit[0].from).applyQuaternion(turn).add(at);
    let from = turn;
    for (let i = 0; i < 3; i++) {
      world[i].copy(from).multiply(digit[i].local);
      if (!i && splay) world[i].premultiply(spin.setFromAxisAngle(axis, splay));
      world[i].multiply(spin.setFromAxisAngle(digit[i].hinge, curl * SHARE[i]));
      joints[i + 1].copy(digit[i].next).applyQuaternion(world[i]).add(joints[i]);
      from = world[i];
    }
    return tip.copy(joints[3]);
  }
  function setDigit(digit, turn, weight) {
    let from = turn;
    for (let i = 0; i < 3; i++) {
      digit[i].bone.quaternion.slerp(q1.copy(from).invert().multiply(world[i]), weight);
      from = world[i];
    }
  }
  // the lowest bit of skin on the last two joints, measured from the surface
  function clearance(digit, point, normal) {
    let least = Infinity;
    for (let i = 1; i < 3; i++) for (const spot of digit[i].skin) least = Math.min(least, tip.copy(spot).applyQuaternion(world[i]).add(joints[i]).sub(point).dot(normal));
    return least;
  }
  // close a finger until its skin is `gap` above the plane
  function touch(digit, hold, point, normal, gap, { splay = 0, low = -.35, high = 2.6, weight = 1, axis = normal } = {}) {
    let near = low;
    let far = high;
    for (let i = 0; i < 9; i++) {
      const mid = (near + far) / 2;
      follow(digit, hold.at, hold.turn, mid, splay, axis);
      if (clearance(digit, point, normal) > gap) near = mid; else far = mid;
    }
    follow(digit, hold.at, hold.turn, near, splay, axis);
    setDigit(digit, hold.turn, weight);
    return near;
  }
  // bend the thumb until its tip is on the target
  function press(digit, hold, target, weight) {
    follow(digit, hold.at, hold.turn, .25, 0, target);
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 2; i >= 0; i--) {
        a.subVectors(joints[3], joints[i]).normalize();
        b.subVectors(target, joints[i]).normalize();
        q2.setFromUnitVectors(a, b);
        q2.slerp(q1.identity(), i === 0 ? .25 : .45);
        for (let k = i; k < 3; k++) {
          world[k].premultiply(q2);
          joints[k + 1].copy(digit[k].next).applyQuaternion(world[k]).add(joints[k]);
        }
      }
    }
    setDigit(digit, hold.turn, weight);
    return joints[3].distanceTo(target);
  }

  const inside = (prop, x, y, z, into) => into.set(x, y, z).applyMatrix4(prop.matrixWorld);
  const turned = (prop, x, y, z, into) => into.set(x, y, z).transformDirection(prop.matrixWorld);
  const [goal, dir, facing, out, point, normal, aim] = Array.from({ length: 7 }, () => new T.Vector3());

  function type(prop, weight, lifted, time, busy, spec) {
    prop.updateWorldMatrix(true, false);
    turned(prop, 0, 1, 0, normal);
    inside(prop, 0, spec.top, 0, point);
    for (const side of sides) {
      const s = side.out;
      // her hands travel over the keys a little as she writes
      const wander = busy * .007 * Math.sin(time * 1.3 + side.index * 2.1) * Math.sin(time * .47 + side.index);
      const dip = busy * .0012 * Math.sin(time * 7 + side.index * 1.7);
      inside(prop, s * spec.wrist[0] + wander, spec.wrist[1] + dip + lifted * .055, spec.wrist[2] - lifted * .02 + busy * .004 * Math.sin(time * .83 + side.index * 3), goal);
      turned(prop, -s * .16, -.20, 1, dir);
      turned(prop, s * .06, -1, -.2, facing);
      out.set(s, -.42, -.30).normalize();
      const hold = reach(side, goal, dir, facing, out, weight);
      side.digits.forEach((digit, i) => {
        const gap = spec.pad + lifted * .03 + keyLift(time, i, side.index) * busy + (1 - busy) * .0014;
        touch(digit, hold, point, normal, gap, { splay: s * (.13 - i * .085), weight });
      });
      inside(prop, s * spec.thumb[0] + wander, spec.top + spec.thumb[2] + lifted * .03 + busy * .004 * Math.max(0, Math.sin(time * 2.7 + side.index * 3)), spec.thumb[1], aim);
      press(side.thumb, hold, aim, weight);
    }
  }

  function grip(prop, weight, time, spec) {
    prop.updateWorldMatrix(true, false);
    turned(prop, 0, 0, 1, normal);
    inside(prop, 0, 0, spec.back, point);
    for (const side of sides) {
      const s = side.out;
      inside(prop, s * spec.wrist[0], spec.wrist[1], spec.wrist[2], goal);
      turned(prop, s * spec.dir[0], spec.dir[1], spec.dir[2], dir);
      turned(prop, s * spec.palm[0], spec.palm[1], spec.palm[2], facing);
      out.set(s, -.75, -.2).normalize();
      const hold = reach(side, goal, dir, facing, out, weight);
      side.digits.forEach((digit, i) => touch(digit, hold, point, normal, spec.pad, { weight, low: .2, high: 3.4, splay: s * (i - 1.5) * spec.fan }));
      // thumbs work the sticks
      const flick = Math.sin(time * 5.1 + side.index * 2) * Math.sin(time * 1.9 + side.index);
      const flick2 = Math.cos(time * 4.3 + side.index) * Math.sin(time * 1.3 + 2);
      inside(prop, s * spec.stick[0] + flick * .0035, spec.stick[1] + flick2 * .004, spec.stick[2], aim);
      press(side.thumb, hold, aim, weight);
    }
  }

  return {
    sides,
    restore() {
      if (!active) return;
      touched.forEach((bone, i) => bone.quaternion.copy(kept[i]));
      active = false;
    },
    // jobs: { kind, prop, weight, lifted, busy, spec }; only one thing is ever in her hands
    update(time, job) {
      if (!job || job.weight < .002) return;
      touched.forEach((bone, i) => kept[i].copy(bone.quaternion));
      active = true;
      if (job.kind === 'type') type(job.prop, job.weight, job.lifted, time, job.busy, job.spec);
      else grip(job.prop, job.weight, time, job.spec);
    },
  };
}
