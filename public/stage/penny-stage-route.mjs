// Where Penny goes in her room, and how she gets there without walking through it.

// Her marks: where she stands and which way she faces once there.
export const SPOTS = {
  home: { x: 0, z: 0, turn: 0 },
  console: { x: .56, z: -.20, turn: 1.02 },
  hatch: { x: .530, z: -.165, turn: -.15 },
  sill: { x: .150, z: -.430, turn: 2.25 },
  window: { x: .080, z: -.425, turn: 2.62 },
  cooler: { x: -1.43, z: .02, turn: -1.42 },
  card: { x: 2.24, z: -.090, turn: -1.42 },
};

// What stands on the floor around her: left, right, back and front edge.
export const SOLID = {
  desk: [-.47, -.13, .08, .29],
  seat: [-.13, .11, -.26, -.04],
  boxes: [-.40, -.13, -.29, -.02],
  station: [.66, 1.03, -.57, -.24],
};

// Free floor between the marks: round the front of the desk, and round the far side of her seat.
const TURNS = {
  step: { x: .08, z: .14 },
  out: { x: .20, z: .26 },
  front: { x: .06, z: .55 },
  corner: { x: -.56, z: .52 },
  left: { x: -1.05, z: .18 },
  right: { x: .66, z: .30 },
  far: { x: 1.50, z: .20 },
  round: { x: .34, z: .02 },
  back: { x: .32, z: -.31 },
};
const POINTS = { ...SPOTS, ...TURNS };
const LINKS = [
  ['home', 'step'], ['step', 'out'], ['out', 'front'], ['front', 'corner'], ['corner', 'left'], ['left', 'cooler'],
  ['step', 'right'], ['out', 'right'], ['front', 'right'], ['right', 'far'], ['far', 'card'],
  ['step', 'round'], ['out', 'round'], ['right', 'round'], ['round', 'back'], ['back', 'sill'], ['back', 'window'], ['sill', 'window'],
  ['round', 'console'], ['round', 'hatch'], ['back', 'console'], ['back', 'hatch'], ['console', 'hatch'], ['console', 'right'], ['hatch', 'right'],
];

// The shortest free way from one mark to another, as the points she walks to.
export function wayBetween(from, to) {
  const cost = { [from]: 0 }, came = {}, open = new Set([from]);
  while (open.size) {
    const at = [...open].reduce((a, b) => cost[b] < cost[a] ? b : a);
    if (at === to) break;
    open.delete(at);
    for (const link of LINKS) {
      const next = link[0] === at ? link[1] : link[1] === at ? link[0] : null;
      if (!next) continue;
      const far = cost[at] + Math.hypot(POINTS[next].x - POINTS[at].x, POINTS[next].z - POINTS[at].z);
      if (far < (cost[next] ?? Infinity)) { cost[next] = far; came[next] = at; open.add(next); }
    }
  }
  const way = [];
  for (let at = to; at && at !== from; at = came[at]) way.unshift(POINTS[at]);
  return way.length ? way : [POINTS[to]];
}
