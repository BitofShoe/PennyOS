import * as T from './engine.mjs?v=20';

// Penny's service bay. The desk, fan, heatsink, CRT and console are modelled; this
// file opens the back wall onto the board outside, fills the bay in around her, and
// keeps it alive. Light in the room follows what she is doing.

const NOISE = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;
const WINDOW = { left: -.58, right: .46, low: .40, high: 1.16 };

function seeded(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}

function vista(pulse) {
  const group = new T.Group();
  const sky = new T.Mesh(new T.PlaneGeometry(26, 9), new T.ShaderMaterial({ uniforms: pulse, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 v; uniform vec3 signal; uniform float time; ${NOISE}
      void main(){
        float h = (v.y - .5) * 9.0;
        vec3 c = mix(vec3(.060, .128, .205), vec3(.012, .020, .050), smoothstep(-.1, 2.6, h));
        c += vec3(.215, .070, .160) * exp(-abs(h - .10) * 2.3) * (.7 + .3 * sin(v.x * 9.0));
        c += signal * .16 * exp(-abs(h) * 1.7);
        vec2 g = floor(v * vec2(260.0, 90.0)); float s = hash(g);
        c += vec3(.55, .70, .95) * step(.9935, s) * smoothstep(.5, 1.6, h) * (.35 + .35 * sin(time * (1.0 + s * 3.0) + s * 40.0)) * step(length(fract(v * vec2(260.0, 90.0)) - .5), .22);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }` }));
  sky.position.set(0, .75, -10.4);
  group.add(sky);

  const ground = new T.Mesh(new T.PlaneGeometry(15, 9.2), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `varying vec3 w; uniform vec3 signal; uniform float time; uniform float busy; ${NOISE}
      void main(){
        float far = smoothstep(-1.6, -9.5, w.z);
        float jog = .5 * (smoothstep(.0, 1.0, fract(w.z * .23)) - .5) * step(.5, hash(vec2(floor(w.z * .23), 3.0)));
        float x = (w.x + jog * .35) * 5.0, lane = floor(x), f = abs(fract(x) - .5);
        float aa = fwidth(x);
        float line = (1.0 - smoothstep(.045, .045 + aa * 1.5, f)) * step(.28, hash(vec2(lane, 1.0)));
        float seed = hash(vec2(lane, 7.0));
        float run = fract(w.z * .11 * (.7 + seed) + time * (.05 + .10 * seed) * (1.0 + busy * 2.2) + seed * 9.0);
        float dash = smoothstep(.86, .985, run) * step(run, .99);
        vec3 c = vec3(.016, .040, .056);
        c += vec3(.050, .125, .135) * line * (1.0 - .5 * far);
        vec3 hue = seed > .72 ? vec3(1.0, .52, .22) : seed > .45 ? vec3(.92, .28, .72) : signal * 1.7;
        c += hue * dash * line * 1.15;
        c = mix(c, vec3(.125, .110, .170) + signal * .10, far * .85);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }` }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, .20, -5.6);
  group.add(ground);

  // Chips, capacitors and heatsinks stand in for a skyline.
  const random = seeded(41);
  const places = [];
  for (let row = 0; row < 11; row++) {
    const z = -1.75 - row * .74;
    const count = 9 + row;
    for (let i = 0; i < count; i++) {
      const spread = 1.35 + row * .42;
      const x = ((i + .5) / count * 2 - 1) * spread + (random() - .5) * .16;
      if (random() < .20) continue;
      const tall = random();
      const near = 1 - row / 11;
      let height = (.10 + tall * tall * (.42 + row * .13));
      if (near > .7) height = Math.min(height, .30);
      // Keep the sky open behind her head.
      if (Math.abs(x + .05 + z * .03) < .36 + row * .05) height = Math.min(height, .24 + row * .03);
      const width = .10 + random() * .17 * (1 + row * .07);
      places.push([x, .20 + height / 2, z + (random() - .5) * .3, width, height, width * (.7 + random() * .5)]);
    }
  }
  const city = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: `varying vec3 n, w, size; varying vec2 v; varying float seed; ${NOISE}
      void main(){ n = normal; v = uv; vec4 p = instanceMatrix * vec4(position, 1.0); w = (modelMatrix * p).xyz;
        size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        seed = hash(instanceMatrix[3].xz); gl_Position = projectionMatrix * viewMatrix * modelMatrix * p; }`,
    fragmentShader: `varying vec3 n, w, size; varying vec2 v; varying float seed; uniform vec3 signal; uniform float time, busy; ${NOISE}
      void main(){
        float far = smoothstep(-1.4, -9.0, w.z);
        float up = step(.5, n.y), side = 1.0 - up;
        vec3 body = mix(vec3(.028, .044, .070), vec3(.050, .052, .092), seed);
        vec3 c = body * (up * 1.9 + side * (.65 + .55 * step(.5, abs(n.x))));
        vec2 cell = vec2(v.x * max(2.0, floor((abs(n.x) > .5 ? size.z : size.x) * 34.0)), v.y * max(2.0, floor(size.y * 34.0)));
        vec2 id = floor(cell), q = abs(fract(cell) - .5);
        float on = step(.70, hash(id + seed * 71.0)), blink = step(.94, hash(id + floor(time * (1.0 + busy * 5.0) + seed * 9.0)));
        float pane = side * smoothstep(.36, .26, max(q.x, q.y)) * max(on, blink) * step(.02, v.y);
        vec3 warm = seed > .66 ? vec3(1.0, .60, .30) : seed > .36 ? vec3(.40, .78, .98) : vec3(.92, .42, .78);
        c += warm * pane * .50 * (1.0 - .45 * far);
        c += (signal * .9 + .05) * side * smoothstep(.95, 1.0, v.y) * .75;
        c = mix(c, vec3(.125, .110, .170) + signal * .10, far * .80);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }` }), places.length);
  const matrix = new T.Matrix4();
  places.forEach(([x, y, z, w, h, d], index) => {
    matrix.makeScale(w, h, d).setPosition(x, y, z);
    city.setMatrixAt(index, matrix);
  });
  city.frustumCulled = false;
  group.add(city);
  return group;
}

function rugTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d');
  const ring = (radius, color) => { g.fillStyle = color; g.beginPath(); g.arc(256, 256, radius, 0, 7); g.fill(); };
  ring(256, '#ef7a34'); ring(240, '#3a2036'); ring(214, '#b23a78'); ring(206, '#46263f');
  g.strokeStyle = '#8c3f66'; g.lineWidth = 6; g.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    const at = (r, t) => [256 + Math.cos(t) * r, 256 + Math.sin(t) * r];
    g.beginPath(); g.moveTo(...at(116, a)); g.lineTo(...at(150, a)); g.lineTo(...at(182, a + .12)); g.stroke();
    g.fillStyle = i % 3 ? '#d8608f' : '#f3a057'; g.beginPath(); g.arc(...at(186, a + .13), 7, 0, 7); g.fill();
  }
  ring(104, '#ef7a34'); ring(95, '#5a2c48');
  g.fillStyle = '#f3a057'; g.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 30 : 66; const a = i / 10 * Math.PI * 2 - Math.PI / 2; g.lineTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r); }
  g.fill();
  // woven texture
  const pixels = g.getImageData(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * 4; const weave = ((x >> 1) + (y >> 1)) % 2 ? 9 : -9;
    for (let k = 0; k < 3; k++) pixels.data[i + k] += weave;
  }
  g.putImageData(pixels, 0, 0);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function glowPoints(points, uniforms, { size, soft = 2.2 }) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(points.flatMap(p => p.at)), 3));
  geometry.setAttribute('tint', new T.BufferAttribute(new Float32Array(points.flatMap(p => p.color)), 3));
  geometry.setAttribute('seed', new T.BufferAttribute(new Float32Array(points.map(p => p.seed)), 1));
  const cloud = new T.Points(geometry, new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: `attribute vec3 tint; attribute float seed; varying vec3 c; uniform float time, pixels;
      void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); c = tint * (.72 + .28 * sin(time * (1.1 + seed) + seed * 30.0));
        gl_PointSize = ${size.toFixed(4)} * pixels / -p.z; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 c; void main(){ float d = length(gl_PointCoord - .5) * 2.0; gl_FragColor = vec4(c * pow(max(0.0, 1.0 - d), ${soft.toFixed(2)}), 1.0); }` }));
  cloud.frustumCulled = false;
  return cloud;
}

function dustMotes(uniforms) {
  const random = seeded(7);
  const count = 90;
  const at = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    at[i * 3] = random() * 3.2 - 1.6; at[i * 3 + 1] = random() * 1.3; at[i * 3 + 2] = random() * 1.5 - .62; seed[i] = random();
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(at, 3));
  geometry.setAttribute('seed', new T.BufferAttribute(seed, 1));
  const cloud = new T.Points(geometry, new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: `attribute float seed; varying float a; varying vec3 c; uniform float time, pixels;
      void main(){ vec3 p = position; float t = time * (.35 + seed * .4) + seed * 60.0;
        p.x += .07 * sin(t * .7) + .03 * sin(t * 1.9); p.z += .05 * cos(t * .5);
        p.y = mod(p.y + time * (.006 + .012 * seed), 1.3);
        vec4 v = modelViewMatrix * vec4(p, 1.0);
        a = smoothstep(0.0, .16, p.y) * smoothstep(1.3, 1.08, p.y) * (.30 + .70 * pow(.5 + .5 * sin(t * 1.3), 2.0));
        c = mix(vec3(1.0, .74, .48), vec3(.50, .80, 1.0), smoothstep(-.5, .6, p.x));
        gl_PointSize = (.0055 + .0055 * seed) * pixels / -v.z; gl_Position = projectionMatrix * v; }`,
    fragmentShader: 'varying float a; varying vec3 c; void main(){ float d = length(gl_PointCoord - .5) * 2.0; gl_FragColor = vec4(c * a * .42 * pow(max(0.0, 1.0 - d), 1.6), 1.0); }' }));
  cloud.frustumCulled = false;
  return cloud;
}

function steam(uniforms) {
  const plume = new T.Mesh(new T.PlaneGeometry(.075, .15, 1, 12), new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false,
    vertexShader: `varying vec2 v; uniform float time; void main(){ v = uv; vec3 p = position; p.x += .013 * uv.y * sin(uv.y * 7.0 - time * 1.5); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `varying vec2 v; uniform float time;
      float wisp(float x, float s) { float c = .5 + .20 * sin(v.y * 6.5 - time * 1.2 + s) * v.y + (s - 1.5) * .10; return exp(-pow((x - c) / (.045 + .085 * v.y), 2.0)); }
      void main(){ float a = (wisp(v.x, .4) + wisp(v.x, 2.6) * .8) * smoothstep(0.0, .16, v.y) * pow(1.0 - v.y, 1.35);
        a *= .72 + .28 * sin(v.y * 16.0 - time * 3.2); gl_FragColor = vec4(1.0, .93, .92, clamp(a * .30, 0.0, .34)); }` }));
  plume.renderOrder = 5;
  return plume;
}

function lightShaft(width, color, uniforms) {
  const shaft = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShaderMaterial({ uniforms: { ...uniforms, tone: { value: new T.Color(color) } }, transparent: true, depthWrite: false,
    side: T.DoubleSide, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: 'varying vec2 v; void main(){ v = uv; vec3 p = position; p.x *= mix(1.75, 1.0, uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'varying vec2 v; uniform vec3 tone; uniform float time; void main(){ float edge = smoothstep(0.0, .34, v.x) * smoothstep(1.0, .66, v.x); gl_FragColor = vec4(tone * edge * pow(v.y, 1.7) * (.092 + .010 * sin(time * .7 + v.x * 9.0)), 1.0); }' }));
  shaft.scale.set(width, .92, 1);
  return shaft;
}

// Joins still pieces that share a material, so the detail costs very few draw calls.
function mergeStill(root, keep) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  root.traverse(node => {
    if (!node.isMesh || node.isSkinnedMesh || node.isInstancedMesh || !node.visible || !node.material.isMeshStandardMaterial) return;
    for (let up = node; up; up = up.parent) if (up.isBone || keep.has(up) || !up.visible) return;
    const key = `${node.material.uuid}|${node.castShadow}|${node.receiveShadow}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  });
  for (const nodes of groups.values()) {
    if (nodes.length < 2) continue;
    const textured = !!(nodes[0].material.map || nodes[0].material.normalMap || nodes[0].material.roughnessMap);
    const parts = nodes.map(node => {
      const source = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry;
      const part = new T.BufferGeometry();
      for (const name of ['position', 'normal', ...(textured ? ['uv'] : [])]) {
        const from = source.attributes[name];
        if (!from) return null;
        const values = new Float32Array(from.count * from.itemSize);
        for (let i = 0; i < from.count; i++) for (let k = 0; k < from.itemSize; k++) values[i * from.itemSize + k] = from.getComponent(i, k);
        part.setAttribute(name, new T.BufferAttribute(values, from.itemSize));
      }
      return part.applyMatrix4(node.matrixWorld);
    });
    if (parts.some(part => !part)) continue;
    const joined = new T.Mesh(T.mergeGeometries(parts), nodes[0].material);
    joined.name = `Bay • ${nodes[0].material.name || 'joined'}`;
    joined.castShadow = nodes[0].castShadow;
    joined.receiveShadow = nodes[0].receiveShadow;
    root.add(joined);
    for (const node of nodes) node.removeFromParent();
  }
}

export function furnishBay(root, { keep = [] } = {}) {
  const pulse = { time: { value: 0 }, busy: { value: 0 }, signal: { value: new T.Color(0x227c94) }, pixels: { value: 900 } };
  const material = (color, roughness = .7, metalness = .1, extra = {}) => new T.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const glow = (color, strength = 1.6) => new T.MeshStandardMaterial({ color: 0x090a10, emissive: color, emissiveIntensity: strength, roughness: .5 });
  const wall = material(0x44546b, .74, .16);
  const wallLow = material(0x36445a, .76, .16);
  const deep = material(0x182234, .82, .16);
  const trim = material(0x5b6c86, .52, .42);
  const copper = material(0xb8693c, .36, .82);
  const rubber = material(0x15161f, .82, 0);
  const add = (geometry, mat, x, y, z, shadow = false) => {
    const mesh = new T.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  const block = (mat, x, y, z, w, h, d, r = .008, shadow = false) => add(new T.RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, x, y, z, shadow);
  const pipe = (points, radius, mat, shadow = false) => add(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p))), 30, radius, 8), mat, 0, 0, 0, shadow);

  // Make room for the window: the heatsink and CRT go left, the fan goes right.
  for (const node of [...root.children]) {
    const name = node.name.replaceAll('_', ' ');
    if (/^GPU wall • (ceramic wall|anodized chassis)/.test(name)) { node.visible = false; node.removeFromParent(); }
    else if (/^GPU • (VRAM bus|heatsink|CRT)/.test(name)) node.position.x -= .30;
    else if (/^GPU • (fan|rotor|mounting screw|screw slot|copper rotor)/.test(name) || name === 'CoolingRotor') node.position.x += .235;
  }

  const { left, right, low, high } = WINDOW;
  const middle = (left + right) / 2;
  // back wall round the opening
  for (const [x0, x1] of [[-1.20, -.885], [-.873, left]]) block(wall, (x0 + x1) / 2, .78, -.722, x1 - x0, .98, .06);
  for (const [x0, x1] of [[right, .985], [.997, 1.38]]) block(wall, (x0 + x1) / 2, .78, -.722, x1 - x0, .98, .06);
  for (let i = 0; i < 4; i++) { const w = 2.58 / 4; block(wallLow, -1.20 + w * (i + .5), .195, -.722, w - .012, .37, .06); }
  block(wallLow, middle, .325, -.724, right - left, .15, .058);
  block(wall, middle, high + .055, -.722, right - left, .11, .06);
  block(deep, 0, .097, -.612, 3.6, .19, .18, .016);
  block(deep, 0, 1.262, -.556, 4.9, .085, .57, .012);
  for (const x of [-1.26, 1.31]) block(deep, x, .646, -.46, .135, 1.286, .48, .023, true);

  // window frame and sill
  block(trim, left - .012, (low + high) / 2, -.690, .040, high - low + .06, .085, .012);
  block(trim, right + .012, (low + high) / 2, -.690, .040, high - low + .06, .085, .012);
  block(trim, middle, high + .012, -.690, right - left + .06, .040, .085, .012);
  block(trim, middle, low - .010, -.655, right - left + .13, .030, .175, .012);
  const strip = glow(0x46cfe8, 1.25);
  strip.name = 'Bay signal strip';
  block(strip, middle, high - .013, -.672, right - left - .02, .006, .006, .002);
  block(strip, middle, low - .029, -.572, right - left + .06, .005, .005, .002);
  for (const x of [left + .035, right - .035]) for (const y of [low + .04, high - .04]) add(new T.CylinderGeometry(.007, .007, .012, 10).rotateX(Math.PI / 2), copper, x + (x < 0 ? -.047 : .047), y, -.646);
  const outside = vista(pulse);
  root.add(outside);

  // sill: her coin stack and a plant that likes warm air
  const coin = new T.CylinderGeometry(.024, .024, .007, 22);
  [[0, 0], [.004, .003], [-.003, 0], [.005, -.002], [0, .002], [-.002, 0]].forEach(([dx, dz], i) => add(coin, copper, -.505 + dx, low + .009 + i * .0074, -.610 + dz));
  add(new T.CylinderGeometry(.024, .024, .007, 22).rotateX(1.24).rotateZ(.2), copper, -.452, low + .027, -.602);
  add(new T.CylinderGeometry(.034, .026, .054, 18), material(0xd9d2cb, .6, 0), .385, low + .032, -.615);
  add(new T.CylinderGeometry(.031, .031, .006, 18), material(0x2a1c1c, .95, 0), .385, low + .058, -.615);
  const leaf = material(0x4fae72, .62, 0, { side: T.DoubleSide });
  const blade = new T.SphereGeometry(1, 10, 8);
  const random = seeded(19);
  for (let i = 0; i < 17; i++) {
    const turn = i * 2.4; const lean = .22 + (i / 17) * .95; const long = .044 + random() * .026;
    const mesh = add(blade, leaf, .385 + Math.cos(turn) * Math.sin(lean) * long * .8, low + .062 + Math.cos(lean) * long * .8, -.615 + Math.sin(turn) * Math.sin(lean) * long * .8);
    mesh.scale.set(.0125, long * .62, .0045);
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(Math.cos(turn) * Math.sin(lean), Math.cos(lean), Math.sin(turn) * Math.sin(lean)));
  }

  // drive rack on the left: its lamps show real activity
  const lamps = [];
  block(deep, -1.005, .235, -.50, .345, .47, .26, .016, true);
  for (let i = 0; i < 5; i++) {
    const y = .060 + i * .086;
    block(trim, -1.005, y, -.366, .305, .072, .020, .006);
    block(rubber, -1.040, y, -.354, .190, .036, .006, .003);
    block(copper, -.876, y, -.352, .012, .046, .012, .004);
    for (let k = 0; k < 3; k++) lamps.push([-.912 - k * .013, y + .020, -.354, i * 3 + k]);
  }
  const lampMesh = new T.InstancedMesh(new T.BoxGeometry(.0075, .0050, .004), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: 'attribute float seed; varying float s; void main(){ s = seed; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying float s; uniform float time, busy; uniform vec3 signal; ${NOISE}
      void main(){ float on = step(mix(.80, .34, busy), hash(vec2(s, floor(time * mix(2.2, 13.0, busy) + s * 1.7)))); float k = mod(s, 3.0);
        vec3 c = k < .5 ? vec3(.36, 1.0, .62) : k < 1.5 ? vec3(1.0, .64, .24) : signal * 2.0; gl_FragColor = vec4(c * mix(.12, 1.0, k < .5 ? max(on, .6) : on), 1.0);
        #include <colorspace_fragment>
      }` }), lamps.length);
  const spot = new T.Matrix4();
  lamps.forEach(([x, y, z], i) => lampMesh.setMatrixAt(i, spot.makeTranslation(x, y, z)));
  lampMesh.geometry.setAttribute('seed', new T.InstancedBufferAttribute(new Float32Array(lamps.map(l => l[3])), 1));
  root.add(lampMesh);

  // cables
  pipe([[-1.19, 1.24, -.42], [-1.15, .98, -.47], [-1.17, .70, -.52], [-1.11, .47, -.52]], .013, rubber);
  pipe([[-1.10, 1.24, -.40], [-1.12, 1.03, -.50], [-1.15, .74, -.55], [-1.05, .47, -.55]], .009, material(0xc86a34, .6, .05));
  pipe([[1.21, 1.24, -.40], [1.15, 1.02, -.52], [1.17, .74, -.56], [1.10, .44, -.58], [1.00, .30, -.56]], .012, rubber);
  pipe([[1.13, 1.24, -.42], [1.12, 1.07, -.55], [1.15, .82, -.60], [1.13, .36, -.60]], .008, material(0x8d3a6e, .6, .05));
  pipe([[.98, .012, -.30], [1.10, .010, -.16], [1.22, .010, -.30], [1.30, .012, -.62]], .009, rubber);

  // neighbouring bays keep the edges of a wide window from falling into the dark
  for (const side of [-1, 1]) {
    block(wallLow, side * 1.98 + .02, .66, -.80, 1.12, 1.22, .06);
    block(deep, side * 1.98, .097, -.68, 1.2, .19, .18, .016);
    block(deep, side * 4.1, .66, -.82, 3.1, 1.6, .06);
    block(deep, side * 3.55, -.030, .60, 3.5, .04, 3.2);
  }
  const bars = [];
  for (let i = 0; i < 5; i++) {
    const x = 1.53 + i * .155;
    block(deep, x, .62, -.62, .060, .92, .17, .010);
    block(trim, x, .60, -.532, .036, .74, .012, .004);
    bars.push([x, 1.095, -.60, i]);
    const x2 = -1.52 - i * .165;
    if (i < 4) {
      add(new T.CylinderGeometry(.052, .052, .70, 22), material(0x233049, .4, .5), x2, .56, -.62);
      add(new T.CylinderGeometry(.053, .053, .030, 22), copper, x2, .915, -.62);
      add(new T.CylinderGeometry(.053, .053, .022, 22), trim, x2, .235, -.62);
    }
  }
  const barMesh = new T.InstancedMesh(new T.RoundedBoxGeometry(.062, .034, .19, 2, .012), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: 'varying float s, z; void main(){ s = instanceMatrix[3].x; z = position.z; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying float s, z; uniform float time; uniform vec3 signal; void main(){ float w = .5 + .5 * sin(s * 3.6 - time * .8 + z * 9.0);
      vec3 c = mix(vec3(.95, .34, .56), vec3(1.0, .60, .26), w); c = mix(c * c * vec3(.62, .55, .60), signal * .8, .40); gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }` }), bars.length);
  bars.forEach(([x, y, z], i) => barMesh.setMatrixAt(i, spot.makeTranslation(x, y, z)));
  root.add(barMesh);

  // string lights over the window
  const sag = (a, b, drop) => Array.from({ length: 9 }, (_, i) => { const t = i / 8; return [a + (b - a) * t, 1.150 - drop * 4 * t * (1 - t), -.615]; });
  const swags = [sag(-.62, -.05, .070), sag(-.05, .50, .082)];
  const wire = material(0x20222c, .8, 0);
  const bulbs = [];
  for (const swag of swags) {
    pipe(swag, .0022, wire);
    for (const [i, at] of swag.entries()) if (i % 2) bulbs.push([at[0], at[1] - .013, at[2]]);
  }
  const hues = [[1, .66, .32], [1, .48, .50], [1, .80, .50], [.98, .52, .78]];
  const bulbMesh = new T.InstancedMesh(new T.SphereGeometry(.0085, 12, 10), new T.MeshBasicMaterial({ toneMapped: false }), bulbs.length);
  bulbs.forEach((at, i) => { bulbMesh.setMatrixAt(i, spot.makeTranslation(...at)); bulbMesh.setColorAt(i, new T.Color().setRGB(...hues[i % 4].map(c => .35 + c * .65))); });
  root.add(bulbMesh);
  root.add(glowPoints(bulbs.map((at, i) => ({ at: [at[0], at[1], at[2] + .012], color: hues[i % 4].map(c => c * .34), seed: i / bulbs.length })), pulse, { size: .115 }));

  // light under the ceiling tubes
  const shafts = [[-.87, .52, 0xffa766], [.49, .46, 0x8fd8ff], [1.00, .44, 0x5aa9e6]].map(([x, w, color]) => {
    const shaft = lightShaft(w, color, pulse);
    shaft.position.set(x, .725, -.47);
    root.add(shaft);
    return shaft;
  });

  // rug
  const rug = add(new T.CircleGeometry(.43, 56).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ map: rugTexture(), roughness: .96, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .03, .0045, .05);
  rug.name = 'Bay rug';
  add(new T.CylinderGeometry(.432, .436, .0045, 56, 1, true), material(0xc2602b, .95, 0), .03, .0022, .05);

  const dust = dustMotes(pulse);
  root.add(dust);
  const plume = steam(pulse);
  plume.visible = false;
  root.add(plume);

  mergeStill(root, new Set(keep));

  return {
    pulse,
    plume,
    strip,
    update(dt, { signal, busy }) {
      pulse.time.value += dt;
      pulse.signal.value.copy(signal);
      pulse.busy.value += (busy - pulse.busy.value) * (1 - Math.exp(-dt * 2.4));
      strip.emissive.copy(signal).multiplyScalar(1.6);
    },
    resize(height, fov) { pulse.pixels.value = height / (2 * Math.tan(fov * Math.PI / 360)); },
    shafts,
  };
}
