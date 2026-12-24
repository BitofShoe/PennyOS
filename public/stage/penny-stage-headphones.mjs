import * as T from './engine.mjs?v=25';

// The headphones round her neck, as in her sprites: black cushions, an orange ring and a
// coral face with her chevron. They are their own object and hang from her chest, so her
// jaw can never pull on them.
export const CUP = { x: .0670, y: .6150, z: .0860, r: .0330, face: [.70, .10, .70] };

// a round profile [radius, height] turned about the y axis
function turned(profile, around = 40) {
  const at = [], index = [];
  profile.forEach(([r, h]) => { for (let i = 0; i <= around; i++) { const a = i / around * Math.PI * 2; at.push(Math.cos(a) * r, h, Math.sin(a) * r); } });
  for (let j = 0; j < profile.length - 1; j++) for (let i = 0; i < around; i++) { const a = j * (around + 1) + i, b = a + around + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
  const shape = new T.BufferGeometry();
  shape.setAttribute('position', new T.BufferAttribute(new Float32Array(at), 3));
  shape.setIndex(index);
  shape.computeVertexNormals();
  return shape;
}

const bead = (r, h, w, t, n = 10) => Array.from({ length: n + 1 }, (_, i) => { const a = -Math.PI / 2 + i / n * Math.PI; return [r - w + Math.cos(a) * w, h + Math.sin(a) * t]; });

// How far a point is outside a resting cup, in the cup's own space (negative: inside).
export function cupDistance(x, y, z) {
  const round = Math.hypot(x, z) - CUP.r, high = Math.max(y - .0125, -.0145 - y);
  const out = Math.max(round, high);
  return out > 0 ? Math.hypot(Math.max(round, 0), Math.max(high, 0)) : out;
}

// The cups give way when her chin comes down on them: outward and down, onto her shoulders.
const GIVE = [.66, -.70, .10];
const CLEAR = .0012;

export function createHeadphones(bone, inverse, figure = null, head = null, headInverse = null) {
  const group = new T.Group();
  group.name = 'Penny headphones';
  const black = new T.MeshStandardMaterial({ color: 0x1b1920, roughness: .62 });
  const shell = new T.MeshStandardMaterial({ color: 0x24212b, roughness: .38, metalness: .25 });
  const orange = new T.MeshStandardMaterial({ color: 0xe8691c, roughness: .34, metalness: .30 });
  const coral = new T.MeshStandardMaterial({ color: 0xd9442e, roughness: .42, emissive: 0xff4a26, emissiveIntensity: .16 });
  const cream = new T.MeshStandardMaterial({ color: 0xffd9a0, roughness: .5, emissive: 0xff9a4a, emissiveIntensity: .45 });
  const ink = new T.MeshBasicMaterial({ color: 0x1c0a10, side: T.BackSide, toneMapped: false });
  const { r } = CUP;
  // from the cushion at her neck out to the face
  const cushion = turned([[0, -.0125], [r * .50, -.0125], ...bead(r * .96, -.0075, .0085, .0070), [r * .80, -.0004]]);
  const body = turned([[r * .82, -.0030], [r * .93, -.0010], [r * .95, .0050], [r * .88, .0092], [0, .0092]]);
  const ring = turned(bead(r * .93, .0088, .0034, .0030));
  const face = turned([[r * .84, .0080], [r * .82, .0104], [r * .60, .0118], [0, .0122]]);
  const hub = turned(bead(r * .56, .0114, .0015, .0014));
  const chevron = new T.Shape();
  [[-.0090, -.0058], [0, .0072], [.0090, -.0058], [.0052, -.0058], [0, .0018], [-.0052, -.0058]].forEach(([x, y], i) => (i ? chevron.lineTo(x, y) : chevron.moveTo(x, y)));
  chevron.closePath();
  const sign = new T.ShapeGeometry(chevron);

  const outline = (shape, width = .0012) => {
    const copy = shape.clone();
    const at = copy.attributes.position, out = copy.attributes.normal;
    for (let i = 0; i < at.count; i++) at.setXYZ(i, at.getX(i) + out.getX(i) * width, at.getY(i) + out.getY(i) * width, at.getZ(i) + out.getZ(i) * width);
    return copy;
  };
  const put = (parent, shape, material, shadow = true) => { const mesh = new T.Mesh(shape, material); mesh.castShadow = shadow && material !== ink; mesh.receiveShadow = material !== ink; parent.add(mesh); return mesh; };

  const up = new T.Vector3(0, 1, 0);
  const cups = [];
  for (const side of [-1, 1]) {
    const cup = new T.Group();
    const out = new T.Vector3(CUP.face[0] * side, CUP.face[1], CUP.face[2]).normalize();
    // the face looks along y; keep the sign upright
    const top = up.clone().addScaledVector(out, -out.y).normalize();
    cup.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3().crossVectors(out, top.clone().negate()), out, top.clone().negate()));
    cup.position.set(CUP.x * side, CUP.y, CUP.z);
    for (const [shape, material] of [[cushion, black], [body, shell], [ring, orange], [face, coral], [hub, orange]]) put(cup, shape, material);
    for (const shape of [cushion, body, ring]) put(cup, outline(shape), ink);
    const mark = put(cup, sign, cream, false);
    mark.rotation.x = -Math.PI / 2;
    mark.position.y = .0127;
    group.add(cup);
    cup.updateMatrix();
    cups.push({ cup, home: cup.position.clone(), give: new T.Vector3(GIVE[0] * side, GIVE[1], GIVE[2]).normalize(), turn: cup.quaternion.clone().invert(), jaw: [], push: 0, speed: 0 });
  }

  // The band: a flat strap from cup to cup behind her neck, between it and her hair.
  const half = [[.0745, .6170, .0800], [.0810, .6270, .0600], [.0830, .6390, .0280], [.0770, .6490, -.0160], [.0520, .6560, -.0500], [0, .6590, -.0640]];
  const path = new T.CatmullRomCurve3([...half.map(([x, y, z]) => new T.Vector3(-x, y, z)), ...half.slice(0, -1).reverse().map(([x, y, z]) => new T.Vector3(x, y, z))]);
  const strap = (tall, thick, from = 0, to = 1, steps = 72) => {
    const at = [], index = [], n = 12;
    for (let j = 0; j <= steps; j++) {
      const t = from + (to - from) * j / steps, p = path.getPointAt(t), along = path.getTangentAt(t);
      const out = new T.Vector3().crossVectors(along, up).normalize(), high = new T.Vector3().crossVectors(out, along).normalize();
      const end = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(j / steps * 2 - 1), 40)));
      for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), q = v => Math.sign(v) * Math.pow(Math.abs(v), .55); const w = p.clone().addScaledVector(out, q(c) * thick * end).addScaledVector(high, q(s) * tall * end); at.push(w.x, w.y, w.z); }
    }
    for (let j = 0; j < steps; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; index.push(a, a + n, b, b, a + n, b + n); }
    const shape = new T.BufferGeometry();
    shape.setAttribute('position', new T.BufferAttribute(new Float32Array(at), 3));
    shape.setIndex(index);
    shape.computeVertexNormals();
    return shape;
  };
  const band = strap(.0085, .0026);
  put(group, band, shell);
  put(group, outline(band), ink);
  for (const [from, to] of [[.045, .155], [.845, .955]]) put(group, strap(.0098, .0036, from, to, 20), orange);

  const carrier = new T.Group();
  carrier.matrixAutoUpdate = false;
  carrier.matrix.copy(inverse);
  carrier.add(group);
  bone.add(carrier);

  // the part of her jaw that can reach each cup, thinned out to a small cloud of points
  if (figure) {
    const at = figure.geometry.attributes.position, bones = figure.geometry.attributes.skinIndex, weights = figure.geometry.attributes.skinWeight;
    const headIndex = figure.skeleton.bones.indexOf(head);
    const drawn = new Set(figure.geometry.index.array);
    for (const one of cups) {
      const cells = new Set();
      for (let i = 0; i < at.count; i++) {
        const x = at.getX(i), y = at.getY(i), z = at.getZ(i);
        if (!drawn.has(i) || y > .715 || y < .650 || z < .02 || x * Math.sign(one.home.x) < -.045 || bones.getX(i) !== headIndex && bones.getY(i) !== headIndex || Math.max(weights.getX(i), weights.getY(i)) < .9) continue;
        if (Math.hypot(x - one.home.x, y - one.home.y, z - one.home.z) > .115) continue;
        const cell = [x, y, z].map(v => Math.round(v / .008)).join();
        if (!cells.has(cell)) { cells.add(cell); one.jaw.push(new T.Vector3(x, y, z)); }
      }
    }
  }
  const between = new T.Matrix4();
  const spot = new T.Vector3();
  function needed(one) {
    let push = 0;
    for (let round = 0; round < 5; round++) {
      let near = 9;
      for (const point of one.jaw) {
        spot.copy(point).applyMatrix4(between).sub(one.home).addScaledVector(one.give, -push).applyQuaternion(one.turn);
        near = Math.min(near, cupDistance(spot.x, spot.y, spot.z));
      }
      if (near >= CLEAR) break;
      push += (CLEAR - near) * 1.15;
    }
    return Math.min(push, .030);
  }
  return {
    group,
    cups,
    update(dt) {
      if (!head) return;
      carrier.updateWorldMatrix(true, false);
      head.updateWorldMatrix(true, false);
      // her head as seen from her chest, both at rest being the same place
      between.copy(carrier.matrixWorld).invert().multiply(head.matrixWorld).multiply(headInverse);
      for (const one of cups) {
        const want = needed(one);
        const steps = Math.max(1, Math.ceil(Math.min(dt, .1) * 200));
        const step = Math.min(dt, .1) / steps;
        for (let i = 0; i < steps; i++) { one.speed += ((want - one.push) * 520 - one.speed * 44) * step; one.push += one.speed * step; }
        if (!dt) { one.push = want; one.speed = 0; }
        // it may settle back slowly, but her chin never gets into it
        if (one.push < want) { one.push = want; one.speed = Math.max(0, one.speed); }
        one.cup.position.copy(one.home).addScaledVector(one.give, one.push);
      }
    },
  };
}
