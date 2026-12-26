import * as T from './engine.mjs?v=26';

function studioReflection(renderer) {
  const studio = new T.Scene();
  studio.background = new T.Color(0x172238);
  const plane = new T.PlaneGeometry(1, 1);
  const softboxes = [
    { position: [-2, 2.5, 3], size: [2.1, 2.9], color: [3.7, 2.7, 2.1] },
    { position: [2.2, 1.1, 2.8], size: [1.7, 2.4], color: [.77, 1.16, 1.71] },
    { position: [1.8, 2, -2.5], size: [1.05, 3.2], color: [.88, 2.6, 4.1] },
    { position: [-.9, -.6, 2.5], size: [3.5, .8], color: [.68, .30, .23] },
  ];
  for (const { position, size, color } of softboxes) {
    const card = new T.Mesh(plane, new T.MeshBasicMaterial({ color: new T.Color().setRGB(...color) }));
    card.position.set(...position);
    card.scale.set(...size, 1);
    card.lookAt(0, 0, 0);
    studio.add(card);
  }
  const generator = new T.PMREMGenerator(renderer);
  const reflection = generator.fromScene(studio, .065, .1, 9, { size: 128 });
  generator.dispose();
  plane.dispose();
  for (const card of studio.children) card.material.dispose();
  return reflection;
}

export function lightPennyStage(scene, renderer) {
  const reflection = studioReflection(renderer);
  scene.environment = reflection.texture;
  scene.environmentIntensity = .53;
  scene.background = new T.Color(0x131d2a);

  const ambient = new T.HemisphereLight(0xc7ddff, 0x8c6959, .97);
  const key = new T.SpotLight(0xffe3d3, 5.75, 3.5, .71, .74, 2);
  key.position.set(-.70, 1.37, 1.10);
  key.target.position.set(-.10, .47, -.02);
  key.castShadow = true;
  key.shadow.focus = .82;
  key.shadow.radius = 2.8;
  key.shadow.camera.near = .28;
  key.shadow.camera.far = 3.45;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -.00027;
  key.shadow.normalBias = .007;

  const fill = new T.DirectionalLight(0xe7ecff, .78);
  fill.position.set(.68, .91, 1.29);
  const rim = new T.DirectionalLight(0xa6d8ff, 1.55);
  rim.position.set(.52, 1.03, -.77);
  const warmBay = new T.PointLight(0xffa768, .82, 1.23, 2);
  warmBay.position.set(-.66, .98, -.44);
  const coolBay = new T.PointLight(0x6ddcfe, .80, 1.14, 2);
  coolBay.position.set(.73, .58, -.37);
  scene.add(ambient, key, key.target, fill, rim, warmBay, coolBay);
  // The far rooms have lamps of their own, and the key light goes where she goes.
  const loungeLamp = new T.PointLight(0xffb488, .62, 1.7, 1.9);
  loungeLamp.position.set(-1.80, 1.05, .10);
  const cardLamp = new T.PointLight(0xff9cc4, .55, 1.7, 1.9);
  cardLamp.position.set(2.20, 1.10, .05);
  scene.add(loungeLamp, cardLamp);
  const follow = x => { key.position.x = -.70 + x; key.target.position.x = -.10 + x; fill.position.x = .68 + x; fill.target.position.x = x; fill.target.updateMatrixWorld(); };
  scene.add(fill.target);
  return { reflection, coolBay, follow };
}

// Her rear hair parts at the bottom centre, showing the jacket.
// Loose hair trails her head: the renderer feeds these from a small spring.
export const hairMotion = { pennyTip: { value: new T.Vector3() }, pennyCrown: { value: new T.Vector3() }, pennyTime: { value: 0 }, pennyPuff: { value: 0 } };
// Puffed cheeks push the skin itself out, a little more on her left, as in her annoyed sprite.
export const CHEEK_PUFF = `
uniform float pennyPuff;
vec3 pennyCheek(vec3 p) {
  vec2 at = vec2((abs(p.x) - .0640) / .0220, (p.y - .6940) / .0205);
  float round = exp(-dot(at, at)) * smoothstep(-.01, .05, p.z) * pennyPuff * (p.x > 0.0 ? 1.0 : .72);
  return round * vec3(sign(p.x) * .0190, -.0020, .0045);
}`;
const HAIR_SWAY = `${CHEEK_PUFF}
uniform vec3 pennyTip, pennyCrown;
uniform float pennyTime;
vec3 pennySway(vec3 p, float hair) {
  float tip = hair * (1.0 - smoothstep(.47, .735, p.y)) * (1.0 - smoothstep(.02, .12, p.z));
  float crown = hair * smoothstep(.905, 1.0, p.y);
  float side = hair * smoothstep(.13, .25, abs(p.x)) * smoothstep(.62, .75, p.y);
  vec3 drift = vec3(sin(pennyTime * 1.25 + p.y * 9.0 + p.x * 6.0), .25 * sin(pennyTime * 1.7 + p.x * 13.0), cos(pennyTime * 1.05 + p.x * 11.0));
  // The two long locks settle at different rates. Keep the roots and pin fixed.
  float wave = sin(16.0 * p.y + 5.0 * p.x + pennyTime * 2.25);
  return tip * (pennyTip * (.94 + .13 * wave) + drift * .0062) + crown * (pennyCrown + drift * vec3(.0056, .003, .0046)) + side * (pennyTip * .36 + drift * .0032);
}`;

const REAR_PART = `
bool pennyParted(vec3 rest, float hair) {
  float drop = smoothstep(.655, .500, rest.y);
  float jag = .010 * sin(rest.y * 95.0 + sign(rest.x) * 1.3) * drop;
  return hair > mix(.5, .02, step(.6, drop)) && rest.z < -.035 && abs(rest.x) < .046 * drop * drop + jag * .6 && drop > .02;
}`;

// Her drawn look: two soft tones of light, painted hair bands and a warm gradient,
// with separate reads for cloth, leather, metal and skin.
export function finishPennySurface(material, isCrown) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, hairMotion);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 _penny_finish;\nvarying vec3 pennyRest;\nvarying vec4 pennyFinish;\n${HAIR_SWAY}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n pennyRest = position; pennyFinish = _penny_finish; transformed += pennySway(position, ' + (isCrown ? '1.0' : '_penny_finish.r') + ');' + (isCrown ? '' : ' transformed += pennyCheek(position) * (1.0 - _penny_finish.r);'));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 pennyRest;
varying vec4 pennyFinish;
float pennyHair, pennyTrim, pennyCloth, pennyLeather, pennySkin;
${REAR_PART}
float strand(float a) { return sin(a * 23.0) * .5 + sin(a * 41.0 + 1.7) * .3 + sin(a * 67.0 + .4) * .2; }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 paint = diffuseColor.rgb;
        if (pennyParted(pennyRest, pennyFinish.r)) discard;
        pennyHair = ${isCrown ? '1.0' : 'smoothstep(.35, .65, pennyFinish.r)'};
        pennyTrim = pennyFinish.g * (1.0 - pennyHair);
        pennyCloth = pennyFinish.b * (1.0 - pennyHair);
        pennyLeather = pennyFinish.a * (1.0 - pennyHair);
        pennySkin = (1.0 - max(pennyHair, max(pennyCloth, max(pennyLeather, pennyTrim)))) * smoothstep(.035, .13, paint.r - paint.g) * smoothstep(.078, .22, paint.g) * smoothstep(.033, .09, paint.b);
        // Hair: orange roots into magenta tips, with the painted value kept.
        float around = atan(pennyRest.x, pennyRest.z + .03);
        float rear = smoothstep(.02, -.06, pennyRest.z);
        float tips = smoothstep(mix(.670, .700, rear), mix(.520, .520, rear), pennyRest.y + strand(around) * .020);
        float value = clamp(dot(paint, vec3(.52, .40, .08)) / mix(.42, .235, tips), .45, 1.35);
        // The model's rear paint is blotchy, so the back is redrawn as long tapering locks.
        float lock = fract(around * 3.6 + .16 * sin(pennyRest.y * 17.0 + around * 5.0));
        float locks = 1.10 - .36 * smoothstep(.13, .0, min(lock, 1.0 - lock)) - .14 * smoothstep(.95, .2, lock);
        value = mix(value, locks, rear);
        vec3 roots = vec3(.98, .149, .025), ends = vec3(.40, .016, .158);
        vec3 dyed = mix(roots, ends, tips) * value;
        if (!gl_FrontFacing) diffuseColor.rgb = mix(vec3(.030, .022, .028), dyed * .55, pennyHair);
        else diffuseColor.rgb = mix(diffuseColor.rgb, dyed, pennyHair * mix(.84, 1.0, rear));
        // Skin: one clean warm peach; the old paint's brown smudges only tint it.
        float smudge = clamp(dot(paint, vec3(.35, .45, .20)) / .505, .62, 1.10);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.82, .385, .225) * mix(1.0, smudge, .30), pennySkin * .80);
        // Stray flecks of the lashes that used to be painted on, caught in the hair at her temples.
        float fleck = smoothstep(.080, .088, abs(pennyRest.x)) * smoothstep(.730, .738, pennyRest.y) * smoothstep(.782, .770, pennyRest.y) * smoothstep(.0, .02, pennyRest.z) * smoothstep(.16, .06, max(paint.r, paint.b));
        diffuseColor.rgb = mix(diffuseColor.rgb, roots * .82, fleck);
        // Raised arms uncover the inside of the sleeve and pull it out like a wing. Nothing
        // clean was ever painted there, so it is drawn as the jacket's own black lining.
        float pulled = length(cross(dFdx(vViewPosition), dFdy(vViewPosition))) / max(length(cross(dFdx(pennyRest), dFdy(pennyRest))), 1e-9);
        float under = (1.0 - pennyHair) * smoothstep(.038, .052, abs(pennyRest.x)) * smoothstep(.385, .405, pennyRest.y) * smoothstep(.612, .592, pennyRest.y) * smoothstep(-.034, -.020, pennyRest.z);
        float muddy = smoothstep(.006, .022, paint.r - paint.b) * smoothstep(.40, .28, paint.r) * (1.0 - pennyTrim);
        float lining = under * max(smoothstep(1.9, 3.2, pulled) * smoothstep(.050, .066, abs(pennyRest.x)), gl_FrontFacing ? muddy : 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.030, .028, .036) * (1.0 + .16 * sin(pennyRest.y * 260.0)), lining);
        // Keep the ivory jacket distinct from skin, with cool violet shade
        // in dark fabric and a sharper highlight on the gloves.
        float ivory = smoothstep(.22, .58, paint.g);
        diffuseColor.rgb *= mix(vec3(1.), mix(vec3(.68, .72, 1.05), vec3(1.04, 1.14, 1.29), ivory), pennyCloth);
        roughnessFactor = mix(.79, .93, pennyCloth);
        roughnessFactor = mix(roughnessFactor, .43, pennyLeather);
        roughnessFactor = mix(roughnessFactor, .62, pennySkin);
        roughnessFactor = mix(roughnessFactor, .58, pennyHair);
        roughnessFactor = mix(roughnessFactor, .30, pennyTrim);
      `)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = max(metalnessFactor, pennyTrim * .72);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          float whole = max(dot(diffuseColor.rgb, vec3(.333)), .012);
          float lit = dot(reflectedLight.directDiffuse, vec3(.333)) / whole;
          float tone = mix(mix(.40, .66, pennySkin), 1.0, smoothstep(.20, .36, lit)) + .20 * smoothstep(.78, 1.02, lit);
          vec3 cool = mix(vec3(.80, .74, .98), vec3(1.0, .74, .70), pennySkin);
          cool = mix(cool, vec3(1.0, .72, .74), pennyHair);
          vec3 drawn = diffuseColor.rgb * tone * .78 * mix(cool, vec3(1.0), smoothstep(.40, 1.0, tone));
          reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, drawn, .74);
        }
      `)
      .replace('#include <opaque_fragment>', `
        vec3 viewDirection = normalize(vViewPosition);
        float facing = clamp(dot(normal, viewDirection), 0.0, 1.0);
        float rim = pow(1.0 - facing, 3.0) * smoothstep(-.15, .65, normal.x + normal.y * .35);
        // A drawn highlight ring that follows the head, broken up strand by strand.
        float crownBand = pennyRest.y - .889 + .013 * strand(around * 1.3) + .015 * abs(sin(around * 9.0)) + .009 * normal.x;
        float ring = (1.0 - smoothstep(.003, .016, abs(crownBand))) * smoothstep(.15, .5, normal.y + .35) * mix(1.0, .45, rear);
        float streak = (1.0 - smoothstep(.001, .005, abs(crownBand + .018))) * smoothstep(.05, .54, strand(around * 1.3));
        float lowBand = pennyRest.y - .665 + .020 * strand(around * 1.7 + 2.0);
        ring += .22 * (1.0 - rear) * smoothstep(.013, .004, abs(lowBand)) * smoothstep(.0, .4, normal.y + normal.x * .3 + .25);
        float edge = pow(1.0 - facing, 2.1) * smoothstep(.08, .65, normal.x + normal.y * .4);
        outgoingLight += pennyHair * ((ring + streak * .65) * vec3(.55, .265, .10) + edge * vec3(.14, .145, .32));
        outgoingLight += (1.0 - pennyHair) * rim * vec3(.055, .090, .165);
        outgoingLight += pennyCloth * vec3(.035, .044, .078) * pow(1.0 - facing, 2.0);
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => isCrown ? 'penny-stage-crown-27' : 'penny-stage-body-27';
  material.needsUpdate = true;
}

// A clean, lit layer of skin fitted just over the sculpted face: it covers the seams and
// old paint around her eyes and gives the drawn features something smooth to sit on.
export function cleanSkin(patch) {
  const skin = patch.clone();
  const shape = skin.geometry = patch.geometry.clone();
  const at = shape.attributes.position;
  const out = shape.attributes.normal;
  // It keeps to the outline of her cheeks and jaw, and dives under the sculpt along that
  // outline so the two meet in a soft line.
  const edge = y => (y < .670 ? .037 + (y - .660) * 1.65 : y < .690 ? .0535 + (y - .670) * 1.02 : y < .715 ? .074 + (y - .690) * 1.04 : .100);
  const inside = [];
  const finish = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i), y = at.getY(i), z = at.getZ(i);
    const room = Math.min(edge(y) - Math.abs(x), (.800 - y) * 1.2, (y - .662) * 1.2);
    inside.push(room > -.008);
    // Continue the skin under the fringe. Fade into the roots on an arc
    // instead of exposing the triangles at the edge of the old face paint.
    const temple = Math.abs(x);
    const lift = Math.min(1, Math.max(0, (y - .777) / .012)) * Math.min(1, Math.max(0, (.095 - temple) / .012));
    const deep = .0006 + .0055 * Math.pow(Math.min(1, Math.max(0, 1 - room / .009)), 2) - .0034 * lift;
    const root = (y - .796 + .012 * Math.pow(temple / .093, 4)) / .007;
    finish[i * 4] = Math.min(1, Math.max(0, root, y > .742 ? (temple - .090) / .004 : 0));
    at.setXYZ(i, x - out.getX(i) * deep, y - out.getY(i) * deep, z - out.getZ(i) * deep);
  }
  const faces = [];
  for (let i = 0; i < shape.index.count; i += 3) { const t = [0, 1, 2].map(k => shape.index.getX(i + k)); if (t.every(k => inside[k])) faces.push(...t); }
  shape.setIndex(faces);
  shape.setAttribute('_penny_finish', new T.BufferAttribute(finish, 4));
  skin.material = new T.MeshStandardMaterial({ color: new T.Color(.82, .385, .225), roughness: .62 });
  finishPennySurface(skin.material, false);
  skin.name = 'Penny clean skin';
  skin.castShadow = false;
  skin.receiveShadow = true;
  skin.renderOrder = 0;
  patch.parent.add(skin);
  if (patch.isSkinnedMesh) skin.bind(patch.skeleton, patch.bindMatrix);
  return skin;
}

const INK_VERTEX = `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 color;
attribute vec4 _penny_finish;
varying vec3 vRest;
varying float vHair;
varying vec2 vUv2;
varying vec3 vTint;
uniform float width;
uniform float allHair;
${HAIR_SWAY}
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  transformed += pennySway(position, max(_penny_finish.r, allHair));
  transformed += pennyCheek(position) * (1.0 - max(_penny_finish.r, allHair));
  #include <skinning_vertex>
  vRest = position; vHair = max(_penny_finish.r, allHair); vUv2 = uv; vTint = color.rgb;
  vec4 seen = modelViewMatrix * vec4(transformed, 1.0);
  vec3 out3 = normalize(normalMatrix * objectNormal);
  seen.xyz += out3 * width * clamp(-seen.z, .55, 2.6);
  gl_Position = projectionMatrix * seen;
}`;
const INK_FRAGMENT = `
${REAR_PART}
varying vec3 vRest;
varying float vHair;
varying vec2 vUv2;
varying vec3 vTint;
uniform sampler2D map;
void main() {
  if (pennyParted(vRest, vHair)) discard;
  vec3 paint = texture2D(map, vUv2).rgb;
  vec3 ink = mix(vec3(dot(paint, vec3(.333))), paint, 1.35) * .17 + vec3(.010, .002, .010);
  gl_FragColor = vec4(max(ink, 0.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Coloured contour lines, the way her sprites are inked: a darker shade of
// whatever they surround, never flat black.
export function inkOutline(mesh, width = .00125) {
  const line = mesh.clone();
  line.material = new T.ShaderMaterial({ uniforms: { map: { value: mesh.material.map }, width: { value: width }, allHair: { value: /crown/i.test(mesh.name) ? 1 : 0 }, ...hairMotion },
    vertexShader: INK_VERTEX, fragmentShader: INK_FRAGMENT, side: T.BackSide });
  line.name = `${mesh.name} ink`;
  line.castShadow = line.receiveShadow = false;
  line.frustumCulled = false;
  mesh.parent.add(line);
  if (mesh.isSkinnedMesh) line.bind(mesh.skeleton, mesh.bindMatrix);
  return line;
}
