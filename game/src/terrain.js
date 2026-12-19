// Ember Isle: an analytic heightfield so terrain, collision and the minimap
// all agree exactly. Peaks, a river valley, a flattened runway bench and a
// harbour shelf are carved from summed hills with a soft island falloff.
import { WORLD } from './config.js';

function hill(x, z, cx, cz, radius, height) {
  const dx = x - cx, dz = z - cz;
  const d2 = (dx * dx + dz * dz) / (radius * radius);
  return height * Math.exp(-d2 * 1.9);
}

function smoothstep(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// The river spline (a lazy S from the summit down to the north-east shore).
export function riverCenterX(z) {
  const t = Math.min(1, Math.max(0, (z + 1500) / 2900));
  return -260 + 760 * t + 420 * Math.sin(t * 5.2);
}
export function riverDistance(x, z) {
  return Math.abs(x - riverCenterX(z));
}

export function terrainHeight(x, z) {
  let h = 0;
  h += hill(x, z, -350, -650, 1050, 262);   // summit massif
  h += hill(x, z, 750, -950, 820, 188);     // north-east ridge
  h += hill(x, z, -1150, 250, 760, 118);    // western shoulder
  h += hill(x, z, 1050, 350, 900, 118);     // eastern meadows
  h += hill(x, z, -250, 1250, 980, 78);     // southern apron
  h += hill(x, z, 1480, -1240, 300, 88);    // lighthouse rock
  h += 14 * Math.sin(x * 0.011) * Math.cos(z * 0.009);
  h += 7 * Math.sin(x * 0.037 + z * 0.021);
  h += 11 * Math.sin(x * 0.019 + Math.sin(z * 0.012) * 2.4) * Math.cos(z * 0.016 + Math.sin(x * 0.009) * 1.8);
  h += 5 * Math.sin(x * 0.061 + z * 0.043) * Math.cos(z * 0.052 - x * 0.03);

  // Island falloff into the sea.
  const r = Math.hypot(x, z * 0.92);
  h *= 1 - smoothstep(1650, 2150, r);

  // West bay: a sheltered inlet bites into the coast so the sea, beach and
  // fishing village read on the left of the golden-hour approach.
  const bayD = Math.hypot(x + 1460, z - 540);
  const bay = Math.pow(1 - smoothstep(60, 830, bayD), 1.2);
  h = h * (1 - bay) + (-8) * bay;

  // River valley carve.
  const rd = riverDistance(x, z);
  if (h > 4) h -= (h - 3) * (1 - smoothstep(28, 150, rd)) * 0.88;

  // Runway bench: flatten a strip the strip can sit on.
  const rw = WORLD.runway;
  const dx = x - rw.x, dz = z - rw.z;
  const along = dx * Math.sin(rw.heading) + dz * Math.cos(rw.heading);
  const across = dx * Math.cos(rw.heading) - dz * Math.sin(rw.heading);
  const bench = (1 - smoothstep(rw.length / 2, rw.length / 2 + 170, Math.abs(along)))
              * (1 - smoothstep(90, 260, Math.abs(across)));
  h = h * (1 - bench) + 26 * bench;

  // Harbour shelf near the water.
  const hd = Math.hypot(x - WORLD.harbour.x, z - WORLD.harbour.z);
  const shelf = 1 - smoothstep(180, 460, hd);
  h = h * (1 - shelf * 0.85) + 9 * shelf * 0.85;

  return h;
}

export function isWater(x, z) { return terrainHeight(x, z) < 1.2; }

// Deterministic scatter: trees, harbour houses and harbour cranes. A seeded
// generator keeps every load identical, so screenshots match the real game.
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Keep the runway bench and its approach clear of trees and canopy.
function clearOfRunway(x, z) {
  const rw = WORLD.runway;
  const dx = x - rw.x, dz = z - rw.z;
  const along = dx * Math.sin(rw.heading) + dz * Math.cos(rw.heading);
  const across = dx * Math.cos(rw.heading) - dz * Math.sin(rw.heading);
  return Math.abs(along) > rw.length / 2 + 130 || Math.abs(across) > 105;
}

export function buildScenery() {
  const rnd = seeded(20261219);
  const trees = [], houses = [], boats = [], canopy = [], rocks = [];
  for (let i = 0; i < 22000 && trees.length < 3000; i++) {
    const x = (rnd() - 0.5) * 3600, z = (rnd() - 0.5) * 3600;
    const h = terrainHeight(x, z);
    if (h > 8 && h < 225 && riverDistance(x, z) > 50 && clearOfRunway(x, z)) {
      const tone = rnd();
      // Palms hug the shore, pines climb the slopes, broadleaf fills between.
      const kind = h < 26 && tone < 0.5 ? 'palm' : h > 150 && tone > 0.55 ? 'pine' : 'round';
      trees.push({ x, z, h, s: 0.45 + rnd() * 0.7, tone, kind, lean: (rnd() - 0.5) * 0.5 });
    }
  }
  // Dense canopy texture points: thousands of small crowns that make the
  // forest read lush and continuous from altitude, not dotted.
  for (let i = 0; i < 90000 && canopy.length < 12000; i++) {
    const x = (rnd() - 0.5) * 3700, z = (rnd() - 0.5) * 3700;
    const h = terrainHeight(x, z);
    if (h > 14 && h < 240 && riverDistance(x, z) > 46 && clearOfRunway(x, z)) {
      canopy.push({ x, z, h, s: 0.45 + rnd() * 0.75, tone: rnd() });
    }
  }
  for (let i = 0; i < 700 && rocks.length < 130; i++) {
    const x = (rnd() - 0.5) * 3800, z = (rnd() - 0.5) * 3800;
    const h = terrainHeight(x, z);
    if (h > -6 && h < 60 && clearOfRunway(x, z)) rocks.push({ x, z, h: Math.max(h, 0), s: 0.7 + rnd() * 1.8, tone: rnd() });
  }
  const roofTones = ['#b84a32', '#96405a', '#2f6d7c', '#c97a3a', '#6e4a7c'];
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2, d = 40 + rnd() * 230;
    const x = WORLD.harbour.x + Math.cos(a) * d;
    const z = WORLD.harbour.z + Math.sin(a) * d * 0.8;
    const h = terrainHeight(x, z);
    if (h > 3) houses.push({ x, z, h, w: 14 + rnd() * 16, tall: 10 + rnd() * 17, roof: roofTones[i % roofTones.length], rot: rnd() * Math.PI });
  }
  // A second village spilling down the river bank toward the harbour.
  for (let i = 0; i < 40; i++) {
    const t = 0.55 + rnd() * 0.4;
    const z = -1500 + t * 2900 + (rnd() - 0.5) * 160;
    const x = -260 + 760 * t + 420 * Math.sin(t * 5.2) + (rnd() < 0.5 ? -1 : 1) * (90 + rnd() * 130);
    const h = terrainHeight(x, z);
    if (h > 4 && h < 90) houses.push({ x, z, h, w: 13 + rnd() * 14, tall: 9 + rnd() * 14, roof: roofTones[i % roofTones.length], rot: rnd() * Math.PI });
  }
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, d = 320 + rnd() * 700;
    boats.push({ x: WORLD.harbour.x + Math.cos(a) * d, z: WORLD.harbour.z + Math.sin(a) * d, rot: rnd() * Math.PI * 2, s: 0.8 + rnd() });
  }
  // Fishing village on the west bay shore, with its own small boats.
  for (let i = 0; i < 42; i++) {
    const a = rnd() * Math.PI * 2, d = 26 + rnd() * 145;
    const x = -1080 + Math.cos(a) * d, z = 660 + Math.sin(a) * d * 0.75;
    const h = terrainHeight(x, z);
    if (h > 3 && h < 70) houses.push({ x, z, h, w: 14 + rnd() * 15, tall: 10 + rnd() * 15, roof: roofTones[i % roofTones.length], rot: rnd() * Math.PI });
  }
  for (let i = 0; i < 16; i++) {
    const x = -1420 + rnd() * 420, z = 380 + rnd() * 380;
    if (terrainHeight(x, z) < 1) boats.push({ x, z, rot: rnd() * Math.PI * 2, s: 0.8 + rnd() * 1.1 });
  }
  return { trees, houses, boats, canopy, rocks };
}

// Ring courses are laid along readable lines: coast, river, summit crown.
export function ringCourse(kind, count) {
  const pts = [];
  if (kind === 'coast') {
    for (let i = 0; i < count; i++) {
      const a = -2.4 + (i / Math.max(1, count - 1)) * 3.4;
      pts.push({ x: Math.sin(a) * 1250, z: Math.cos(a) * 1250 - 150, y: 150 + 55 * Math.sin(i * 1.7) });
    }
  } else if (kind === 'river') {
    for (let i = 0; i < count; i++) {
      const t = 0.08 + (i / Math.max(1, count - 1)) * 0.84;
      const z = -1500 + t * 2900;
      const x = -260 + 760 * t + 420 * Math.sin(t * 5.2);
      pts.push({ x, z, y: Math.max(95, terrainHeight(x, z) + 78) });
    }
  } else { // summit crown
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      pts.push({ x: -350 + Math.sin(a) * 720, z: -650 + Math.cos(a) * 720, y: 330 + 45 * Math.sin(i * 2.3) });
    }
  }
  // Each ring faces the next one so the line through it is the line you fly.
  return pts.map((p, i) => {
    const n = pts[Math.min(pts.length - 1, i + 1)];
    const heading = i === pts.length - 1 ? Math.atan2(p.x - pts[i - 1].x, p.z - pts[i - 1].z)
                                         : Math.atan2(n.x - p.x, n.z - p.z);
    return { ...p, heading, radius: 34, taken: false };
  });
}

export const DROP_PADS = [
  { x: WORLD.harbour.x, z: WORLD.harbour.z, name: 'Harbour Pad' },
  { x: WORLD.lighthouse.x, z: WORLD.lighthouse.z, name: 'Lighthouse Rock' },
];
