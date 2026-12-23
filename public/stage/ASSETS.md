# PennyOS stage assets

`penny-demo.glb` is Penny’s original rig, room, and animation authored in the Pen AI workspace. The bundled rendering library is Three.js 0.180.0 under the [MIT license](THREE-LICENSE.txt).

The CRT, processor and blossom pin are modeled from Penny's original `public/sprites/decor` artwork. The mouth shapes reference the original sprite face controls.

Penny’s mug adapts Isa Lousberg’s CC0 [Blue Mug](https://poly.pizza/m/3APiheMlqy). The slate adapts the CC0 [Grab3D tablet](https://grab3d.com/models/electronics/tablet/). PennyOS serves the character and prop textures from the same origin as the application.

`penny-motion.bin` holds her body movement: clips generated from text with [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo) and fitted to her rig with the tools in `outputs/penny-rig/eyes-v049`. The bay window, city, drive rack, side bays and other room dressing are built in code by `penny-stage-room.mjs`.
