import * as T from './engine.mjs?v=25';

// The little drawn marks from her sprites: a heart, stars, a drop of sweat, "!", "Zzz".
// They pop up beside her head for a moment and drift off.

const ART = {
  heart: [['.PP.PP.', 'PWPPPPP', 'PPPPPPP', '.PPPPP.', '..PPP..', '...P...'], { P: '#ff5f9e', W: '#ffd9ea' }],
  star: [['...Y...', '...Y...', '..YWY..', 'YYWWWYY', '..YWY..', '...Y...', '...Y...'], { Y: '#ffc94d', W: '#fff6d6' }],
  drop: [['...B...', '..BB...', '..BBB..', '.BBBBB.', '.BWBBB.', '.BWBBB.', '..BBB..'], { B: '#8fd8ff', W: '#ffffff' }],
  bang: [['..OOO..', '..OWO..', '..OWO..', '..OOO..', '...O...', '.......', '..OOO..'], { O: '#ff8a3c', W: '#ffe2c4' }],
  ask: [['.CCCC..', 'CC..CC.', '....CC.', '..CCC..', '..CC...', '.......', '..CC...'], { C: '#8fd8ff' }],
  sleep: [['LLLLLL.', '...LL..', '..LL...', '.LL....', 'LLLLLL.', '.......', '.......'], { L: '#b9b2ff' }],
  vein: [['.R...R.', 'RR...RR', '.......', '.......', '.......', 'RR...RR', '.R...R.'], { R: '#ff4a4a' }],
  flame: [['...R...', '..RR...', '..ROR..', '.ROORR.', '.ROYOR.', '.ROYOR.', '..ROR..'], { R: '#ff4b2e', O: '#ff9a2e', Y: '#ffe07a' }],
  note: [['...NNN.', '...N.N.', '...N...', '...N...', '.NNN...', 'NNNN...', '.NN....'], { N: '#ffb35c' }],
};
const NAMES = Object.keys(ART);

// What each mood or beat puts in the air: [mark, how many].
export const MARKS = Object.freeze({
  happy: ['note', 2], excited: ['star', 4], surprised: ['bang', 1, 'drop', 2], flirty: ['heart', 3], annoyed: ['flame', 1], thinking: ['ask', 1],
  verified: ['star', 3], blocked: ['drop', 2], yawn: ['sleep', 3], chu: ['heart', 1], wink: ['star', 1], fluster: ['drop', 2], hum: ['note', 1], sparkle: ['star', 2], beam: ['star', 2], love: ['heart', 2], hmph: ['vein', 1],
});

function sheet() {
  const canvas = document.createElement('canvas');
  canvas.width = NAMES.length * 72;
  canvas.height = 72;
  const g = canvas.getContext('2d');
  NAMES.forEach((name, n) => {
    const [rows, colors] = ART[name];
    const at = (i, j) => rows[j]?.[i] && rows[j][i] !== '.';
    g.fillStyle = '#1a1020';
    for (let j = -1; j < 8; j++) for (let i = -1; i < 8; i++) if (at(i, j) || at(i - 1, j) || at(i + 1, j) || at(i, j - 1) || at(i, j + 1)) g.fillRect(n * 72 + 4 + i * 9, 4 + j * 9, 9, 9);
    rows.forEach((row, j) => [...row].forEach((cell, i) => { if (cell !== '.') { g.fillStyle = colors[cell]; g.fillRect(n * 72 + 4 + i * 9, 4 + j * 9, 9, 9); } }));
  });
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export function createMarks(scene) {
  const COUNT = 8;
  const slots = Array.from({ length: COUNT }, () => ({ born: -99, life: 1, x: 0, y: 0, kind: 0, size: 1, sway: 0 }));
  const geometry = new T.PlaneGeometry(1, 1);
  const kinds = new T.InstancedBufferAttribute(new Float32Array(COUNT), 1);
  const fades = new T.InstancedBufferAttribute(new Float32Array(COUNT), 1);
  geometry.setAttribute('kind', kinds);
  geometry.setAttribute('fade', fades);
  const mesh = new T.InstancedMesh(geometry, new T.ShaderMaterial({ uniforms: { sheet: { value: sheet() } }, transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `attribute float kind, fade; varying vec2 v; varying float a; void main(){ v = vec2((uv.x + kind) / ${NAMES.length.toFixed(1)}, uv.y); a = fade;
      vec4 at = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0); float size = length(instanceMatrix[0].xyz); float lean = instanceMatrix[1].x / max(size, .0001);
      at.xy += vec2(position.x - position.y * lean, position.y + position.x * lean) * size; gl_Position = projectionMatrix * at; }`,
    fragmentShader: 'uniform sampler2D sheet; varying vec2 v; varying float a; void main(){ vec4 c = texture2D(sheet, v); if (c.a < .4 || a < .01) discard; gl_FragColor = vec4(c.rgb, a);\n#include <colorspace_fragment>\n}' }), COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  mesh.visible = false;
  mesh.name = 'Mood marks';
  scene.add(mesh);
  const matrix = new T.Matrix4();
  const at = new T.Vector3();
  let next = 0;
  let clock = 0;
  let side = 1;
  return {
    pop(name) {
      const mark = MARKS[name];
      if (!mark) return;
      for (let pair = 0; pair < mark.length; pair += 2) for (let i = 0, kind = mark[pair], count = mark[pair + 1]; i < count; i++) {
        const slot = slots[next++ % COUNT];
        side = count === 1 ? 1 : -side;
        Object.assign(slot, { born: clock + i * .16, life: 1.5 + i * .12, kind: NAMES.indexOf(kind), size: .046 + (kind === 'bang' || kind === 'vein' || kind === 'flame' ? .018 : 0) - i * .004, sway: i * 1.7,
          x: kind === 'sleep' ? .16 + i * .035 : side * (.215 + (i % 3) * .022), y: kind === 'drop' ? .17 : kind === 'sleep' ? .16 + i * .045 : .205 + (i % 2) * .050 - (i % 3) * .025 });
      }
    },
    update(dt, head) {
      clock += dt;
      let any = false;
      slots.forEach((slot, i) => {
        const t = (clock - slot.born) / slot.life;
        const shown = t > 0 && t < 1;
        any ||= shown;
        // a quick pop with some give, then a slow drift
        const pop = shown ? Math.min(1, t * 7) * (1 + .35 * Math.exp(-t * 9) * Math.sin(t * 34)) : 0;
        const size = Math.max(.0001, slot.size * pop);
        const lean = .22 * Math.sin(clock * 2.4 + slot.sway);
        head.getWorldPosition(at);
        matrix.makeScale(size, size, size);
        matrix.elements[4] = size * lean;
        matrix.setPosition(at.x + slot.x + .010 * Math.sin(clock * 1.9 + slot.sway), at.y + slot.y + t * (slot.kind === NAMES.indexOf('drop') ? -.045 : .055), at.z + .13);
        mesh.setMatrixAt(i, matrix);
        kinds.setX(i, slot.kind);
        fades.setX(i, shown ? 1 - Math.max(0, (t - .72) / .28) : 0);
      });
      mesh.visible = any;
      if (any) { mesh.instanceMatrix.needsUpdate = kinds.needsUpdate = fades.needsUpdate = true; }
    },
    clear() { for (const slot of slots) slot.born = -99; mesh.visible = false; },
  };
}
