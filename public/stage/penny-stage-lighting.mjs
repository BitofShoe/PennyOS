import * as T from './engine.mjs?v=9';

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
  return { reflection, coolBay };
}

export function finishPennySurface(material, isCrown) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _penny_finish;\nvarying vec3 pennyRest;\nvarying vec4 pennyFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n pennyRest = position; pennyFinish = _penny_finish;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 pennyRest;\nvarying vec4 pennyFinish;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 paint = diffuseColor.rgb;
        float hair = ${isCrown ? '1.0' : 'pennyFinish.r'};
        float trim = pennyFinish.g * (1.0 - hair);
        float cloth = pennyFinish.b * (1.0 - hair);
        float leather = pennyFinish.a * (1.0 - hair);
        float skin = (1.0 - max(hair, max(cloth, max(leather, trim)))) * smoothstep(.035, .13, paint.r - paint.g) * smoothstep(.078, .22, paint.g) * smoothstep(.033, .09, paint.b);
        float iris = smoothstep(.68, .73, pennyRest.y) * (1.0 - smoothstep(.746, .787, pennyRest.y)) * smoothstep(.025, .125, paint.b - paint.g) * (1.0 - hair);
        roughnessFactor = mix(.79, .93, cloth);
        roughnessFactor = mix(roughnessFactor, .62, leather);
        roughnessFactor = mix(roughnessFactor, .52, skin);
        roughnessFactor = mix(roughnessFactor, .47, hair);
        roughnessFactor = mix(roughnessFactor, .34, trim);
        roughnessFactor = mix(roughnessFactor, .36, iris);
      `)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = max(metalnessFactor, trim * .63);')
      .replace('#include <opaque_fragment>', `
        vec3 viewDirection = normalize(vViewPosition);
        float facing = clamp(dot(normal, viewDirection), 0.0, 1.0);
        float lift = smoothstep(.63, .93, dot(normal, normalize(vec3(-.42,.61,.67))));
        float rim = pow(1.0 - facing, 3.1) * smoothstep(-.21, .61, normal.x);
        outgoingLight += hair * (lift * vec3(.107,.037,.018) + rim * vec3(.050,.074,.104));
        outgoingLight += skin * (1.0 - lift) * vec3(.033,.008,.012);
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => isCrown ? 'penny-stage-crown-v047' : 'penny-stage-body-v047';
  material.needsUpdate = true;
}
