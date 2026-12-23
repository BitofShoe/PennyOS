import * as T from './engine.mjs?v=19';

// Penny's face is drawn live on a patch fitted to her head: lids, irises, brows
// and mouth are shapes with a handful of controls, so every mood is a pose, every
// pose blends, and the lines stay sharp at any size.
//
// Sizes are in "eye units": 1 is half the width of one eye. `L` is Penny's left
// eye (screen right when she faces us).

const EYE = {
  top: 0.44,      // height of the upper lid
  low: 0.70,      // depth of the lower lid
  slant: 0,       // upper lid falls towards the nose (+) or towards the ear (-)
  arc: 0,         // shape of the closed eye: + is a happy arch
  brow: 0.98,     // brow height
  tilt: 0.30,     // brow: outer end up (+)
  bend: 0.10,     // brow arch
};
const FACE = {
  gazeX: 0, gazeY: 0, iris: 1, pupil: 1, star: 0, blush: 0, cheer: 0, shade: 0,
  mouthX: 0, mouthY: 0, wide: 0.25, open: 0, curve: -0.09, skew: 0, round: 0, teeth: 0, fang: 0,
};

const pose = (face, both, left = {}, right = {}) => ({
  ...FACE, ...face, L: { ...EYE, ...both, ...left }, R: { ...EYE, ...both, ...right },
});

// The rest face keeps her approved look: narrow, level lids, one brow lower, a
// small unimpressed mouth. Nothing opens wider than it needs to.
export const MOOD_FACES = Object.freeze({
  calm: pose({ skew: 0.07, curve: 0.05, wide: 0.30 }, {}, { brow: 1.16, tilt: 0.16 }, { brow: 0.96, tilt: 0.24, top: 0.40 }),
  happy: pose({ wide: 0.62, open: 0.58, curve: 0.15, teeth: 1, blush: 0.35, mouthY: 0.12 }, { top: 0.58, low: 0.60, brow: 1.40, tilt: 0.02, bend: 0.22 }),
  excited: pose({ wide: 0.68, open: 0.98, curve: 0.12, teeth: 0.4, fang: 1, star: 1, blush: 0.5, cheer: 1, iris: 1.02, mouthY: 0.26 }, { top: 0.80, low: 0.74, brow: 1.64, tilt: 0.04, bend: 0.26 }),
  surprised: pose({ wide: 0.27, open: 0.66, round: 1, curve: 0, iris: 0.86, pupil: 0.72 }, { top: 0.96, low: 0.86, brow: 1.84, tilt: -0.06, bend: 0.32 }),
  flirty: pose({ wide: 0.54, open: 0.34, curve: 0.15, skew: 0.12, teeth: 1, blush: 0.9, gazeX: 0.12, mouthY: 0.06 }, { top: 0.33, low: 0.55, slant: -0.05, brow: 1.06, tilt: 0.08, bend: 0.22 }, { brow: 1.20 }, { top: 0.27, brow: 0.94 }),
  smug: pose({ wide: 0.62, curve: 0.14, skew: 0.24, teeth: 0, fang: 0.9, gazeX: 0.10, mouthX: 0.05, mouthY: 0.04 }, { top: 0.34, low: 0.58, slant: 0.08, brow: 0.96, tilt: 0.30, bend: 0.06 }, { brow: 1.36, tilt: 0.22, bend: 0.18, top: 0.42 }, { top: 0.28 }),
  annoyed: pose({ wide: 0.32, curve: -0.22, gazeX: -0.26, shade: 0.35 }, { top: 0.27, low: 0.62, slant: 0.13, brow: 0.82, tilt: 0.40, bend: -0.04 }, { top: 0.31 }, { top: 0.23, brow: 0.74 }),
  thinking: pose({ wide: 0.20, curve: -0.02, skew: 0.10, mouthX: 0.12, gazeX: 0.36, gazeY: 0.26 }, { top: 0.60, low: 0.72, brow: 1.24, tilt: 0.06, bend: 0.18 }, { top: 0.66, brow: 1.46 }, { top: 0.42, brow: 0.94, tilt: 0.26, bend: 0 }),
});

// Faces for what she is doing rather than how she feels.
export const ACTIVITY_FACES = Object.freeze({
  focus: pose({ wide: 0.20, curve: -0.05, gazeX: 0.10, gazeY: -0.30 }, { top: 0.38, low: 0.62, slant: 0.05, brow: 0.96, tilt: 0.28 }),
  proud: pose({ wide: 0.66, open: 0.36, curve: 0.18, skew: 0.10, teeth: 1, blush: 0.35, mouthY: 0.08 }, { top: 0.44, low: 0.54, brow: 1.22, tilt: 0.10, bend: 0.18 }, { brow: 1.40 }),
  stuck: pose({ wide: 0.34, open: 0.22, curve: -0.16, skew: -0.08, teeth: 1, shade: 0.3 }, { top: 0.42, low: 0.60, slant: -0.06, brow: 1.12, tilt: -0.14, bend: 0.04 }),
});

// Short-lived looks that sit on top of a mood.
export const FACE_BEATS = Object.freeze({
  laugh: { all: { wide: 0.68, open: 0.86, curve: 0.16, teeth: 1, fang: 0.6, blush: 0.6 }, eye: { top: -0.70, arc: 0.55, brow: 1.40, tilt: 0.05 } },
  content: { all: { wide: 0.46, open: 0, curve: 0.13, blush: 0.4 }, eye: { top: -0.70, arc: 0.45, brow: 1.22, tilt: 0.06 } },
  sip: { all: { wide: 0.10, open: 0.05, curve: 0 }, eye: { top: -0.70, arc: -0.12, brow: 1.16, tilt: 0.12 } },
  shut: { all: { wide: 0.26, curve: -0.12 }, eye: { top: -0.70, arc: -0.20, brow: 0.86, tilt: 0.36 } },
  wink: { all: { wide: 0.58, open: 0.30, curve: 0.17, skew: 0.14, teeth: 1, blush: 0.9 }, eye: {}, L: { top: 0.40, brow: 1.28 }, R: { top: -0.70, arc: 0.40, brow: 0.96, tilt: 0.12 } },
  yawn: { all: { wide: 0.30, open: 0.95, round: 0.8, curve: 0 }, eye: { top: -0.70, arc: -0.25, brow: 1.36, tilt: -0.10 } },
});

const FACES = { ...MOOD_FACES, ...ACTIVITY_FACES };
const EYE_KEYS = Object.keys(EYE);
const FACE_KEYS = Object.keys(FACE);

const VERTEX = `
#include <common>
#include <skinning_pars_vertex>
varying vec2 vFace;
varying float vFacing;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vFace = vec2((uv.x - .5) * .224, .806 - uv.y * .146);
  vec4 seen = modelViewMatrix * vec4(transformed, 1.0);
  vFacing = dot(normalize(normalMatrix * objectNormal), normalize(-seen.xyz));
  gl_Position = projectionMatrix * seen;
}`;

const FRAGMENT = `
precision highp float;
varying vec2 vFace;
varying float vFacing;
uniform float eyeL[7];
uniform float eyeR[7];
uniform vec2 gaze;
uniform float iris, pupil, star, blush, cheer, shade, time;
uniform float mouthX, mouthY, wide, open, curve, skew, rounded, teeth, fang;
uniform vec3 tint;
const float UNIT = .0250;
float px;
float fillOf(float d) { return 1.0 - smoothstep(-px, px, d); }
void lay(inout vec4 base, vec3 color, float a) {
  a = clamp(a, 0.0, 1.0);
  float outA = a + base.a * (1.0 - a);
  base.rgb = outA > .0001 ? (color * a + base.rgb * base.a * (1.0 - a)) / outA : color;
  base.a = outA;
}
float ellipse(vec2 p, vec2 r) { float k = length(p / r); return (k - 1.0) * min(r.x, r.y); }
float starShape(vec2 p, float r, float points, float inner) {
  float a = atan(p.x, p.y), n = 6.2831853 / points;
  a = abs(mod(a + n * .5, n) - n * .5) / (n * .5);
  return length(p) - r * mix(1.0, inner, pow(a, .72));
}
float segment(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }

void eye(inout vec4 ink, float side, float e[7]) {
  vec2 p = vec2(side * (vFace.x - side * .0530), vFace.y - .7365) / UNIT;
  if (abs(p.x) > 2.1 || p.y > 2.6 || p.y < -2.2) return;
  float top = e[0], low = e[1], slant = e[2], arc = e[3];
  float t = p.x, c = clamp(t, -1.0, 1.0), at = abs(c);
  float shut = 1.0 - smoothstep(-.58, .10, top);
  float bow = mix(-.30, arc, step(.001, abs(arc)));
  float upper = top * (1.0 - .30 * pow(at, 3.0) * (1.0 - shut)) + slant * c * 1.15 + .055 * c * (1.0 - shut);
  float lower = -low * (1.0 - .42 * pow(at, 2.4)) + .05 * c;
  float closed = -.34 + bow * (1.0 - at * at) - .02 * c;
  upper = mix(upper, closed, shut);
  upper = max(upper, mix(lower + .02, closed, shut));
  float side0 = mix(-.985, -.90, clamp(-p.y * .7, 0.0, 1.0)), side1 = mix(1.0, .84, clamp(-p.y * 1.1, 0.0, 1.0));
  float hole = max(max(p.y - upper, lower - p.y), max(side0 - t, t - side1));
  float inside = fillOf(hole) * (1.0 - step(.98, shut));

  // whites, with the lid's own soft shadow
  float under = upper - p.y;
  vec3 white = mix(vec3(.985, .970, .985), vec3(.735, .665, .800), 1.0 - smoothstep(.05, .34, under));
  lay(ink, white, inside);

  // iris
  vec2 q = p - vec2(side * gaze.x * .42 - .015, -.105 + gaze.y * .30);
  vec2 r = vec2(.575, .775) * iris;
  float d = length(q / r);
  float edge = ellipse(q, r);
  float inIris = fillOf(edge) * inside;
  float v = q.y / r.y;
  vec3 deep = vec3(.235, .075, .345), mid = vec3(.640, .165, .520), glow = vec3(.985, .455, .610);
  vec3 col = mix(mix(glow, mid, smoothstep(-.86, -.12, v)), deep, smoothstep(-.10, .74, v));
  float rays = .5 + .5 * sin(atan(q.x / r.x, v) * 26.0);
  col += vec3(.10, .035, .07) * rays * smoothstep(.40, .62, d) * (1.0 - smoothstep(.70, .90, d)) * smoothstep(.4, -.6, v);
  col = mix(col, vec3(1.0, .72, .74), .60 * (1.0 - smoothstep(.0, .34, length((q / r - vec2(0.0, -.56)) * vec2(.72, 1.35)))));
  col = mix(col, vec3(.155, .035, .220), smoothstep(.83, .93, d));
  float pd = length(q / (r * vec2(.36, .43) * pupil));
  col = mix(col, vec3(.120, .025, .175), 1.0 - smoothstep(.90, 1.08, pd));
  col *= mix(1.0, .62, (1.0 - smoothstep(.02, .36, under)));
  lay(ink, col, inIris);

  // cheer: a held gold star over the pupil, separate from how open the lid is
  if (star > .01) {
    float pulse = 1.0 + .05 * sin(time * 5.0);
    float s = starShape(q / iris - vec2(0.0, -.02), .47 * star * pulse, 5.0, .50);
    lay(ink, vec3(.30, .05, .22), fillOf(s - .055) * inside * .9);
    lay(ink, mix(vec3(1.0, .70, .16), vec3(1.0, .93, .56), smoothstep(-.35, .35, q.y)), fillOf(s) * inside);
  }

  // catchlights keep to the same side in both eyes
  float sx = side * q.x;
  vec2 h = vec2(sx, q.y);
  lay(ink, vec3(1.0), fillOf(ellipse(h - vec2(-.215, .235) * iris, vec2(.165, .150) * mix(1.0, .8, star))) * inside);
  lay(ink, vec3(1.0, .93, .97), fillOf(ellipse(h - vec2(.215, -.390) * iris, vec2(.075, .085))) * inside * .92);
  if (star > .01) {
    float tw = .5 + .5 * sin(time * 7.0 + side * 1.7);
    lay(ink, vec3(1.0), fillOf(starShape(h - vec2(.27, .36), .16 * star * (.7 + .3 * tw), 4.0, .26)) * inside);
  }

  // lower lash line, heavier towards the outside, with two short lashes
  float lowInk = abs(p.y - lower) - .030 * smoothstep(-.35, .55, t);
  lay(ink, vec3(.330, .085, .130), fillOf(lowInk) * step(-.4, t) * step(t, side1) * (1.0 - shut) * .85);
  float tick = min(segment(p, vec2(.56, lower - .03), vec2(.62, lower - .115)), segment(p, vec2(.80, lower + .03), vec2(.90, lower - .055))) - .020;
  lay(ink, vec3(.330, .085, .130), fillOf(tick) * (1.0 - shut) * .75);

  // upper lash: one tapered stroke with a sharp outer wing
  float inner = smoothstep(-1.13, -.55, t);
  float thick = mix(.055, .205, inner) + .075 * smoothstep(.2, .95, t);
  float outer = clamp((t - .93) / .50, 0.0, 1.0);
  float wing = mix(.62, -.10, shut * step(arc, .01)) - .15 * clamp(-slant, 0.0, 1.0);
  float base = upper + outer * outer * .10 + outer * wing * .42;
  thick *= (1.0 - pow(outer, .85));
  thick *= mix(1.0, .74, shut);
  float lash = max(max(base - p.y, p.y - base - thick), max(-1.13 - t, t - 1.43));
  vec2 f1 = vec2(.60, upper + thick * .8), f2 = vec2(.90, upper + thick * .75);
  float flick = max(segment(p, f1, f1 + vec2(.17, .150)) - .050 * (1.0 - smoothstep(0.0, .20, length(p - f1))), -1.0);
  flick = min(flick, segment(p, f2, f2 + vec2(.24, .165)) - .060 * (1.0 - smoothstep(0.0, .27, length(p - f2))));
  float drop = max(segment(p, vec2(.98, upper - .02), vec2(1.20, upper - .20)) - .060 * (1.0 - smoothstep(0.0, .28, length(p - vec2(.98, upper)))), -1.0);
  lay(ink, vec3(.140, .030, .085), max(fillOf(lash), max(fillOf(flick), fillOf(drop) * (1.0 - shut))));
  lay(ink, vec3(.46, .16, .20), fillOf(abs(p.y - base - thick * .62) - .016) * smoothstep(-.7, -.1, t) * (1.0 - smoothstep(.3, .85, t)) * .55);

  // fold above the lid
  float fold = abs(p.y - (upper + thick + .125 + .03 * c)) - .016 * (1.0 - c * c);
  lay(ink, vec3(.70, .33, .27), fillOf(fold) * step(abs(t), .86) * .62 * (1.0 - .7 * shut));
}

void brow(inout vec4 ink, float side, float e[7]) {
  vec2 p = vec2(side * (vFace.x - side * .0530), vFace.y - .7365) / UNIT;
  float t = (p.x + .02) / .98;
  float y = e[4] + e[5] * t + e[6] * (1.0 - t * t);
  float body = .066 * smoothstep(-1.08, -.86, t) * (1.0 - .86 * smoothstep(-.35, 1.12, t));
  float d = max(abs(p.y - y) - body, abs(t) - 1.10);
  lay(ink, vec3(.565, .150, .085), fillOf(d) * .96);
}

void cheeks(inout vec4 ink) {
  for (float side = -1.0; side < 1.5; side += 2.0) {
    vec2 p = vec2(side * (vFace.x - side * .0700), vFace.y - .7060) / UNIT;
    float soft = exp(-dot(p * vec2(1.25, 2.3), p * vec2(1.25, 2.3)));
    lay(ink, vec3(.965, .325, .330), soft * blush * .52);
    float marks = 9.0;
    for (float i = -1.0; i < 1.5; i += 1.0) marks = min(marks, segment(p, vec2(i * .22 - .05, -.10), vec2(i * .22 + .06, .11)) - .024);
    lay(ink, vec3(.885, .200, .235), fillOf(marks) * smoothstep(.35, .9, blush) * .75);
  }
  // annoyed shading across the bridge
  vec2 b = vec2(vFace.x, vFace.y - .7720) / UNIT;
  lay(ink, vec3(.42, .20, .38), shade * .45 * exp(-dot(b * vec2(.32, .75), b * vec2(.32, .75))));
}

void mouth(inout vec4 ink) {
  vec2 p = vec2(vFace.x - mouthX * UNIT, vFace.y - (.6905 + mouthY * UNIT)) / UNIT;
  float w = wide * mix(1.0, .92, rounded);
  float t = p.x / max(w, .02), at = min(abs(t), 1.0);
  float mid = curve * (at * at - .35) + skew * t * .55;
  float gap = open * mix(1.0, .80, rounded);
  float up = mid + mix(gap * .13 * (1.0 - at * at), gap * .50 * sqrt(max(0.0, 1.0 - at * at)), rounded);
  float down = mid - mix(gap * pow(max(0.0, 1.0 - pow(at, 2.3)), .70), gap * .50 * sqrt(max(0.0, 1.0 - at * at)), rounded);
  float d = max(max(p.y - up, down - p.y), abs(p.x) - w);
  float isOpen = smoothstep(.015, .07, open);
  float hole = fillOf(d) * isOpen;
  vec3 dark = mix(vec3(.330, .045, .095), vec3(.520, .080, .130), smoothstep(up - .1, down, p.y));
  lay(ink, dark, hole);
  float tongue = ellipse(p - vec2(skew * .2, down + gap * .02), vec2(w * .60, gap * .46));
  lay(ink, vec3(.925, .385, .395), fillOf(tongue) * hole * smoothstep(.16, .34, open));
  float row = up - p.y - .115 * smoothstep(.10, .30, gap);
  lay(ink, vec3(1.0, .985, .965), fillOf(max(row, d + .012)) * hole * teeth * (1.0 - rounded));
  // paired upper fangs on anything wide
  float fangs = 9.0;
  for (float s = -1.0; s < 1.5; s += 2.0) {
    float fx = abs(p.x - s * w * .60), fy = up - p.y;
    fangs = min(fangs, max(fx - .085 * (1.0 - fy / .235), max(-fy, fy - .235)));
  }
  lay(ink, vec3(1.0, .985, .965), fillOf(fangs) * hole * max(fang, teeth * .8) * smoothstep(.18, .36, open) * (1.0 - rounded));
  float outline = mix(abs(d) - .022, abs(p.y - mid) - .034 * (1.0 - .55 * at * at), 1.0 - isOpen);
  outline = max(outline, abs(p.x) - w * 1.03 - .02);
  lay(ink, vec3(.400, .085, .095), fillOf(outline));
  // one fang peeking out of a closed smirk
  float peekY = mid - p.y;
  float peek = max(abs(p.x - w * .52) - .065 * (1.0 - peekY / .15), max(-peekY, peekY - .15));
  lay(ink, vec3(1.0, .985, .965), fillOf(peek) * fang * (1.0 - isOpen));
  float tip = abs(p.y - (mid - .19 - gap * .92)) - .014 * (1.0 - smoothstep(0.0, .11, abs(p.x)));
  lay(ink, vec3(.80, .44, .36), fillOf(tip) * step(abs(p.x), .11) * .5 * (1.0 - rounded));
}

void main() {
  px = max(fwidth(vFace.x), fwidth(vFace.y)) / UNIT * .75;
  vec4 ink = vec4(0.0);
  #ifdef BROWS_ONLY
    brow(ink, 1.0, eyeL); brow(ink, -1.0, eyeR);
    ink.a *= .72;
  #else
    cheeks(ink);
    mouth(ink);
    brow(ink, 1.0, eyeL); brow(ink, -1.0, eyeR);
    eye(ink, 1.0, eyeL); eye(ink, -1.0, eyeR);
  #endif
  ink.a *= smoothstep(.02, .20, vFacing);
  if (ink.a < .004) discard;
  gl_FragColor = vec4(ink.rgb * tint, ink.a);
  #ifdef LINEAR_OUT
    gl_FragColor.rgb = pow(gl_FragColor.rgb, vec3(2.2));
  #endif
}`;

function uniforms() {
  const list = { eyeL: { value: new Float32Array(7) }, eyeR: { value: new Float32Array(7) }, gaze: { value: new T.Vector2() },
    time: { value: 0 }, tint: { value: new T.Color(1, 1, 1) } };
  for (const key of ['iris', 'pupil', 'star', 'blush', 'cheer', 'shade', 'mouthX', 'mouthY', 'wide', 'open', 'curve', 'skew', 'rounded', 'teeth', 'fang']) list[key] = { value: 0 };
  return list;
}

const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

export function createLiveFace(patch, { linear = false } = {}) {
  const shared = uniforms();
  const make = (defines, extra) => new T.ShaderMaterial({ uniforms: shared, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, defines: { ...defines, ...(linear ? { LINEAR_OUT: 1 } : {}) }, toneMapped: false, ...extra });
  patch.material = make({}, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  patch.renderOrder = 3;
  patch.castShadow = patch.receiveShadow = false;
  // Brows show faintly through the fringe, the way they are drawn in her art.
  const ghost = patch.clone();
  ghost.material = make({ BROWS_ONLY: 1 }, { polygonOffset: true, polygonOffsetFactor: -14, polygonOffsetUnits: -900 });
  ghost.renderOrder = 4;
  patch.parent.add(ghost);
  if (patch.isSkinnedMesh) ghost.bind(patch.skeleton, patch.bindMatrix);

  const now = { ...MOOD_FACES.calm, L: { ...MOOD_FACES.calm.L }, R: { ...MOOD_FACES.calm.R } };
  const speed = {};
  let mood = 'calm';
  let beat = null;
  let blinkAt = 1.6;
  let blinkT = 9;
  let again = false;
  let dartAt = 1;
  let dart = [0, 0];
  let look = [0, 0];
  let clock = 0;

  // A light spring: quick to arrive, a touch of overshoot, no popping. It moves in
  // small fixed steps, so a slow frame can never make it overshoot out of control.
  function chase(id, value, target, dt, stiff) {
    const steps = Math.max(1, Math.ceil(Math.min(dt, .25) * 120));
    const step = Math.min(dt, .25) / steps;
    const damping = 2 * Math.sqrt(stiff) * .80;
    let velocity = speed[id] || 0;
    for (let i = 0; i < steps; i++) {
      velocity += ((target - value) * stiff - velocity * damping) * step;
      value += velocity * step;
    }
    speed[id] = velocity;
    return value;
  }

  function update(dt, { mouth = null, still = false, listening = false } = {}) {
    clock += dt;
    const target = FACES[mood] || FACES.calm;
    if (beat && (beat.left -= dt) <= 0) beat = null;
    const over = beat && FACE_BEATS[beat.name];
    if (!still) {
      if (clock > blinkAt) { blinkT = 0; again = !again && Math.random() < .22; blinkAt = clock + (again ? .30 : 2.1 + Math.random() * 3.6); }
      if (clock > dartAt) {
        // Eyes hold, then jump. Mostly at you, sometimes away.
        const away = Math.random() < (listening ? .15 : .42);
        dart = away ? [(Math.random() - .5) * .62, (Math.random() - .45) * .30] : [(Math.random() - .5) * .08, (Math.random() - .5) * .05];
        dartAt = clock + (away ? .5 + Math.random() * 1.1 : 1.3 + Math.random() * 2.8);
      }
    }
    blinkT += dt;
    const lid = still ? 0 : blinkT < .065 ? blinkT / .065 : blinkT < .10 ? 1 : clamp(1 - (blinkT - .10) / .13, 0, 1);
    for (const side of ['L', 'R']) {
      for (const [index, key] of EYE_KEYS.entries()) {
        const goal = over?.[side]?.[key] ?? over?.eye[key] ?? target[side][key];
        now[side][key] = still ? goal : chase(side + key, now[side][key], goal, dt, key === 'top' ? 260 : 170);
        let value = now[side][key];
        if (key === 'top' && lid > 0) value += (-.62 - value) * lid * lid * (3 - 2 * lid);
        shared[side === 'L' ? 'eyeL' : 'eyeR'].value[index] = value;
      }
    }
    for (const key of FACE_KEYS) {
      let goal = over?.all[key] ?? target[key];
      if (mouth && key in mouth) goal = mouth[key];
      if (key === 'gazeX') goal = clamp(goal * .8 + look[0] + dart[0], -.62, .62);
      if (key === 'gazeY') goal = clamp(goal * .8 + look[1] + dart[1], -.42, .42);
      const stiff = key.startsWith('gaze') ? 900 : mouth && key in mouth ? 700 : 190;
      now[key] = still ? goal : chase(key, now[key], goal, dt, stiff);
    }
    shared.gaze.value.set(now.gazeX, now.gazeY);
    for (const key of ['iris', 'pupil', 'star', 'blush', 'cheer', 'shade', 'mouthX', 'mouthY', 'wide', 'open', 'curve', 'skew', 'teeth', 'fang']) shared[key].value = now[key];
    shared.star.value = clamp(now.star, 0, 1.2);
    shared.open.value = Math.max(0, now.open);
    shared.rounded.value = clamp(now.round, 0, 1);
    shared.time.value = clock;
  }

  return {
    update,
    tint: shared.tint.value,
    // A new expression gets a moment to be seen before the next ordinary blink.
    mood(next) { mood = FACES[next] ? next : 'calm'; blinkAt = Math.max(blinkAt, clock + 2.4); },
    get current() { return mood; },
    beat(name, seconds) { beat = FACE_BEATS[name] ? { name, left: seconds } : null; },
    look(x, y) { look = [clamp(x, -.45, .45), clamp(y, -.3, .3)]; },
    blink() { blinkT = 0; },
  };
}

// Mouth poses for speech, laid over whatever mood she is in.
const SPEECH = Object.freeze({
  closed: { open: 0.02, wide: 0.32, round: 0 },
  narrow: { open: 0.24, wide: 0.46, round: 0, teeth: 1 },
  open: { open: 0.72, wide: 0.50, round: 0, teeth: .5, fang: 1 },
  round: { open: 0.50, wide: 0.23, round: 1 },
  rest: { open: 0, wide: 0.30, round: 0 },
});

export function speechMouth(visemePose, mood, energy = 1) {
  const shape = SPEECH[visemePose] || SPEECH.rest;
  const base = MOOD_FACES[mood] || MOOD_FACES.calm;
  return { teeth: 0, fang: 0, ...shape, open: shape.open * energy, curve: clamp(base.curve * .55 + .02, -.1, .1), skew: base.skew * .6 };
}
