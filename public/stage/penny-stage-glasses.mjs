import * as T from './engine.mjs?v=25';

// The thin glasses her sprites put on when she is thinking something through. They slide
// down from her fringe and go back up when she is done.
// The top rim runs just under her lashes, also seen from a little below, as when she sits.
const EYE = { x: .0545, y: .7225, wide: .0440, tall: .0215 };

export function createGlasses(head, headInverse) {
  const group = new T.Group();
  group.name = 'Thinking glasses';
  const frame = new T.MeshStandardMaterial({ color: 0x14121a, roughness: .35, metalness: .5 });
  // the lenses follow the curve of her face
  const depth = x => .1560 - x * x * 3.2;
  const parts = [];
  const tube = (points, radius, closed = false) => parts.push(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(at => new T.Vector3(...at)), closed, 'catmullrom', .5), 60, radius, 6, closed));
  const corner = (side, a) => { const c = Math.cos(a), s = Math.sin(a); const n = 5; const x = side * EYE.x + Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * EYE.wide; return [x, EYE.y + Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * EYE.tall, depth(x)]; };
  for (const side of [-1, 1]) {
    tube(Array.from({ length: 32 }, (_, i) => corner(side, i / 32 * Math.PI * 2)), .00125, true);
    // heavier along the bottom, like the drawn ones
    tube(Array.from({ length: 15 }, (_, i) => corner(side, Math.PI * (1.08 + i / 14 * .84))), .0019);
    const edge = side * (EYE.x + EYE.wide);
    tube([[edge, EYE.y + .008, depth(edge)], [side * .1080, EYE.y + .009, .098], [side * .1130, EYE.y + .006, .045]], .0015);
  }
  const inner = EYE.x - EYE.wide;
  tube([[-inner, EYE.y + .003, depth(inner)], [0, EYE.y + .0075, depth(0) + .002], [inner, EYE.y + .003, depth(inner)]], .0014);
  const rims = new T.Mesh(T.mergeGeometries(parts), frame);
  const lens = [];
  for (const side of [-1, 1]) {
    const g = new T.PlaneGeometry(EYE.wide * 2 - .002, EYE.tall * 2 - .002, 8, 1);
    const at = g.attributes.position;
    for (let i = 0; i < at.count; i++) { const x = at.getX(i) + side * EYE.x; at.setXYZ(i, x, at.getY(i) + EYE.y, depth(x)); }
    lens.push(g);
  }
  const shine = { value: 0 };
  const glass = new T.Mesh(T.mergeGeometries(lens), new T.ShaderMaterial({ uniforms: { shine }, transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 v; uniform float shine; void main(){ float s = v.x * 1.9 - v.y * .55; float a = .07 + .16 * smoothstep(.50, .53, s) * smoothstep(.78, .75, s) + .13 * smoothstep(.84, .86, s) * smoothstep(.95, .93, s); float sweep = exp(-pow((s - shine * 4.0 + 1.0) * 5.0, 2.0)); gl_FragColor = vec4(vec3(.93, .96, 1.0), a + .55 * sweep); }' }));
  glass.renderOrder = 5;
  group.add(rims, glass);
  // drawn in the space of her resting body, carried by her head
  const carrier = new T.Group();
  carrier.matrixAutoUpdate = false;
  carrier.matrix.copy(headInverse);
  carrier.add(group);
  head.add(carrier);
  group.visible = false;
  let worn = 0;
  let speed = 0;
  let since = 0;
  return {
    get worn() { return worn; },
    update(dt, on) {
      // In small steps, so a slow picture never leaves them hanging halfway.
      for (let left = Math.min(dt, 1); left > 0; left -= .02) {
        const step = Math.min(left, .02);
        speed += ((on ? 1 : 0) - worn) * 90 * step - speed * 16 * step;
        worn = Math.min(1.08, Math.max(0, worn + speed * step));
      }
      since = on && worn > .8 ? since + dt : 0;
      shine.value = (since * .8) % 7;
      group.visible = worn > .03;
      group.position.set(0, (1 - worn) * .060, (1 - worn) * .012);
      group.scale.setScalar(.80 + .20 * Math.min(1, worn));
      group.position.y += (1 - group.scale.y) * EYE.y;
    },
    put(on) { worn = on ? 1 : 0; speed = 0; this.update(0, on); },
  };
}
