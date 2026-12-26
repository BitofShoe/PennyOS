# PennyOS stage assets

The four relaxed standing takes and the six additional performances (`talk-weigh`, `talk-offer`, `talk-heart`, `happy-pump`, `wave-small` and `listen-open`) use new arm and wrist keys on Penny's existing body and finger tracks. The renderer adds timed head and spine gestures in `penny-stage-performance.mjs`. The seated variants share their lower body with `sit-chat`.

`penny-demo.glb` is Penny’s original rig, room, and animation authored in the Pen AI workspace. The bundled rendering library is Three.js 0.180.0 under the [MIT license](THREE-LICENSE.txt).

The CRT, processor and blossom pin are modeled from Penny's original `public/sprites/decor` artwork. The mouth shapes reference the original sprite face controls.

Penny’s mug adapts Isa Lousberg’s CC0 [Blue Mug](https://poly.pizza/m/3APiheMlqy). The slate adapts the CC0 [Grab3D tablet](https://grab3d.com/models/electronics/tablet/). PennyOS serves the character and prop textures from the same origin as the application.

`penny-motion.bin` holds her body movement: clips generated from text with [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo) and fitted to her rig with the tools in `outputs/penny-rig/polish-v050`. The bay window, city, drive rack and other room dressing are built in code by `penny-stage-room.mjs`; the case around it, with the cooler, the graphics card and her own things, by `penny-stage-case.mjs`, and what she collects on her shelf and the window sill by `penny-stage-keepsakes.mjs`. The names and pictures on the card, posters and boxes are invented. The mood marks in `penny-stage-marks.mjs`, her glasses in `penny-stage-glasses.mjs`, her headphones in `penny-stage-headphones.mjs`, her marks and walking routes in `penny-stage-route.mjs` and every face in `penny-stage-face.mjs` are drawn in code after her own sprites.
