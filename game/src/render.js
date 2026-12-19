// Renderer: a small software 3D pipeline on Canvas 2D. Chase camera over a
// heightfield island at sunset — terrain mesh, sea, runway, harbour, rings
// and a built-up aircraft model, all projected and painter-sorted by hand.
import { PALETTE, VIEW, WORLD } from './config.js';
import { terrainHeight, riverDistance } from './terrain.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
const FOG = hexRgb('#f0a878');
const AMBIENT = [58, 72, 110];   // blue-violet skylight filling the shadows
const SUN_TINT = [255, 178, 105]; // golden-hour key light
function shade(hex, light, fogT) {
  const [r, g, b] = rgbOf(hex);
  const m = clamp(light, 0.3, 1.35);
  // Two-light model: warm sun where lit, cool ambient where not, then fog.
  const warm = clamp((m - 0.82) * 0.55, 0, 0.3);
  const cool = clamp((0.82 - m) * 0.5, 0, 0.34);
  let R = r * m, G = g * m, B = b * m;
  R = lerp(R, SUN_TINT[0] * (r / 255 + 0.35), warm);
  G = lerp(G, SUN_TINT[1] * (g / 255 + 0.3), warm);
  B = lerp(B, SUN_TINT[2] * (b / 255 + 0.22), warm);
  R = lerp(R, AMBIENT[0] * (0.4 + r / 340), cool);
  G = lerp(G, AMBIENT[1] * (0.4 + g / 340), cool);
  B = lerp(B, AMBIENT[2] * (0.45 + b / 300), cool);
  R = lerp(R, FOG[0], fogT); G = lerp(G, FOG[1], fogT); B = lerp(B, FOG[2], fogT);
  return `rgb(${clamp(R, 0, 255) | 0},${clamp(G, 0, 255) | 0},${clamp(B, 0, 255) | 0})`;
}
function rgbOf(c) {
  if (c[0] === '#') return hexRgb(c);
  const m = c.match(/\d+/g); return [+m[0], +m[1], +m[2]];
}
function mixHex(a, b, t) {
  const A = rgbOf(a), B = rgbOf(b);
  return `rgb(${lerp(A[0], B[0], t) | 0},${lerp(A[1], B[1], t) | 0},${lerp(A[2], B[2], t) | 0})`;
}
// Vertical gradient fill for a projected polygon: lit crown, shaded base —
// the cheapest way to make flat facets read as rounded, glossy surfaces.
function gradPoly(ctx, pts, hex, light, fogT = 0) {
  let top = Infinity, bot = -Infinity;
  for (const p of pts) { top = Math.min(top, p.y); bot = Math.max(bot, p.y); }
  const g = ctx.createLinearGradient(0, top, 0, Math.max(bot, top + 1));
  g.addColorStop(0, shade(hex, light * 1.22, fogT));
  g.addColorStop(0.55, shade(hex, light, fogT));
  g.addColorStop(1, shade(hex, light * 0.72, fogT));
  poly(ctx, pts, g);
}

// Camera basis from heading/pitch/roll. Forward is +z in world when heading 0.
export function makeCamera(f, mode, time) {
  const back = mode === 'cockpit' ? -2 : mode === 'far' ? 52 : 29;
  const up = mode === 'cockpit' ? 3.4 : mode === 'far' ? 10 : 4.9;
  // Lateral offset: the aircraft sits left-of-centre, the objective right,
  // like a composed chase shot rather than a gunsight.
  const side = mode === 'cockpit' ? 0 : mode === 'far' ? 13 : 10.5;
  const sway = Math.sin(time * 0.7) * 0.3;
  const cam = {
    x: f.x - Math.sin(f.heading) * back + Math.cos(f.heading) * side,
    y: f.y + up + sway,
    z: f.z - Math.cos(f.heading) * back - Math.sin(f.heading) * side,
    heading: f.heading + (mode === 'cockpit' ? 0 : 0.055),
    // Looking down over the island lifts the horizon to the top third,
    // so the frame is mostly lush terrain like a composed aerial shot.
    pitch: f.pitch * 0.72 - 0.145, roll: f.roll * 0.5,
  };
  const ch = Math.cos(cam.heading), sh = Math.sin(cam.heading);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
  // right, up, forward basis vectors
  cam.right = [ch * cr + sh * sp * sr, cp * sr, -sh * cr + ch * sp * sr];
  cam.fwd = [sh * cp, sp, ch * cp];
  // Up = fwd x right, so a downward pitch really lifts the horizon.
  cam.upv = [
    cam.fwd[1] * cam.right[2] - cam.fwd[2] * cam.right[1],
    cam.fwd[2] * cam.right[0] - cam.fwd[0] * cam.right[2],
    cam.fwd[0] * cam.right[1] - cam.fwd[1] * cam.right[0],
  ];
  cam.focal = (VIEW.height / 2) / Math.tan(VIEW.fov / 2);
  return cam;
}

export function project(cam, x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cx = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const cy = dx * cam.upv[0] + dy * cam.upv[1] + dz * cam.upv[2];
  const cz = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
  if (cz < 1.2) return null;
  return {
    x: VIEW.width / 2 + (cx / cz) * cam.focal,
    y: VIEW.height * 0.46 - (cy / cz) * cam.focal,
    z: cz, s: cam.focal / cz,
  };
}

function poly(ctx, pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}

const SUN_DIR = [0.98, 0.115, 0.14]; // low in the east: golden hour, right of frame

function drawSky(ctx, cam, time) {
  // Layered sunset: deep blue zenith through violet and rose to a molten
  // orange horizon, warmed further toward the sun side of the frame.
  const g = ctx.createLinearGradient(0, 0, 0, VIEW.height);
  g.addColorStop(0, '#33507e'); g.addColorStop(0.18, '#5d74a8');
  g.addColorStop(0.34, '#9a86b4'); g.addColorStop(0.47, '#d98d8e');
  g.addColorStop(0.58, '#f2a56b'); g.addColorStop(0.68, '#ffc98a');
  g.addColorStop(0.78, '#ffe0ae'); g.addColorStop(1, '#e08a52');
  ctx.fillStyle = g; ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  const warmSide = ctx.createLinearGradient(VIEW.width, 0, VIEW.width * 0.25, VIEW.height * 0.7);
  warmSide.addColorStop(0, 'rgba(255,150,70,0.34)');
  warmSide.addColorStop(1, 'rgba(255,150,70,0)');
  ctx.fillStyle = warmSide; ctx.fillRect(0, 0, VIEW.width, VIEW.height);

  // Sun disc + wide warm halo, projected from its fixed direction.
  const sun = project(cam, cam.x + SUN_DIR[0] * 4000, cam.y + SUN_DIR[1] * 4000, cam.z + SUN_DIR[2] * 4000);
  cam.sun = sun;
  if (sun) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(sun.x, sun.y, 8, sun.x, sun.y, 720);
    halo.addColorStop(0, 'rgba(255,248,214,0.55)');
    halo.addColorStop(0.12, 'rgba(255,214,140,0.4)');
    halo.addColorStop(0.4, 'rgba(255,170,95,0.30)');
    halo.addColorStop(1, 'rgba(255,160,90,0)');
    ctx.fillStyle = halo; ctx.fillRect(sun.x - 720, sun.y - 720, 1440, 1440);
    // Faint crepuscular rays fanning from the disc.
    for (let i = 0; i < 7; i++) {
      const a = -0.5 + i * 0.24 + Math.sin(time * 0.1 + i) * 0.012;
      const len = 620 + (i % 3) * 160;
      ctx.beginPath();
      ctx.moveTo(sun.x, sun.y);
      ctx.lineTo(sun.x + Math.cos(a) * len, sun.y + Math.sin(a) * len - 26);
      ctx.lineTo(sun.x + Math.cos(a) * len, sun.y + Math.sin(a) * len + 26);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,196,120,0.055)'; ctx.fill();
    }
    ctx.restore();
    const disc = ctx.createRadialGradient(sun.x - 8, sun.y - 10, 4, sun.x, sun.y, 44);
    disc.addColorStop(0, '#fffef4'); disc.addColorStop(0.75, '#fff3c8'); disc.addColorStop(1, '#ffd98f');
    ctx.beginPath(); ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
    ctx.fillStyle = disc; ctx.fill();
  }

  // Hazy mountain ridges and far islets on the horizon, parallaxed by
  // heading, each layer hazier and warmer than the one in front.
  for (const [base, amp, alpha, seed, tone] of [
    [0.495, 30, 0.13, 1.7, '150,120,150'], [0.53, 22, 0.2, 4.1, '128,102,132'],
    [0.56, 15, 0.3, 7.9, '104,88,112'],
  ]) {
    ctx.beginPath(); ctx.moveTo(0, VIEW.height * base + amp);
    for (let x = 0; x <= VIEW.width; x += 24) {
      const t = x / VIEW.width + cam.heading * 0.16;
      const y = VIEW.height * base - Math.abs(Math.sin(t * 9 + seed)) * amp
              - Math.sin(t * 23 + seed * 2) * amp * 0.3
              - Math.abs(Math.sin(t * 41 + seed * 3)) * amp * 0.14;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(VIEW.width, VIEW.height * base + amp); ctx.closePath();
    ctx.fillStyle = `rgba(${tone},${alpha})`; ctx.fill();
  }

  // Sunset clouds in three depth layers: high wisps, mid cumulus with
  // violet shadowed bases and molten undersides, low puffs drifting over
  // the island. Each puff is a soft radial gradient, never a hard ellipse.
  for (let i = 0; i < 34; i++) {
    const a = i * 2.39996, d = 1100 + (i % 7) * 340;
    const cx = Math.sin(a) * d + time * (3 + (i % 3) * 2.5), cz = Math.cos(a) * d;
    const layer = i % 3;
    const alt = layer === 0 ? 760 + (i % 4) * 90 : layer === 1 ? 520 + (i % 5) * 80 : 330 + (i % 4) * 55;
    const p = project(cam, cam.x * 0.22 + cx, alt, cam.z * 0.22 + cz);
    if (!p || p.y > VIEW.height * 0.66 || p.x < -420 || p.x > VIEW.width + 420) continue;
    const w = clamp(40 * p.s * 8, 56, layer === 2 ? 270 : 235), h = w * (layer === 0 ? 0.13 : 0.21);
    const puffs = [[0, 0, 1], [-0.4, 0.16, 0.74], [0.42, 0.12, 0.8], [-0.16, -0.36, 0.68],
                   [0.24, -0.3, 0.6], [0.66, 0.3, 0.5], [-0.68, 0.32, 0.46], [0.05, -0.55, 0.5]];
    const sunSide = sun ? clamp(1 - Math.abs(p.x - sun.x) / VIEW.width, 0, 1) : 0.4;
    for (const [ox, oy, s] of puffs) {           // violet shadowed base
      const px = p.x + ox * w, py = p.y + oy * h + h * 0.3, pr = w * 0.36 * s;
      const bg = ctx.createRadialGradient(px, py, pr * 0.1, px, py, pr);
      bg.addColorStop(0, `rgba(122,92,128,${0.34 + layer * 0.07})`);
      bg.addColorStop(1, 'rgba(122,92,128,0)');
      ctx.save(); ctx.translate(px, py); ctx.scale(1, 0.4); ctx.translate(-px, -py);
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fillStyle = bg; ctx.fill(); ctx.restore();
    }
    for (const [ox, oy, s] of puffs) {           // lit crown, soft-edged
      const px = p.x + ox * w, py = p.y + oy * h, pr = w * 0.35 * s;
      const cg = ctx.createRadialGradient(px + pr * 0.22, py - pr * 0.3, pr * 0.08, px, py, pr);
      cg.addColorStop(0, `rgba(255,${226 + (sunSide * 18) | 0},${196 + (sunSide * 30) | 0},0.62)`);
      cg.addColorStop(0.55, `rgba(255,${188 + (sunSide * 26) | 0},150,0.5)`);
      cg.addColorStop(1, 'rgba(244,160,140,0)');
      ctx.save(); ctx.translate(px, py); ctx.scale(1, 0.44); ctx.translate(-px, -py);
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fillStyle = cg; ctx.fill(); ctx.restore();
    }
    // Molten rim along the cloud's sunlit underside.
    ctx.beginPath();
    ctx.ellipse(p.x + w * 0.08, p.y + h * 0.52, w * 0.52, h * 0.2, 0, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.strokeStyle = `rgba(255,${170 + (sunSide * 40) | 0},105,${0.14 + sunSide * 0.22})`;
    ctx.lineWidth = Math.max(1.6, h * 0.1); ctx.stroke();
  }
}

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// Continuous biome blending: no hard altitude bands, just wet sand easing
// into meadow, forest, warm cliff rock and a pale summit, with two scales
// of noise so fields and groves mottle organically.
const colourCache = new Map();
function terrainColour(x, z, h, slope) {
  const v = hash2(Math.round(x / 170), Math.round(z / 170));
  const v2 = hash2(Math.round(x / 53) + 40, Math.round(z / 53) - 17);
  const key = `${Math.round(h / 7)}|${Math.round(slope * 14)}|${Math.round(v * 5)}|${v2 > 0.86 ? 1 : 0}|${riverDistance(x, z) < 42 && h < 72 ? 1 : 0}`;
  const hit = colourCache.get(key);
  if (hit) return hit;
  const out = terrainColourRaw(v, v2, h, slope, x, z);
  if (colourCache.size > 4000) colourCache.clear();
  colourCache.set(key, out);
  return out;
}
function terrainColourRaw(v, v2, h, slope, x, z) {
  if (riverDistance(x, z) < 42 && h < 72) return v2 > 0.5 ? '#17a2b4' : '#12879e'; // river water
  const meadow = v > 0.66 ? '#86c45a' : v > 0.36 ? '#5fae4c' : '#4c9a48';
  let base = mixHex('#e8cf96', meadow, sstep(5, 18, h));
  base = mixHex(base, v > 0.5 ? '#2e7a3e' : '#256b36', sstep(46, 120, h) * 0.85); // forest
  base = mixHex(base, '#1f5c33', sstep(120, 210, h) * 0.55);      // deep upland green
  base = mixHex(base, '#8a6f57', sstep(0.42, 0.78, slope) * 0.8); // exposed earth
  base = mixHex(base, '#7d5f4c', sstep(180, 270, h) * sstep(0.3, 0.6, slope));
  base = mixHex(base, '#a8896e', sstep(250, 330, h) * 0.6);       // sun-bleached summit rock
  if (v2 > 0.86 && h > 14 && h < 90 && slope < 0.4) base = mixHex(base, '#a8c95e', 0.5); // dry field
  return base;
}

function drawTerrain(ctx, cam, time) {
  // Sea: molten reflection near the horizon easing to deep turquoise,
  // with an animated glitter path under the sun and wave sparkle.
  const horizonPt = project(cam, cam.x + cam.fwd[0] * 4000, 0, cam.z + cam.fwd[2] * 4000);
  const horizonY = horizonPt ? clamp(horizonPt.y, 0, VIEW.height) : VIEW.height * 0.55;
  const g = ctx.createLinearGradient(0, horizonY - 60, 0, horizonY + 300);
  g.addColorStop(0, 'rgba(244,192,138,0)'); g.addColorStop(0.2, '#eec39a'); g.addColorStop(0.34, '#7fc4b8');
  g.addColorStop(0.55, '#25a8ae'); g.addColorStop(0.8, PALETTE.sea); g.addColorStop(1, '#0a5f7e');
  ctx.fillStyle = g; ctx.fillRect(0, horizonY - 60, VIEW.width, VIEW.height - horizonY + 60);
  const sunX = cam.sun ? cam.sun.x : VIEW.width * 0.86;
  // Sun glitter column: shimmering dashes concentrated under the disc.
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 150; i++) {
    const t = hash2(i, 13);
    const gy = horizonY + 4 + t * t * (VIEW.height - horizonY - 8);
    const spread = 26 + t * 300;
    const gx = sunX + (hash2(i, 7) - 0.5) * 2 * spread + Math.sin(time * 1.7 + i * 2.3) * 5;
    const tw = 0.45 + 0.55 * Math.sin(time * 2.6 + i * 1.93);
    if (gx < -40 || gx > VIEW.width + 40) continue;
    ctx.strokeStyle = `rgba(255,${196 + (tw * 44) | 0},128,${0.12 + tw * 0.5 * (1 - t * 0.45)})`;
    ctx.lineWidth = 1 + t * 2.2;
    const len = (7 + hash2(i, 21) * 30) * (0.35 + t);
    ctx.beginPath(); ctx.moveTo(gx - len / 2, gy); ctx.lineTo(gx + len / 2, gy); ctx.stroke();
  }
  // Ambient wave sparkle across the whole bay.
  for (let i = 0; i < 110; i++) {
    const gx = hash2(i + 300, 7) * VIEW.width;
    const gy = horizonY + 8 + hash2(i + 300, 13) * (VIEW.height - horizonY - 14);
    const tw = 0.5 + 0.5 * Math.sin(time * 2.1 + i * 2.7);
    ctx.strokeStyle = `rgba(215,250,240,${0.05 + tw * 0.16})`;
    ctx.lineWidth = 1.3;
    const len = 6 + hash2(i + 300, 21) * 20;
    ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + len, gy); ctx.stroke();
  }
  ctx.restore();

  const CELL = 36, N = 88;
  const ox = Math.round(cam.x / CELL) * CELL, oz = Math.round(cam.z / CELL) * CELL;
  // Height grid cached per cell step: the analytic heightfield is exact
  // but pricey, and the mesh only changes when the camera crosses a cell.
  if (!drawTerrain.cache || drawTerrain.cache.ox !== ox || drawTerrain.cache.oz !== oz) {
    const heights = new Float32Array((N + 1) * (N + 1));
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      heights[j * (N + 1) + i] = terrainHeight(ox + (i - N / 2) * CELL, oz + (j - N / 2) * CELL);
    }
    drawTerrain.cache = { ox, oz, heights };
  }
  const heights = drawTerrain.cache.heights;
  const quads = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ox + (i - N / 2) * CELL, z = oz + (j - N / 2) * CELL;
    const h00 = heights[j * (N + 1) + i], h10 = heights[j * (N + 1) + i + 1];
    const h01 = heights[(j + 1) * (N + 1) + i], h11 = heights[(j + 1) * (N + 1) + i + 1];
    const hAvg = (h00 + h10 + h01 + h11) / 4;
    if (hAvg < -14) continue; // open water already drawn
    const cx = x + CELL / 2, cz = z + CELL / 2;
    const dx = cx - cam.x, dz = cz - cam.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 2400) continue;
    // Frustum cull: skip cells well behind or beside the camera.
    if (dist > 260 && (dx * cam.fwd[0] + dz * cam.fwd[2]) < dist * 0.18) continue;
    quads.push({ x, z, h00, h10, h01, h11, hAvg, dist });
  }
  quads.sort((a, b) => b.dist - a.dist);
  for (const q of quads) {
    const shallow = q.hAvg < 2.6;
    const lift = shallow ? 0.5 : 0;
    const pts = [
      project(cam, q.x, Math.max(q.h00, lift), q.z), project(cam, q.x + CELL, Math.max(q.h10, lift), q.z),
      project(cam, q.x + CELL, Math.max(q.h11, lift), q.z + CELL), project(cam, q.x, Math.max(q.h01, lift), q.z + CELL),
    ];
    if (pts.some(p => !p)) continue;
    if (shallow) {
      // Turquoise shallows over submerged sand, foam lace at the waterline.
      const t = clamp((q.hAvg + 14) / 16.6, 0, 1);
      poly(ctx, pts, `rgba(${64 + t * 90 | 0},${196 + t * 30 | 0},${188 + t * 20 | 0},${0.34 + t * 0.5})`);
      if (q.hAvg > -2.5) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y); ctx.lineTo(pts[3].x, pts[3].y); ctx.closePath();
        ctx.strokeStyle = `rgba(255,252,238,${0.25 + 0.3 * Math.sin(time * 1.4 + q.x * 0.02 + q.z * 0.017)})`;
        ctx.lineWidth = 1.6; ctx.stroke();
      }
      continue;
    }
    const slope = Math.max(Math.abs(q.h10 - q.h00), Math.abs(q.h01 - q.h00)) / CELL;
    // Lambert light from the low sun, plus altitude tint: high ground
    // catches more gold, valley floors fall into cool shade.
    const nx = (q.h00 - q.h10) / CELL, nz = (q.h00 - q.h01) / CELL;
    let light = 0.94 + (nx * -SUN_DIR[0] + nz * -SUN_DIR[2]) * 0.55
      + clamp(q.hAvg / 900, 0, 0.16) - clamp((26 - q.hAvg) / 260, 0, 0.1);
    light *= 0.965 + hash2(q.x * 0.37, q.z * 0.41) * 0.07; // break up facet regularity
    const fogT = clamp((q.dist - 1050) / 2100, 0, 0.6);
    const base = terrainColour(q.x + CELL / 2, q.z + CELL / 2, q.hAvg, slope);
    // Near cells get a vertical gradient so facets melt into each other;
    // far cells stay flat under the haze.
    if (q.dist < 540) gradPoly(ctx, pts, base, light, fogT);
    else poly(ctx, pts, shade(base, light, fogT));
  }
}

function groundQuad(ctx, cam, cx, cz, w, l, heading, lift, fill) {
  const s = Math.sin(heading), c = Math.cos(heading);
  const corner = (a, b) => project(cam, cx + a * c + b * s, terrainHeight(cx + a * c + b * s, cz - a * s + b * c) + lift, cz - a * s + b * c);
  const pts = [corner(-w / 2, -l / 2), corner(w / 2, -l / 2), corner(w / 2, l / 2), corner(-w / 2, l / 2)];
  if (pts.every(Boolean)) poly(ctx, pts, fill);
  return pts;
}

function drawRunway(ctx, cam) {
  const rw = WORLD.runway;
  groundQuad(ctx, cam, rw.x, rw.z, rw.width + 26, rw.length + 60, rw.heading, 0.7, '#6d6259');
  groundQuad(ctx, cam, rw.x, rw.z, rw.width, rw.length, rw.heading, 1.0, '#3c4148');
  // Centreline dashes and threshold bars.
  for (let i = -6; i <= 6; i++) {
    const along = i * (rw.length / 13);
    const cx = rw.x + Math.sin(rw.heading) * along, cz = rw.z + Math.cos(rw.heading) * along;
    groundQuad(ctx, cam, cx, cz, 2.6, 22, rw.heading, 1.3, '#fff6e3');
  }
  for (const end of [-1, 1]) {
    const along = end * (rw.length / 2 - 16);
    const cx = rw.x + Math.sin(rw.heading) * along, cz = rw.z + Math.cos(rw.heading) * along;
    groundQuad(ctx, cam, cx, cz, rw.width - 8, 7, rw.heading, 1.3, '#ffd9a0');
  }
  // Apron, hangars with teal roofs and the little control tower.
  const sideX = Math.cos(rw.heading), sideZ = -Math.sin(rw.heading);
  groundQuad(ctx, cam, rw.x + sideX * 86, rw.z + sideZ * 86, 130, 300, rw.heading, 0.8, '#7a7268');
  for (const along of [-120, -20, 80]) {
    const hx = rw.x + Math.sin(rw.heading) * along + sideX * 118;
    const hz = rw.z + Math.cos(rw.heading) * along + sideZ * 118;
    drawBox(ctx, cam, hx, terrainHeight(hx, hz), hz, 62, 24, 48, rw.heading, '#e6d9c2', '#1f7a86');
  }
  const tx = rw.x + sideX * 150, tz = rw.z + sideZ * 150;
  drawBox(ctx, cam, tx, terrainHeight(tx, tz), tz, 17, 52, 17, rw.heading, '#f0e6d2', '#c65a3a');
  const cab = project(cam, tx, terrainHeight(tx, tz) + 56, tz);
  if (cab) {
    ctx.beginPath(); ctx.arc(cab.x, cab.y, Math.max(2.5, 1.6 * cab.s), 0, Math.PI * 2);
    ctx.fillStyle = '#ffe9a8'; ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
  }
  // Edge lights, lit for dusk.
  for (let i = -7; i <= 7; i++) for (const side of [-1, 1]) {
    const along = i * (rw.length / 14);
    const x = rw.x + Math.sin(rw.heading) * along + Math.cos(rw.heading) * side * (rw.width / 2 + 4);
    const z = rw.z + Math.cos(rw.heading) * along - Math.sin(rw.heading) * side * (rw.width / 2 + 4);
    const p = project(cam, x, terrainHeight(x, z) + 3, z);
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.4, 0.55 * p.s), 0, Math.PI * 2);
    ctx.fillStyle = '#ffe9a8'; ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
  }
}

function drawBox(ctx, cam, x, y, z, w, h, d, rot, wall, roof) {
  const s = Math.sin(rot), c = Math.cos(rot);
  const corner = (a, b, up) => project(cam, x + a * c + b * s, y + up, z - a * s + b * c);
  const faces = [
    { pts: [corner(-w/2,-d/2,0), corner(w/2,-d/2,0), corner(w/2,-d/2,h), corner(-w/2,-d/2,h)], fill: shade(wall, 0.78, 0.08) },
    { pts: [corner(w/2,-d/2,0), corner(w/2,d/2,0), corner(w/2,d/2,h), corner(w/2,-d/2,h)], fill: shade(wall, 0.62, 0.08) },
    { pts: [corner(-w/2,d/2,0), corner(-w/2,-d/2,0), corner(-w/2,-d/2,h), corner(-w/2,d/2,h)], fill: shade(wall, 0.95, 0.08) },
  ];
  for (const f of faces) if (f.pts.every(Boolean)) poly(ctx, f.pts, f.fill);
  const top = [corner(-w/2,-d/2,h), corner(w/2,-d/2,h), corner(w/2,d/2,h), corner(-w/2,d/2,h)];
  const ridge = [corner(0,-d/2,h + h * 0.42), corner(0,d/2,h + h * 0.42)];
  if (top.every(Boolean) && ridge.every(Boolean)) {
    poly(ctx, [top[0], top[1], ridge[0]], shade(roof, 1.05, 0.08));
    poly(ctx, [top[1], top[2], ridge[1], ridge[0]], shade(roof, 0.8, 0.08));
    poly(ctx, [top[2], top[3], ridge[1]], shade(roof, 0.66, 0.08));
    poly(ctx, [top[3], top[0], ridge[0], ridge[1]], shade(roof, 1.15, 0.08));
  }
}

function drawScenery(ctx, cam, scenery, time) {
  // Forest canopy texture first: thousands of two-tone crowns, sunlit on
  // the east rim, melting into haze with distance.
  if (scenery.canopy) {
    const dots = [];
    for (const c of scenery.canopy) {
      const dx = c.x - cam.x, dz = c.z - cam.z;
      const d = Math.hypot(dx, dz);
      if (d > 1150 || d < 120) continue;
      if (d > 240 && (dx * cam.fwd[0] + dz * cam.fwd[2]) < d * 0.1) continue;
      dots.push({ c, d });
    }
    for (const { c, d } of dots) {
      const p = project(cam, c.x, c.h + 7 * c.s, c.z);
      if (!p) continue;
      const r = Math.min(23, 10.5 * c.s * p.s);
      if (r < 1.3) continue;
      const fogT = clamp((d - 700) / 1500, 0, 0.62);
      const dark = c.tone > 0.55 ? '#1c5230' : c.tone > 0.25 ? '#276636' : '#2f7a3c';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = shade(dark, 0.92 + c.tone * 0.22, fogT); ctx.fill();
      ctx.beginPath(); ctx.arc(p.x + r * 0.38, p.y - r * 0.42, r * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = shade(c.tone > 0.5 ? '#4da34e' : '#5fb354', 1.08, fogT); ctx.fill();
      if (r > 5) {
        ctx.beginPath(); ctx.arc(p.x + r * 0.55, p.y - r * 0.62, r * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,198,112,0.5)'; ctx.fill();
      }
    }
  }
  // Weathered rocks along the shore and shallows.
  if (scenery.rocks) {
    for (const rock of scenery.rocks) {
      const d = Math.hypot(rock.x - cam.x, rock.z - cam.z);
      if (d > 1900) continue;
      const p = project(cam, rock.x, rock.h, rock.z);
      if (!p) continue;
      const w = 13 * rock.s * p.s, hgt = w * (0.55 + rock.tone * 0.5);
      if (w < 2) continue;
      const fogT = clamp((d - 800) / 1600, 0, 0.6);
      poly(ctx, [
        { x: p.x - w, y: p.y }, { x: p.x - w * 0.35, y: p.y - hgt },
        { x: p.x + w * 0.3, y: p.y - hgt * 0.82 }, { x: p.x + w, y: p.y },
      ], shade('#8d7460', 0.95, fogT));
      poly(ctx, [
        { x: p.x - w * 0.35, y: p.y - hgt }, { x: p.x + w * 0.3, y: p.y - hgt * 0.82 },
        { x: p.x + w * 0.05, y: p.y - hgt * 0.3 },
      ], shade('#b08d6c', 1.12, fogT));
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 2, w * 1.25, Math.max(1.6, w * 0.16), 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,252,238,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }
  const items = [];
  for (const t of scenery.trees) {
    const d = Math.hypot(t.x - cam.x, t.z - cam.z);
    if (d < 1550) items.push({ d, kind: 'tree', o: t });
  }
  for (const h of scenery.houses) {
    const d = Math.hypot(h.x - cam.x, h.z - cam.z);
    if (d < 2400) items.push({ d, kind: 'house', o: h });
  }
  for (const b of scenery.boats) {
    const d = Math.hypot(b.x - cam.x, b.z - cam.z);
    if (d < 2400) items.push({ d, kind: 'boat', o: b });
  }
  items.sort((a, b) => b.d - a.d);
  for (const { kind, o } of items) {
    if (kind === 'tree') {
      const base = project(cam, o.x, o.h, o.z);
      if (!base) continue;
      const fogT = clamp((base.z - 800) / 1700, 0, 0.65);
      const r = Math.min(37, 9.5 * o.s * base.s);
      if (r < 1.2) continue;
      // Long sunset shadow stretching away from the sun.
      ctx.beginPath();
      ctx.ellipse(base.x - r * 0.9, base.y + r * 0.12, r * 1.15, r * 0.3, -0.16, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(24,52,38,0.32)'; ctx.fill();
      if (o.kind === 'palm') {
        // Curved trunk with drooping fronds, backlit gold-green.
        const topX = base.x + (o.lean || 0) * r * 1.6, topY = base.y - r * 2.15;
        ctx.strokeStyle = shade('#7a5c40', 0.95, fogT);
        ctx.lineWidth = Math.max(1.2, r * 0.17); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(base.x, base.y);
        ctx.quadraticCurveTo(base.x + (o.lean || 0) * r * 0.4, base.y - r * 1.2, topX, topY); ctx.stroke();
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2 + o.tone * 3;
          const ex = topX + Math.cos(a) * r * 1.25, ey = topY + Math.sin(a) * r * 0.34 + r * 0.42;
          ctx.strokeStyle = shade(i % 2 ? '#3f9a4a' : '#2e7a3e', 1.05, fogT);
          ctx.lineWidth = Math.max(1.1, r * 0.15);
          ctx.beginPath(); ctx.moveTo(topX, topY);
          ctx.quadraticCurveTo(topX + Math.cos(a) * r * 0.8, topY - r * 0.34, ex, ey); ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(topX + r * 0.2, topY - r * 0.14, r * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,206,120,0.55)'; ctx.fill();
      } else if (o.kind === 'pine') {
        // Layered conifer tiers, deep green with a warm eastern rim.
        ctx.fillStyle = shade('#5a4632', 0.9, fogT);
        ctx.fillRect(base.x - r * 0.08, base.y - r * 0.5, r * 0.16, r * 0.5);
        for (let i = 0; i < 4; i++) {
          const ty = base.y - r * (0.42 + i * 0.52), tw = r * (1.02 - i * 0.2);
          poly(ctx, [
            { x: base.x - tw, y: ty }, { x: base.x, y: ty - r * 0.78 }, { x: base.x + tw, y: ty },
          ], shade(i % 2 ? '#1f5c33' : '#276636', 0.94 + i * 0.07, fogT));
          ctx.beginPath();
          ctx.moveTo(base.x, ty - r * 0.78); ctx.lineTo(base.x + tw, ty);
          ctx.strokeStyle = 'rgba(255,196,110,0.45)';
          ctx.lineWidth = Math.max(1, r * 0.07); ctx.stroke();
        }
      } else {
        // Broadleaf: clustered crowns, sun-kissed on the east side.
        const cy = base.y - r * 1.2;
        ctx.fillStyle = shade('#5a4632', 0.9, fogT);
        ctx.fillRect(base.x - r * 0.09, cy, r * 0.18, base.y - cy);
        const dark = o.tone > 0.5 ? '#1f5c33' : '#2a7038';
        const lit = o.tone > 0.5 ? '#3f9a4a' : '#55b04e';
        for (const [ox, oy, s, tone] of [[-0.48, 0.2, 0.8, dark], [0.44, 0.24, 0.82, dark], [0, -0.32, 1.02, dark], [0.32, -0.46, 0.64, lit], [-0.3, -0.54, 0.52, lit], [0.08, -0.72, 0.44, lit]]) {
          const px = base.x + ox * r, py = cy + oy * r, pr = r * 0.64 * s;
          const cg = ctx.createRadialGradient(px + pr * 0.35, py - pr * 0.4, pr * 0.12, px, py, pr);
          cg.addColorStop(0, shade(tone, 1.24, fogT));
          cg.addColorStop(1, shade(tone, 0.8, fogT));
          ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fillStyle = cg; ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(base.x + r * 0.38, cy - r * 0.6, r * 0.3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,196,110,0.42)'; ctx.fill();
      }
    } else if (kind === 'house') {
      drawBox(ctx, cam, o.x, o.h - 1, o.z, o.w, o.tall, o.w * 0.85, o.rot, '#e8dcc4', o.roof);
      const win = project(cam, o.x, o.h + o.tall * 0.55, o.z);
      if (win && win.z < 900) {
        ctx.fillStyle = '#ffd97a';
        ctx.fillRect(win.x - 1.6, win.y - 1.6, 3.2, 3.2);
      }
    } else {
      const p = project(cam, o.x, 1, o.z);
      if (!p) continue;
      const w = 17 * o.s * p.s;
      // Wake trailing behind the hull.
      ctx.strokeStyle = 'rgba(230,250,246,0.5)'; ctx.lineWidth = Math.max(1, w * 0.12);
      ctx.beginPath(); ctx.moveTo(p.x - w * 0.4, p.y + w * 0.3);
      ctx.lineTo(p.x - w * 2.4, p.y + w * 0.85); ctx.stroke();
      ctx.fillStyle = '#8a5a3a';
      ctx.beginPath();
      ctx.moveTo(p.x - w, p.y); ctx.lineTo(p.x + w, p.y); ctx.lineTo(p.x + w * 0.6, p.y + w * 0.32); ctx.lineTo(p.x - w * 0.6, p.y + w * 0.32);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,246,227,0.92)';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - w * 1.5); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x + w * 0.72, p.y);
      ctx.closePath(); ctx.fill();
    }
  }
  // Harbour piers reaching into the bay, lanterns lit.
  const hb = WORLD.harbour;
  for (const [ang, len] of [[0.7, 190], [1.25, 150], [0.15, 130]]) {
    const ex = hb.x + Math.sin(ang) * len, ez = hb.z + Math.cos(ang) * len;
    const a = project(cam, hb.x, 3, hb.z), b = project(cam, ex, 3, ez);
    if (a && b) {
      ctx.strokeStyle = '#7a5a40'; ctx.lineWidth = Math.max(2, 2.6 * b.s); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(b.x, b.y - 4, Math.max(2, 1.1 * b.s), 0, Math.PI * 2);
      ctx.fillStyle = '#ffe9a8'; ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
    }
  }
  // Lighthouse on its rock, beam sweeping the dusk.
  const lh = WORLD.lighthouse, baseH = terrainHeight(lh.x, lh.z);
  for (let i = 0; i < 4; i++) {
    const y0 = baseH + i * 13, y1 = y0 + 13;
    const a = project(cam, lh.x - 7, y0, lh.z), b = project(cam, lh.x + 7, y0, lh.z);
    const c2 = project(cam, lh.x + 5.4, y1, lh.z), d2 = project(cam, lh.x - 5.4, y1, lh.z);
    if ([a, b, c2, d2].every(Boolean)) poly(ctx, [a, b, c2, d2], i % 2 ? '#f4f1ea' : '#e14b4b');
  }
  const lamp = project(cam, lh.x, baseH + 56, lh.z);
  if (lamp) {
    const ang = time * 0.5;
    const tip = project(cam, lh.x + Math.sin(ang) * 620, baseH + 30, lh.z + Math.cos(ang) * 620);
    if (tip) {
      ctx.beginPath(); ctx.moveTo(lamp.x, lamp.y);
      ctx.lineTo(tip.x, tip.y - 26); ctx.lineTo(tip.x, tip.y + 26); ctx.closePath();
      ctx.fillStyle = 'rgba(255,233,168,0.20)'; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(lamp.x, lamp.y, Math.max(2.5, 1.5 * lamp.s), 0, Math.PI * 2);
    ctx.fillStyle = '#fff3c4'; ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
  }
}

function ringPath(ctx, cam, ring, scaleR) {
  const s = Math.sin(ring.heading), c = Math.cos(ring.heading);
  ctx.beginPath();
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const lx = Math.cos(a) * ring.radius * scaleR, ly = Math.sin(a) * ring.radius * scaleR;
    const p = project(cam, ring.x + lx * c, ring.y + ly, ring.z - lx * s);
    if (!p) return false;
    if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  }
  return true;
}

function drawRing(ctx, cam, ring, isNext, time) {
  const centre = project(cam, ring.x, ring.y, ring.z);
  if (!centre) return;
  if (isNext) {
    // Soft beacon pillar so the next objective reads from anywhere.
    const foot = project(cam, ring.x, terrainHeight(ring.x, ring.z), ring.z);
    if (foot) {
      const w = Math.max(3, 2.0 * centre.s);
      const grad = ctx.createLinearGradient(0, centre.y, 0, foot.y);
      grad.addColorStop(0, 'rgba(255,207,77,0.34)'); grad.addColorStop(1, 'rgba(255,207,77,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(centre.x - w, centre.y, w * 2, foot.y - centre.y);
    }
    // Warm halo wash behind the ring.
    const R = ring.radius * centre.s;
    const halo = ctx.createRadialGradient(centre.x, centre.y, R * 0.2, centre.x, centre.y, R * 1.7);
    halo.addColorStop(0, 'rgba(255,214,110,0.20)');
    halo.addColorStop(0.65, 'rgba(255,180,70,0.12)');
    halo.addColorStop(1, 'rgba(255,170,60,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(centre.x - R * 1.7, centre.y - R * 1.7, R * 3.4, R * 3.4);
  }
  const pulse = isNext ? 1 + Math.sin(time * 5) * 0.16 : 1;
  const baseW = Math.max(2.4, 1.5 * centre.s * pulse);
  if (ring.taken) {
    if (ringPath(ctx, cam, ring, 1)) {
      ctx.lineWidth = baseW; ctx.strokeStyle = 'rgba(23,182,166,0.45)'; ctx.stroke();
    }
    return;
  }
  // Concentric glowing bands, widest and faintest first, bright core last.
  const bands = isNext
    ? [[1.0, baseW * 5.2, 'rgba(255,170,60,0.26)'], [1.0, baseW * 2.8, 'rgba(255,196,80,0.55)'],
       [1.0, baseW * 1.25, '#ffcf4d'], [1.0, baseW * 0.55, '#fff3c4'],
       [0.76, baseW * 0.8, 'rgba(255,207,77,0.75)'], [0.55, baseW * 0.6, 'rgba(255,224,150,0.6)']]
    : [[1.0, baseW * 2.2, 'rgba(255,180,80,0.28)'], [1.0, baseW, 'rgba(255,205,100,0.9)'],
       [0.78, baseW * 0.55, 'rgba(255,220,150,0.55)']];
  ctx.shadowColor = isNext ? '#ffb84d' : 'transparent';
  ctx.shadowBlur = isNext ? 16 : 0;
  for (const [scaleR, width, colour] of bands) {
    if (!ringPath(ctx, cam, ring, scaleR)) continue;
    ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke();
  }
  ctx.shadowBlur = 0;
  if (isNext) {
    // Inner glow wash + a rotating dashed halo ring for energy.
    const R = ring.radius * centre.s;
    const inner = ctx.createRadialGradient(centre.x, centre.y, R * 0.1, centre.x, centre.y, R);
    inner.addColorStop(0, 'rgba(255,230,170,0.20)');
    inner.addColorStop(0.8, 'rgba(255,200,100,0.08)');
    inner.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = inner;
    ctx.beginPath(); ctx.arc(centre.x, centre.y, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.setLineDash([R * 0.16, R * 0.11]);
    ctx.lineDashOffset = -time * R * 0.55;
    if (ringPath(ctx, cam, ring, 1.13)) {
      ctx.lineWidth = Math.max(1.6, baseW * 0.7);
      ctx.strokeStyle = 'rgba(255,224,150,0.65)'; ctx.stroke();
    }
    ctx.restore();
  }
  // Sparkles orbiting the next ring.
  if (isNext) {
    const r = ring.radius * centre.s;
    for (let i = 0; i < 14; i++) {
      const a = i * 2.39996 + time * (0.7 + (i % 3) * 0.25);
      const rr = r * (0.62 + (i % 4) * 0.17);
      const x = centre.x + Math.cos(a) * rr, y = centre.y + Math.sin(a) * rr;
      const tw = 0.5 + 0.5 * Math.sin(time * 6 + i * 1.7);
      ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, 2.6 * tw), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,240,190,${0.35 + tw * 0.6})`;
      ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
    }
  }
}

function drawPad(ctx, cam, pad, active, time) {
  const h = terrainHeight(pad.x, pad.z);
  const pulse = active ? 1 + Math.sin(time * 4) * 0.08 : 1;
  groundQuad(ctx, cam, pad.x, pad.z, 74 * pulse, 74 * pulse, 0.4, 1.2, active ? 'rgba(255,207,77,0.35)' : 'rgba(255,246,227,0.18)');
  groundQuad(ctx, cam, pad.x, pad.z, 46, 46, 0.4, 1.5, active ? 'rgba(255,207,77,0.55)' : 'rgba(255,246,227,0.25)');
  const p = project(cam, pad.x, h + 34, pad.z);
  if (p && active) {
    ctx.font = `700 ${Math.max(13, 3.2 * p.s)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = PALETTE.cream;
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 0;
    ctx.fillText('▼ DROP HERE ▼', p.x, p.y);
    ctx.shadowBlur = 0;
  }
}

// The aircraft: a built-up low-poly model — tapered fuselage, canopy, main
// and tail wings, fin, spinning prop disc, gear and nav lights.
export function drawAircraft(ctx, cam, f, scale = 1) {
  const craft = f.craft;
  const ch = Math.cos(f.heading), sh = Math.sin(f.heading);
  const cp = Math.cos(f.pitch), sp = Math.sin(f.pitch);
  const cr = Math.cos(f.roll), sr = Math.sin(f.roll);
  const right = [ch * cr + sh * sp * sr, cp * sr, -sh * cr + ch * sp * sr];
  const fwd = [sh * cp, sp, ch * cp];
  const up = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0],
  ];
  const V = (x, y, z) => project(cam,
    f.x + (right[0] * x + up[0] * y + fwd[0] * z) * scale,
    f.y + (right[1] * x + up[1] * y + fwd[1] * z) * scale,
    f.z + (right[2] * x + up[2] * y + fwd[2] * z) * scale);

  const faces = [];
  // fill is either a colour string or [hex, light] for a glossy gradient.
  const quad = (a, b, c, d, fill, depthBias = 0) => {
    const pts = [V(...a), V(...b), V(...c), V(...d)];
    if (pts.every(Boolean)) faces.push({ pts, fill, z: pts.reduce((s, p) => s + p.z, 0) / 4 + depthBias });
  };
  const tri = (a, b, c, fill) => {
    const pts = [V(...a), V(...b), V(...c)];
    if (pts.every(Boolean)) faces.push({ pts, fill, z: pts.reduce((s, p) => s + p.z, 0) / 3 });
  };

  // Fuselage: octagonal sections tail (z=-7.6) to nose (z=7.8), so the
  // body reads round — orange spine and flanks, teal belly band.
  const sections = [
    { z: -7.6, w: 0.5, top: 0.95, bot: -0.45 }, { z: -5.2, w: 0.95, top: 1.35, bot: -0.8 },
    { z: -2.2, w: 1.4, top: 1.65, bot: -1.15 }, { z: 0.8, w: 1.62, top: 1.8, bot: -1.3 },
    { z: 3.6, w: 1.5, top: 1.55, bot: -1.18 }, { z: 5.8, w: 1.22, top: 1.22, bot: -0.95 },
    { z: 7.1, w: 0.82, top: 0.82, bot: -0.62 }, { z: 7.8, w: 0.4, top: 0.4, bot: -0.34 },
  ];
  // Ring points around a section, clockwise from the spine.
  const ringPts = (s) => [
    [0, s.top], [s.w * 0.74, s.top * 0.74], [s.w, 0.05], [s.w * 0.74, s.bot * 0.74],
    [0, s.bot], [-s.w * 0.74, s.bot * 0.74], [-s.w, 0.05], [-s.w * 0.74, s.top * 0.74],
  ].map(([x, y]) => [x, y, s.z]);
  const segShade = [1.18, 1.02, 0.84, 0.72, 0.62, 0.78, 0.96, 1.1];
  for (let i = 0; i < sections.length - 1; i++) {
    const A = ringPts(sections[i]), B = ringPts(sections[i + 1]);
    for (let k = 0; k < 8; k++) {
      const k2 = (k + 1) % 8;
      // Lower segments carry the teal belly band; the rest is body orange.
      const base = (k >= 2 && k <= 5) ? craft.accent : craft.body;
      quad(A[k], A[k2], B[k2], B[k], shade(base, segShade[k], 0));
    }
  }
  // Engine cowling ring in teal behind the prop.
  quad([-0.86, 0.5, 6.9], [0.86, 0.5, 6.9], [0.8, 0.44, 7.35], [-0.8, 0.44, 7.35], [craft.accent, 1.05]);
  quad([0.86, 0.5, 6.9], [0.86, -0.5, 6.9], [0.8, -0.44, 7.35], [0.8, 0.44, 7.35], [craft.accent, 0.85]);
  quad([-0.86, -0.5, 6.9], [-0.86, 0.5, 6.9], [-0.8, 0.44, 7.35], [-0.8, -0.44, 7.35], [craft.accent, 0.95]);

  // Glass canopy bubble: dark glass, sunset glint, pilot silhouette inside.
  quad([-0.98, 1.5, -0.1], [0.98, 1.5, -0.1], [0.82, 2.5, 1.9], [-0.82, 2.5, 1.9], [craft.canopy, 1.5]);
  quad([-0.82, 2.5, 1.9], [0.82, 2.5, 1.9], [0.55, 1.55, 4.2], [-0.55, 1.55, 4.2], [craft.canopy, 1.9]);
  quad([-0.98, 1.5, -0.1], [-0.82, 2.5, 1.9], [-0.55, 1.55, 4.2], [-1.1, 1.3, 3.7], [craft.canopy, 1.25]);
  quad([0.98, 1.5, -0.1], [1.1, 1.3, 3.7], [0.55, 1.55, 4.2], [0.82, 2.5, 1.9], [craft.canopy, 0.95]);

  // Main wing: swept, dihedral, orange top with teal underside and tip band.
  for (const side of [-1, 1]) {
    const root = side * 1.05, mid = side * 6.2, tip = side * 11.4;
    quad([root, -0.3, 2.9], [mid, 0.32, 2.0], [mid, 0.32, -0.55], [root, -0.3, -1.15], [craft.wing, side < 0 ? 1.12 : 0.96]);
    quad([mid, 0.32, 2.0], [tip, 0.95, 1.15], [tip, 0.95, -0.5], [mid, 0.32, -0.55], [craft.wing, side < 0 ? 1.16 : 1.0]);
    quad([root, -0.52, 2.9], [root, -0.52, -1.15], [mid, 0.1, -0.55], [mid, 0.1, 2.0], [craft.accent, 0.9]);
    quad([mid, 0.1, 2.0], [mid, 0.1, -0.55], [tip, 0.72, -0.5], [tip, 0.72, 1.15], [craft.accent, 0.95]);
    quad([side * 9.7, 0.76, 1.42], [tip, 0.95, 1.15], [tip, 0.95, -0.5], [side * 9.7, 0.76, -0.52], [craft.accent, 1.1]);
    // Tailplane in matching orange/teal.
    const tRoot = side * 0.45, tTip = side * 4.6;
    quad([tRoot, 0.8, -5.7], [tTip, 1.2, -6.3], [tTip, 1.2, -7.55], [tRoot, 0.8, -7.35], [craft.wing, side < 0 ? 1.1 : 0.92]);
    quad([tRoot, 0.62, -5.7], [tRoot, 0.62, -7.35], [tTip, 1.02, -7.55], [tTip, 1.02, -6.3], [craft.accent, 0.9]);
  }
  // Tall fin, orange with a cream kestrel slash.
  quad([-0.15, 0.85, -4.6], [0.15, 0.85, -4.6], [0.15, 3.9, -6.95], [-0.15, 3.9, -6.95], [craft.wing, 0.92]);
  quad([-0.17, 0.85, -7.5], [-0.17, 3.9, -6.95], [-0.17, 3.9, -5.7], [-0.17, 1.6, -4.9], [craft.wing, 1.06]);
  quad([0.17, 0.85, -7.5], [0.17, 1.6, -4.9], [0.17, 3.9, -5.7], [0.17, 3.9, -6.95], [craft.wing, 0.86]);
  tri([-0.24, 2.2, -6.7], [-0.24, 3.75, -6.1], [-0.24, 2.45, -5.55], ['#fff6e3', 1.0]);
  tri([0.24, 2.2, -6.7], [0.24, 2.45, -5.55], [0.24, 3.75, -6.1], ['#fff6e3', 0.92]);

  faces.sort((a, b) => b.z - a.z);
  for (const face of faces) {
    if (Array.isArray(face.fill)) gradPoly(ctx, face.pts, face.fill[0], face.fill[1]);
    else poly(ctx, face.pts, face.fill);
  }

  // Airframe detail pass: panel seams around the fuselage sections,
  // longitudinal stringers, aileron hinge lines and a warm rim light
  // along every edge the low sun catches.
  const seam = (pts, colour, width) => {
    if (pts.some(p => !p)) return;
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.stroke();
  };
  const px = (p) => Math.max(1, 0.055 * p.s);
  for (const s of sections.slice(1, -1)) {
    const ring = ringPts(s).map(([x, y, z]) => V(x, y, z));
    if (ring.every(Boolean)) seam([...ring, ring[0]], 'rgba(90,40,20,0.2)', px(ring[0]));
  }
  for (const k of [1, 2, 6, 7]) {
    seam(sections.map(s => { const p = ringPts(s)[k]; return V(p[0], p[1], p[2]); }),
      'rgba(90,40,20,0.16)', 1.1);
  }
  // Spine highlight + belly shadow line sell the roundness.
  seam(sections.map(s => V(0, s.top + 0.03, s.z)), 'rgba(255,214,150,0.85)', 2.4);
  seam(sections.map(s => V(0, s.bot - 0.02, s.z)), 'rgba(10,50,60,0.55)', 2);
  for (const side of [-1, 1]) {
    // Aileron hinge + flap split on each wing, roundel near the tip.
    seam([V(side * 3.4, 0.02, -0.62), V(side * 6.2, 0.34, -0.5), V(side * 11.2, 0.97, -0.42)],
      'rgba(90,40,20,0.4)', 1.4);
    seam([V(side * 6.2, 0.34, 1.95), V(side * 6.2, 0.34, -0.5)], 'rgba(90,40,20,0.2)', 1.2);
    // Leading-edge rim light.
    seam([V(side * 1.05, -0.28, 2.92), V(side * 6.2, 0.34, 2.02), V(side * 11.4, 0.97, 1.17)],
      'rgba(255,205,140,0.8)', 2.2);
    // Exhaust stub with a faint heat-stained streak.
    seam([V(side * 1.28, -0.72, 4.9), V(side * 1.42, -0.8, 3.9)], 'rgba(52,44,40,0.9)', 3.4);
    seam([V(side * 1.42, -0.8, 3.9), V(side * 1.5, -0.72, 2.2)], 'rgba(70,50,38,0.35)', 2.4);
  }
  // Fin leading-edge rim + antenna mast and wire to the tail.
  seam([V(0, 1.6, -4.9), V(0, 3.92, -5.7)], 'rgba(255,205,140,0.85)', 2.2);
  seam([V(0, 1.95, -1.6), V(0, 2.6, -1.8)], 'rgba(30,34,40,0.6)', 1.3);
  // Canopy glass: deep gradient wash, frame arcs and a broad sunset
  // reflection wedge so it reads as polished glass, not a helmet.
  const glassPts = [V(-0.9, 1.62, 0.1), V(0.9, 1.62, 0.1), V(0.6, 1.7, 4.0), V(-0.6, 1.7, 4.0)];
  const glassTop = [V(-0.78, 2.52, 1.95), V(0.78, 2.52, 1.95)];
  if (glassPts.every(Boolean) && glassTop.every(Boolean)) {
    const gg = ctx.createLinearGradient(0, glassTop[0].y, 0, glassPts[0].y);
    gg.addColorStop(0, 'rgba(190,225,245,0.5)');
    gg.addColorStop(0.45, 'rgba(70,110,150,0.35)');
    gg.addColorStop(1, 'rgba(24,44,66,0.55)');
    poly(ctx, [glassPts[0], glassTop[0], glassTop[1], glassPts[1]], gg);
    poly(ctx, [glassTop[0], glassPts[3], glassPts[2], glassTop[1]], gg);
    seam([glassPts[0], glassTop[0], glassPts[3]], 'rgba(20,30,42,0.8)', 2);
    seam([glassPts[1], glassTop[1], glassPts[2]], 'rgba(20,30,42,0.8)', 2);
    seam([glassTop[0], glassTop[1]], 'rgba(20,30,42,0.7)', 1.8);
    const wedge = [V(-0.55, 2.45, 2.1), V(-0.05, 2.5, 2.0), V(0.28, 1.8, 3.8), V(-0.18, 1.75, 3.85)];
    if (wedge.every(Boolean)) poly(ctx, wedge, 'rgba(255,226,180,0.5)');
  }

  // Pilot helmet and canopy glint, drawn over the glass.
  const head = V(0, 2.02, 1.55);
  if (head) {
    ctx.beginPath(); ctx.arc(head.x, head.y, Math.max(3, 0.52 * head.s), 0, Math.PI * 2);
    ctx.fillStyle = '#2c3540'; ctx.fill();
    ctx.beginPath(); ctx.arc(head.x - 0.16 * head.s, head.y - 0.18 * head.s, Math.max(1.2, 0.2 * head.s), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,214,150,0.85)'; ctx.fill();
  }
  const glintA = V(-0.45, 2.42, 2.0), glintB = V(0.3, 1.85, 3.9);
  if (glintA && glintB) {
    ctx.strokeStyle = 'rgba(255,236,200,0.75)';
    ctx.lineWidth = Math.max(1.6, 0.16 * glintA.s); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(glintA.x, glintA.y); ctx.lineTo(glintB.x, glintB.y); ctx.stroke();
  }
  // Wingtip vapour trails streaming back at speed.
  if (f.speed > 42) {
    for (const side of [-1, 1]) {
      const tipP = V(side * 11.4, 0.95, 0.3);
      const tailP = V(side * 12.6, 0.55, -16 - f.speed * 0.14);
      if (!tipP || !tailP) continue;
      const grad = ctx.createLinearGradient(tipP.x, tipP.y, tailP.x, tailP.y);
      grad.addColorStop(0, 'rgba(255,250,240,0.75)');
      grad.addColorStop(1, 'rgba(255,250,240,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(1.6, 0.22 * tipP.s); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(tipP.x, tipP.y);
      ctx.quadraticCurveTo((tipP.x + tailP.x) / 2, (tipP.y + tailP.y) / 2 + 7, tailP.x, tailP.y);
      ctx.stroke();
    }
  }

  // Propeller: translucent blur disc, arc streaks and two blades.
  const nose = V(0, 0.05, 8.05);
  if (nose) {
    const r = 3.0 * scale * nose.s;
    ctx.beginPath(); ctx.arc(nose.x, nose.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245,242,238,0.05)'; ctx.fill();
    for (const rr of [1, 0.78, 0.55]) {
      ctx.beginPath(); ctx.arc(nose.x, nose.y, r * rr, f.propAngle * 0.35, f.propAngle * 0.35 + Math.PI * 1.25);
      ctx.strokeStyle = 'rgba(255,246,227,0.2)'; ctx.lineWidth = Math.max(1.2, 0.1 * nose.s); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(nose.x, nose.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,220,170,0.4)'; ctx.lineWidth = 1.6; ctx.stroke();
    for (const off of [0, Math.PI]) {
      const a = f.propAngle + off;
      const tip = V(Math.cos(a) * 3.35, 0.05 + Math.sin(a) * 3.35, 7.95);
      if (tip) {
        ctx.beginPath(); ctx.moveTo(nose.x, nose.y); ctx.lineTo(tip.x, tip.y);
        ctx.strokeStyle = 'rgba(30,34,40,0.75)'; ctx.lineWidth = Math.max(2, 0.32 * nose.s); ctx.stroke();
      }
    }
    ctx.beginPath(); ctx.arc(nose.x, nose.y, Math.max(2.5, 0.42 * nose.s), 0, Math.PI * 2);
    ctx.fillStyle = [craft.body, 1.15]; ctx.fill();
  }
  // Nav lights: red left, green right, white tail — instruments of the airframe.
  for (const [x, y, z, colour] of [[-11.4, 0.95, 0.3, '#ff5a5a'], [11.4, 0.95, 0.3, '#5aff8a'], [0, 1.2, -7.6, '#ffffff']]) {
    const p = V(x, y, z);
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.8, 0.17 * p.s), 0, Math.PI * 2);
    ctx.fillStyle = colour; ctx.shadowColor = colour; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
  }
  // Boost flame.
  if (f.boosting) {
    const tail = V(0, 0.1, -7.9);
    const flameTip = V(0, 0.1, -11.2 - Math.random() * 1.6);
    if (tail && flameTip) {
      const g = ctx.createLinearGradient(tail.x, tail.y, flameTip.x, flameTip.y);
      g.addColorStop(0, 'rgba(255,240,190,0.95)');
      g.addColorStop(0.4, 'rgba(255,150,60,0.8)');
      g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.beginPath();
      ctx.moveTo(tail.x - 9, tail.y); ctx.lineTo(flameTip.x, flameTip.y); ctx.lineTo(tail.x + 9, tail.y);
      ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    }
  }
}

function drawParticles(ctx, cam, particles) {
  for (const p of particles) {
    const s = project(cam, p.x, p.y, p.z);
    if (!s) continue;
    const alpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(1, p.size * s.s * (1.6 - alpha * 0.6)), 0, Math.PI * 2);
    ctx.fillStyle = p.colour.replace('A', String(alpha * 0.85));
    ctx.fill();
  }
}

export function drawScene(ctx, state) {
  const { f, scenery, rings, nextRing, pads, activePad, parcels, flares, particles, time, cameraMode } = state;
  const cam = makeCamera(f, cameraMode, time);
  drawSky(ctx, cam, time);
  drawTerrain(ctx, cam, time);
  drawRunway(ctx, cam);
  for (let i = 0; i < pads.length; i++) drawPad(ctx, cam, pads[i], i === activePad, time);
  drawScenery(ctx, cam, scenery, time);
  // Rings far to near so the next one glows on top.
  const sorted = rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - cam.x, r.z - cam.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { r, i } of sorted) if (!r.taken || i === nextRing - 1) drawRing(ctx, cam, r, i === nextRing, time);

  // Falling parcels with little parachutes.
  for (const parcel of parcels) {
    const p = project(cam, parcel.x, parcel.y, parcel.z);
    if (!p) continue;
    const w = Math.max(3, 1.5 * p.s);
    ctx.fillStyle = '#c98a4a'; ctx.fillRect(p.x - w / 2, p.y, w, w * 0.8);
    ctx.fillStyle = '#e14b4b';
    ctx.beginPath(); ctx.arc(p.x, p.y - w * 0.9, w * 0.95, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = 'rgba(255,246,227,0.8)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x - w * 0.95, p.y - w * 0.9); ctx.lineTo(p.x, p.y);
    ctx.moveTo(p.x + w * 0.95, p.y - w * 0.9); ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  for (const flare of flares) {
    const p = project(cam, flare.x, flare.y, flare.z);
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(3, 0.8 * p.s), 0, Math.PI * 2);
    ctx.fillStyle = '#fff3c4'; ctx.shadowColor = '#ffcf4d'; ctx.shadowBlur = 0; ctx.fill(); ctx.shadowBlur = 0;
  }
  drawParticles(ctx, cam, particles);
  if (cameraMode !== 'cockpit') drawAircraft(ctx, cam, f, cameraMode === 'far' ? 1.12 : 1.2);
  // Post feel: additive bloom around the sun, warm grade from the sun
  // side, cool shade pooling opposite, and a soft vignette.
  if (cam.sun) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const bloom = ctx.createRadialGradient(cam.sun.x, cam.sun.y, 10, cam.sun.x, cam.sun.y, 460);
    bloom.addColorStop(0, 'rgba(255,214,150,0.15)');
    bloom.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = bloom;
    ctx.fillRect(cam.sun.x - 460, cam.sun.y - 460, 920, 920);
    ctx.restore();
  }
  const grade = ctx.createLinearGradient(VIEW.width, 0, 0, VIEW.height);
  grade.addColorStop(0, 'rgba(255,164,84,0.2)');
  grade.addColorStop(0.5, 'rgba(255,170,90,0.04)');
  grade.addColorStop(1, 'rgba(38,64,104,0.14)');
  ctx.fillStyle = grade; ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  const vig = ctx.createRadialGradient(
    VIEW.width / 2, VIEW.height * 0.46, VIEW.height * 0.42,
    VIEW.width / 2, VIEW.height * 0.52, VIEW.width * 0.72);
  vig.addColorStop(0, 'rgba(16,18,36,0)');
  vig.addColorStop(1, 'rgba(16,18,36,0.34)');
  ctx.fillStyle = vig; ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  return cam;
}
