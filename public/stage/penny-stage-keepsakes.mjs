import * as T from './engine.mjs?v=26';

// What the two of you have, standing in her room: the gifts she made, her diary, a book for
// every folder you worked in, a coin for every job she finished, and a plant that grows with
// the days you talked. Nothing here is decoration: every piece stands for something real.

const CORAL = 0xe8742f;
const PLUM = 0xa8396f;
const PINK = 0xff8fc4;
const CREAM = 0xe9ddcb;
const NAVY = 0x2b3654;
const TEAL = 0x3fa7b8;
const GOLD = 0xe2a24a;
const COPPER = 0xc4723f;
const GREEN = 0x4fae72;
const INK = 0x14161f;
const WOOD = 0xb98a5a;
const SPINES = [PLUM, NAVY, CORAL, TEAL, CREAM, 0x6a4d8f, 0x3f8f63, GOLD];

export const SHELF = { x: -.872, y: .735, z: -.60 };
const LEDGE = .837;
const MIDDLE = .690;
const LOWER = .532;
// where gifts stand, newest first
const PLACES = [[-.700, MIDDLE], [-.786, MIDDLE], [-.872, MIDDLE], [-.958, MIDDLE], [-1.044, MIDDLE], [-.868, LEDGE], [-.955, LEDGE], [-1.042, LEDGE]];
const NEW_GIFT = [.268, .410, -.590];
const SILL = .4055;

const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
function picture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createKeepsakes(root, { pulse }) {
  const skins = {
    matte: new T.MeshStandardMaterial({ vertexColors: true, roughness: .66, metalness: .04 }),
    shiny: new T.MeshStandardMaterial({ vertexColors: true, roughness: .30, metalness: .58 }),
  };
  const tint = new T.Color();
  let parts;
  const begin = () => { parts = { matte: [], shiny: [] }; };
  const put = (geometry, hex, at, { turn = [0, 0, 0], scale = null, skin = 'matte' } = {}) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (scale) { flat.scale(...scale); flat.computeVertexNormals(); }
    const colors = new Float32Array(flat.attributes.position.count * 3);
    tint.setHex(hex);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    flat.setAttribute('color', new T.BufferAttribute(colors, 3));
    parts[skin].push(flat.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...turn)).setPosition(...at)));
  };
  const box = (hex, x, y, z, w, h, d, r = .004, how) => put(new T.RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), hex, [x, y, z], how);
  const rod = (hex, x, y, z, top, bottom, h, how, sides = 22) => put(new T.CylinderGeometry(top, bottom, h, sides), hex, [x, y, z], how);
  const ball = (hex, x, y, z, r, scale = null, how = {}) => put(new T.SphereGeometry(r, 22, 16), hex, [x, y, z], { ...how, scale });
  const heart = (hex, x, y, z, size) => HEART.forEach((row, j) => [...row].forEach((cell, i) => { if (cell === 'X') box(hex, x + (i - 3) * size, y + (2.5 - j) * size, z, size * .96, size * .96, .0016, .0004); }));
  // one thing: its pieces in one or two draw calls
  function finish(extra = []) {
    const group = new T.Group();
    for (const skin of ['matte', 'shiny']) {
      if (!parts[skin].length) continue;
      const mesh = new T.Mesh(T.mergeGeometries(parts[skin]), skins[skin]);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    for (const mesh of extra) group.add(mesh);
    return group;
  }
  const flatPicture = (map, w, h, x, y, z, { glow = false, tilt = 0 } = {}) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), glow ? new T.MeshBasicMaterial({ map, toneMapped: false }) : new T.MeshStandardMaterial({ map, roughness: .8 }));
    mesh.position.set(x, y, z);
    mesh.rotation.x = tilt;
    return mesh;
  };

  // ---- the gifts, one shape for each kind ----
  const MAKE = {
    letter() {
      box(CREAM, 0, .031, 0, .074, .052, .007, .003, { turn: [-.16, 0, 0] });
      for (const side of [-1, 1]) box(0xcdbfa9, side * .0175, .0405, .0030, .041, .0016, .0016, .0005, { turn: [-.16, 0, side * .56] });
      put(new T.CylinderGeometry(.0095, .0095, .0040, 20), PLUM, [0, .0295, .0058], { turn: [Math.PI / 2 - .16, 0, 0] });
      heart(PINK, 0, .0297, .0083, .0014);
      box(COPPER, 0, .003, .004, .052, .006, .024, .002, { skin: 'shiny' });
    },
    award() {
      box(NAVY, 0, .009, 0, .046, .018, .034, .003);
      box(GOLD, 0, .0095, .0172, .026, .007, .0012, .0004, { skin: 'shiny' });
      rod(GOLD, 0, .026, 0, .006, .013, .018, { skin: 'shiny' });
      rod(GOLD, 0, .054, 0, .0255, .009, .042, { skin: 'shiny' });
      put(new T.TorusGeometry(.0250, .0026, 10, 30), GOLD, [0, .075, 0], { turn: [Math.PI / 2, 0, 0], skin: 'shiny' });
      for (const side of [-1, 1]) put(new T.TorusGeometry(.0125, .0026, 10, 22), GOLD, [side * .026, .060, 0], { skin: 'shiny' });
      heart(CORAL, 0, .060, .0212, .0024);
    },
    poem() {
      rod(CREAM, 0, .0165, 0, .0125, .0125, .070, { turn: [0, 0, Math.PI / 2] });
      for (const side of [-1, 1]) { rod(0xcdbfa9, side * .0353, .0165, 0, .0095, .0095, .0012, { turn: [0, 0, Math.PI / 2] }); rod(0x8a6f52, side * .0361, .0165, 0, .0030, .0030, .0012, { turn: [0, 0, Math.PI / 2] }); }
      rod(PLUM, 0, .0165, 0, .0133, .0133, .012, { turn: [0, 0, Math.PI / 2] });
      for (const side of [-1, 1]) put(new T.TorusGeometry(.0082, .0027, 8, 18), PLUM, [side * .0085, .0315, .003], { scale: [1.15, .72, 1], turn: [0, 0, side * .5] });
      ball(PLUM, 0, .0302, .004, .0040);
      box(COPPER, -.022, .002, 0, .008, .004, .030, .001, { skin: 'shiny' }); box(COPPER, .022, .002, 0, .008, .004, .030, .001, { skin: 'shiny' });
    },
    picture() {
      for (const [x, y, w, h] of [[0, .0745, .078, .008], [0, .0075, .078, .008], [-.035, .041, .008, .062], [.035, .041, .008, .062]]) box(WOOD, x, y, 0, w, h, .010, .002, {});
      box(INK, 0, .041, -.003, .066, .062, .004, .001);
      box(WOOD, 0, .026, -.016, .010, .050, .004, .001, { turn: [.42, 0, 0] });
      return [flatPicture(picture(128, 118, (g, w, h) => {
        const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#3b2c63'); sky.addColorStop(.55, '#d95b86'); sky.addColorStop(1, '#ffb060'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
        g.fillStyle = '#ffe2a1'; g.beginPath(); g.arc(78, 66, 19, 0, 7); g.fill();
        g.fillStyle = '#8a3a68'; g.beginPath(); g.moveTo(0, 92); g.quadraticCurveTo(34, 58, 70, 88); g.quadraticCurveTo(100, 70, 128, 90); g.lineTo(128, 118); g.lineTo(0, 118); g.fill();
        g.fillStyle = '#33243f'; g.beginPath(); g.moveTo(0, 104); g.quadraticCurveTo(60, 84, 128, 106); g.lineTo(128, 118); g.lineTo(0, 118); g.fill();
      }), .063, .059, 0, .041, .0002)];
    },
    game() {
      box(CORAL, 0, .040, 0, .050, .078, .014, .006, { turn: [-.12, 0, 0] });
      box(INK, 0, .0545, .0052, .040, .034, .0030, .002, { turn: [-.12, 0, 0] });
      for (const [w, h] of [[.014, .0046], [.0046, .014]]) box(INK, -.0115, .0230, .0095, w, h, .003, .001, { turn: [-.12, 0, 0] });
      for (const [x, y] of [[.0085, .0205], [.0168, .0260]]) rod(CREAM, x, y, .0094, .0038, .0038, .003, { turn: [Math.PI / 2 - .12, 0, 0] }, 14);
      return [flatPicture(picture(96, 80, (g, w, h) => {
        g.fillStyle = '#0d2230'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#7fe9ff'; HEART.forEach((row, j) => [...row].forEach((cell, i) => { if (cell === 'X') g.fillRect(27 + i * 6, 12 + j * 6, 5, 5); }));
        g.fillStyle = '#ffb36b'; for (const [x, y, wide] of [[8, 64, 26], [40, 56, 18], [66, 64, 22]]) g.fillRect(x, y, wide, 5);
      }), .0345, .0285, 0, .0546, .0072, { glow: true, tilt: -.12 })];
    },
    coupons() {
      box(NAVY, 0, .007, 0, .056, .014, .026, .003);
      [[TEAL, -.30, -.010, -.006], [PINK, 0, 0, 0], [GOLD, .30, .010, .006]].forEach(([hex, lean, x, z]) => {
        box(hex, x, .040, z, .030, .060, .0026, .001, { turn: [0, 0, -lean] });
        const up = (d, side) => [x + Math.sin(lean) * d + Math.cos(lean) * side, .040 + Math.cos(lean) * d - Math.sin(lean) * side];
        const [a, b] = up(.016, 0); box(CREAM, a, b, z + .0016, .020, .0060, .0012, .0004, { turn: [0, 0, -lean] });
        for (let i = -2; i <= 2; i++) { const [c, e] = up(.004, i * .0055); ball(CREAM, c, e, z + .0014, .0012); }
      });
    },
    quiz() {
      box(PLUM, 0, .0300, 0, .056, .056, .050, .008, { turn: [0, .34, 0] });
      const mark = picture(128, 128, (g) => { g.fillStyle = '#a8396f'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#ffd98a'; g.font = '900 108px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 64, 70); });
      const front = flatPicture(mark, .040, .040, Math.sin(.34) * .0254, .0302, Math.cos(.34) * .0254);
      front.rotation.y = .34;
      const side = flatPicture(mark, .036, .040, -Math.cos(.34) * .0284, .0302, Math.sin(.34) * .0284);
      side.rotation.y = .34 - Math.PI / 2;
      return [front, side];
    },
    forecast() {
      rod(COPPER, 0, .006, 0, .022, .028, .012, { skin: 'shiny' });
      put(new T.TorusGeometry(.0190, .0040, 10, 30), COPPER, [0, .0135, 0], { turn: [Math.PI / 2, 0, 0], skin: 'shiny' });
      const orb = new T.Mesh(new T.SphereGeometry(.029, 32, 24), new T.ShaderMaterial({ uniforms: pulse, toneMapped: false,
        vertexShader: 'varying vec3 n, p, v; void main(){ n = normalize(normalMatrix * normal); p = position / .029; vec4 at = modelViewMatrix * vec4(position, 1.0); v = normalize(-at.xyz); gl_Position = projectionMatrix * at; }',
        fragmentShader: `varying vec3 n, p, v; uniform float time;
          void main(){ float edge = 1.0 - max(0.0, dot(n, v)); float t = time * .22;
            float swirl = .5 + .5 * sin(p.x * 3.4 + sin(p.y * 4.0 + t * 2.0) * 1.5 + t * 3.0) * cos(p.y * 3.0 - t * 2.0 + p.z * 2.0);
            vec3 c = mix(vec3(.23, .09, .36), vec3(.86, .34, .62), swirl); c = mix(c, vec3(.42, .82, .98), smoothstep(.55, 1.0, edge) * .75);
            c += vec3(1.0, .95, .9) * smoothstep(.965, .99, dot(n, normalize(vec3(-.45, .62, .64)))); gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment>
          }` }));
      orb.position.y = .041;
      return [orb];
    },
    revenge() {
      ball(0xffc83d, 0, .0215, -.002, .026, [1.02, .80, 1.10]);
      ball(0xffc83d, 0, .0510, .008, .0195);
      put(new T.CylinderGeometry(.0004, .0090, .017, 16), 0xffc83d, [0, .031, -.030], { turn: [-.95, 0, 0] });
      ball(CORAL, 0, .0475, .0275, .0080, [1.15, .45, 1]);
      for (const side of [-1, 1]) {
        ball(INK, side * .0078, .0545, .0252, .0030);
        box(INK, side * .0080, .0602, .0243, .0088, .0020, .0020, .0006, { turn: [0, 0, side * .46] });
        put(new T.CylinderGeometry(.0003, .0042, .015, 14), PLUM, [side * .0105, .0720, .006], { turn: [0, 0, side * -.32] });
        ball(0xf2b52c, side * .0245, .0235, -.002, .0130, [.42, .72, 1.1]);
      }
    },
  };
  function wrapped() {
    box(PLUM, 0, .029, 0, .066, .056, .058, .005);
    box(PLUM, 0, .061, 0, .072, .014, .064, .004);
    box(GOLD, 0, .0345, 0, .013, .0680, .0650, .002); box(GOLD, 0, .0345, 0, .0730, .0680, .013, .002);
    for (const side of [-1, 1]) put(new T.TorusGeometry(.0115, .0042, 10, 24), GOLD, [side * .0125, .0790, 0], { scale: [1.18, .80, 1.2], turn: [0, 0, side * .42] });
    ball(GOLD, 0, .0745, 0, .0062);
  }

  // ---- her diary ----
  function diaryBook(unread) {
    const how = { turn: [-.20, .12, 0] };
    box(CREAM, .0008, .0505, -.0002, .066, .091, .0130, .002, how);
    box(0x7d2a55, 0, .0505, -.0075, .072, .098, .0032, .002, how);
    box(PLUM, 0, .0520, .0075, .072, .098, .0032, .002, how);
    box(PLUM, -.0350, .0505, .0040, .0050, .098, .0170, .002, how);
    box(GOLD, .0245, .0515, .0100, .0050, .098, .0012, .0004, { ...how, skin: 'shiny' });
    heart(PINK, -.0050, .0600, .0102, .0050);
    box(CORAL, .0100, .1040, -.0050, .0070, unread ? .026 : .012, .0010, .0004, how);
    rod(TEAL, .0480, .0062, .012, .0030, .0030, .070, { turn: [Math.PI / 2, 0, .5] }, 12);
  }

  // ---- the shelf itself ----
  begin();
  const wide = .462;
  box(0x2a3650, SHELF.x, .690, -.6855, wide, .390, .010, .004);
  for (const y of [MIDDLE, LOWER]) {
    box(WOOD, SHELF.x, y - .0075, -.6250, wide, .015, .118, .004);
    for (const side of [-1, 1]) box(0x77839a, SHELF.x + side * .185, y - .030, -.6600, .012, .034, .044, .003);
  }
  // the little TV keeps its own foot on the top board
  box(WOOD, SHELF.x, LEDGE - .0075, -.6250, wide, .015, .118, .004);
  const furniture = finish();
  furniture.name = 'Her shelf';
  root.add(furniture);

  // ---- what stands on it now ----
  const things = new T.Group();
  things.name = 'Keepsakes';
  root.add(things);
  let drawn = '';
  let parcel = null;
  const label = new Map();
  function stand(group, x, y, z, about, turn = 0) {
    group.position.set(x, y, z);
    group.rotation.y = turn;
    things.add(group);
    label.set(group, about);
    return group;
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function plant({ plant: stage = 3, days = 0 }) {
    begin();
    const x = 0; const z = 0;
    rod(0xd9d2cb, x, .027, z, .034, .026, .054); rod(0x2a1c1c, x, .0535, z, .031, .031, .006);
    const leaves = [3, 6, 11, 17, 21, 24, 26, 28][stage] || 3;
    const size = [.62, .80, .92, 1, 1.12, 1.22, 1.30, 1.36][stage] || .6;
    for (let i = 0; i < leaves; i++) {
      const turn = i * 2.4; const lean = .20 + (i / Math.max(17, leaves)) * .98; const long = (.044 + ((i * 37) % 26) / 1000) * size;
      const out = new T.Vector3(Math.cos(turn) * Math.sin(lean), Math.cos(lean), Math.sin(turn) * Math.sin(lean));
      const g = new T.SphereGeometry(1, 10, 8); g.scale(.0125 * Math.min(1.1, size), long * .62, .0045);
      g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), out));
      put(g, i % 4 ? GREEN : 0x69c58a, [x + out.x * long * .8, .057 + out.y * long * .8, z + out.z * long * .8]);
    }
    const flowers = [0, 0, 0, 0, 0, 1, 2, 3][stage] || 0;
    for (let f = 0; f < flowers; f++) {
      const at = [[-.006, .150, .012], [.026, .132, .014], [-.034, .126, .016]][f];
      rod(0x3f8f5c, at[0] * .6, (at[1] + .060) / 2, at[2] * .6, .0016, .0020, at[1] - .060, { turn: [.06, 0, -at[0] * 5] }, 8);
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + f; ball(f % 2 ? 0xffb36b : PINK, at[0] + Math.cos(a) * .0088, at[1] + Math.sin(a) * .0088, at[2], .0066, [1, 1, .5]); }
      ball(0xffe08a, ...at.map((v, i) => v + (i === 2 ? .003 : 0)), .0046);
    }
    stand(finish(), .385, SILL, -.615, { kind: 'plant', text: days ? `${plural(days, 'day', 'days')} together. The plant grows with them.` : 'It grows with the days you talk.' });
  }
  function coins(jobs) {
    if (!jobs) return;
    begin();
    const shown = Math.min(jobs, 24);
    for (let i = 0; i < shown; i++) {
      const stack = Math.floor(i / 8); const up = i % 8;
      rod(COPPER, -stack * .054 + ((i * 7) % 5 - 2) * .0016, .0038 + up * .0074, ((i * 3) % 5 - 2) * .0014, .024, .024, .0066, { skin: 'shiny' });
    }
    stand(finish(), -.500, SILL, -.612, { kind: 'coins', text: `A coin for every job she finished: ${jobs}` });
  }
  function books(list) {
    let x = -.668;
    for (const book of list) {
      begin();
      const thick = .0135 + Math.min(.016, book.days * .0013);
      const seed = parseInt(book.id.slice(0, 4), 16) || 0;
      const tall = .088 + (seed % 5) * .006;
      const hex = SPINES[seed % SPINES.length];
      box(hex, 0, tall / 2, 0, thick, tall, .074, .0024);
      box(hex === CREAM ? PLUM : CREAM, 0, tall * .74, .0366, thick * .66, tall * .16, .0014, .0004);
      box(GOLD, 0, tall * .16, .0367, thick * .8, .0024, .0012, .0003, { skin: 'shiny' });
      if (x - thick < -1.09) break;
      stand(finish(), x - thick / 2, LOWER, -.622, { kind: 'book', id: book.id, text: `${book.name}, ${plural(book.days, 'day', 'days')} of work since ${new Date(book.first).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}` });
      x -= thick + .0022;
    }
  }
  const NAMES = { letter: 'Letter', award: 'Award', poem: 'Poem', picture: 'Picture', game: 'Game', coupons: 'Coupons', quiz: 'Quiz', forecast: 'Forecast', revenge: 'Revenge' };
  function show(state) {
    const key = JSON.stringify(state);
    if (key === drawn) return false;
    drawn = key;
    clear();
    plant(state);
    coins(state.jobs || 0);
    books(state.books || []);
    const all = state.gifts || [];
    const fresh = all.find(gift => !gift.opened);
    if (fresh) { begin(); wrapped(); parcel = stand(finish(), ...NEW_GIFT, { kind: 'gift', id: fresh.id, text: 'Something from Penny. Open it.' }, -.3); }
    all.filter(gift => gift !== fresh).slice(0, PLACES.length).forEach((gift, i) => {
      begin();
      const extra = gift.opened ? MAKE[gift.kind]?.() : wrapped();
      const [x, y] = PLACES[i];
      stand(finish(extra || []), x, y, -.614, { kind: 'gift', id: gift.id, title: gift.title, text: gift.opened ? `${NAMES[gift.kind] || 'Gift'}: ${gift.title}` : 'Not opened yet' }, [-.10, .08, .16, -.06, .12, .10, -.12, .06][i]);
    });
    if (state.diary) { begin(); diaryBook(state.diary.unread > 0); stand(finish(), .484, SILL, -.612, { kind: 'diary', text: state.diary.unread ? 'Her diary. There is a new page.' : 'Her diary' }); }
    things.updateMatrixWorld(true);
    return true;
  }
  function clear() {
    for (const group of [...things.children]) {
      group.traverse(node => { node.geometry?.dispose(); if (node.material && !Object.values(skins).includes(node.material)) { node.material.map?.dispose(); node.material.dispose(); } });
      group.removeFromParent();
    }
    label.clear();
    parcel = null;
  }

  // ---- finding what is under the pointer ----
  const corner = new T.Vector3();
  // How big a thing is, in its own space, measured once.
  function sizeOf(group) {
    if (group.userData.size) return group.userData.size;
    const low = new T.Vector3(9, 9, 9); const high = new T.Vector3(-9, -9, -9);
    for (const mesh of group.children) {
      const at = mesh.geometry.attributes.position;
      mesh.updateMatrix();
      for (let i = 0; i < at.count; i++) { corner.fromBufferAttribute(at, i).applyMatrix4(mesh.matrix); low.min(corner); high.max(corner); }
    }
    return (group.userData.size = { low, high });
  }
  // `slack` lets small things be easier to hit than their outline, in screen units.
  function find(x, y, camera, slack = .012) {
    let best = null;
    for (const group of things.children) {
      const { low, high } = sizeOf(group);
      group.updateWorldMatrix(true, false);
      const view = { left: 9, right: -9, low: 9, high: -9 };
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? high.x : low.x, i & 2 ? high.y : low.y, i & 4 ? high.z : low.z).applyMatrix4(group.matrixWorld).project(camera);
        view.left = Math.min(view.left, corner.x); view.right = Math.max(view.right, corner.x);
        view.low = Math.min(view.low, corner.y); view.high = Math.max(view.high, corner.y);
      }
      if (x < view.left - slack || x > view.right + slack || y < view.low - slack || y > view.high + slack) continue;
      const middle = (view.left + view.right) / 2;
      const off = Math.hypot(x - middle, y - (view.low + view.high) / 2);
      if (!best || off < best.off) best = { off, ...label.get(group), at: { x: middle, y: view.high } };
    }
    return best;
  }

  show({ plant: 3, days: 0 });
  drawn = '';
  return {
    show, find,
    // a new gift gives a little hop now and then, so it gets noticed
    update(seconds, still) {
      if (!parcel) return false;
      const t = seconds % 6;
      const hop = still || t > .9 ? 0 : Math.abs(Math.sin(t / .9 * Math.PI * 2)) * (1 - t / .9);
      parcel.position.y = NEW_GIFT[1] + hop * .016;
      parcel.rotation.z = still || t > .9 ? 0 : Math.sin(t / .9 * Math.PI * 4) * .07 * (1 - t / .9);
      return hop > 0;
    },
    things,
  };
}
