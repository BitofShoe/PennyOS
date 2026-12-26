import * as T from './engine.mjs?v=26';

// The things Penny picks up, sits on and works with. Every prop knows where it rests
// and how it gets to her, so the renderer only says what it wants to be out.

// Where hands go, measured on the props themselves (before their scale).
const KEYS = { top: .0048, pad: .0004, wrist: [.041, .045, -.062], thumb: [.018, -.004, .0090] };
const GRIP = { back: .0065, pad: .0003, wrist: [.079, -.028, -.030], dir: [-.08, .42, .90], palm: [-1, 0, -.22], fan: .05, stick: [.047, .010, -.0150] };

export const SEAT = { x: 0, z: -.132 };
export const HATCH = { x: .498, z: .047 };
const LAPTOP = 1.12;
const GAME = 1.16;
const PLANT = new T.Vector3(.385, .475, -.60);

const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
// Lift furniture props clear of the desk, then land with zero velocity.
// A linear clock on the arc used to stop the wrists in a single frame.
export function carryArc(progress) {
  const s = Math.sin(Math.PI * clamp(progress, 0, 1));
  return s * s;
}
const window01 = (t, a, b, c, d) => smooth((t - a) / (b - a)) * (1 - smooth((t - c) / (d - c)));
// a little past the mark and back: things land with some life in them
const settle = x => { const t = clamp(x, 0, 1) - 1; return 1 + 2.1 * t * t * t + 1.1 * t * t; };

function picture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function seeded(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}

const CODE_COLORS = ['#ffb36b', '#7fe3ff', '#ff86c3', '#a6f0b2', '#c7b8ff', '#8fa3c4'];
function codePicture() {
  return picture(256, 512, (g, w, h) => {
    const random = seeded(12);
    g.fillStyle = '#0b1020';
    g.fillRect(0, 0, w, h);
    let indent = 0;
    for (let y = 8; y < h - 6; y += 13) {
      if (random() < .14) { indent = 0; continue; }
      indent = clamp(indent + Math.floor(random() * 3) - 1, 0, 4);
      let x = 12 + indent * 16;
      for (let i = 0; i < 2 + random() * 4 && x < w - 40; i++) {
        const long = 12 + random() * 46;
        g.fillStyle = CODE_COLORS[Math.floor(random() * CODE_COLORS.length)];
        g.globalAlpha = .9;
        g.fillRect(x, y, Math.min(long, w - x - 10), 5);
        x += long + 8;
      }
    }
    g.globalAlpha = 1;
  });
}

function lidPicture(lights) {
  const heart = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
  return picture(256, 168, (g, w, h) => {
    g.fillStyle = lights ? '#000' : '#2b3040';
    g.fillRect(0, 0, w, h);
    if (!lights) {
      g.fillStyle = '#ef7a34'; g.beginPath(); g.moveTo(0, h); g.lineTo(0, 118); g.lineTo(74, h); g.fill();
      g.fillStyle = '#b23a78'; g.beginPath(); g.moveTo(0, 112); g.lineTo(0, 98); g.lineTo(92, h); g.lineTo(80, h); g.fill();
      g.save(); g.translate(206, 34); g.rotate(.22); g.fillStyle = '#efe6dc'; g.fillRect(-26, -16, 52, 32); g.fillStyle = '#2b3040'; g.font = '700 17px Segoe UI, sans-serif'; g.textAlign = 'center'; g.fillText('GPU', 0, 6); g.restore();
      g.fillStyle = '#4fae72'; g.beginPath(); g.arc(210, 128, 15, 0, 7); g.fill();
      g.fillStyle = '#f7e6a1'; g.beginPath(); g.arc(205, 125, 3, 0, 7); g.arc(215, 125, 3, 0, 7); g.fill();
      g.strokeStyle = '#3a4258'; g.lineWidth = 5; g.strokeRect(2, 2, w - 4, h - 4);
    }
    g.fillStyle = lights ? '#ff8fc4' : '#ffb7d6';
    heart.forEach((row, y) => [...row].forEach((cell, x) => { if (cell === 'X') g.fillRect(w / 2 - 35 + x * 10, 50 + y * 10, 9, 9); }));
  });
}

// Backlit keys, brightest under her fingers.
function keyPicture() {
  return picture(512, 216, (g, w, h) => {
    const random = seeded(31);
    g.fillStyle = '#0c1322';
    g.fillRect(0, 0, w, h);
    const rows = [[13, 0], [13, 10], [12, 18], [11, 30]];
    rows.forEach(([count, inset], row) => {
      const wide = (w - 16 - inset * 2) / count;
      for (let i = 0; i < count; i++) {
        const hot = random();
        g.fillStyle = hot > .93 ? '#ff9a5e' : hot > .87 ? '#ff7fbb' : `hsl(${192 + row * 5} 62% ${40 + random() * 9}%)`;
        g.beginPath(); g.roundRect(8 + inset + i * wide + 2, 8 + row * 41, wide - 5, 35, 6); g.fill();
        g.fillStyle = 'rgba(8,14,26,.72)';
        g.beginPath(); g.roundRect(8 + inset + i * wide + 5, 10 + row * 41, wide - 11, 27, 5); g.fill();
        g.fillStyle = 'rgba(150,235,255,.85)';
        g.fillRect(8 + inset + i * wide + wide / 2 - 6, 20 + row * 41, 7, 7);
      }
    });
    g.fillStyle = '#4fb9d6';
    g.beginPath(); g.roundRect(142, 174, 228, 32, 6); g.fill();
    g.fillStyle = 'rgba(8,14,26,.72)';
    g.beginPath(); g.roundRect(145, 176, 222, 25, 5); g.fill();
  });
}

function glyphPicture() {
  return picture(256, 128, g => {
    g.clearRect(0, 0, 256, 128);
    g.fillStyle = '#fff';
    g.font = '700 46px Consolas, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    ['{ }', '0', '1', ';', '</>', '+=', '♥', '#'].forEach((mark, i) => { g.font = `700 ${mark.length > 1 ? 32 : 48}px Consolas, monospace`; g.fillText(mark, 32 + i % 4 * 64, 32 + Math.floor(i / 4) * 64); });
  });
}

// Little marks that drift up off whatever she is hacking on.
function glyphs(count) {
  const random = seeded(77);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('seed', new T.BufferAttribute(Float32Array.from({ length: count * 4 }, () => random()), 4));
  const uniforms = { time: { value: 0 }, amount: { value: 0 }, pixels: { value: 900 }, origin: { value: new T.Vector3() }, spread: { value: new T.Vector2(.075, .02) }, sheet: { value: glyphPicture() } };
  const cloud = new T.Points(geometry, new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: `attribute vec4 seed; varying float a; varying vec2 cell; varying vec3 c; uniform float time, amount, pixels; uniform vec3 origin; uniform vec2 spread;
      void main(){ float life = fract(time * (.20 + seed.x * .16) + seed.y); vec3 p = origin;
        float way = seed.z < .5 ? -1.0 : 1.0; p.x += way * (spread.x + abs(seed.z * 2.0 - 1.0) * .045) * (1.0 + life * .8) + .012 * sin(time * 2.0 + seed.w * 20.0) * life;
        p.y += life * (.13 + seed.w * .11); p.z += (seed.w * 2.0 - 1.0) * spread.y + life * .03;
        a = smoothstep(0.0, .14, life) * smoothstep(1.0, .55, life) * step(seed.x, amount) * amount;
        float k = floor(fract(seed.y * 7.3 + floor(time * (.20 + seed.x * .16) + seed.y) * .37) * 8.0); cell = vec2(mod(k, 4.0), floor(k / 4.0));
        c = seed.z > .66 ? vec3(1.0, .60, .30) : seed.z > .33 ? vec3(.38, .86, 1.0) : vec3(1.0, .46, .74);
        vec4 v = modelViewMatrix * vec4(p, 1.0); gl_PointSize = (.017 + .012 * seed.w) * pixels / -v.z; gl_Position = projectionMatrix * v; }`,
    fragmentShader: `varying float a; varying vec2 cell; varying vec3 c; uniform sampler2D sheet;
      void main(){ vec2 q = (cell + gl_PointCoord) / vec2(4.0, 2.0); float ink = texture2D(sheet, vec2(q.x, 1.0 - q.y)).a; gl_FragColor = vec4(c * ink * a * .9, 1.0); }` }));
  cloud.frustumCulled = false;
  return cloud;
}

function sparks(count) {
  const random = seeded(5);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('seed', new T.BufferAttribute(Float32Array.from({ length: count * 4 }, () => random()), 4));
  const uniforms = { time: { value: 0 }, amount: { value: 0 }, pixels: { value: 900 }, origin: { value: new T.Vector3() } };
  const cloud = new T.Points(geometry, new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: `attribute vec4 seed; varying float a; uniform float time, amount, pixels; uniform vec3 origin;
      void main(){ float clock = time * 1.7 + seed.y * .22; float burst = step(.45, fract(sin(floor(clock) * 91.7) * 43.3)); float life = fract(clock) * 1.9;
        float turn = seed.x * 6.283; float push = .05 + seed.z * .16; vec3 p = origin + vec3(cos(turn) * push * life, (.10 + seed.w * .24) * life - .42 * life * life, sin(turn) * push * life);
        p.y = max(p.y, .006); a = burst * amount * smoothstep(1.0, .35, life) * step(life, 1.0); vec4 v = modelViewMatrix * vec4(p, 1.0); gl_PointSize = (.004 + .006 * seed.w) * pixels / -v.z; gl_Position = projectionMatrix * v; }`,
    fragmentShader: 'varying float a; void main(){ float d = length(gl_PointCoord - .5) * 2.0; gl_FragColor = vec4(vec3(1.0, .74, .40) * a * pow(max(0.0, 1.0 - d), 1.4) * 2.4, 1.0); }' }));
  cloud.frustumCulled = false;
  return cloud;
}

function screenMaterial(kind, uniforms) {
  return new T.ShaderMaterial({ uniforms: { ...uniforms, open: { value: 0 }, kind: { value: kind } }, transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false,
    vertexShader: 'varying vec2 v; uniform float open; void main(){ v = uv; vec3 p = position; p.y *= smoothstep(.25, 1.0, open); p.x *= smoothstep(0.0, .45, open); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: `varying vec2 v; uniform float open, time, kind; uniform vec3 signal;
      float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float box(vec2 p, vec2 a, vec2 b){ vec2 q = step(a, p) * step(p, b); return q.x * q.y; }
      void main(){
        vec2 e = min(v, 1.0 - v); float edge = 1.0 - smoothstep(.0, .016, min(e.x, e.y)); float body = .15 + .10 * v.y;
        float bar = box(v, vec2(0.0, .90), vec2(1.0)) * .35;
        float ink = 0.0; vec3 tint = vec3(.40, .85, 1.0);
        if (kind < .5) { float page = floor(time * .22); float y = v.y * 13.0 + fract(time * .22) * 4.0 * smoothstep(.0, .25, fract(time * .22)); float row = floor(y);
          ink = step(.30, fract(y)) * step(fract(y), .62) * step(.07, v.x) * step(v.x, .22 + .70 * hash(vec2(row, page))) * step(v.y, .86) * .62; tint = hash(vec2(row, 3.0)) > .74 ? vec3(1.0, .60, .32) : tint; }
        else if (kind < 1.5) { float a = box(v, vec2(.08, .50), vec2(.92, .84)); float wave = .60 + .13 * sin(v.x * 9.0 + time * .7) + .05 * sin(v.x * 23.0 - time); ink = a * (.22 + .5 * step(v.y, wave)); tint = mix(vec3(1.0, .45, .72), vec3(1.0, .66, .32), v.x);
          float r = floor(v.y * 12.0); ink += (1.0 - a) * step(.35, fract(v.y * 12.0)) * step(fract(v.y * 12.0), .62) * step(.08, v.x) * step(v.x, .35 + .5 * hash(vec2(r, 9.0))) * step(v.y, .44) * .5; }
        else { vec2 k = fract(v * vec2(11.0, 3.0)) - .5; vec2 id = floor(v * vec2(11.0, 3.0)); float hit = step(.93, hash(id + floor(time * 5.0))); ink = smoothstep(.42, .34, max(abs(k.x), abs(k.y))) * (.20 + hit); }
        float scan = .86 + .14 * sin(v.y * 220.0 - time * 9.0); float sweep = exp(-pow((v.y - fract(time * .35)) * 9.0, 2.0)) * .10;
        vec3 c = signal * (body + bar + edge * 1.5 + sweep) + tint * ink; float a = clamp(.34 + bar * .6 + edge * .6 + ink * .75, 0.0, .94); gl_FragColor = vec4(vec3(.012, .030, .052) + c * scan * 1.15, a * smoothstep(.1, 1.0, open)); }` });
}

export function createProps(root, { bones, pulse }) {
  const material = (color, roughness = .6, metalness = .1, extra = {}) => new T.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const glow = (color, strength = 1.5) => new T.MeshStandardMaterial({ color: 0x0a0a12, emissive: color, emissiveIntensity: strength, roughness: .5 });
  const navy = material(0x26304a, .62, .22);
  const steel = material(0x5b6c86, .48, .45);
  const copper = material(0xc4723f, .34, .82);
  const orange = material(0xe8742f, .62, .04);
  const plum = material(0xa8396f, .92, 0);
  const ink = material(0x1b1f2c, .55, .2);
  const amber = glow(0xff9a4d, 1.5);
  const teal = glow(0x46cfe8, 1.4);

  const rounded = (w, h, d, r, x = 0, y = 0, z = 0) => new T.RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)).translate(x, y, z);
  // One mesh per material keeps a detailed prop cheap to draw.
  const build = parts => {
    const group = new T.Group();
    for (const [mat, ...shapes] of parts) {
      const flat = shapes.map(shape => (shape.index ? shape.toNonIndexed() : shape));
      const mesh = new T.Mesh(flat.length > 1 ? T.mergeGeometries(flat) : flat[0], mat);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  };

  // ---- the seat: a memory chip with a cushion ----
  const pins = [];
  for (let i = 0; i < 6; i++) for (const side of [-1, 1]) {
    pins.push(rounded(.012, .034, .006, .002, -.066 + i * .0264, .028, side * .079));
    pins.push(rounded(.006, .034, .012, .002, side * .099, .028, -.050 + i * .020));
  }
  const seat = build([
    [navy, rounded(.196, .150, .156, .018, 0, .092, 0)],
    [copper, ...pins],
    [amber, rounded(.120, .005, .003, .001, 0, .134, .0785), rounded(.003, .005, .096, .001, .0985, .134, 0), rounded(.003, .005, .096, .001, -.0985, .134, 0)],
    [plum, rounded(.200, .056, .160, .026, 0, .193, 0)],
    [orange, rounded(.206, .010, .166, .005, 0, .176, 0)],
    [ink, rounded(.120, .030, .003, .003, 0, .088, .0782)],
  ]);
  seat.position.set(SEAT.x, 0, SEAT.z);
  root.add(seat);

  // ---- a side crate where her toys live ----
  const crateAt = { x: -.245, z: -.165 };
  const crate = build([
    [steel, rounded(.196, .246, .128, .010, 0, .123, 0), rounded(.150, .134, .070, .008, .006, .067, .096)],
    [ink, rounded(.150, .076, .004, .006, 0, .186, .064), rounded(.110, .070, .004, .006, .006, .070, .1315)],
    [orange, rounded(.198, .012, .130, .003, 0, .216, 0)],
    [teal, rounded(.050, .005, .003, .001, -.030, .206, .066)],
  ]);
  crate.position.set(crateAt.x, 0, crateAt.z);
  crate.rotation.y = .16;
  root.add(crate);

  // ---- laptop ----
  const code = codePicture();
  code.wrapT = T.RepeatWrapping;
  code.repeat.set(1, .36);
  const laptop = build([
    [ink, rounded(.172, .009, .114, .004)],
    [steel, rounded(.050, .0014, .026, .0006, 0, .0042, -.038)],
  ]);
  const keys = new T.Mesh(new T.PlaneGeometry(.156, .066).rotateX(-Math.PI / 2).rotateY(Math.PI), new T.MeshBasicMaterial({ map: keyPicture(), toneMapped: false }));
  keys.position.set(0, .0047, .014);
  laptop.add(keys);
  laptop.scale.setScalar(LAPTOP);
  const lid = new T.Group();
  lid.position.set(0, .0065, .055);
  const shellBack = new T.Mesh(new T.PlaneGeometry(.168, .108), material(0xffffff, .5, .2, { map: lidPicture(false), emissive: 0xffffff, emissiveMap: lidPicture(true), emissiveIntensity: 1.5 }));
  const lidBody = new T.Mesh(rounded(.172, .0055, .112, .0025, 0, .0028, -.056), ink);
  lidBody.castShadow = true;
  shellBack.rotation.set(-Math.PI / 2, 0, 0);
  shellBack.position.set(0, .0058, -.056);
  const display = new T.Mesh(new T.PlaneGeometry(.158, .098), new T.MeshBasicMaterial({ map: code, toneMapped: false }));
  display.rotation.set(Math.PI / 2, 0, 0);
  display.position.set(0, -.0002, -.056);
  lid.add(lidBody, shellBack, display);
  laptop.add(lid);
  root.add(laptop);

  // ---- handheld game ----
  const handheld = build([
    [ink, rounded(.074, .046, .010, .005)],
    [orange, rounded(.022, .048, .013, .008, -.047, 0, 0)],
    [plum, rounded(.022, .048, .013, .008, .047, 0, 0)],
    [steel, rounded(.0085, .0085, .005, .004, -.047, .010, -.0085), rounded(.0085, .0085, .005, .004, .047, .010, -.0085)],
    [amber, rounded(.005, .005, .002, .001, -.047, -.008, -.0068), rounded(.005, .005, .002, .001, .047, -.008, -.0068)],
  ]);
  const game = new T.Mesh(new T.PlaneGeometry(.064, .037), new T.MeshBasicMaterial({ color: 0x8ff0c8, toneMapped: false }));
  game.rotation.y = Math.PI;
  game.position.z = -.0055;
  handheld.add(game);
  handheld.scale.setScalar(GAME);
  root.add(handheld);

  // ---- things that appear in her hand ----
  const coin = build([[copper, new T.CylinderGeometry(.021, .021, .005, 26)], [amber, new T.CylinderGeometry(.0125, .0125, .0056, 20)]]);
  const can = build([
    [orange, new T.CylinderGeometry(.027, .031, .048, 24).translate(0, -.006, .020)],
    [copper, new T.TubeGeometry(new T.CatmullRomCurve3([[0, -.018, .046], [0, -.006, .078], [0, .018, .104]].map(p => new T.Vector3(...p))), 14, .0055, 8), new T.CylinderGeometry(.013, .007, .012, 16).rotateX(.85).translate(0, .021, .108),
      new T.TorusGeometry(.026, .0045, 8, 22, Math.PI).rotateY(Math.PI / 2).translate(0, .016, .010)],
  ]);
  const probe = build([[ink, new T.CylinderGeometry(.0065, .0055, .062, 12)], [orange, new T.CylinderGeometry(.0072, .0072, .014, 12).translate(0, .012, 0)], [amber, new T.CylinderGeometry(.0048, .0004, .024, 12).translate(0, -.043, 0)]]);
  for (const item of [coin, can, probe]) { item.visible = false; root.add(item); }
  const drops = new T.InstancedMesh(new T.SphereGeometry(.0042, 8, 6), new T.MeshBasicMaterial({ color: 0x8fe4ff, toneMapped: false }), 9);
  drops.frustumCulled = false;
  drops.visible = false;
  root.add(drops);

  // ---- light screens for looking things up ----
  const holo = new T.Group();
  const panels = [
    { kind: 0, size: [.235, .175], at: [-.285, .575, .200], turn: [0, .50, 0], delay: 0 },
    { kind: 1, size: [.180, .215], at: [.290, .585, .170], turn: [0, -.60, 0], delay: .16 },
    { kind: 2, size: [.190, .056], at: [0, .452, .300], turn: [-1.0, 0, 0], delay: .30 },
  ].map(spec => {
    const mesh = new T.Mesh(new T.PlaneGeometry(...spec.size), screenMaterial(spec.kind, { time: pulse.time, signal: pulse.signal }));
    mesh.position.set(...spec.at);
    mesh.rotation.set(...spec.turn);
    mesh.renderOrder = 6;
    holo.add(mesh);
    return { ...spec, mesh };
  });
  root.add(holo);

  // ---- the floor hatch into the board ----
  const hatch = new T.Group();
  hatch.position.set(HATCH.x, 0, HATCH.z);
  hatch.rotation.y = -.15;
  const frame = build([[steel, rounded(.236, .008, .014, .003, 0, .003, .094), rounded(.236, .008, .014, .003, 0, .003, -.094), rounded(.014, .008, .200, .003, .112, .003, 0), rounded(.014, .008, .200, .003, -.112, .003, 0)]]);
  const pit = new T.Mesh(new T.PlaneGeometry(.214, .176).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: { time: pulse.time, signal: pulse.signal, open: { value: 0 } }, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: 'varying vec2 v; varying vec3 eye; uniform float open; void main(){ v = uv; vec4 w = modelMatrix * vec4(position, 1.0); eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - position; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec2 v; varying vec3 eye; uniform float time, open; uniform vec3 signal;
      float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main(){ vec3 c = vec3(.008, .012, .022); vec2 slant = -eye.xz / max(eye.y, .2) * vec2(1.0, -1.0);
        for (int i = 0; i < 3; i++) { float deep = .10 + float(i) * .11; vec2 p = v * vec2(1.2, 1.0) + slant * deep; vec2 g = p * (7.0 + float(i) * 3.0); vec2 id = floor(g); vec2 f = abs(fract(g) - .5);
          float along = step(.5, hash(id + float(i) * 17.0)); float line = smoothstep(.13, .07, mix(f.x, f.y, along)); float run = fract((along > .5 ? g.x : g.y) * .5 - time * (.6 + hash(id.yx) * .8));
          vec3 hue = i == 0 ? vec3(1.0, .56, .24) : i == 1 ? signal * 1.7 + .05 : vec3(.86, .30, .72); c += hue * line * (.16 + smoothstep(.70, 1.0, run)) * (1.0 - float(i) * .24); }
        vec2 e = min(v, 1.0 - v); c *= .35 + .65 * smoothstep(0.0, .16, min(e.x, e.y)); gl_FragColor = vec4(c * (.25 + open), 1.0);
        #include <colorspace_fragment>
      }` }));
  pit.position.y = .0052;
  const cover = build([[navy, rounded(.212, .009, .174, .004)], [steel, rounded(.060, .006, .012, .003, 0, .006, .058)], [amber, rounded(.030, .003, .004, .001, .070, .0055, .066), rounded(.030, .003, .004, .001, -.070, .0055, .066)]]);
  const cable = (mat, points) => { const mesh = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p))), 24, .0052, 8), mat); mesh.castShadow = true; return mesh; };
  const cables = [cable(orange, [[-.055, -.03, .02], [-.075, .040, .035], [-.105, .055, .060], [-.150, .010, .080], [-.200, .007, .110]]), cable(plum, [[.050, -.03, -.01], [.062, .055, .010], [.030, .080, .034], [-.010, .035, .045], [-.020, -.03, .035]]), cable(teal, [[.075, -.03, .03], [.100, .030, .040], [.020, .014, .120], [-.040, .007, .150]])];
  hatch.add(frame, pit, cover, ...cables);
  root.add(hatch);

  const marks = glyphs(34);
  const fizz = sparks(26);
  root.add(marks, fizz);
  const lamp = new T.PointLight(0x7fdcff, 0, .75, 1.7);
  root.add(lamp);

  // ---- moving things about ----
  const REST = { laptop: { p: new T.Vector3(-.245, .2515, -.165), q: new T.Quaternion().setFromEuler(new T.Euler(0, .30, 0)) }, handheld: { p: new T.Vector3(-.222, .1410, -.072), q: new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, -.4)) } };
  const USE = { laptop: { p: new T.Vector3(0, .3500, .004), q: new T.Quaternion() }, handheld: { p: new T.Vector3(0, .4380, .072), q: new T.Quaternion().setFromEuler(new T.Euler(.42, 0, 0)) } };
  const wanted = { laptop: 0, handheld: 0, holo: 0, hatch: 0 };
  const at = { laptop: 0, handheld: 0, lid: 0, holo: 0, hatch: 0, coin: 0, can: 0, probe: 0 };
  const speed = { laptop: 1 / .85, handheld: 1 / .75, lid: 1 / .5, holo: 1 / .8, hatch: 1 / .8, coin: 1 / .18, can: 1 / .28, probe: 1 / .25 };
  const toward = (name, goal, dt) => { at[name] = goal > at[name] ? Math.min(goal, at[name] + dt * speed[name]) : Math.max(goal, at[name] - dt * speed[name]); return at[name]; };
  const hand = new T.Vector3();
  const palm = new T.Vector3();
  const knuckle = new T.Vector3();
  const thrown = new T.Vector3();
  const spout = new T.Vector3();
  const spot = new T.Matrix4();
  const turned = new T.Quaternion();
  const UP = new T.Vector3(0, 1, 0);
  const lampAt = new T.Vector3();
  const lampColor = new T.Color();
  const THROWS = [1.2, 2.5, 3.8, 5.1];
  const FLIGHT = .62;
  let flying = -1;

  const tilt = new T.Quaternion();
  const lean = new T.Euler();
  function carry(item, name, arc) {
    const t = settle(smooth(at[name]));
    const lift = carryArc(at[name]);
    item.position.lerpVectors(REST[name].p, USE[name].p, t);
    // Up and round the front, never through her arm.
    item.position.y += lift * arc;
    item.position.z += lift * .15;
    item.quaternion.slerpQuaternions(REST[name].q, USE[name].q, smooth(at[name]));
    item.position.y += smooth((at[name] - .82) / .18) * Math.sin(pulse.time.value * 1.6) * .0008;
    // she steers with her whole body
    if (name === 'handheld') {
      const clock = pulse.time.value;
      const into = smooth((at[name] - .8) / .2) * Math.max(0, Math.sin(clock * .8 + 1) + .35);
      item.quaternion.multiply(tilt.setFromEuler(lean.set(.05 * into * Math.sin(clock * 2.2), 0, .13 * into * Math.sin(clock * 1.55))));
    }
  }

  function atHand() {
    bones.hand.getWorldPosition(hand);
    bones.knuckle.getWorldPosition(knuckle);
    palm.lerpVectors(hand, knuckle, .75);
  }

  return {
    seat, laptop, handheld,
    want(next) { Object.assign(wanted, next); },
    // What is in her hands right now, for the renderer to put them there.
    inHands(typing) {
      if (at.laptop > .3) return { kind: 'type', prop: laptop, weight: smooth((at.laptop - .39) / .5), lifted: 1 - smooth(at.lid * 1.3 - .3), busy: smooth((at.lid - .45) / .55), spec: KEYS };
      if (at.handheld > .3) return { kind: 'grip', prop: handheld, weight: smooth((at.handheld - .40) / .5), spec: GRIP };
      return null;
    },
    ready: name => at[name] >= 1,
    away: name => at[name] <= 0,
    resize(pixels) { marks.material.uniforms.pixels.value = fizz.material.uniforms.pixels.value = pixels; },
    // Nothing flies about when animation is off: things are simply where they belong.
    snap() { for (const name of Object.keys(wanted)) at[name] = wanted[name]; at.lid = wanted.laptop; at.coin = at.can = at.probe = 0; },
    update(dt, { clip, time, place, typing }) {
      const clock = pulse.time.value;
      toward('laptop', at.lid > 0 && !wanted.laptop ? 1 : wanted.laptop, dt);
      toward('lid', wanted.laptop && at.laptop > .8 ? 1 : 0, dt);
      toward('handheld', wanted.handheld, dt);
      toward('holo', wanted.holo, dt);
      toward('hatch', wanted.hatch, dt);
      carry(laptop, 'laptop', .13);
      lid.rotation.x = smooth(at.lid) * 1.86;
      display.visible = at.lid > .05;
      if (typing) code.offset.y -= dt * .035 * (1 + Math.floor(clock * .7) % 3);
      carry(handheld, 'handheld', .10);
      game.material.color.setHSL(.40 + .22 * Math.sin(clock * 2.3) * Math.sin(clock * .7), .85, at.handheld > .9 ? .62 : .16);

      holo.visible = at.holo > .001;
      if (holo.visible) {
        holo.position.set(place.x, 0, place.z);
        holo.rotation.y = place.turn;
        panels.forEach(({ mesh, delay, at: home }, i) => { mesh.material.uniforms.open.value = clamp((at.holo - delay) / .66, 0, 1); mesh.position.y = home[1] + Math.sin(clock * .9 + i * 2) * .005; });
      }

      const open = smooth(at.hatch);
      pit.material.uniforms.open.value = open;
      cover.position.set(open * .196, .011 + Math.sin(open * Math.PI) * .020, 0);
      cover.rotation.z = Math.sin(open * Math.PI) * -.16;
      cables.forEach((mesh, i) => { const out = settle((at.hatch - .35 - i * .12) / .4); mesh.visible = out > .02 && at.hatch > .35; mesh.scale.set(clamp(out, .01, 1.2), clamp(out, .01, 1.2), clamp(out, .01, 1.2)); });

      const handy = clip === 'toss' || clip === 'water' || clip === 'hack';
      if (handy || at.coin || at.can || at.probe) atHand();
      // coin
      coin.visible = toward('coin', clip === 'toss' && time > .75 && time < 6.5 ? 1 : 0, dt) > 0;
      if (coin.visible) {
        const index = clip === 'toss' ? THROWS.findIndex(start => time >= start && time < start + FLIGHT) : -1;
        if (index >= 0 && index !== flying) thrown.copy(palm);
        flying = index;
        if (index >= 0) {
          const u = (time - THROWS[index]) / FLIGHT;
          coin.position.lerpVectors(thrown, palm, u);
          coin.position.y += .021 + .21 * 4 * u * (1 - u);
          coin.rotation.set(u * Math.PI * (5 + index % 2 * 2), .4, .2);
        } else { coin.position.copy(palm); coin.position.y += .021; coin.rotation.set(.12, .4, .1); }
        coin.scale.setScalar(Math.max(.01, at.coin));
      }
      // watering can
      can.visible = toward('can', clip === 'water' && time > .8 && time < 6 ? 1 : 0, dt) > 0;
      const pour = clip === 'water' ? window01(time, 1.6, 2.2, 4.4, 4.9) : 0;
      if (can.visible) {
        can.position.copy(palm);
        can.quaternion.setFromAxisAngle(UP, place.turn).multiply(turned.setFromEuler(new T.Euler(pour * .62, 0, 0)));
        can.scale.setScalar(Math.max(.01, settle(at.can)) * 1.35);
      }
      drops.visible = pour > .05 || (drops.visible && at.can > 0 && time < 5.4);
      if (drops.visible) {
        spout.set(0, .022, .112).multiplyScalar(1.35).applyQuaternion(can.quaternion).add(can.position);
        for (let i = 0; i < drops.count; i++) {
          const life = (clock * 2.1 + i / drops.count) % 1;
          const size = pour > .4 ? 1 - life * .3 : 0;
          const reach = 1 - (1 - life) * (1 - life);
          spot.makeScale(size, size * 1.35, size).setPosition(spout.x + (PLANT.x - spout.x) * reach * .72 + Math.sin(i * 2.4) * .006, spout.y - (spout.y - PLANT.y + .012) * life * life, spout.z + (PLANT.z - spout.z) * reach * .72 + Math.cos(i * 2.4) * .006);
          drops.setMatrixAt(i, spot);
        }
        drops.instanceMatrix.needsUpdate = true;
      }
      // probe
      probe.visible = toward('probe', clip === 'hack' ? 1 : 0, dt) > 0;
      if (probe.visible) {
        probe.position.copy(palm).addScaledVector(UP, -.004);
        probe.quaternion.setFromAxisAngle(UP, place.turn).multiply(turned.setFromEuler(new T.Euler(-.55 + Math.sin(clock * 5) * .06, 0, -.25)));
        probe.scale.setScalar(Math.max(.01, at.probe));
      }

      // what floats up, and the light it throws on her
      const coding = at.lid >= 1 ? 1 : 0;
      const digging = clip === 'hack' && at.hatch > .8 ? 1 : 0;
      const marksUp = marks.material.uniforms;
      if (digging) marksUp.origin.value.set(HATCH.x, .05, HATCH.z); else if (at.laptop > .5) marksUp.origin.value.set(0, .425, .030);
      marksUp.time.value = clock;
      marksUp.amount.value += ((digging || (coding && typing) ? .95 : coding * .22) - marksUp.amount.value) * (1 - Math.exp(-dt * 3));
      marks.visible = marksUp.amount.value > .01;
      fizz.material.uniforms.time.value = clock;
      fizz.material.uniforms.origin.value.set(HATCH.x - .02, .03, HATCH.z);
      fizz.material.uniforms.amount.value = digging;
      fizz.visible = !!digging;
      let strength = 0;
      if (at.lid > 0) { strength = at.lid * .11; lampAt.set(0, .44, .035); lampColor.setHex(0x86dcff); }
      if (at.holo > .3) { strength = at.holo * .15; lampAt.set(place.x, .56, place.z + .22); lampColor.copy(pulse.signal.value).lerp(new T.Color(0x9fe8ff), .55); }
      if (at.hatch > .2) { strength = at.hatch * (.22 + (digging ? .10 * Math.sin(clock * 17) * Math.sin(clock * 5.3) : 0)); lampAt.set(HATCH.x, .13, HATCH.z); lampColor.setHex(0xffa257); }
      if (at.handheld > .9) { strength = .05; lampAt.set(0, .45, .02); lampColor.copy(game.material.color); }
      lamp.intensity += (strength - lamp.intensity) * (1 - Math.exp(-dt * 6));
      if (strength) { lamp.position.copy(lampAt); lamp.color.copy(lampColor); }
    },
  };
}
