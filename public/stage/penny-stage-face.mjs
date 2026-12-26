import * as T from './engine.mjs?v=26';
import { CHEEK_PUFF, hairMotion } from './penny-stage-lighting.mjs?v=27';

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
  smile: 0,       // cheek pushing the lower lid up
};
const FACE = {
  gazeX: 0, gazeY: 0, iris: 1, pupil: 1, star: 0, blush: 0, cheer: 0, shade: 0,
  mouthX: 0, mouthY: 0, wide: 0.25, open: 0, curve: -0.09, skew: 0, round: 0, teeth: 0, fang: 0,
  grit: 0, tongue: 0, puff: 0, flush: 0,   // clenched grin, tongue out, puffed cheeks, blush over the nose
  wave: 0, gleam: 0, love: 0,              // sulky wavy mouth with a cheek crease, sparkles or hearts in her eyes
};

const pose = (face, both, left = {}, right = {}) => ({
  ...FACE, ...face, L: { ...EYE, ...both, ...left }, R: { ...EYE, ...both, ...right },
});

// Drawn from her mood sheet and sprites: heavy slanted lids at rest, brows that do the
// arguing, and a smirk that is never quite level.
export const MOOD_FACES = Object.freeze({
  calm: pose({ skew: 0.10, curve: 0.06, wide: 0.30, mouthX: 0.02 }, { top: 0.40, slant: 0.05, low: 0.74, tilt: 0.24, bend: 0.10, brow: 1.14 }, { brow: 1.30, tilt: 0.16, bend: 0.14 }, { brow: 1.08, top: 0.36 }),
  happy: pose({ wide: 0.62, open: 0.70, curve: 0.14, skew: 0.06, teeth: 1, fang: 1, blush: 0.60, mouthY: 0.16 }, { top: 0.72, low: 0.70, slant: 0.0, brow: 1.46, tilt: 0.04, bend: 0.22, smile: 0.22 }),
  excited: pose({ wide: 0.72, open: 1.04, curve: 0.13, skew: 0.06, teeth: 1, fang: 1, star: 1, blush: 0.75, flush: 0.35, cheer: 1, iris: 1.08, mouthY: 0.26 }, { top: 0.86, low: 0.80, brow: 1.66, tilt: 0.02, bend: 0.26 }),
  surprised: pose({ wide: 0.52, open: 0.84, round: 0.10, curve: -0.10, skew: 0.05, teeth: 1, fang: 1, iris: 1.04, pupil: 0.90, blush: 0.7, flush: 0.95, gazeX: 0.10, mouthY: 0.16 }, { top: 0.74, low: 0.76, slant: -0.12, brow: 1.46, tilt: -0.40, bend: 0.16 }, { top: 0.80, brow: 1.56 }, {}),
  flirty: pose({ wide: 0.62, curve: 0.17, skew: 0.20, fang: 1, blush: 0.75, flush: 0.85, gazeX: 0.20, mouthY: 0.03, mouthX: 0.05 }, { top: 0.30, low: 0.62, slant: 0.08, brow: 1.02, tilt: 0.22, bend: 0.16, smile: 0.30 }, { brow: 1.30, tilt: 0.16, top: 0.36 }, { top: 0.25, brow: 0.92 }),
  smug: pose({ wide: 0.70, open: 0.38, curve: 0.20, skew: 0.24, teeth: 1, grit: 1, fang: 1, blush: 0.25, gazeX: 0.10, mouthX: 0.08, mouthY: 0.10 }, { top: 0.29, low: 0.64, slant: 0.18, brow: 0.90, tilt: 0.36, bend: 0.04, smile: 0.30 }, { brow: 1.32, tilt: 0.30, bend: 0.14, top: 0.35 }, { top: 0.24 }),
  annoyed: pose({ wide: 0.38, curve: 0, wave: 1, puff: 1, blush: 0.45, gazeX: -0.24, shade: 0.22, mouthX: -0.08, mouthY: -0.02 }, { top: 0.24, low: 0.66, slant: 0.24, brow: 0.78, tilt: 0.46, bend: -0.05 }, { top: 0.28 }, { top: 0.20, brow: 0.70 }),
  thinking: pose({ wide: 0.36, curve: 0.09, skew: 0.16, mouthX: 0.10, gazeX: 0.30, gazeY: 0.14 }, { top: 0.46, low: 0.70, slant: 0.06, brow: 1.10, tilt: 0.22, bend: 0.10 }, { top: 0.56, brow: 1.44, tilt: 0.14, bend: 0.20 }, { top: 0.38, brow: 0.88, tilt: 0.36, bend: 0, slant: 0.12 }),
});

// Faces for what she is doing rather than how she feels.
export const ACTIVITY_FACES = Object.freeze({
  focus: pose({ wide: 0.20, curve: -0.06, skew: 0.05, gazeX: 0.10, gazeY: -0.30 }, { top: 0.36, low: 0.66, slant: 0.16, brow: 0.90, tilt: 0.36 }),
  proud: pose({ wide: 0.70, open: 0.38, curve: 0.18, skew: 0.12, teeth: 1, fang: 0.8, blush: 0.35, mouthY: 0.08 }, { top: 0.42, low: 0.58, slant: 0.08, brow: 1.14, tilt: 0.20, bend: 0.14, smile: 0.4 }, { brow: 1.40 }),
  stuck: pose({ wide: 0.40, open: 0.26, curve: -0.14, skew: -0.08, teeth: 1, grit: 1, shade: 0.3 }, { top: 0.44, low: 0.64, slant: -0.04, brow: 1.12, tilt: -0.16, bend: 0.04 }),
});

// Short-lived looks that sit on top of a mood.
const SHUT = -0.70;
export const FACE_BEATS = Object.freeze({
  gasp: { all: { wide: .32, open: .68, round: .86, curve: -.04, pupil: .66, iris: .84, flush: .2, gazeX: 0 }, eye: { top: .96, low: .85, brow: 1.72, tilt: -.19 } },
  unsure: { all: { wide: .29, open: .13, curve: -.12, skew: -.12, mouthX: -.105, gazeX: -.34, gazeY: -.11, blush: .56 }, eye: { slant: -.18, tilt: -.23 }, L: { top: .53, brow: 1.44 }, R: { top: .27, brow: 1.07 } },
  dubious: { all: { wide: .34, curve: -.05, skew: .17, gazeX: .47, mouthX: .11 }, eye: { top: .17, low: .58, slant: .13 }, L: { brow: 1.48, bend: .28, tilt: .06, top: .43 }, R: { brow: .77, tilt: .34 } },
  wince: { all: { wide: .53, open: .29, grit: 1, teeth: 1, curve: -.14, skew: -.1, shade: .42 }, eye: { top: SHUT, arc: -.22, tilt: -.21, brow: 1.08 }, R: { top: -.15 } },
  relief: { all: { wide: .26, open: .21, round: .72, curve: .05, blush: .45 }, eye: { top: SHUT, arc: .18, brow: 1.16, tilt: -.18 }, head: [.09, .02, -.06] },
  proudSmile: { all: { wide: .63, curve: .2, skew: .18, fang: 1, blush: .48, gazeX: 0 }, eye: { top: .36, low: .58, smile: .43, bend: .21 }, L: { brow: 1.35, top: .5 }, head: [-.075, -.045, -.085] },
  heavy: { all: { wide: .25, open: .11, curve: -.03, gazeY: -.18 }, eye: { top: -.14, brow: .76, tilt: -.06, slant: -.06 }, head: [.15, -.04, -.12] },
  curious: { all: { wide: .24, open: .12, round: .72, curve: .03, pupil: 1.14 }, eye: { top: .61, brow: 1.32, tilt: .03 }, R: { top: .45, brow: 1.05 }, L: { brow: 1.62, bend: .26 } },
  search: { all: { gazeX: .47, gazeY: .36, mouthX: -.09, skew: -.15, wide: .26, curve: .02 }, eye: { top: .54, low: .6, tilt: .08 }, R: { brow: 1.46 }, L: { top: .32, brow: .92 } },
  scan: { all: { gazeX: -.48, gazeY: -.31, mouthX: .08, skew: .15 }, eye: { top: .27, slant: .19, low: .59 }, L: { brow: 1.26 }, head: [.06, -.115, .03] },
  // A look that sets `wide` owns the whole mouth; the others only borrow what they name.
  // `head` is how her head joins in: chin down, turn to her left, tilt.
  laugh: { all: { wide: 0.70, open: 0.90, curve: 0.16, teeth: 1, fang: 1, blush: 0.6 }, eye: { top: SHUT, arc: 0.55, brow: 1.40, tilt: 0.05 }, head: [-.11, 0, .05] },
  content: { all: { wide: 0.46, curve: 0.13, blush: 0.5 }, eye: { top: SHUT, arc: 0.45, brow: 1.22, tilt: 0.06 }, head: [.02, 0, .09] },
  sip: { all: { wide: 0.10, open: 0.05, curve: 0 }, eye: { top: SHUT, arc: -0.12, brow: 1.16, tilt: 0.12 } },
  shut: { all: { wide: 0.26, curve: -0.12 }, eye: { top: SHUT, arc: -0.20, brow: 0.86, tilt: 0.36 }, head: [.07, 0, 0] },
  wink: { all: { wide: 0.56, open: 0.62, curve: 0.15, skew: 0.18, teeth: 1, fang: 1, blush: 0.9, flush: 0 }, eye: {}, L: { top: SHUT, arc: 0.40, brow: 1.02, tilt: 0.12 }, R: { top: 0.62, brow: 1.34 }, head: [.02, .04, .13] },
  yawn: { all: { wide: 0.34, open: 1.0, round: 0.75, curve: 0, fang: 1 }, eye: { top: SHUT, arc: -0.25, brow: 1.36, tilt: -0.10 }, head: [-.15, 0, .05] },
  // the small things a face does between bigger ones
  grin: { all: { wide: 0.76, open: 0.38, curve: 0.20, skew: 0.20, teeth: 1, grit: 1, fang: 1 }, eye: { smile: 0.55 }, head: [-.05, 0, .07] },
  smirk: { all: { wide: 0.60, curve: 0.18, skew: 0.28, fang: 1 }, eye: { smile: 0.35 }, head: [-.05, .05, .06] },
  brow: { all: { skew: 0.24 }, eye: {}, L: { brow: 1.52, bend: 0.26, tilt: 0.12, top: 0.46 }, head: [.02, .03, .08] },
  glance: { all: { gazeX: -0.52, gazeY: 0.02, skew: 0.18 }, eye: { top: 0.30 }, head: [0, -.14, 0] },
  roll: { all: { gazeX: 0.18, gazeY: 0.42 }, eye: { top: 0.62, brow: 1.16, tilt: 0.10 }, head: [-.08, .06, .05] },
  squint: { all: { skew: 0.12 }, eye: { top: 0.20, low: 0.44, slant: 0.18, brow: 0.80, tilt: 0.36 }, head: [.09, 0, .04] },
  soften: { all: { curve: 0.13, wide: 0.40, blush: 0.65 }, eye: { top: 0.34, slant: -0.03, brow: 1.20, tilt: 0.04, bend: 0.18, smile: 0.35 }, head: [.03, 0, -.09] },
  bleh: { all: { wide: 0.46, open: 0.20, curve: 0.13, skew: 0.10, tongue: 1, blush: 0.5 }, eye: {}, L: { top: SHUT, arc: 0.34, brow: 0.98 }, R: { top: 0.44, brow: 1.34 }, head: [.07, 0, .10] },
  pout: { all: { wide: 0.36, curve: 0, wave: 1, puff: 1.15, blush: 0.7, gazeX: -0.44, mouthX: -0.06 }, eye: { top: 0.30, slant: 0.20, brow: 0.84, tilt: 0.40 }, head: [.07, -.24, .02] },
  hmph: { all: { wide: 0.36, curve: 0, wave: 1, puff: 1.15, blush: 0.7, mouthX: -0.06 }, eye: { top: SHUT, arc: -0.20, brow: 0.80, tilt: 0.42 }, head: [-.07, -.30, .04] },
  chu: { all: { wide: 0.15, open: 0.15, round: 1, blush: 1, mouthY: 0.05 }, eye: {}, L: { top: SHUT, arc: 0.30, brow: 1.02 }, R: { top: 0.34 }, head: [.07, 0, -.08] },
  fluster: { all: { flush: 1, blush: 1, wide: 0.30, open: 0.24, curve: -0.10, gazeX: 0.34, gazeY: -0.20 }, eye: { top: 0.62, slant: -0.12, brow: 1.36, tilt: -0.24, bend: 0.12 }, head: [.08, .16, 0] },
  hum: { all: { wide: 0.20, curve: 0.05, mouthX: -0.16, skew: -0.14, gazeX: -0.30, gazeY: 0.30 }, eye: {}, head: [-.05, -.07, .06] },
  sparkle: { all: { star: 1.18, iris: 1.12, wide: 0.78, open: 1.04, curve: 0.14, teeth: 1, fang: 1 }, eye: { top: 0.92, brow: 1.74 }, head: [-.06, 0, 0] },
  beam: { all: { gleam: 1, iris: 1.08, wide: 0.70, open: 0.92, curve: 0.14, skew: 0.05, teeth: 1, fang: 1, blush: 0.85 }, eye: { top: 0.88, low: 0.78, brow: 1.62 }, head: [-.05, 0, .06] },
  love: { all: { love: 1, iris: 1.06, wide: 0.50, curve: 0.17, skew: 0.10, fang: 1, blush: 0.9, flush: 0.9 }, eye: { top: 0.66, brow: 1.36, tilt: 0.06, bend: 0.2 }, head: [.03, 0, -.08] },
});

// What each mood fidgets with while she waits: [look, seconds].
export const FIDGETS = Object.freeze({
  calm: [['brow', 1.3], ['glance', 1.2], ['soften', 1.8], ['hum', 1.6], ['smirk', 1.6], ['squint', 1.1], ['curious', 1.38], ['search', 1.2]],
  happy: [['content', 1.3], ['grin', 1.6], ['soften', 1.7], ['bleh', 1.1], ['laugh', 1.1], ['beam', 1.6]],
  excited: [['sparkle', 1.0], ['laugh', 1.2], ['grin', 1.2]],
  surprised: [['fluster', 1.8], ['glance', .8]],
  flirty: [['wink', 1.0], ['soften', 1.9], ['love', 1.7], ['chu', 1.0], ['glance', 1.1], ['grin', 1.4]],
  smug: [['smirk', 2.2], ['brow', 1.5], ['squint', 1.3], ['bleh', 1.0], ['glance', 1.2]],
  annoyed: [['hmph', 2.0], ['roll', 1.3], ['pout', 2.4], ['squint', 1.5], ['dubious', 1.72]],
  thinking: [['hum', 1.8], ['squint', 1.4], ['brow', 1.2], ['smirk', 1.4]],
});

// How a mood arrives: one clear look before it settles.
const ARRIVE = { happy: ['beam', 1.8], flirty: ['wink', 1.1], annoyed: ['pout', 2.2] };
// How she carries her head in each mood: chin down, turn to her left, tilt.
const BEARING = { happy: [-.03, 0, .04], excited: [-.05, 0, 0], surprised: [-.06, 0, 0], flirty: [.05, .04, .08], smug: [-.08, .04, .05], annoyed: [.06, -.08, 0], thinking: [-.01, .05, .07] };
const LEVEL = [0, 0, 0];
const OWN_MOUTH = { open: 0, grit: 0, tongue: 0, puff: 0, wave: 0, round: 0, teeth: 0, fang: 0 };
for (const look of Object.values(FACE_BEATS)) if ('wide' in look.all) for (const key in OWN_MOUTH) look.all[key] ??= OWN_MOUTH[key];

const FACES = { ...MOOD_FACES, ...ACTIVITY_FACES };
const EYE_KEYS = Object.keys(EYE);
const FACE_KEYS = Object.keys(FACE);

const VERTEX = `
#include <common>
#include <skinning_pars_vertex>
${CHEEK_PUFF}
varying vec2 vFace;
varying float vFacing;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  transformed += pennyCheek(position);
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
uniform float eyeL[8];
uniform float eyeR[8];
uniform vec2 gaze;
uniform float iris, pupil, star, blush, cheer, shade, time;
uniform float mouthX, mouthY, wide, open, curve, skew, rounded, teeth, fang, grit, tongue, puff, flush, wave, gleam, love;
uniform vec3 tint;
const float UNIT = .0250;   // mouth and cheeks
const float EYE = .0312;    // eyes and brows: large, the way her sprites have them
const vec2 EYE_AT = vec2(.0540, .7345);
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

void eye(inout vec4 ink, float side, float e[8]) {
  vec2 p = vec2(side * (vFace.x - side * EYE_AT.x), vFace.y - EYE_AT.y) / EYE;
  if (abs(p.x) > 2.1 || p.y > 2.4 || p.y < -1.9) return;
  float keep = px; px *= UNIT / EYE;
  float top = e[0], low = e[1], slant = e[2], arc = e[3], smile = e[7];
  float t = p.x, c = clamp(t, -1.0, 1.0), at = abs(c);
  float shut = 1.0 - smoothstep(-.58, .10, top);
  float bow = mix(-.30, arc, smoothstep(.0, .14, abs(arc)));
  // A nearly straight lid that falls to the nose and rounds off over the outer corner.
  float upper = top * (1.0 - .16 * pow(max(-c, 0.0), 2.2) * (1.0 - shut) - .20 * pow(max(c, 0.0), 4.0) * (1.0 - shut)) + slant * c * 1.05 + .045 * c * (1.0 - shut);
  float lower = -low * (.30 + .70 * sqrt(max(0.0, 1.0 - pow(at, 2.2)))) + .05 * c + smile * .34 * (1.0 - c * c);
  float closed = -.30 + bow * (1.0 - at * at) - .02 * c;
  upper = mix(upper, closed, shut);
  upper = max(upper, mix(lower + .02, closed, shut));
  float side0 = mix(-.90, -.70, clamp(-p.y * 1.3 + .1, 0.0, 1.0)), side1 = mix(.97, .74, clamp(-p.y * 1.3 + .1, 0.0, 1.0));
  float hole = max(max(p.y - upper, lower - p.y), max(side0 - t, t - side1));
  float inside = fillOf(hole) * (1.0 - smoothstep(.75, .98, shut));

  // whites, with the lid's own shadow
  float under = upper - p.y;
  vec3 white = mix(vec3(.945, .915, .925), vec3(.600, .510, .640), 1.0 - smoothstep(.06, .30, under));
  lay(ink, white, inside);

  // iris: plum under the lid, magenta, then a coral glow at the bottom
  vec2 q = p - vec2(side * gaze.x * .40 - .02, -.120 + gaze.y * .28);
  vec2 r = vec2(.585, .760) * iris;
  float d = length(q / r);
  float inIris = fillOf(ellipse(q, r)) * inside;
  float v = q.y / r.y;
  vec3 deep = vec3(.190, .055, .235), mid = vec3(.590, .130, .440), glow = vec3(.985, .480, .500);
  vec3 col = mix(mix(glow, mid, smoothstep(-.88, -.10, v)), deep, smoothstep(-.12, .62, v));
  float rays = .5 + .5 * sin(atan(q.x / r.x, v) * 22.0);
  col += vec3(.17, .058, .085) * rays * smoothstep(.40, .62, d) * (1.0 - smoothstep(.68, .88, d)) * (1.0 - smoothstep(-.6, .35, v));
  // Cool reflection of the window over the plum, a peach crescent below.
  float glass = (1.0 - smoothstep(.02, .12, abs(v - .19 + .12 * d))) * smoothstep(.27, .64, d);
  col += vec3(.10, .14, .29) * glass + vec3(.24, .13, .055) * (1.0 - smoothstep(.025, .14, abs(d - .715))) * (1.0 - smoothstep(-.62, -.11, v));
  col = mix(col, vec3(1.0, .74, .66), .72 * (1.0 - smoothstep(.0, .36, length((q / r - vec2(0.0, -.60)) * vec2(.66, 1.35)))));
  col = mix(col, vec3(.115, .022, .130), smoothstep(.80, .90, d));
  float pd = length(q / (r * vec2(.34, .42) * pupil) - vec2(0.0, .12));
  col = mix(col, vec3(.085, .015, .105), 1.0 - smoothstep(.90, 1.08, pd));
  col *= mix(1.0, .50, (1.0 - smoothstep(.02, .30, under)));
  lay(ink, col, inIris);

  // cheer: a held gold star over the pupil, separate from how open the lid is
  if (star > .01) {
    float pulse = 1.0 + .05 * sin(time * 5.0);
    float s = starShape(q / iris - vec2(0.0, -.02), .45 * star * pulse, 5.0, .50);
    lay(ink, vec3(.30, .05, .22), fillOf(s - .055) * inside * .9);
    lay(ink, mix(vec3(1.0, .70, .16), vec3(1.0, .93, .56), smoothstep(-.35, .35, q.y)), fillOf(s) * inside);
  }

  // a four-pointed sparkle with small ones round it, or a heart
  if (gleam > .01) {
    vec2 g = q / iris;
    float s = starShape(g - vec2(0.0, -.04), .50 * gleam * (1.0 + .06 * sin(time * 5.0)), 4.0, .20);
    s = min(s, starShape(g - vec2(-.30, -.40), .17 * gleam, 4.0, .24));
    s = min(s, starShape(g - vec2(.32, -.34), .19 * gleam, 4.0, .24));
    lay(ink, mix(vec3(1.0, .74, .22), vec3(1.0, .96, .66), smoothstep(-.45, .30, q.y)), fillOf(s) * inside);
  }
  if (love > .01) {
    vec2 h = (q / iris - vec2(0.0, -.06)) / (.40 * love * (1.0 + .07 * sin(time * 6.0)));
    h.x = abs(h.x);
    float lobe = length(h - vec2(.46, .34)) - .52, body = max(h.x + max(-h.y, 0.0) * 1.02 - .94, h.y - .40);
    float s = min(lobe, max(body, -1.0 - h.y)) * .40;
    lay(ink, vec3(.40, .02, .20), fillOf(s - .05) * inside * .9);
    lay(ink, mix(vec3(1.0, .30, .52), vec3(1.0, .62, .76), smoothstep(-.6, .7, h.y)), fillOf(s) * inside);
  }

  // catchlights keep to the same side in both eyes, tucked just under the lid
  float sx = side * q.x;
  vec2 h = vec2(sx, q.y);
  float high = min(.235 * iris, upper - q.y + p.y - .30 + .12 * at);
  vec2 shine = vec2(-.215 * iris, high) - gaze * vec2(.14, .08);
  lay(ink, vec3(1.0), fillOf(ellipse(h - shine, vec2(.145, .162) * mix(1.0, .8, star))) * inside);
  lay(ink, vec3(1.0, .82, .93), fillOf(ellipse(h - shine - vec2(.19, -.052), vec2(.045, .049))) * inIris);
  lay(ink, vec3(1.0, .93, .95), fillOf(ellipse(h - vec2(.200, -.400) * iris, vec2(.070, .080))) * inside * .92);
  if (star > .01) {
    float tw = .5 + .5 * sin(time * 7.0 + side * 1.7);
    lay(ink, vec3(1.0), fillOf(starShape(h - vec2(.27, .36), .16 * star * (.7 + .3 * tw), 4.0, .26)) * inside);
  }

  // lower lash line, heavier towards the outside, with two short lashes
  float lowInk = abs(p.y - lower) - .034 * smoothstep(-.55, .55, t);
  lay(ink, vec3(.270, .055, .090), fillOf(lowInk) * step(-.55, t) * step(t, side1 + .02) * (1.0 - shut) * .9);
  float tick = min(segment(p, vec2(.44, lower - .02), vec2(.48, lower - .115)), segment(p, vec2(.70, lower + .02), vec2(.79, lower - .070))) - .024;
  lay(ink, vec3(.270, .055, .090), fillOf(tick) * (1.0 - shut) * .8);

  // upper lash: one bold tapered stroke that kicks out past the corner
  float inner = smoothstep(-1.20, -.30, t);
  float thick = mix(.070, .250, inner) + .070 * smoothstep(.1, .9, t);
  float outer = clamp((t - .86) / .64, 0.0, 1.0);
  float wing = mix(.52, -.10, shut * (1.0 - smoothstep(.0, .16, arc))) - .15 * clamp(-slant, 0.0, 1.0);
  float base = upper + outer * outer * .12 + outer * wing * .40;
  thick *= (1.0 - pow(outer, 1.25));
  thick *= mix(1.0, .66, shut);
  float lash = max(max(base - p.y, p.y - base - thick), max(-1.16 - t, t - 1.50));
  // the corner drops a little way down the side of the eye
  float drop = segment(p, vec2(.94, upper + .02), vec2(1.06, upper - .30)) - .085 * (1.0 - smoothstep(0.0, .36, length(p - vec2(.94, upper))));
  vec2 f1 = vec2(.52, upper + thick * .8), f2 = vec2(.86, upper + thick * .75);
  float flick = segment(p, f1, f1 + vec2(.17, .150)) - .055 * (1.0 - smoothstep(0.0, .22, length(p - f1)));
  flick = min(flick, segment(p, f2, f2 + vec2(.27, .185)) - .070 * (1.0 - smoothstep(0.0, .32, length(p - f2))));
  lay(ink, vec3(.085, .016, .040), max(fillOf(lash), max(fillOf(flick), fillOf(drop) * (1.0 - shut))));

  // fold above the lid
  float fold = abs(p.y - (upper + thick + .115 + .03 * c)) - .018 * (1.0 - c * c);
  lay(ink, vec3(.72, .34, .26), fillOf(fold) * step(abs(t), .86) * .70 * (1.0 - .7 * shut));
  px = keep;
}

void brow(inout vec4 ink, float side, float e[8]) {
  vec2 p = vec2(side * (vFace.x - side * EYE_AT.x), vFace.y - EYE_AT.y) / EYE;
  float t = (p.x + .04) / .96;
  float y = e[4] * .90 + e[5] * t + e[6] * (1.0 - t * t);
  float body = .082 * smoothstep(-1.10, -.80, t) * (1.0 - .88 * smoothstep(-.30, 1.12, t));
  float d = max(abs(p.y - y) - body, abs(t) - 1.10);
  lay(ink, vec3(.500, .115, .060), fillOf(d) * .97);
}

void cheeks(inout vec4 ink) {
  for (float side = -1.0; side < 1.5; side += 2.0) {
    vec2 p = vec2(side * (vFace.x - side * .0700), vFace.y - .7060) / UNIT;
    float soft = exp(-dot(p * vec2(1.25, 2.3), p * vec2(1.25, 2.3)));
    lay(ink, vec3(.965, .325, .330), soft * (.09 + blush * .46));
    lay(ink, vec3(1., .9, .75), fillOf(ellipse(p - vec2(.06, .13), vec2(.105, .044))) * (.22 + .5 * blush));
    float marks = 9.0;
    for (float i = -1.0; i < 1.5; i += 1.0) marks = min(marks, segment(p, vec2(i * .22 - .05, -.10), vec2(i * .22 + .06, .11)) - .024);
    lay(ink, vec3(.885, .200, .235), fillOf(marks) * smoothstep(.35, .9, blush) * .75);
  }
  vec2 f = vec2(vFace.x, vFace.y - .7090) / UNIT;
  lay(ink, vec3(.975, .330, .310), flush * .42 * exp(-dot(f * vec2(.30, 1.7), f * vec2(.30, 1.7))));
  float lines = 9.0;
  for (float i = -2.0; i < 2.5; i += 1.0) lines = min(lines, segment(f, vec2(i * .26 - .05, -.09), vec2(i * .26 + .06, .10)) - .022);
  lay(ink, vec3(.885, .200, .235), fillOf(lines) * smoothstep(.4, 1.0, flush) * .7);
  // puffed cheeks: a soft round shade under each
  for (float side = -1.0; side < 1.5; side += 2.0) {
    vec2 b = vec2(side * vFace.x - .056, vFace.y - .6915) / UNIT;
    float arc = abs(length(b * vec2(1.0, 1.12)) - .62) - .020;
    lay(ink, vec3(.80, .38, .32), fillOf(arc) * smoothstep(-.15, -.45, b.y) * smoothstep(.3, 1.0, puff) * .30);
  }
  // annoyed shading across the bridge
  vec2 b = vec2(vFace.x, vFace.y - .7720) / UNIT;
  lay(ink, vec3(.42, .20, .38), shade * .45 * exp(-dot(b * vec2(.32, .75), b * vec2(.32, .75))));
}

void mouth(inout vec4 ink) {
  vec2 p = vec2(vFace.x - mouthX * UNIT, vFace.y - (.6905 + mouthY * UNIT)) / UNIT;
  p /= 1.22; float w = wide * mix(1.0, .92, rounded);
  float t = p.x / max(w, .02), at = min(abs(t), 1.0);
  // A frown stays a soft arch however small the mouth is; it never folds into a point.
  float bend = max(curve, -.40 * w);
  float mid = bend * (pow(at, curve < 0.0 ? 2.6 : 2.0) - .35) + skew * t * .55;
  // sulking: a small wavy line, hooked at one end
  mid = mix(mid, .095 * cos((t + .42) * 3.0) - .02 - .07 * smoothstep(-.70, -1.0, t), wave);
  float gap = open * mix(1.0, .80, rounded);
  float up = mid + mix(gap * .13 * (1.0 - at * at), gap * .50 * sqrt(max(0.0, 1.0 - at * at)), rounded);
  float down = mid - mix(gap * pow(max(0.0, 1.0 - pow(at, 2.3)), .70), gap * .50 * sqrt(max(0.0, 1.0 - at * at)), rounded);
  float d = max(max(p.y - up, down - p.y), abs(p.x) - w);
  float isOpen = smoothstep(.015, .07, open);
  float hole = fillOf(d) * isOpen;
  vec3 dark = mix(vec3(.330, .045, .095), vec3(.520, .080, .130), smoothstep(up - .1, down, p.y));
  lay(ink, dark, hole);
  float inside = ellipse(p - vec2(skew * .2, down + gap * .02), vec2(w * .74, gap * .54));
  lay(ink, vec3(.945, .400, .390), fillOf(inside) * hole * smoothstep(.16, .34, open));
  float row = up - p.y - mix(min(.125, gap * .36) * smoothstep(.10, .30, gap), 9.0, step(.5, grit));
  lay(ink, vec3(1.0, .985, .965), fillOf(max(row, d + .012)) * hole * teeth * (1.0 - .6 * rounded));
  // Her fang: always the same one, on her left, reaching out past the row of teeth. A wide
  // open mouth shows a smaller one across from it.
  float reach = max(w - .19, w * .52);
  float fangs = 9.0;
  for (float s = -1.0; s < 1.5; s += 2.0) {
    float size = s > 0.0 ? 1.0 : .66 * smoothstep(.44, .60, w) * smoothstep(.42, .70, gap);
    float tall = min(.300, gap * .78) * size * mix(1.0, .52, smoothstep(.40, .22, w)), fy = up - p.y;
    float fx = abs(p.x - s * reach + s * fy * .10);
    if (tall > .03) fangs = min(fangs, max(fx - (.030 + tall * .30) * (1.0 - pow(clamp(fy / tall, 0.0, 1.0), 1.35)), max(-fy, fy - tall)));
  }
  lay(ink, vec3(1.0, .985, .965), fillOf(fangs) * hole);
  // clenched: a faint line across, a few between the teeth, and the fang drawn over them
  float bite = min(abs(p.y - mix(up, down, .56)) - .009, abs(fract(p.x / .21 + .5) - .5) * .21 - .006);
  lay(ink, vec3(.84, .62, .60), fillOf(max(bite, d + .02)) * hole * grit * .34 * (1.0 - fillOf(fangs)));
  lay(ink, vec3(.62, .26, .27), fillOf(max(abs(fangs) - .011, .035 - (up - p.y))) * hole * grit);
  float line = abs(p.y - mid) - .034 * (1.0 - .55 * at * at) * mix(1.0, .80, wave);
  float outline = mix(abs(d) - .022, line, 1.0 - isOpen);
  outline = max(outline, abs(p.x) - w * 1.03 - .02);
  lay(ink, vec3(.400, .085, .095), fillOf(outline));
  // the crease where a puffed cheek presses against the corner of her mouth
  if (wave > .02) {
    vec2 g = p - vec2(w + .105, .045);
    float fold = abs(g.x + .085 * (1.0 - g.y * g.y / .116)) - .032 * (1.0 - abs(g.y) / .34);
    lay(ink, vec3(.480, .125, .105), fillOf(max(fold, abs(g.y) - .34)) * smoothstep(.3, .9, wave));
  }
  // tongue out
  if (tongue > .02) {
    vec2 g = p - vec2(w * .12, down + .10 - .16 * tongue);
    float lick = max(length(g * vec2(1.0, .82)) - .20 * tongue, p.y - mix(up, down, .35));
    lay(ink, vec3(.420, .080, .100), fillOf(lick - .035));
    lay(ink, vec3(.955, .420, .430), fillOf(lick));
    lay(ink, vec3(.780, .270, .300), fillOf(max(abs(g.x) - .014, abs(g.y + .02) - .08)) * .8);
  }
  // the same fang peeking out of a closed smirk
  float peekY = mid - p.y, peekX = abs(p.x - w * .60 + peekY * .10);
  float peek = max(peekX - .092 * (1.0 - pow(clamp(peekY / .195, 0.0, 1.0), 1.35)), max(-peekY, peekY - .195));
  float bare = fang * (1.0 - isOpen) * (1.0 - wave);
  lay(ink, vec3(.560, .170, .150), fillOf(max(peek - .017, -peekY)) * bare * .9);
  lay(ink, vec3(1.0, .985, .965), fillOf(max(peek, .012 - peekY)) * bare);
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
  const list = { eyeL: { value: new Float32Array(8) }, eyeR: { value: new Float32Array(8) }, gaze: { value: new T.Vector2() },
    time: { value: 0 }, tint: { value: new T.Color(1, 1, 1) } };
  for (const key of ['iris', 'pupil', 'star', 'blush', 'cheer', 'shade', 'mouthX', 'mouthY', 'wide', 'open', 'curve', 'skew', 'rounded', 'teeth', 'fang', 'grit', 'tongue', 'puff', 'flush', 'wave', 'gleam', 'love']) list[key] = { value: 0 };
  list.pennyPuff = hairMotion.pennyPuff;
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
  let fidgetAt = 4;
  let lastFidget = '';
  let accent = 0;
  let accentAt = 0;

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

  function update(dt, { mouth = null, still = false, listening = false, energy = 0 } = {}) {
    clock += dt;
    const target = FACES[mood] || FACES.calm;
    if (beat && (beat.left -= dt) <= 0) beat = null;
    // Left to herself she never just stares: every few seconds the mood shows through.
    if (!still && clock > fidgetAt) {
      fidgetAt = clock + 3.6 + Math.random() * 4.6;
      const list = (FIDGETS[mood] || []).filter(([name]) => name !== lastFidget);
      if (list.length && !beat && !mouth) {
        const [name, seconds] = list[Math.floor(Math.random() * list.length) % list.length];
        lastFidget = name;
        beat = { name, left: seconds };
      }
    }
    // Speaking, her brows jump with the stressed words.
    if (mouth && (mouth.open > .45 || energy > .17) && clock > accentAt) {
      accent = .26 + Math.min(.22, energy);
      accentAt = clock + .59 + Math.random() * .73;
    }
    accent *= Math.exp(-dt * 4.2);
    const over = still || !beat ? null : FACE_BEATS[beat.name];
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
        let goal = over?.[side]?.[key] ?? over?.eye[key] ?? target[side][key];
        if (mouth && key === 'brow') goal += accent * (side === 'L' ? 1 : .53);
        if (mouth && key === 'top' && goal > 0) goal += accent * .53;
        if (mouth && key === 'smile') goal += mouth.open * .27;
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
      const stiff = key.startsWith('gaze') ? 900 : mouth && key in mouth ? 1080 : 190;
      now[key] = still ? goal : chase(key, now[key], goal, dt, stiff);
    }
    shared.gaze.value.set(now.gazeX, now.gazeY);
    for (const key of ['iris', 'pupil', 'star', 'blush', 'cheer', 'shade', 'mouthX', 'mouthY', 'wide', 'open', 'curve', 'skew', 'teeth', 'fang', 'grit', 'tongue', 'puff', 'flush', 'wave', 'gleam', 'love']) shared[key].value = now[key];
    shared.star.value = clamp(now.star, 0, 1.2);
    shared.pennyPuff.value = clamp(now.puff, 0, 1.3);
    shared.open.value = Math.max(0, now.open);
    shared.rounded.value = clamp(now.round, 0, 1);
    shared.time.value = clock;
  }

  return {
    update,
    tint: shared.tint.value,
    // A new expression gets a moment to be seen before the next ordinary blink.
    mood(next) { mood = FACES[next] ? next : 'calm'; const [name, left] = ARRIVE[mood] || []; beat = name ? { name, left } : null; blinkAt = Math.max(blinkAt, clock + 2.4); fidgetAt = Math.max(fidgetAt, clock + 2.6); },
    get current() { return mood; },
    get beatName() { return beat?.name || ''; },
    // How her head goes along with the look on her face.
    get bearing() { return beat && FACE_BEATS[beat.name].head || BEARING[mood] || LEVEL; },
    beat(name, seconds) { beat = FACE_BEATS[name] ? { name, left: seconds } : null; },
    look(x, y) { look = [clamp(x, -.45, .45), clamp(y, -.3, .3)]; },
    blink() { blinkT = 0; },
  };
}

// Mouth poses for speech, laid over whatever mood she is in.
const SPEECH = Object.freeze({
  closed: { open: 0.02, wide: 0.32, round: 0 },
  narrow: { open: 0.24, wide: 0.46, round: 0, teeth: 1 },
  open: { open: 0.72, wide: 0.50, round: 0, teeth: 1, fang: 1 },
  round: { open: 0.50, wide: 0.23, round: 1 },
  rest: { open: 0, wide: 0.30, round: 0 },
});

export function speechMouth(visemePose, mood, energy = 1) {
  const shape = SPEECH[visemePose] || SPEECH.rest;
  const base = MOOD_FACES[mood] || MOOD_FACES.calm;
  return { teeth: 0, fang: 0, grit: 0, tongue: 0, puff: 0, wave: 0, ...shape, open: shape.open * energy, curve: mood === 'annoyed' ? -.08 : clamp(base.curve * .55 + .02, -.1, .1), skew: base.skew * .6 };
}
