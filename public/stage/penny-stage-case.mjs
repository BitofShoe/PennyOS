import * as T from './engine.mjs?v=25';

// The rest of the machine she lives in: a white case around her bay, the cooler with its
// square screen and two braided hoses on the left, the long graphics card on the right,
// and the things she has collected. Plain pieces carry their colour in the mesh, so all of
// them together are drawn in two calls.

const WHITE = 0xa9b4c6;
const SHADE = 0x77839a;
const BOARD = 0x1a2130;
const INK = 0x14161f;
const NAVY = 0x26304a;
const CORAL = 0xe8742f;
const PLUM = 0xa8396f;
const COPPER = 0xc4723f;
const CREAM = 0xe4d8c8;
const TEAL = 0x3fa7b8;
const GREEN = 0x4fae72;

function seeded(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}
function picture(width, height, draw, repeat) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  if (repeat) { texture.wrapS = texture.wrapT = T.RepeatWrapping; texture.repeat.set(...repeat); }
  return texture;
}
const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
const pixels = (g, rows, x, y, size) => rows.forEach((row, j) => [...row].forEach((cell, i) => { if (cell !== '.') g.fillRect(x + i * size, y + j * size, size - 1, size - 1); }));

// the motherboard behind the cooler: traces, pads and part numbers
function boardPicture() {
  return picture(1024, 820, (g, w, h) => {
    const random = seeded(23);
    g.fillStyle = '#121825'; g.fillRect(0, 0, w, h);
    g.lineWidth = 3;
    for (let i = 0; i < 74; i++) {
      let x = Math.floor(random() * 64) * 16; let y = Math.floor(random() * 52) * 16;
      g.strokeStyle = random() < .16 ? '#7a4a34' : random() < .3 ? '#245064' : '#1d2a3d';
      g.beginPath(); g.moveTo(x, y);
      const way = random() < .5 ? 1 : -1;
      for (let k = 0; k < 4; k++) { const step = 24 + random() * 120; if (k % 2) { x += way * step * .5; y += step * .5; } else if (random() < .5) x += way * step; else y += step; g.lineTo(x, y); }
      g.stroke();
      g.fillStyle = '#8a6a48'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.fillStyle = '#0b0f18'; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill();
    }
    for (let i = 0; i < 70; i++) { const x = random() * w; const y = random() * h; g.fillStyle = random() < .5 ? '#0c1018' : '#2b3345'; g.fillRect(x, y, 14 + random() * 26, 9 + random() * 12); g.fillStyle = '#9aa3b4'; g.fillRect(x - 3, y, 3, 9); }
    g.fillStyle = '#5d6b84'; g.font = '700 22px Consolas, monospace';
    [['PENNY-01', 40, 780], ['DIMM_A2', 78, 60], ['CPU_FAN', 700, 48], ['♥ REV 5.0', 800, 770], ['PUMP', 610, 640]].forEach(([text, x, y]) => g.fillText(text, x, y));
  });
}
function finPicture() {
  return picture(1024, 64, (g, w, h) => {
    g.fillStyle = '#0a0c12'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) { g.fillStyle = '#525b69'; g.fillRect(x, 0, 3, h); g.fillStyle = '#7d8796'; g.fillRect(x, 0, 1, h); }
    for (const y of [14, 38]) { const shine = g.createLinearGradient(0, y, 0, y + 11); shine.addColorStop(0, '#d38b57'); shine.addColorStop(1, '#6d3c22'); g.globalAlpha = .55; g.fillStyle = shine; g.fillRect(w * .10, y, w * .78, 10); g.globalAlpha = 1; }
  });
}
function platePicture() {
  return picture(1024, 128, (g, w, h) => {
    g.fillStyle = '#171a23'; g.fillRect(0, 0, w, h);
    const slab = (x, wide, color) => { g.fillStyle = color; g.beginPath(); g.moveTo(x + 24, 22); g.lineTo(x + wide, 22); g.lineTo(x + wide - 24, 106); g.lineTo(x, 106); g.fill(); };
    slab(36, 330, '#c9d0dc'); slab(44, 314, '#1b202c'); slab(50, 302, '#c9d0dc');
    g.fillStyle = '#1b202c'; g.font = 'italic 800 56px Segoe UI, sans-serif'; g.fillText('PENNY', 92, 84);
    g.fillStyle = '#e8742f'; for (let i = 0; i < 5; i++) { g.save(); g.translate(404 + i * 22, 22); g.transform(1, 0, -.28, 1, 0, 0); g.fillRect(0, 0, 10, 84); g.restore(); }
    g.fillStyle = '#c9d0dc'; g.font = '700 54px Segoe UI, sans-serif'; g.fillText('OVERCLOCK ♥', 580, 84);
  });
}
// four posters on one sheet
function posterPicture() {
  return picture(1024, 340, (g) => {
    const sheet = (i, back, draw) => { g.save(); g.translate(i * 256, 0); g.beginPath(); g.rect(0, 0, 256, 340); g.clip(); g.fillStyle = back; g.fillRect(0, 0, 256, 340); draw(); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 10; g.strokeRect(5, 5, 246, 330); g.restore(); };
    sheet(0, '#e8742f', () => { g.fillStyle = '#f7b267'; g.beginPath(); g.arc(128, 150, 84, 0, 7); g.fill(); g.fillStyle = '#7a1f3d'; for (let i = 0; i < 6; i++) g.fillRect(0, 170 + i * 15, 256, 4 + i * 1.6); g.fillStyle = '#2a1430'; for (let i = 0; i < 9; i++) { const tall = 30 + (i * 37) % 60; g.fillRect(i * 30, 290 - tall, 24, tall + 60); } g.fillStyle = '#fff2dd'; g.font = '800 30px Segoe UI, sans-serif'; g.textAlign = 'center'; g.fillText('BOOT CITY', 128, 318); });
    sheet(1, '#1c2436', () => { g.fillStyle = '#ff7fbb'; pixels(g, HEART, 58, 78, 20); g.fillStyle = '#fff'; g.fillRect(98, 98, 18, 18); g.fillStyle = '#ffb7d6'; g.font = '800 28px Consolas, monospace'; g.textAlign = 'center'; g.fillText('1UP', 128, 260); g.fillStyle = '#7fe3ff'; g.font = '700 17px Consolas, monospace'; g.fillText('PRESS ANY KEY', 128, 296); });
    sheet(2, '#a8396f', () => { g.fillStyle = '#ffcfa3'; g.beginPath(); g.moveTo(62, 150); g.lineTo(74, 72); g.lineTo(112, 112); g.lineTo(146, 112); g.lineTo(184, 72); g.lineTo(196, 150); g.quadraticCurveTo(196, 226, 128, 228); g.quadraticCurveTo(60, 226, 62, 150); g.fill(); g.fillStyle = '#3a1230'; g.fillRect(92, 150, 16, 22); g.fillRect(150, 150, 16, 22); g.fillRect(120, 184, 18, 8); g.strokeStyle = '#1c1420'; g.lineWidth = 14; g.beginPath(); g.arc(128, 142, 80, 3.5, 5.9); g.stroke(); g.fillStyle = '#1c1420'; g.fillRect(40, 136, 24, 50); g.fillRect(192, 136, 24, 50); g.fillStyle = '#fff'; g.font = '800 27px Segoe UI, sans-serif'; g.textAlign = 'center'; g.fillText('LOUD & FLUFFY', 128, 292); });
    sheet(3, '#efe4d2', () => { g.fillStyle = '#26304a'; g.fillRect(56, 62, 144, 144); for (let i = 0; i < 7; i++) { g.fillRect(66 + i * 19, 44, 8, 180); g.fillRect(38, 72 + i * 19, 180, 8); } g.fillStyle = '#e8742f'; g.fillRect(80, 86, 96, 96); g.fillStyle = '#fff'; g.font = '800 34px Consolas, monospace'; g.textAlign = 'center'; g.fillText('HOT', 128, 146); g.fillStyle = '#26304a'; g.font = '700 21px Segoe UI, sans-serif'; g.fillText('KEEP ME COOL', 128, 282); });
  });
}
function neonPicture() {
  return picture(512, 160, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    g.font = 'italic 700 104px Segoe Script, Brush Script MT, cursive'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    for (const [wide, color] of [[26, 'rgba(255,60,130,.10)'], [15, 'rgba(255,70,140,.22)'], [7, '#ff5fa2'], [2.5, '#ffe3ef']]) { g.lineWidth = wide; g.strokeStyle = color; g.strokeText('penny', w / 2 - 20, h / 2); }
    for (const [size, color] of [[9, '#ff9a4d'], [5, '#ffe9c9']]) { g.fillStyle = color; g.save(); g.translate(444, 52); pixels(g, HEART, 0, 0, size === 9 ? 9 : 9); g.restore(); }
  });
}
function holesPicture() {
  return picture(128, 128, (g) => {
    g.fillStyle = '#b7c0ce'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#1b2130';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.beginPath(); g.arc(16 + x * 32 + (y % 2) * 16 - 8, 16 + y * 32, 9, 0, 7); g.fill(); }
  }, [9, 11]);
}
function braidPicture() {
  return picture(64, 64, (g) => {
    g.fillStyle = '#d5dbe4'; g.fillRect(0, 0, 64, 64); g.lineWidth = 5;
    for (let i = -64; i < 128; i += 16) { g.strokeStyle = '#a9b2c0'; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke(); g.strokeStyle = '#eef2f7'; g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); }
  }, [34, 3]);
}

export function buildCase(root, { pulse, trim, copper, rubber, deep }) {
  const plain = [];
  const shiny = [];
  const tint = new T.Color();
  const color = (geometry, hex) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const values = new Float32Array(flat.attributes.position.count * 3);
    tint.setHex(hex);
    for (let i = 0; i < values.length; i += 3) tint.toArray(values, i);
    flat.setAttribute('color', new T.BufferAttribute(values, 3));
    return flat;
  };
  const place = (geometry, hex, x, y, z, { turn = [0, 0, 0], shine = false } = {}) => {
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(...turn)).setPosition(x, y, z);
    (shine ? shiny : plain).push(color(geometry, hex).applyMatrix4(matrix));
  };
  const box = (hex, x, y, z, w, h, d, r = .006, how) => place(new T.RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), hex, x, y, z, how);
  const tube = (hex, x, y, z, top, bottom, h, how, sides = 20) => place(new T.CylinderGeometry(top, bottom, h, sides), hex, x, y, z, how);
  const ball = (hex, x, y, z, r, scale = [1, 1, 1]) => { const g = new T.SphereGeometry(r, 18, 14); g.scale(...scale); g.computeVertexNormals(); place(g, hex, x, y, z); };
  const own = (geometry, material, x, y, z, turn = [0, 0, 0]) => { const mesh = new T.Mesh(geometry, material); mesh.position.set(x, y, z); mesh.rotation.set(...turn); mesh.receiveShadow = true; root.add(mesh); return mesh; };
  const lit = (map, strength = 1) => new T.MeshBasicMaterial({ map, toneMapped: false, color: new T.Color().setScalar(strength) });
  const mat = (map, roughness = .75, metalness = .1) => new T.MeshStandardMaterial({ map, roughness, metalness });
  const random = seeded(61);

  // ---- floors, back walls and the white frame ----
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) box((i + j) % 2 ? 0x2c3950 : 0x34435c, side * (1.90 + i * .385), -.012, -.34 + j * .385, .377, .024, .377, .004);
    box(0x10141f, side * 2.55, -.04, .48, 1.75, .03, 2.1);
    box(WHITE, side * 2.28, .095, -.62, 1.78, .19, .20, .014);
    box(TEAL, side * 2.28, .168, -.5185, 1.70, .004, .004, .001);
    // ceiling, higher than in her bay
    box(WHITE, side * 2.28, 1.60, -.40, 1.90, .07, .90, .014);
    box(SHADE, side * 2.28, 1.555, .02, 1.86, .035, .05, .008);
    // corner posts
    for (const x of [1.40, 3.16]) {
      box(WHITE, side * x, .80, -.60, .115, 1.60, .30, .018);
      box(SHADE, side * x, .80, -.440, .050, 1.42, .025, .006);
      for (const y of [.20, .62, 1.04, 1.46]) tube(0x3a4356, side * x, y, -.425, .010, .010, .010, { turn: [Math.PI / 2, 0, 0], shine: true }, 12);
    }
    // the perforated panel that closes the case at each end
    const holes = own(new T.PlaneGeometry(1.7, 1.6), mat(holesPicture(), .55, .15), side * 3.10, .80, .10, [0, -side * Math.PI / 2, 0]);
    holes.name = 'Case end panel';
    box(WHITE, side * 3.12, .80, .97, .08, 1.62, .05, .012);
  }
  // white rails across the top of her own bay tie the three rooms together
  box(WHITE, 0, 1.262, -.262, 2.68, .060, .032, .010);
  for (let i = 0; i < 9; i++) tube(0x3a4356, -1.2 + i * .3, 1.262, -.243, .008, .008, .008, { turn: [Math.PI / 2, 0, 0], shine: true }, 10);

  // ---- left: the board and the cooler ----
  own(new T.PlaneGeometry(1.70, 1.38), mat(boardPicture(), .62, .25), -2.28, .875, -.715);
  const cooler = { x: -2.05, y: .88 };
  const outline = (half, cut) => { const s = new T.Shape(); s.moveTo(-half + cut, -half); s.lineTo(half - cut, -half); s.lineTo(half, -half + cut); s.lineTo(half, half - cut); s.lineTo(half - cut, half); s.lineTo(-half + cut, half); s.lineTo(-half, half - cut); s.lineTo(-half, -half + cut); s.closePath(); return s; };
  // a chamfered square is an eight-sided drum with four short sides
  const drum = (half, cut, z0, z1, hex) => {
    const ring = [[-half + cut, -half], [half - cut, -half], [half, -half + cut], [half, half - cut], [half - cut, half], [-half + cut, half], [-half, half - cut], [-half, -half + cut]];
    const at = []; const normal = []; const uv = [];
    ring.forEach(([x, y], i) => { const [u, v] = ring[(i + 1) % 8]; const n = [v - y, u * -1 + x]; const l = Math.hypot(...n);
      for (const p of [[x, y, z0], [u, v, z0], [u, v, z1], [x, y, z0], [u, v, z1], [x, y, z1]]) { at.push(...p); normal.push(n[0] / l, n[1] / l, 0); uv.push(0, 0); } });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(at), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(normal), 3)); g.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
    place(g, hex, cooler.x, cooler.y, 0);
  };
  drum(.300, .062, -.72, -.560, WHITE);
  drum(.318, .066, -.72, -.640, SHADE);
  place(new T.ShapeGeometry(outline(.318, .066)), SHADE, cooler.x, cooler.y, -.640);
  place(new T.ShapeGeometry(outline(.300, .062)), WHITE, cooler.x, cooler.y, -.560);
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) box(SHADE, cooler.x + s * .304, cooler.y - .15 + i * .05, -.61, .012, .022, .06, .003);
  const screen = own(new T.ShapeGeometry(outline(.248, .046)), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: 'varying vec2 p; void main(){ p = position.xy / .248; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 p; uniform float time, busy; uniform vec3 signal;
      float box(vec2 q, vec2 a, vec2 b){ vec2 s = step(a, q) * step(q, b); return s.x * s.y; }
      float heart(vec2 q){ q.x = abs(q.x); return step(q.y, 2.0) * step(-3.0, q.y) * step(q.x, 3.5) * step(q.x + step(1.5, q.y) * step(q.x, .5) * 9.0 + step(1.5, q.y) * step(2.5, q.x) * 9.0, q.y > .5 ? 3.5 : q.y + 3.9); }
      void main(){
        vec3 c = mix(vec3(.030, .042, .075), vec3(.055, .050, .100), p.y * .5 + .5);
        float r = length(p), a = atan(p.x, -p.y) / 6.2832 + .5;
        float load = .42 + .10 * sin(time * .4) + .40 * busy;
        float ring = smoothstep(.030, .020, abs(r - .84)) ; float ticks = step(.25, fract(a * 48.0));
        c += ring * ticks * mix(vec3(.10, .13, .20), mix(vec3(.25, .85, 1.0), vec3(1.0, .42, .30), a), step(a, load));
        // her little face lives in here too: two eyes, a smile, and a blink now and then
        vec2 q = floor(p * 14.0 + vec2(.6 * sin(time * .5), 0.0));
        float shut = step(.965, fract(time * .19)) + step(.5, busy) * step(.8, fract(time * .7));
        float eyes = step(abs(abs(q.x + .5) - 4.0), 1.1) * step(abs(q.y - 2.0), mix(1.6, .4, min(shut, 1.0)));
        float mouth = step(abs(q.x + .5), 2.6) * step(abs(q.y + 3.0 - step(1.6, abs(q.x + .5))), .4);
        float cheeks = step(abs(abs(q.x + .5) - 7.0), .6) * step(abs(q.y + 1.0), .4);
        vec2 g = abs(fract(p * 14.0 + vec2(.6 * sin(time * .5), 0.0)) - .5); float cell = step(max(g.x, g.y), .44);
        c += cell * (max(eyes, mouth) * vec3(.50, .92, 1.0) + cheeks * vec3(1.0, .40, .62) * .9);
        c += signal * .20 * smoothstep(1.0, .2, r); c *= .92 + .08 * sin(p.y * 190.0);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }` }), cooler.x, cooler.y, -.5585);
  screen.name = 'Cooler screen';
  const braid = mat(braidPicture(), .58, .05);
  for (const [i, y] of [[0, .80], [1, .69]]) {
    const run = [[-1.75, y, -.64], [-1.665 + i * .005, y - .015, -.60], [-1.60 + i * .010, y - .16, -.50], [-1.545 + i * .03, y - .23 + i * .02, -.395], [-1.505 + i * .02, y - .02, -.34], [-1.540 + i * .10, 1.12, -.37], [-1.62 + i * .115, 1.42, -.42], [-1.63 + i * .115, 1.62, -.44]];
    own(new T.TubeGeometry(new T.CatmullRomCurve3(run.map(at => new T.Vector3(...at))), 60, .034, 12), braid, 0, 0, 0).castShadow = true;
    tube(0x2a3040, -1.725, y, -.64, .041, .041, .050, { turn: [0, 0, Math.PI / 2], shine: true });
  }
  // memory: four white sticks, lit along the top
  const bars = [];
  for (let i = 0; i < 4; i++) { const x = -2.95 + i * .105; box(WHITE, x, .90, -.655, .050, .74, .115, .008); box(SHADE, x, .90, -.594, .022, .62, .008, .003); box(INK, x, .515, -.665, .066, .035, .13, .004); bars.push([x, 1.288, -.655]); }
  // heatsinks along the top edge, chokes and capacitors
  for (let i = 0; i < 13; i++) box(0x39435a, -2.42 + i * .034, 1.37, -.655, .018, .17, .12, .003, { shine: true });
  for (let i = 0; i < 6; i++) { box(0x3d4454, -2.40 + i * .078, 1.235, -.690, .058, .050, .05, .006, { shine: true }); tube(0x202635, -2.40 + i * .078, .455, -.685, .020, .020, .055, { turn: [Math.PI / 2, 0, 0], shine: true }, 16); }

  // ---- her corner under the cooler ----
  // a beanbag with a dent where she sits, and a cushion with a heart on it
  { const g = new T.SphereGeometry(1, 40, 28); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { let [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]; const back = Math.max(0, -z * .8 + .25); const seat = Math.max(0, 1 - Math.hypot(x / .62, (z - .28) / .66)); const flat = Math.max(y, -.62);
      const fold = .016 * Math.sin(Math.atan2(x, z) * 8) * (1 - Math.abs(y)); p.setXYZ(i, x * (.255 + fold) * (1 - .14 * Math.max(0, y)), (flat + .62) * .150 + (y > 0 ? back * .105 * y : 0) - (y > 0 ? seat * .075 : 0), z * (.225 + fold)); }
    g.computeVertexNormals(); place(g, PLUM, -2.30, .004, -.250);
    box(CREAM, -2.355, .232, -.330, .150, .130, .050, .024, { turn: [-.42, .22, .10] }); box(CORAL, -2.349, .240, -.300, .040, .036, .012, .005, { turn: [-.42, .22, .10 + .785] }); }
  // a skateboard against the post
  { const deck = new T.RoundedBoxGeometry(.115, .50, .014, 3, .006); place(deck, NAVY, -2.905, .265, -.445, { turn: [-.20, 0, .10] }); box(CORAL, -2.905, .285, -.434, .117, .055, .012, .003, { turn: [-.20, 0, .10] }); box(0xff8fc4, -2.900, .225, -.4235, .117, .020, .012, .003, { turn: [-.20, 0, .10] });
    for (const y of [.105, .430]) for (const s of [-1, 1]) tube(CREAM, -2.913 + s * .052 - (y - .265) * .10, y, -.400 - (y - .265) * .20, .018, .018, .020, { turn: [0, 0, Math.PI / 2] }, 14); }
  // low table with a lava lamp and snacks
  tube(CREAM, -1.735, .150, -.330, .092, .092, .014); tube(SHADE, -1.735, .074, -.330, .012, .016, .148, {}, 12); tube(SHADE, -1.735, .006, -.330, .055, .060, .010);
  tube(COPPER, -1.765, .178, -.345, .017, .027, .042, { shine: true }); tube(COPPER, -1.765, .300, -.345, .011, .017, .020, { shine: true });
  box(0xffd06b, -1.690, .172, -.305, .048, .032, .034, .006, { turn: [0, .5, 0] }); box(PLUM, -1.690, .172, -.305, .050, .012, .036, .004, { turn: [0, .5, 0] });
  // game boxes in a pile
  [[CORAL, .16, .03], [NAVY, .15, .035], [GREEN, .165, .028], [CREAM, .145, .03]].reduce((y, [hex, w, h], i) => { box(hex, -2.660 + (i % 2) * .010, y + h / 2, -.375, w, h, .115, .004, { turn: [0, .2 - i * .14, 0] }); return y + h; }, 0);

  // ---- right: the graphics card, long enough to use as a shelf ----
  const card = { x: 2.27, y: .60, z: -.505, long: 1.52, deep: .40 };
  box(0x1c202b, card.x, card.y, card.z, card.long, .205, card.deep, .016);
  box(0x2c3240, card.x, card.y + .106, card.z, card.long - .02, .014, card.deep - .01, .005);
  box(0x2c3240, card.x + .62, card.y - .02, card.z + .197, .24, .16, .020, .006, { turn: [0, 0, 0] });
  own(new T.PlaneGeometry(1.20, .072), mat(finPicture(), .42, .55), card.x - .13, card.y + .052, card.z + card.deep / 2 + .0012);
  own(new T.PlaneGeometry(1.20, .088), mat(platePicture(), .45, .25), card.x - .13, card.y - .048, card.z + card.deep / 2 + .0012);
  box(COPPER, card.x - .13, card.y + .0935, card.z + card.deep / 2 + .002, 1.22, .005, .006, .002, { shine: true });
  box(0xb9c2d0, card.x - card.long / 2 - .008, card.y - .004, card.z, .010, .235, card.deep - .10, .003, { shine: true });
  // power lead: a flat braid that drops to the floor
  for (let i = 0; i < 6; i++) { const dx = i * .011; const run = [[1.80 + dx, .70, -.36], [1.805 + dx, .715, -.27], [1.815 + dx, .60, -.262], [1.86 + dx * .9, .36, -.255], [2.00 + dx * .6, .13, -.235], [2.26 + dx * .5, .022 + i * .001, -.225], [2.48 + dx * .5, .010, -.25], [2.62 + dx * .5, .010, -.33], [2.66 + dx * .4, .012, -.56]]; place(new T.TubeGeometry(new T.CatmullRomCurve3(run.map(at => new T.Vector3(...at))), 34, .0055, 7), 0x1a1c26, 0, 0, 0); }
  box(INK, 1.828, .712, -.335, .078, .034, .05, .005);
  // wall above it: white panel, two fans, posters and her name in light
  box(WHITE, 2.28, .90, -.735, 1.72, 1.42, .03, .006);
  for (let i = 0; i < 4; i++) box(SHADE, 1.60 + i * .45, .90, -.7185, .006, 1.36, .006, .002);
  const fans = [[2.745, 1.215]];
  for (const [x, y] of fans) {
    box(WHITE, x, y, -.690, .50, .50, .060, .040);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) tube(0x3a4356, x + sx * .212, y + sy * .212, -.658, .011, .011, .010, { turn: [Math.PI / 2, 0, 0], shine: true }, 12);
    place(new T.TorusGeometry(.216, .014, 10, 48), SHADE, x, y, -.658);
  }
  const posters = [[1.660, 1.250, 0], [1.925, 1.215, 2], [1.700, .905, 3]].map(([x, y, i], k) => {
    const g = new T.PlaneGeometry(.205, .272); const uv = g.attributes.uv; for (let v = 0; v < uv.count; v++) uv.setX(v, (uv.getX(v) + i) / 4);
    return g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(0, 0, [.03, -.05, -.02][k])).setPosition(x, y, -.7135 + k * .0006));
  });
  { const g = new T.PlaneGeometry(.185, .246); const uv = g.attributes.uv; for (let v = 0; v < uv.count; v++) uv.setX(v, (uv.getX(v) + 1) / 4); posters.push(g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(0, 0, .035)).setPosition(-.700, 1.085, -.6895))); }
  own(T.mergeGeometries(posters), mat(posterPicture(), .85, 0), 0, 0, 0).name = 'Posters';
  const neon = own(new T.PlaneGeometry(.52, .1625), new T.MeshBasicMaterial({ map: neonPicture(), transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false }), 2.255, .915, -.690);
  neon.name = 'Neon name';

  // on the card: books, trophies, a radio, a heart, a robot friend and a trailing plant
  const top = card.y + .114;
  let at = 1.585;
  for (const [w, h, hex] of [[.022, .120, PLUM], [.030, .138, NAVY], [.018, .112, CREAM], [.026, .128, CORAL], [.022, .118, TEAL], [.030, .104, 0x6a4d8f]]) { box(hex, at + w / 2, top + h / 2, -.585, w - .002, h, .092, .003); box(CREAM, at + w / 2, top + h * .72, -.538, w * .6, .012, .002, .0005); at += w; }
  box(GREEN, at + .036, top + .058, -.585, .020, .122, .090, .003, { turn: [0, 0, .36] });
  tube(COPPER, 2.525, top + .010, -.560, .026, .032, .020, { shine: true }); tube(COPPER, 2.525, top + .040, -.560, .007, .010, .045, { shine: true }, 12); tube(0xe2a24a, 2.525, top + .088, -.560, .036, .015, .052, { shine: true });
  // robot friend
  box(WHITE, 2.660, top + .040, -.505, .070, .060, .052, .014); box(WHITE, 2.660, top + .100, -.505, .086, .062, .064, .018); box(INK, 2.660, top + .100, -.4725, .066, .040, .004, .008); for (const s of [-1, 1]) { box(0x7fe9ff, 2.660 + s * .015, top + .103, -.4702, .009, .015, .002, .002); box(SHADE, 2.660 + s * .017, top + .006, -.500, .022, .014, .040, .005); box(CORAL, 2.660 + s * .042, top + .046, -.500, .012, .038, .018, .005); }
  tube(SHADE, 2.660, top + .145, -.505, .003, .003, .030, {}, 8); ball(CORAL, 2.660, top + .163, -.505, .008);
  // radio
  box(CORAL, 2.350, top + .045, -.560, .150, .088, .056, .012); box(CREAM, 2.385, top + .052, -.531, .062, .050, .004, .004); tube(INK, 2.310, top + .046, -.532, .027, .027, .008, { turn: [Math.PI / 2, 0, 0] }); tube(SHADE, 2.310, top + .046, -.528, .012, .012, .006, { turn: [Math.PI / 2, 0, 0] }); tube(SHADE, 2.415, top + .135, -.565, .002, .002, .110, { turn: [0, 0, -.35], shine: true }, 6);
  // plant that hangs over the edge
  tube(CREAM, 2.915, top + .032, -.420, .046, .034, .064);
for (let i = 0; i < 14; i++) { const turn = i * 2.4; const g = new T.SphereGeometry(1, 8, 6); g.scale(.015, .030, .005); place(g, i % 3 ? GREEN : 0x69c58a, 2.915 + Math.cos(turn) * .030, top + .078, -.420 + Math.sin(turn) * .028, { turn: [.7 * Math.sin(turn), 0, -.7 * Math.cos(turn)] }); }
  for (const [vx, long, sway] of [[2.880, 11, .6], [2.915, 15, 0], [2.952, 9, -.5]]) for (let i = 0; i < long; i++) { const g = new T.SphereGeometry(1, 8, 6); g.scale(.0125, .0165, .005); place(g, i % 3 ? GREEN : 0x69c58a, vx + (i % 2 ? .008 : -.008) + .006 * Math.sin(i * .7 + sway), i < 5 ? top + .070 - i * .009 : top + .034 - (i - 4) * .0205, i < 5 ? -.392 + i * .022 : -.296, { turn: [i < 5 ? .9 : .15, 0, i % 2 ? -.6 : .6] }); }

  // under it: a small fridge, a box of spare parts, a coil of cable
  box(CREAM, 2.755, .155, -.500, .235, .300, .220, .022); box(0xcfc2b0, 2.755, .222, -.386, .222, .006, .006, .002); box(SHADE, 2.668, .160, -.380, .010, .070, .014, .004, { shine: true }); box(0xff8fc4, 2.790, .115, -.3885, .034, .030, .003, .002, { turn: [0, 0, .1] }); box(0x7fe3ff, 2.735, .255, -.3885, .050, .024, .003, .002, { turn: [0, 0, -.08] }); box(CORAL, 2.810, .180, -.3885, .026, .026, .003, .002);
  { const how = { turn: [0, -.16, 0] }; box(0xb98a5a, 1.640, .085, -.440, .205, .170, .165, .004, how); box(0xd9b98a, 1.6275, .1705, -.355, .200, .004, .062, .001, { turn: [.55, -.16, 0] }); tube(COPPER, 1.62, .185, -.455, .010, .010, .09, { turn: [.2, 0, .3], shine: true }, 10); box(TEAL, 1.675, .180, -.450, .060, .040, .050, .004, { turn: [.2, .4, .2] }); box(GREEN, 1.600, .178, -.425, .070, .046, .006, .002, { turn: [-.2, .2, -.2] }); }
  for (let i = 0; i < 3; i++) place(new T.TorusGeometry(.058 - i * .004, .0075, 8, 28), i % 2 ? CORAL : 0x232735, 1.90 + i * .004, .012 + i * .013, -.40, { turn: [Math.PI / 2, 0, 0] });

  // ---- more of her in her own bay ----
  // sticky notes and photos by the window, and a clock over the console
  for (const [x, y, hex, turn] of [[-.935, 1.075, 0xffd76b, .08], [-.895, 1.020, 0xff9ec4, -.06], [.545, .490, 0x8fe0ff, .05], [.590, .468, 0xffd76b, -.09]]) box(hex, x, y, -.6895, .040, .040, .002, .0008, { turn: [0, 0, turn] });
  // a shelf over the fan, right
  box(0xb98a5a, 1.115, .985, -.640, .235, .014, .105, .004); for (const s of [-1, 1]) box(SHADE, 1.115 + s * .085, .965, -.670, .012, .034, .050, .003);
  [[PLUM, .075], [CREAM, .090], [NAVY, .082], [CORAL, .070]].forEach(([hex, h], i) => box(hex, 1.030 + i * .019, .992 + h / 2, -.650, .017, h, .066, .002));
  tube(WHITE, 1.155, 1.014, -.640, .024, .018, .044); for (let i = 0; i < 9; i++) { const turn = i * 2.4; const g = new T.SphereGeometry(1, 8, 6); g.scale(.008, .026, .004); place(g, GREEN, 1.155 + Math.cos(turn) * .014, 1.052, -.640 + Math.sin(turn) * .014, { turn: [Math.sin(turn) * .5, 0, -Math.cos(turn) * .5] }); }
  box(INK, 1.200, 1.012, -.628, .030, .040, .030, .006); box(0xff9a4d, 1.200, 1.014, -.6125, .020, .022, .002, .001);
  // spare boots by the rack and a tote of tapes in front of it
  box(NAVY, -1.005, .515, -.500, .190, .085, .150, .010); for (let i = 0; i < 6; i++) box([CORAL, CREAM, PLUM, TEAL, CREAM, GREEN][i], -1.078 + i * .029, .558, -.500, .022, .030, .110, .002);

  // ---- light: fans that turn under the floor and on the wall, and glow below the card ----
  const discs = [[-2.20, .0035, .43, 0], [2.23, .0035, .43, 0], ...fans.map(([x, y]) => [x, y, -.655, 1])];
  const disc = new T.InstancedMesh(new T.CircleGeometry(1, 48), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: 'varying vec2 p; varying float wall; void main(){ p = position.xy; wall = step(.2, instanceMatrix[3].y); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 p; varying float wall; uniform float time, busy; uniform vec3 signal;
      void main(){ float r = length(p), a = atan(p.y, p.x) + r * 1.1 - time * (1.1 + busy * 4.5);
        float blade = fract(a * 9.0 / 6.2832); float shade = smoothstep(0.0, .10, blade) * (1.0 - .62 * blade);
        vec3 cold = mix(vec3(.05, .13, .42), vec3(.12, .36, .95), r); vec3 body = mix(vec3(.30, .35, .43), vec3(.42, .47, .55), shade);
        vec3 c = mix(mix(cold * (.35 + .9 * (1.0 - shade)), vec3(.40, .46, .56) * shade, .55), body * .62, wall);
        c += cold * (1.0 - shade) * .30; float hub = smoothstep(.30, .285, r); c = mix(c, vec3(.36, .40, .48) * (.72 + .28 * smoothstep(.30, .1, r)), hub);
        c = mix(c, vec3(.85, .47, .26), smoothstep(.012, .004, abs(r - .235))); c += signal * .5 * smoothstep(.02, .0, abs(r - .985));
        float grille = (1.0 - wall) * step(.93, fract(p.y * 9.0)); c *= 1.0 - .75 * grille; gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }` }), discs.length);
  const matrix = new T.Matrix4();
  const flat = new T.Matrix4().makeRotationX(-Math.PI / 2);
  discs.forEach(([x, y, z, wall], i) => { matrix.makeScale(wall ? .205 : .285, wall ? .205 : .285, 1); if (!wall) matrix.premultiply(flat); matrix.setPosition(x, y, z); disc.setMatrixAt(i, matrix); });
  disc.frustumCulled = false;
  root.add(disc);
  for (const [x, , z, wall] of discs) if (!wall) { place(new T.TorusGeometry(.297, .013, 10, 56), WHITE, x, .002, z, { turn: [Math.PI / 2, 0, 0] }); for (const s of [-1, 1]) for (const t of [-1, 1]) tube(0x3a4356, x + s * .235, .004, z + t * .235, .012, .012, .006, { shine: true }, 12); }
  const halo = (x, y, z, w, h, hue, turn = [0, 0, 0]) => { const g = new T.PlaneGeometry(w, h); const values = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < values.length; i += 3) values.set(hue, i); g.setAttribute('hue', new T.BufferAttribute(values, 3)); return g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...turn)).setPosition(x, y, z)); };
  const glowing = own(T.mergeGeometries([
    halo(2.27, .31, -.505, 1.75, .56, [.05, .16, .95]), halo(2.27, .008, -.28, 1.8, .85, [.03, .11, .62], [-Math.PI / 2, 0, 0]),
    halo(-2.20, .010, .43, 1.05, 1.05, [.02, .07, .40], [-Math.PI / 2, 0, 0]), halo(2.23, .011, .43, 1.05, 1.05, [.02, .07, .40], [-Math.PI / 2, 0, 0]),
    halo(2.255, .915, -.686, .95, .52, [.42, .07, .20]), halo(-2.05, .88, -.553, 1.15, 1.15, [.05, .12, .17]), halo(-1.765, .24, -.300, .26, .34, [.55, .14, .22]),
  ]), new T.ShaderMaterial({ uniforms: pulse, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    vertexShader: 'attribute vec3 hue; varying vec3 c; varying vec2 v; void main(){ c = hue; v = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 c; varying vec2 v; uniform float time; void main(){ float d = max(0.0, 1.0 - length(v)); gl_FragColor = vec4(c * d * d * (.94 + .06 * sin(time * 1.3 + c.r * 40.0)), 1.0); }' }), 0, 0, 0);
  glowing.renderOrder = 2;
  glowing.receiveShadow = false;
  // the lava lamp
  const lava = own(new T.CylinderGeometry(.015, .024, .095, 18, 1), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
    vertexShader: 'varying vec3 p; varying vec3 n; void main(){ p = position; n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 p, n; uniform float time; void main(){ float m = 0.0; for (int i = 0; i < 5; i++) { float k = float(i); vec2 at = vec2(.008 * sin(time * .3 + k * 2.1), -.042 + .084 * fract(time * (.030 + .008 * k) + k * .23)); m += .000075 / (dot(p.xy - at, p.xy - at) + .00002); }
      float blob = smoothstep(.75, 1.15, m); vec3 c = mix(vec3(.52, .10, .30), vec3(1.0, .62, .26), blob); c *= .72 + .5 * pow(max(n.z, 0.0), 2.0); gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }` }), -1.765, .246, -.345);
  lava.name = 'Lava lamp';

  const solid = (parts, roughness, metalness, name) => { const mesh = new T.Mesh(T.mergeGeometries(parts), new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness })); mesh.name = name; mesh.receiveShadow = true; mesh.castShadow = false; root.add(mesh); return mesh; };
  solid(plain, .72, .06, 'Case pieces');
  solid(shiny, .36, .62, 'Case metal');
  return { bars };
}
