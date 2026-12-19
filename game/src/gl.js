// WebGL renderer for Kestrel Skies: a hand-written pipeline (no libraries,
// no network) — procedural sunset sky, heightfield island, merged forest
// and village geometry, a lathe-built aircraft and glowing torus rings.
// The 2D canvas above it only carries the HUD.
import { VIEW, WORLD } from './config.js';
import { terrainHeight, riverDistance, riverCenterX } from './terrain.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255,
          parseInt(hex.slice(5, 7), 16) / 255];
}
function mixC(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
function hash2(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }

export const SUN_DIR = (() => {
  const v = [0.98, 0.045, 0.12], l = Math.hypot(...v);
  return v.map(x => x / l);
})();

// --- tiny mat4 helpers (column-major, like WebGL expects) -----------------
function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1,
          0, 0, 2 * far * near * nf, 0];
}
function lookAt(eye, target, upHint) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = zy * upHint[2] - zz * upHint[1], xy = zz * upHint[0] - zx * upHint[2],
      xz = zx * upHint[1] - zy * upHint[0];
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = xy * zz - xz * zy, yy = xz * zx - xx * zz, yz = xx * zy - xy * zx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
          -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
          -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
          -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
}
function multiply(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] +
                   a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function modelMatrix(px, py, pz, rotY = 0, scale = 1, rotX = 0, rotZ = 0) {
  const cy = Math.cos(rotY), sy = Math.sin(rotY);
  const cx = Math.cos(rotX), sx = Math.sin(rotX);
  const cz = Math.cos(rotZ), sz = Math.sin(rotZ);
  // R = Ry * Rx * Rz
  const r00 = cy * cz + sy * sx * sz, r01 = -cy * sz + sy * sx * cz, r02 = sy * cx;
  const r10 = cx * sz, r11 = cx * cz, r12 = -sx;
  const r20 = -sy * cz + cy * sx * sz, r21 = sy * sz + cy * sx * cz, r22 = cy * cx;
  return [r00 * scale, r10 * scale, r20 * scale, 0,
          r01 * scale, r11 * scale, r21 * scale, 0,
          r02 * scale, r12 * scale, r22 * scale, 0, px, py, pz, 1];
}
function basisMatrix(right, up, fwd, pos, scale) {
  return [right[0] * scale, right[1] * scale, right[2] * scale, 0,
          up[0] * scale, up[1] * scale, up[2] * scale, 0,
          fwd[0] * scale, fwd[1] * scale, fwd[2] * scale, 0,
          pos[0], pos[1], pos[2], 1];
}
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// --- geometry builder: interleaved pos/normal/colour/emissive/alpha -------
class Builder {
  constructor() { this.v = []; }
  vert(p, n, c, e = 0, a = 1) { this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], e, a); }
  tri(a, b, c, colour, e = 0, alpha = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const col = Array.isArray(colour[0]) ? colour : [colour, colour, colour];
    this.vert(a, [nx, ny, nz], col[0], e, alpha);
    this.vert(b, [nx, ny, nz], col[1], e, alpha);
    this.vert(c, [nx, ny, nz], col[2], e, alpha);
  }
  quad(a, b, c, d, colour, e = 0, alpha = 1) {
    if (Array.isArray(colour[0])) {
      this.tri(a, b, c, [colour[0], colour[1], colour[2]], e, alpha);
      this.tri(a, c, d, [colour[0], colour[2], colour[3]], e, alpha);
    } else { this.tri(a, b, c, colour, e, alpha); this.tri(a, c, d, colour, e, alpha); }
  }
  box(cx, cy, cz, w, h, d, rotY, wall, roof) {
    const s = Math.sin(rotY), c = Math.cos(rotY);
    const P = (x, y, z) => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
    const hw = w / 2, hd = d / 2;
    this.quad(P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, h, -hd), P(-hw, h, -hd), wall);
    this.quad(P(hw, 0, hd), P(-hw, 0, hd), P(-hw, h, hd), P(hw, h, hd), wall);
    this.quad(P(-hw, 0, hd), P(-hw, 0, -hd), P(-hw, h, -hd), P(-hw, h, hd), wall);
    this.quad(P(hw, 0, -hd), P(hw, 0, hd), P(hw, h, hd), P(hw, h, -hd), wall);
    if (roof) { // pitched roof, ridge along local z
      const rh = h + Math.min(w, d) * 0.34;
      this.quad(P(-hw - 1, h, -hd - 1), P(0, rh, -hd - 1), P(0, rh, hd + 1), P(-hw - 1, h, hd + 1), roof);
      this.quad(P(0, rh, -hd - 1), P(hw + 1, h, -hd - 1), P(hw + 1, h, hd + 1), P(0, rh, hd + 1), roof);
      this.tri(P(-hw, h, -hd), P(hw, h, -hd), P(0, rh, -hd), wall);
      this.tri(P(hw, h, hd), P(-hw, h, hd), P(0, rh, hd), wall);
    } else {
      this.quad(P(-hw, h, -hd), P(hw, h, -hd), P(hw, h, hd), P(-hw, h, hd), wall);
    }
  }
  cone(cx, cy, cz, r, h, seg, colour, colourTop, e = 0, alpha = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r];
      this.tri(p0, p1, [cx, cy + h, cz], colourTop ? [colour, colour, colourTop] : colour, e, alpha);
    }
  }
  cylinder(cx, cy, cz, r0, r1, h, seg, colour, colourTop, e = 0, alpha = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const b0 = [cx + Math.cos(a0) * r0, cy, cz + Math.sin(a0) * r0];
      const b1 = [cx + Math.cos(a1) * r0, cy, cz + Math.sin(a1) * r0];
      const t0 = [cx + Math.cos(a0) * r1, cy + h, cz + Math.sin(a0) * r1];
      const t1 = [cx + Math.cos(a1) * r1, cy + h, cz + Math.sin(a1) * r1];
      this.quad(b0, b1, t1, t0, colourTop ? [colour, colour, colourTop, colourTop] : colour, e, alpha);
    }
  }
  sphere(cx, cy, cz, rx, ry, rz, seg, rings, colourFn, alpha = 1) {
    for (let j = 0; j < rings; j++) {
      const p0 = (j / rings) * Math.PI, p1 = ((j + 1) / rings) * Math.PI;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const P = (p, a) => [cx + Math.sin(p) * Math.cos(a) * rx, cy + Math.cos(p) * ry,
                             cz + Math.sin(p) * Math.sin(a) * rz];
        const N = (pt) => {
          const nx = (pt[0] - cx) / (rx * rx), ny = (pt[1] - cy) / (ry * ry),
                nz = (pt[2] - cz) / (rz * rz);
          const l = Math.hypot(nx, ny, nz) || 1;
          return [nx / l, ny / l, nz / l];
        };
        const A = P(p0, a0), B = P(p0, a1), C = P(p1, a1), D = P(p1, a0);
        for (const pt of [A, B, C, A, C, D]) this.vert(pt, N(pt), colourFn(pt), 0, alpha);
      }
    }
  }
  blob(cx, cy, cz, rx, ry, rz, seg, rings, seed, colourFn) {
    const P = (phi, a) => {
      const j = 0.82 + hash2(Math.round(Math.sin(phi) * Math.cos(a) * 37 + seed * 91),
                             Math.round(Math.cos(phi) * 53 + Math.sin(a) * 29 - seed * 57)) * 0.36;
      return [cx + Math.sin(phi) * Math.cos(a) * rx * j,
              cy + Math.cos(phi) * ry * (0.9 + j * 0.16),
              cz + Math.sin(phi) * Math.sin(a) * rz * j];
    };
    for (let j = 0; j < rings; j++) {
      const p0 = (j / rings) * Math.PI, p1 = ((j + 1) / rings) * Math.PI;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const A = P(p0, a0), B = P(p0, a1), C = P(p1, a1), D = P(p1, a0);
        this.tri(A, B, C, [colourFn(A), colourFn(B), colourFn(C)]);
        this.tri(A, C, D, [colourFn(A), colourFn(C), colourFn(D)]);
      }
    }
  }
  disc(cx, cy, cz, r, seg, colour, alpha, facing = 'z') {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const P = (a) => facing === 'z'
        ? [cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz]
        : [cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r];
      this.tri([cx, cy, cz], P(a0), P(a1), colour, 0, alpha);
    }
  }
}

// --- shaders ---------------------------------------------------------------
const LIT_VERT = `
attribute vec3 aPos; attribute vec3 aNormal; attribute vec3 aColour;
attribute float aEmissive; attribute float aAlpha;
uniform mat4 uMVP; uniform mat4 uModel;
varying vec3 vColour; varying vec3 vNormal; varying vec3 vWorld; varying vec3 vLocal;
varying float vEmissive; varying float vAlpha;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorld = wp.xyz; vLocal = aPos;
  vNormal = normalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNormal);
  vColour = aColour; vEmissive = aEmissive; vAlpha = aAlpha;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;
const LIT_FRAG = `
precision highp float;
varying vec3 vColour; varying vec3 vNormal; varying vec3 vWorld; varying vec3 vLocal;
varying float vEmissive; varying float vAlpha;
uniform vec3 uSunDir; uniform vec3 uCamPos; uniform vec3 uFogColour;
uniform float uFogDensity; uniform float uTime; uniform float uDetail;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorld);
  float ndl = dot(N, uSunDir);
  float wrap = clamp((ndl + 0.38) / 1.38, 0.0, 1.0);
  vec3 sun = vec3(1.52, 0.98, 0.55) * pow(wrap, 1.55);
  vec3 hemi = mix(vec3(0.09, 0.15, 0.22), vec3(0.26, 0.40, 0.62), N.y * 0.5 + 0.5);
  float ao = mix(0.62, 1.0, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 base = vColour;
  if (uDetail > 0.5 && uDetail < 1.5) {
    // Multi-scale ground variation so no slope reads as flat colour.
    float n = noise(vWorld.xz * 0.02) * 0.45 + noise(vWorld.xz * 0.09) * 0.35
            + noise(vWorld.xz * 0.42) * 0.2;
    base *= 0.60 + n * 0.64;
    float greenish = clamp((base.g - base.r) * 6.0, 0.0, 1.0);
    // Patchwork fields on the low, flattish ground, hedgerow-dark borders.
    vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * vWorld.xz;
    vec2 cell = floor(q / 165.0);
    float fh = hash(cell + 7.0);
    vec3 fieldCol = fh > 0.72 ? vec3(0.62, 0.58, 0.22)
                  : fh > 0.45 ? vec3(0.30, 0.52, 0.20) : vec3(0.20, 0.44, 0.22);
    float lowland = greenish * smoothstep(105.0, 55.0, vWorld.y) * smoothstep(0.78, 0.92, N.y);
    base = mix(base, fieldCol, lowland * smoothstep(0.38, 0.55, fh) * 0.5);
    vec2 fr = fract(q / 165.0);
    float border = smoothstep(0.0, 0.035, min(min(fr.x, 1.0 - fr.x), min(fr.y, 1.0 - fr.y)));
    base *= mix(0.72, 1.0, border * lowland + (1.0 - lowland));
    // Canopy speckle: thousands of lit/shaded crowns in the fragment shader.
    float crown = noise(vWorld.xz * 0.5) * 0.34 + noise(vWorld.xz * 1.5) * 0.36
                + noise(vWorld.xz * 4.2) * 0.30;
    vec3 canopyCol = mix(vec3(0.015, 0.10, 0.035), vec3(0.36, 0.58, 0.18), crown);
    canopyCol = mix(canopyCol, vec3(0.62, 0.54, 0.16), smoothstep(0.82, 0.97, crown) * 0.55);
    float foresty = greenish * smoothstep(0.16, 0.40, noise(vWorld.xz * 0.012 + 53.0));
    base = mix(base, canopyCol, foresty * 0.88);
    base *= 0.72 + 0.5 * noise(vWorld.xz * 0.35 + 7.0); // dappled shade
    float sandy = clamp((base.r - base.b) * 4.0, 0.0, 1.0) * smoothstep(14.0, 4.0, vWorld.y);
    base = mix(base, vec3(0.93, 0.78, 0.52), sandy * 0.55);
    // Valley ambient occlusion + slope self-shadow feel.
    float valley = noise(vWorld.xz * 0.006 + 91.0);
    base *= 0.78 + valley * 0.34;
    base *= mix(0.66, 1.0, smoothstep(0.35, 0.95, N.y));
    base = mix(base, base * vec3(1.12, 0.96, 0.78), clamp(ndl, 0.0, 1.0) * 0.35);
    float foamEdge = smoothstep(2.6, 0.4, vWorld.y) * smoothstep(0.45, 0.8, noise(vWorld.xz * 0.35 + uTime * 0.15));
    base = mix(base, vec3(0.96, 0.98, 0.94), foamEdge * 0.55);
    // Rock strata bands on steep faces.
    float strata = 0.9 + 0.18 * sin(vWorld.y * 0.55 + noise(vWorld.xz * 0.05) * 4.0);
    base *= mix(1.0, strata, smoothstep(0.75, 0.45, N.y));
  }
  if (uDetail > 1.5 && uDetail < 2.5) {
    // Aircraft paint: panel lines, rivet rows and honest grime.
    base *= 1.13;
    float gz = abs(fract(vLocal.z * 0.42) - 0.5);
    float gx = abs(fract(vLocal.x * 0.5) - 0.5);
    float gy = abs(fract(vLocal.y * 1.15 + 0.25) - 0.5);
    float panel = max(max(smoothstep(0.44, 0.5, gz), smoothstep(0.45, 0.5, gx) * step(0.4, abs(vLocal.x))),
                      smoothstep(0.46, 0.5, gy) * step(abs(vLocal.x), 2.4) * 0.7);
    base *= 1.0 - panel * 0.18;
    float rivet = smoothstep(0.88, 1.0, noise(vec2(vLocal.z * 11.0, vLocal.x * 11.0 + vLocal.y * 9.0)));
    base *= 1.0 - rivet * 0.14;
    base *= 0.90 + 0.17 * noise(vLocal.xy * 2.6 + vLocal.z * 1.7);
    float streak = noise(vec2(vLocal.x * 6.0 + vLocal.y * 5.0, vLocal.z * 0.55));
    base *= 0.94 + streak * 0.1;
    float worn = smoothstep(0.78, 0.95, noise(vLocal.xz * 3.1 + vLocal.y));
    base = mix(base, base * vec3(1.06, 0.98, 0.9) + vec3(0.05), worn * 0.5);
    float exhaust = smoothstep(2.5, 5.5, vLocal.z) * smoothstep(0.4, -0.9, vLocal.y)
                  * smoothstep(2.2, 0.8, abs(vLocal.x));
    base = mix(base, vec3(0.16, 0.13, 0.11), exhaust * 0.35);
  }
  if (uDetail > 4.5 && uDetail < 5.5) {
    // Leaf-cluster texture: high-frequency crown noise, dark undersides,
    // golden sun-kissed tops, per-tree hue drift.
    float leaf = noise(vWorld.xz * 2.6 + vWorld.y * 1.8) * 0.45
               + noise(vWorld.xz * 6.5 - vWorld.y * 3.0) * 0.35
               + noise(vWorld.xz * 15.0 + vWorld.y * 7.0) * 0.2;
    base *= 0.55 + leaf * 0.85;
    float hueDrift = noise(floor(vWorld.xz / 14.0) * 3.7);
    base = mix(base, base * vec3(1.25, 1.08, 0.55), smoothstep(0.72, 0.95, hueDrift) * 0.45);
    base = mix(base, base * vec3(0.7, 1.05, 0.95), smoothstep(0.28, 0.05, hueDrift) * 0.4);
    base *= mix(0.5, 1.12, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
    base = mix(base, vec3(0.85, 0.62, 0.2), clamp(ndl, 0.0, 1.0) * smoothstep(0.6, 0.95, leaf) * 0.28);
  }
  if (uDetail > 5.5) {
    // Built surfaces: plaster/roof grain, weathering streaks, warm windows stay emissive.
    float grain = noise(vWorld.xz * 3.2 + vWorld.y * 2.4) * 0.6
                + noise(vWorld.xz * 11.0 - vWorld.y * 5.0) * 0.4;
    base *= 0.78 + grain * 0.4;
    float streak2 = noise(vec2((vWorld.x + vWorld.z) * 1.4, vWorld.y * 0.12));
    base *= 0.92 + streak2 * 0.14;
    base *= mix(0.72, 1.0, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  }
  if (uDetail > 3.5 && uDetail < 4.5) {
    // River water: moving sparkle over the turquoise ribbon.
    float sp = noise(vWorld.xz * 0.55 + vec2(uTime * 0.7, uTime * 0.45));
    base *= 0.9 + sp * 0.45;
  }
  vec3 col = base * (hemi + sun + vec3(0.13, 0.11, 0.16));
  if (uDetail > 1.5 && uDetail < 2.5) {
    col += base * vec3(0.30, 0.19, 0.10) * clamp(dot(N, V), 0.0, 1.0); // warm camera fill
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += vec3(1.0, 0.62, 0.34) * rim * 0.34; // sunset rim on paint edges
  }
  vec3 H = normalize(uSunDir + V);
  float specPow = uDetail > 2.5 && uDetail < 3.5 ? 90.0 : (uDetail > 1.5 && uDetail < 2.5 ? 72.0 : 46.0);
  float specAmt = uDetail > 2.5 && uDetail < 3.5 ? 0.85 : (uDetail > 1.5 && uDetail < 2.5 ? 0.62 : 0.24);
  col += vec3(1.0, 0.8, 0.55) * pow(max(dot(N, H), 0.0), specPow) * specAmt;
  if (uDetail > 2.5 && uDetail < 3.5) {
    // Canopy glass reflects the sunset sky by view angle.
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    col = mix(col, vec3(0.98, 0.62, 0.4), fres * 0.45);
    col = mix(col, vec3(0.45, 0.62, 0.85), clamp(N.y, 0.0, 1.0) * 0.3);
  }
  col += base * vEmissive * 0.9;
  float dist = length(uCamPos - vWorld);
  float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColour, clamp(fog, 0.0, 0.92));
  col *= ao;
  col = col / (1.0 + col * 0.24) * 1.24; // soft shoulder: no blown highlights
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(luma), col, 1.12);
  col = mix(col * vec3(0.92, 1.02, 1.10), col * vec3(1.08, 1.0, 0.90), smoothstep(0.12, 0.75, luma));
  col = clamp((col - 0.5) * 1.07 + 0.5, 0.0, 1.4);
  col = pow(col, vec3(0.97));
  gl_FragColor = vec4(col, vAlpha);
}`;
const SKY_VERT = `
attribute vec2 aPos; varying vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.9999, 1.0); }`;
const SKY_FRAG = `
precision highp float;
varying vec2 vNdc;
uniform vec3 uFwd; uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uSunDir;
uniform float uTanH; uniform float uTanV; uniform float uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.55;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.13 + vec2(17.3, 9.1); a *= 0.52; }
  return v;
}
void main() {
  vec3 ray = normalize(uFwd + uRight * vNdc.x * uTanH + uUp * vNdc.y * uTanV);
  float h = clamp(ray.y, -0.12, 1.0);
  float sunAz = pow(max(dot(normalize(vec3(ray.x, 0.0, ray.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 2.0);
  vec3 col = mix(vec3(0.76, 0.60, 0.58), vec3(1.08, 0.66, 0.32), sunAz);
  col = mix(col, mix(vec3(0.52, 0.52, 0.72), vec3(0.97, 0.56, 0.42), sunAz), smoothstep(0.0, 0.12, h));
  col = mix(col, mix(vec3(0.34, 0.48, 0.80), vec3(0.72, 0.52, 0.66), sunAz * 0.8), smoothstep(0.08, 0.26, h));
  col = mix(col, vec3(0.16, 0.36, 0.74), smoothstep(0.14, 0.34, h));
  col = mix(col, vec3(0.07, 0.22, 0.58), smoothstep(0.3, 0.7, h));
  float sunDot = max(dot(ray, uSunDir), 0.0);
  col += vec3(1.0, 0.58, 0.26) * pow(sunDot, 8.0) * 0.26;
  col += vec3(1.0, 0.72, 0.40) * pow(sunDot, 90.0) * 0.38;
  col += vec3(1.0, 0.94, 0.8) * smoothstep(0.99993, 0.99999, sunDot) * 1.1;
  col += vec3(1.0, 0.80, 0.50) * pow(sunDot, 1400.0) * 0.4;
  if (ray.y > 0.012) {
    vec2 cuv = ray.xz / (ray.y + 0.22);
    float cl = fbm(cuv * 1.15 + vec2(uTime * 0.008, 0.0));
    float detail = fbm(cuv * 6.0 + vec2(4.7, uTime * 0.01));
    float cover = smoothstep(0.42, 0.64, cl + (detail - 0.5) * 0.26) * smoothstep(0.008, 0.07, ray.y) * mix(1.0, 0.5, smoothstep(0.22, 0.55, ray.y));
    float shade = fbm(cuv * 2.6 - vec2(uTime * 0.006, 3.7));
    vec3 cloudCol = mix(vec3(0.52, 0.44, 0.62), vec3(1.18, 0.82, 0.62), shade);
    cloudCol *= 0.82 + detail * 0.42;
    cloudCol = mix(cloudCol, vec3(1.07, 0.79, 0.58), smoothstep(0.55, 0.9, shade));
    cloudCol += vec3(0.60, 0.32, 0.10) * pow(sunDot, 3.0);
    cloudCol = mix(cloudCol, vec3(0.38, 0.46, 0.70), smoothstep(0.18, 0.5, ray.y) * 0.65);
    col = mix(col, cloudCol, cover * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
}`;
const SEA_VERT = `
attribute vec3 aPos; uniform mat4 uMVP; varying vec3 vWorld;
void main() { vWorld = aPos; gl_Position = uMVP * vec4(aPos, 1.0); }`;
const SEA_FRAG = `
precision highp float;
varying vec3 vWorld;
uniform vec3 uSunDir; uniform vec3 uCamPos; uniform vec3 uFogColour;
uniform float uFogDensity; uniform float uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 p = vWorld.xz;
  float w1 = noise(p * 0.045 + vec2(uTime * 0.35, uTime * 0.22));
  float w2 = noise(p * 0.16 - vec2(uTime * 0.5, uTime * 0.3));
  float w3 = noise(p * 0.55 + vec2(-uTime * 0.8, uTime * 0.6));
  vec3 N = normalize(vec3((w1 - 0.5) * 0.34 + (w3 - 0.5) * 0.18, 1.0,
                          (w2 - 0.5) * 0.34 + (w3 - 0.5) * 0.14));
  vec3 V = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.4);
  vec3 deep = vec3(0.01, 0.32, 0.58);
  vec3 shallow = vec3(0.03, 0.68, 0.66);
  float shore = smoothstep(2350.0, 1450.0, length(vec2(p.x, p.y * 0.92)));
  vec3 col = mix(deep, shallow, shore * 0.75 + w2 * 0.18);
  col = mix(col, vec3(0.97, 0.60, 0.39), fres * 0.10);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(N, H), 0.0), 240.0);
  col += vec3(1.0, 0.72, 0.42) * spec * 2.8;
  col += vec3(1.0, 0.66, 0.36) * pow(max(dot(normalize(vec3(N.x*0.4,1.0,N.z*0.4)), H), 0.0), 90.0) * 0.5;
  col += vec3(1.0, 0.80, 0.55) * pow(max(dot(N, H), 0.0), 36.0) * 0.35;
  float foam = smoothstep(0.86, 0.98, noise(p * 0.09 + uTime * 0.12)) * shore;
  col = mix(col, vec3(0.95, 0.98, 0.95), foam * 0.35);
  float dist = length(uCamPos - vWorld);
  float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColour, clamp(fog, 0.0, 0.94));
  gl_FragColor = vec4(col, 1.0);
}`;
const POINT_VERT = `
attribute vec3 aPos; attribute vec3 aColour; attribute float aAlpha; attribute float aSize;
uniform mat4 uMVP; uniform float uProj; uniform float uDrift;
varying vec3 vColour; varying float vAlpha;
void main() {
  vec3 p = aPos; p.x += uDrift;
  vec4 mv = uMVP * vec4(p, 1.0);
  gl_Position = mv;
  gl_PointSize = clamp(aSize * uProj / max(1.0, -mv.z), 1.0, 1100.0);
  vColour = aColour; vAlpha = aAlpha;
}`;
const POINT_FRAG = `
precision highp float;
varying vec3 vColour; varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = (smoothstep(1.0, 0.12, r) * 0.72 + smoothstep(0.42, 0.0, r) * 0.5) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColour, a);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src); gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn(gl.getShaderInfoLog(sh)); return null;
  }
  return sh;
}
function program(gl, vs, fs, attribs) {
  const p = gl.createProgram();
  const v = compile(gl, gl.VERTEX_SHADER, vs), f = compile(gl, gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return null;
  gl.attachShader(p, v); gl.attachShader(p, f);
  for (const [name, loc] of attribs) gl.bindAttribLocation(p, loc, name);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
  const uniforms = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(p, i);
    uniforms[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { p, uniforms };
}

// --- scene construction ----------------------------------------------------
function terrainColour(x, z, h, slope) {
  const v = hash2(Math.round(x / 190), Math.round(z / 190));
  const v2 = hash2(Math.round(x / 61) + 40, Math.round(z / 61) - 17);
  if (riverDistance(x, z) < 64 && h < 92) return hexRgb(v2 > 0.5 ? '#14b8c9' : '#0d9db8');
  if (riverDistance(x, z) < 86 && h < 92) return hexRgb('#e8d29c');
  let base = mixC(hexRgb('#e9d09a'), hexRgb(v > 0.66 ? '#5da34a' : v > 0.36 ? '#438a42' : '#327a3a'),
                  sstep(3.5, 15, h));
  base = mixC(base, hexRgb(v > 0.5 ? '#2f7a3c' : '#256b36'), sstep(40, 110, h) * 0.88);
  base = mixC(base, hexRgb('#174d2a'), sstep(110, 200, h) * 0.62);
  base = mixC(base, hexRgb('#7d6350'), sstep(0.38, 0.78, slope) * 0.88);
  base = mixC(base, hexRgb('#6b4e3c'), sstep(150, 240, h) * sstep(0.26, 0.6, slope));
  base = mixC(base, hexRgb('#a07c5c'), sstep(215, 290, h) * 0.6);
  if (v2 > 0.86 && h > 13 && h < 92 && slope < 0.4) base = mixC(base, hexRgb('#a8c256'), 0.5);
  if (h < 3) base = mixC(hexRgb('#e2cb96'), hexRgb('#35a894'), sstep(3, -9, h) * 0.85);
  return base;
}

function buildTerrain() {
  const b = new Builder();
  const N = 224, SIZE = 4700, cell = SIZE / N, x0 = -SIZE / 2;
  const heights = new Float32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    heights[j * (N + 1) + i] = terrainHeight(x0 + i * cell, x0 + j * cell);
  }
  const H = (i, j) => heights[clamp(j, 0, N) * (N + 1) + clamp(i, 0, N)];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = x0 + i * cell, z = x0 + j * cell;
    const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
    const pts = corners.map(([ci, cj]) => [x0 + ci * cell, H(ci, cj), x0 + cj * cell]);
    if (Math.max(...pts.map(p => p[1])) < -16) continue;
    const cols = corners.map(([ci, cj]) => {
      const h = H(ci, cj);
      const slope = Math.hypot(H(ci + 1, cj) - H(ci - 1, cj), H(ci, cj + 1) - H(ci, cj - 1)) / (2 * cell);
      return terrainColour(x0 + ci * cell, x0 + cj * cell, h, slope);
    });
    // Smooth normals from the height gradient, not the facet normal.
    const norms = corners.map(([ci, cj]) => {
      const nx = (H(ci - 1, cj) - H(ci + 1, cj)) / (2 * cell);
      const nz = (H(ci, cj - 1) - H(ci, cj + 1)) / (2 * cell);
      const l = Math.hypot(nx, 1, nz);
      return [nx / l, 1 / l, nz / l];
    });
    const order = [0, 1, 2, 0, 2, 3];
    for (const k of order) b.vert(pts[k], norms[k], cols[k]);
  }
  return b;
}

// A bright turquoise ribbon guarantees the winding river reads from altitude,
// with a sandy bank strip underneath it.
function buildRiver() {
  const banks = new Builder(), water = new Builder();
  let prev = null;
  for (let z = -1440; z <= 1440; z += 40) {
    const cx = riverCenterX(z);
    const dx = riverCenterX(z + 20) - riverCenterX(z - 20);
    const inv = 1 / Math.hypot(dx, 40);
    const px = 40 * inv, pz = -dx * inv; // perpendicular in plan view
    const h = Math.max(terrainHeight(cx, z), 0);
    const pt = {
      bl: [cx - px * 56, Math.max(terrainHeight(cx - px * 56, z - pz * 56), 0.4) + 0.9, z - pz * 56],
      br: [cx + px * 56, Math.max(terrainHeight(cx + px * 56, z + pz * 56), 0.4) + 0.9, z + pz * 56],
      wl: [cx - px * 41, h + 1.7, z - pz * 41],
      wr: [cx + px * 41, h + 1.7, z + pz * 41],
    };
    if (prev) {
      const sand = hexRgb('#e8d29c');
      banks.quad(prev.bl, prev.br, pt.br, pt.bl, sand);
      const t = (z + 1440) / 2880;
      const col = mixC(hexRgb('#0d9db8'), hexRgb('#1ec8d4'), t);
      water.quad(prev.wl, prev.wr, pt.wr, pt.wl, col, 0.22);
    }
    prev = pt;
  }
  return { banks, water };
}

// Layered hazy mountain rings + offshore islets for horizon depth.
function buildBackdrop() {
  const b = new Builder();
  const ridge = (radius, baseH, peakH, colBase, colPeak, seedOff) => {
    const SEG = 220;
    const peak = (i) => {
      const a = (i / SEG) * Math.PI * 2;
      const n = 0.5 + 0.5 * Math.sin(a * 5 + seedOff) * Math.sin(a * 9 + seedOff * 2)
              + 0.3 * Math.sin(a * 17 + seedOff * 3) + 0.22 * Math.sin(a * 41 + seedOff * 5)
              + 0.12 * Math.sin(a * 83 + seedOff * 7);
      return baseH + Math.max(0, n) * peakH;
    };
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
      const p0 = [Math.sin(a0) * radius, -25, Math.cos(a0) * radius];
      const p1 = [Math.sin(a1) * radius, -25, Math.cos(a1) * radius];
      const t0 = [Math.sin(a0) * radius * 1.07, peak(i), Math.cos(a0) * radius * 1.07];
      const t1 = [Math.sin(a1) * radius * 1.07, peak(i + 1), Math.cos(a1) * radius * 1.07];
      b.quad(p1, p0, t0, t1, [colBase, colBase, colPeak, colPeak], 0.06);
    }
  };
  ridge(4550, 30, 150, hexRgb('#2e4a52'), hexRgb('#6d8296'), 1.7);
  ridge(3350, 10, 84, hexRgb('#274d3d'), hexRgb('#527a5e'), 4.2);
  // Offshore islets with sand skirts and green caps.
  for (const [x, z, r, h] of [[-2650, 1050, 250, 55], [-2850, -600, 320, 75],
                              [2600, 1600, 290, 62], [2850, -1000, 260, 50], [350, 2950, 360, 70]]) {
    b.cone(x, -6, z, r, h * 0.45, 20, hexRgb('#d9c48e'), hexRgb('#b5cf62'));
    b.blob(x, h * 0.42, z, r * 0.66, h * 0.55, r * 0.66, 12, 6, x * 0.01,
      (pt) => mixC(hexRgb('#2a6b3c'), hexRgb('#5da34a'), clamp(pt[1] / (h * 1.4), 0, 1)));
  }
  return b;
}

function buildForest(scenery) {
  const b = new Builder();
  const trunk = hexRgb('#5d4530');
  for (const t of scenery.trees) {
    const s = t.s * 0.98;
    if (t.kind === 'pine') {
      b.cylinder(t.x, t.h - 1, t.z, 1.1 * s, 0.8 * s, 9 * s, 5, trunk);
      const dark = hexRgb(t.tone > 0.5 ? '#0f3a22' : '#14452a');
      const lit = hexRgb('#2f7d40');
      // Layered narrowing crowns, not a bare cone.
      for (const [dy, r] of [[7.5, 5.6], [11.5, 4.3], [15, 2.9]]) {
        const cy = t.h + dy * s;
        b.blob(t.x, cy, t.z, r * s, r * 0.8 * s, r * s, 7, 4, t.tone * 17 + dy,
          (p) => mixC(dark, lit, clamp((p[1] - cy) / (9 * s) * 0.55 + 0.52, 0, 1)));
      }
    } else if (t.kind === 'palm') {
      const lean = (t.lean || 0) * 14 * s;
      b.cylinder(t.x, t.h - 1, t.z, 0.9 * s, 0.6 * s, 17 * s, 5, hexRgb('#8a6a48'));
      const top = [t.x + lean, t.h + 17 * s, t.z];
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + t.tone * 3;
        const ex = top[0] + Math.cos(a) * 11 * s, ez = top[2] + Math.sin(a) * 11 * s;
        const mid = [top[0] + Math.cos(a) * 6 * s, top[1] + 2.6 * s, top[2] + Math.sin(a) * 6 * s];
        const col = hexRgb(i % 2 ? '#3f9a4a' : '#2e7f3e');
        b.tri(top, mid, [ex, top[1] - 3.4 * s, ez], col);
        b.tri(top, [ex, top[1] - 3.4 * s, ez], mid, col);
      }
    } else {
      b.cylinder(t.x, t.h - 1, t.z, 1.3 * s, 1.0 * s, 5.5 * s, 5, trunk);
      const dark = hexRgb(t.tone > 0.5 ? '#154a26' : '#1c5a2e');
      const lit = hexRgb(t.tone > 0.85 ? '#8fa843' : t.tone > 0.5 ? '#438f3e' : '#579e45');
      const cy = t.h + 6.9 * s;
      const crownCol = (p) => {
        let c = mixC(dark, lit, clamp((p[1] - cy) / (10 * s) * 0.6 + 0.52, 0, 1));
        return mixC(c, hexRgb('#c9a83e'), clamp((p[0] - t.x) / (16 * s) + (p[1] - cy) / (22 * s), 0, 0.5) * 0.4);
      };
      b.blob(t.x, cy + 1.2 * s, t.z, 6.6 * s, 6.4 * s, 6.6 * s, 9, 6, t.tone * 31, crownCol);
      b.blob(t.x + 4.1 * s, cy - 2.0 * s, t.z + 2.4 * s, 4.6 * s, 3.9 * s, 4.6 * s, 8, 5, t.tone * 47, crownCol);
      b.blob(t.x - 3.9 * s, cy - 2.6 * s, t.z - 2.8 * s, 4.1 * s, 3.4 * s, 4.1 * s, 8, 5, t.tone * 59, crownCol);
      b.blob(t.x + 1.2 * s, cy + 3.4 * s, t.z - 1.6 * s, 3.8 * s, 3.1 * s, 3.8 * s, 8, 5, t.tone * 83, crownCol);
    }
  }
  // Extra canopy cones so the forest floor never shows through.
  for (const c of scenery.canopy) {
    const dark = hexRgb(c.tone > 0.55 ? '#123f22' : c.tone > 0.25 ? '#174d2a' : '#1f6034');
    const lit = hexRgb(c.tone > 0.82 ? '#a8b84a' : c.tone > 0.55 ? '#74a844' : '#4f9a42');
    const cy = c.h + 5.2 * c.s;
    b.blob(c.x, cy - 0.6 * c.s, c.z, 8.6 * c.s, 6.8 * c.s, 8.6 * c.s, 9, 6, c.tone * 71,
      (p) => mixC(dark, lit, clamp((p[1] - cy) / (8 * c.s) * 0.6 + 0.52, 0, 1)));
  }
  for (const rock of scenery.rocks) {
    const col = hexRgb('#7d6650'), lit = hexRgb('#b08d6c');
    const w = 11 * rock.s, hgt = w * (0.5 + rock.tone * 0.5);
    const cy = Math.max(rock.h, -2) + hgt * 0.35;
    b.blob(rock.x, cy, rock.z, w, hgt, w * 0.82, 8, 5, rock.tone * 97,
      (pt) => mixC(col, lit, clamp((pt[1] - cy) / (hgt * 1.6) + 0.5, 0, 1)));
  }
  return b;
}

function buildProps(scenery) {
  const b = new Builder();
  const wall = hexRgb('#e2cdaa');
  const wallAlt = hexRgb('#d9b48f');
  for (const h of scenery.houses) {
    const w = h.w * 0.38, tall = h.tall * 0.36, d = h.w * 0.34;
    b.box(h.x, h.h - 1, h.z, w, tall, d, h.rot, h.w > 22 ? wallAlt : wall, hexRgb(h.roof));
    // Two warm lit windows on the front face.
    const sn = Math.sin(h.rot), cs = Math.cos(h.rot);
    const Q = (x, y, z) => [h.x + x * cs + z * sn, h.h + y, h.z - x * sn + z * cs];
    for (const wx of [-w * 0.22, w * 0.22]) {
      b.quad(Q(wx - 1.3, tall * 0.42, d / 2 + 0.15), Q(wx + 1.3, tall * 0.42, d / 2 + 0.15),
             Q(wx + 1.3, tall * 0.42 + 3.2, d / 2 + 0.15), Q(wx - 1.3, tall * 0.42 + 3.2, d / 2 + 0.15),
             hexRgb('#ffd9a0'), 0.85);
    }
  }
  // Dirt roads tying runway, villages and harbour together.
  const road = (pts) => {
    let prev = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const steps = Math.max(2, Math.round(Math.hypot(bx - ax, bz - az) / 55));
      for (let k = (i === 0 ? 0 : 1); k <= steps; k++) {
        const x = ax + (bx - ax) * k / steps, z = az + (bz - az) * k / steps;
        const dx = bx - ax, dz = bz - az, inv = 1 / Math.hypot(dx, dz);
        const px = dz * inv, pz = -dx * inv;
        const y = Math.max(terrainHeight(x, z), 1) + 1.1;
        const cur = { l: [x - px * 9, y, z - pz * 9], r: [x + px * 9, y, z + pz * 9] };
        if (prev) b.quad(prev.l, prev.r, cur.r, cur.l, hexRgb('#c2a87e'), 0.3);
        prev = cur;
      }
    }
  };
  road([[-620, 980], [-860, 830], [-1080, 660], [-1230, 570]]);
  road([[-620, 980], [-200, 1010], [260, 1010], [620, 1090], [780, 1150]]);
  road([[260, 1010], [210, 700], [150, 420]]);
  road([[-1230, 570], [-1020, 430], [-840, 330], [-640, 300], [-420, 340], [-140, 470], [160, 700], [430, 940], [640, 1080], [780, 1150]]);
  // Village church with spire on the west bay, harbour cranes in the east.
  const chH = terrainHeight(-1080, 660);
  b.box(-1080, chH - 1, 660, 20, 15, 30, 0.5, hexRgb('#f0e6d2'), hexRgb('#3a7d8c'));
  b.box(-1066, chH - 1, 646, 10, 34, 10, 0.5, hexRgb('#f0e6d2'), null);
  b.cone(-1066, chH + 33, 646, 8, 16, 4, hexRgb('#3a7d8c'), hexRgb('#57a8b8'));
  for (const [cx2, cz2, rot] of [[700, 1080, 0.6], [860, 1220, -0.4]]) {
    const base = Math.max(terrainHeight(cx2, cz2), 2);
    b.box(cx2, base, cz2, 10, 42, 10, rot, hexRgb('#a84e34'), null);
    const ex = cx2 + Math.sin(rot) * 52, ez = cz2 + Math.cos(rot) * 52;
    b.box((cx2 + ex) / 2, base + 40, (cz2 + ez) / 2, 7, 7, 56, rot, hexRgb('#c46a42'), null);
    b.box(ex, base + 18, ez, 1.6, 22, 1.6, rot, hexRgb('#33383f'), null);
  }
  // Piers reaching into the west bay.
  for (const [ang, len] of [[-1.15, 190], [-1.6, 150], [-0.75, 130]]) {
    const sx = -1240, sz = 565;
    const ex = sx + Math.sin(ang) * len, ez = sz + Math.cos(ang) * len;
    b.box((sx + ex) / 2, 1.2, (sz + ez) / 2, 9, 3.2, len, ang, hexRgb('#7a5a40'), null);
  }
  // Runway slab, markings, apron, hangars, tower.
  const rw = WORLD.runway;
  const s = Math.sin(rw.heading), c = Math.cos(rw.heading);
  const P = (across, along, y) => [rw.x + across * c + along * s, y, rw.z - across * s + along * c];
  const flat = (a, bb, cc, d, col) => b.quad(a, d, cc, bb, col); // wound for up normals
  flat(P(-rw.width / 2 - 16, -rw.length / 2 - 34, 26.5), P(rw.width / 2 + 16, -rw.length / 2 - 34, 26.5),
       P(rw.width / 2 + 16, rw.length / 2 + 34, 26.5), P(-rw.width / 2 - 16, rw.length / 2 + 34, 26.5),
       hexRgb('#7d7468'));
  flat(P(-rw.width / 2, -rw.length / 2, 27), P(rw.width / 2, -rw.length / 2, 27),
       P(rw.width / 2, rw.length / 2, 27), P(-rw.width / 2, rw.length / 2, 27), hexRgb('#454e5a'));
  for (const edge of [-1, 1]) {
    flat(P(edge * (rw.width / 2 - 2.2), -rw.length / 2, 27.2),
         P(edge * (rw.width / 2 - 0.4), -rw.length / 2, 27.2),
         P(edge * (rw.width / 2 - 0.4), rw.length / 2, 27.2),
         P(edge * (rw.width / 2 - 2.2), rw.length / 2, 27.2), hexRgb('#fff6e3'));
  }
  for (let i = -6; i <= 6; i++) {
    const along = i * (rw.length / 13);
    flat(P(-2.1, along - 13, 27.25), P(2.1, along - 13, 27.25),
         P(2.1, along + 13, 27.25), P(-2.1, along + 13, 27.25), hexRgb('#fff6e3'));
  }
  for (const end of [-1, 1]) {
    const along = end * (rw.length / 2 - 22);
    for (let k = -2; k <= 2; k++) {
      flat(P(k * 8.6 - 2.8, along - 13, 27.25), P(k * 8.6 + 2.8, along - 13, 27.25),
           P(k * 8.6 + 2.8, along + 13, 27.25), P(k * 8.6 - 2.8, along + 13, 27.25), hexRgb('#ffd9a0'));
    }
    const td = end * (rw.length / 2 - 78);
    for (const k of [-1, 1]) {
      flat(P(k * 9 - 2.4, td - 16, 27.25), P(k * 9 + 2.4, td - 16, 27.25),
           P(k * 9 + 2.4, td + 16, 27.25), P(k * 9 - 2.4, td + 16, 27.25), hexRgb('#fff6e3'));
    }
  }
  flat(P(46, -170, 26.7), P(176, -170, 26.7), P(176, 170, 26.7), P(46, 170, 26.7), hexRgb('#8a8178'));
  for (const along of [-150, -45, 60]) {
    const [hx, , hz] = P(126, along, 0);
    b.box(hx, terrainHeight(hx, hz), hz, 42, 11, 34, rw.heading, hexRgb('#b8a888'), hexRgb('#1a7d8c'));
  }
  // Terminal with a teal roof and a lit glass front facing the apron.
  const [ex2, , ez2] = P(150, 150, 0);
  const eh = terrainHeight(ex2, ez2);
  b.box(ex2, eh, ez2, 58, 17, 40, rw.heading, hexRgb('#e8dcc4'), hexRgb('#1a7d8c'));
  const [gx, , gz] = P(118, 150, 0);
  b.box(gx, eh + 3, gz, 4, 10, 52, rw.heading, hexRgb('#7fc4d4'), null);
  const [tx, , tz] = P(168, 24, 0);
  const th = terrainHeight(tx, tz);
  b.box(tx, th, tz, 18, 58, 18, rw.heading, hexRgb('#f0e6d2'), hexRgb('#c65a3a'));
  b.box(tx, th + 58, tz, 26, 12, 26, rw.heading, hexRgb('#2c5a70'), null);
  // Harbour piers and boats.
  const hb = WORLD.harbour;
  for (const [ang, len] of [[0.7, 205], [1.25, 165], [0.15, 145], [1.8, 120]]) {
    const ex = hb.x + Math.sin(ang) * len, ez = hb.z + Math.cos(ang) * len;
    b.box((hb.x + ex) / 2, 1.5, (hb.z + ez) / 2, 9, 3.4, len, ang, hexRgb('#7a5a40'), null);
  }
  for (const boat of scenery.boats) {
    const bs = Math.sin(boat.rot), bc = Math.cos(boat.rot), w = 18 * boat.s;
    const Q = (x, y, z) => [boat.x + x * bc + z * bs, y, boat.z - x * bs + z * bc];
    b.quad(Q(-w * 0.32, 2.6, -w), Q(w * 0.32, 2.6, -w), Q(w * 0.2, 0.4, w), Q(-w * 0.2, 0.4, w),
           hexRgb('#8a5a3a'));
    b.tri(Q(0, 3, -w * 0.4), Q(0, 3 + w * 1.5, -w * 0.1), Q(0, 3, w * 0.75),
          [hexRgb('#fff6e3'), hexRgb('#ffe9c4'), hexRgb('#f7e3bc')]);
    b.tri(Q(0, 3, w * 0.75), Q(0, 3 + w * 1.5, -w * 0.1), Q(0, 3, -w * 0.4),
          hexRgb('#f2e2c8'));
  }
  // Lighthouse with red bands.
  const lh = WORLD.lighthouse, lhBase = terrainHeight(lh.x, lh.z);
  for (let i = 0; i < 4; i++) {
    b.cylinder(lh.x, lhBase + i * 13, lh.z, 8.5 - i * 0.8, 7.7 - i * 0.8, 13, 12,
               hexRgb(i % 2 ? '#f4f1ea' : '#d94b4b'));
  }
  b.cylinder(lh.x, lhBase + 52, lh.z, 6.4, 6.4, 7, 12, hexRgb('#274b5e'));
  b.cone(lh.x, lhBase + 59, lh.z, 7.6, 7, 12, hexRgb('#33383f'), hexRgb('#4a5058'));
  return b;
}

// Aircraft geometry in local space: +z nose, +x right wing, +y up.
function buildAircraft(craft) {
  const b = new Builder();
  const body = hexRgb(craft.body), wing = hexRgb(craft.wing), accent = hexRgb(craft.accent);
  const cream = hexRgb('#fff6e3');
  // Fuselage as a smooth lathe; vertex colour carries the teal belly band,
  // the cowling ring and a sun-kissed spine.
  // Chunky cute proportions like the concept: deep hull belly, upswept
  // tapered tail cone, blunt round nose. Egg cross-section (narrower at
  // the spine, fuller low) instead of a plain sausage lathe.
  const sections = [
    [-8.6, 0.16, 0.98], [-8.2, 0.52, 0.9], [-7.2, 0.94, 0.74], [-5.8, 1.34, 0.54],
    [-4.0, 1.68, 0.36], [-2.0, 1.95, 0.24], [0.0, 2.13, 0.17], [1.8, 2.17, 0.15],
    [3.4, 2.03, 0.13], [4.8, 1.85, 0.11], [5.9, 1.63, 0.09], [6.7, 1.4, 0.07],
    [7.4, 1.1, 0.05], [7.9, 0.74, 0.03], [8.15, 0.32, 0.01],
  ];
  const SEG = 40;
  const ringPoint = ([z, r, cy], i) => {
    const a = (i / SEG) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const width = 0.92 * (1 - 0.12 * Math.max(ca, 0)) * (1 + 0.04 * Math.max(-ca, 0));
    const height = ca >= 0 ? 1.0 : 1.05; // deep seaplane-ish belly
    return [sa * r * width, cy + ca * r * height, z * 1.05];
  };
  const ringColour = ([z], i) => {
    const a = (i / SEG) * Math.PI * 2, cy = Math.cos(a);
    // Crisp two-tone like the concept: teal hull below, vivid orange above,
    // thin cream cheatline exactly on the break.
    let col = mixC(mixC(accent, hexRgb('#063f4a'), clamp(-cy, 0, 1) * 0.45), body, sstep(-0.42, -0.26, cy));
    col = mixC(col, mixC(body, cream, 0.14), sstep(0.85, 1.0, cy) * 0.3); // spine kiss
    const sideBand = Math.abs(cy + 0.33);
    if (sideBand < 0.045 && z > -7.6 && z < 5.9) col = mixC(col, cream, 0.9);
    for (const pz of [-4.4, -1.8, 0.9, 3.4]) if (Math.abs(z - pz) < 0.1) col = mixC(col, hexRgb('#8a3c12'), 0.35);
    if (z > 5.9) col = mixC(col, accent, sstep(5.9, 6.5, z));            // cowling
    if (z < -7.2) col = mixC(col, accent, sstep(-7.2, -8.4, z) * 0.7);   // tail cone
    return col;
  };
  for (let sIdx = 0; sIdx < sections.length - 1; sIdx++) {
    for (let i = 0; i < SEG; i++) {
      const A = ringPoint(sections[sIdx], i), B = ringPoint(sections[sIdx], i + 1);
      const C = ringPoint(sections[sIdx + 1], i + 1), D = ringPoint(sections[sIdx + 1], i);
      const cols = [ringColour(sections[sIdx], i), ringColour(sections[sIdx], i + 1),
                    ringColour(sections[sIdx + 1], i + 1), ringColour(sections[sIdx + 1], i)];
      const norms = [i, i + 1, i + 1, i].map((k) => {
        const a = (k / SEG) * Math.PI * 2;
        const nx = Math.sin(a) / 0.86, ny = Math.cos(a) / 1.06;
        const nl = Math.hypot(nx, ny) || 1;
        return [nx / nl, ny / nl, 0];
      });
      const pts = [A, B, C, D];
      for (const k of [0, 1, 2, 0, 2, 3]) b.vert(pts[k], norms[k], cols[k]);
    }
  }
  // Wing as an extruded planform with dihedral, rounded tips and a teal
  // underside; built in two spans so the tip band can change colour.
  // Cambered airfoil: chordwise strips so the top surface curves, the
  // leading edge is round and the trailing edge feathers out.
  const wingSpan = (side, x0, x1, zLead0, zLead1, zTrail0, zTrail1, y0, y1, t0, t1, topCol) => {
    const chord = [0, 0.08, 0.2, 0.38, 0.58, 0.78, 0.92, 1];
    const thick = [0.3, 0.85, 1, 0.94, 0.72, 0.44, 0.2, 0.05];
    const P = (x, yBase, zLead, zTrail, t, i, top) => {
      const z = zLead + (zTrail - zLead) * chord[i];
      const camber = Math.sin(chord[i] * Math.PI) * t * 0.3;
      const y = yBase + (top ? thick[i] * t * 0.6 + camber : -thick[i] * t * 0.4 + camber * 0.35);
      return [side * x, y, z];
    };
    // Subdivide spanwise with eased dihedral so the wing curves like the
    // concept instead of three straight planks with visible kinks.
    const SUB = 6;
    const station = (s) => {
      const e = s * s * (3 - 2 * s);
      return {
        x: lerp(x0, x1, s), lead: lerp(zLead0, zLead1, s),
        trail: lerp(zTrail0, zTrail1, s), y: lerp(y0, y1, e), t: lerp(t0, t1, s),
      };
    };
    const topColourAt = (i) => {
      // Orange top, teal wrap at the trailing edge like the concept.
      let c = mixC(topCol, cream, 0.1 * (1 - chord[i]));
      c = mixC(c, accent, sstep(0.74, 0.97, chord[i]) * 0.9);
      return c;
    };
    for (let sIdx = 0; sIdx < SUB; sIdx++) {
      const S0 = station(sIdx / SUB), S1 = station((sIdx + 1) / SUB);
      for (let i = 0; i < chord.length - 1; i++) {
        const a = P(S0.x, S0.y, S0.lead, S0.trail, S0.t, i, true);
        const bq = P(S1.x, S1.y, S1.lead, S1.trail, S1.t, i, true);
        const c = P(S1.x, S1.y, S1.lead, S1.trail, S1.t, i + 1, true);
        const d = P(S0.x, S0.y, S0.lead, S0.trail, S0.t, i + 1, true);
        const a2 = P(S0.x, S0.y, S0.lead, S0.trail, S0.t, i, false);
        const b2 = P(S1.x, S1.y, S1.lead, S1.trail, S1.t, i, false);
        const c2 = P(S1.x, S1.y, S1.lead, S1.trail, S1.t, i + 1, false);
        const d2 = P(S0.x, S0.y, S0.lead, S0.trail, S0.t, i + 1, false);
        const tc = [topColourAt(i), topColourAt(i), topColourAt(i + 1), topColourAt(i + 1)];
        if (side > 0) { b.quad(a, bq, c, d, tc); b.quad(a2, d2, c2, b2, accent); }
        else { b.quad(bq, a, d, c, [tc[1], tc[0], tc[3], tc[2]]); b.quad(d2, a2, b2, c2, accent); }
        if (i === 0) { // rounded leading-edge band
          if (side > 0) b.quad(a, a2, b2, bq, mixC(topCol, cream, 0.35));
          else b.quad(a2, a, bq, b2, mixC(topCol, cream, 0.35));
        }
      }
    }
    // Rounded tip cap: fan around the mid-chord point.
    const tipMid = P(x1, y1, zLead1, zTrail1, t1, 3, true);
    tipMid[1] -= t1 * 0.18;
    for (let i = 0; i < chord.length - 1; i++) {
      const p0 = P(x1, y1, zLead1, zTrail1, t1, i, true);
      const p1 = P(x1, y1, zLead1, zTrail1, t1, i + 1, true);
      const q0 = P(x1, y1, zLead1, zTrail1, t1, i, false);
      const q1 = P(x1, y1, zLead1, zTrail1, t1, i + 1, false);
      if (side > 0) { b.tri(tipMid, p1, p0, topCol); b.tri(tipMid, q0, q1, accent); }
      else { b.tri(tipMid, p0, p1, topCol); b.tri(tipMid, q1, q0, accent); }
    }
  };
  for (const side of [-1, 1]) {
    // Long tapered low wing, gentle dihedral, cream tip cap — concept planform.
    wingSpan(side, 0.4, 5.5, 3.65, 3.0, -1.55, -1.05, -0.55, -0.18, 1.08, 0.82, wing);
    wingSpan(side, 5.5, 9.6, 3.0, 2.4, -1.05, -0.8, -0.18, 0.28, 0.82, 0.58, wing);
    wingSpan(side, 9.6, 11.3, 2.4, 2.05, -0.8, -0.5, 0.28, 0.5, 0.58, 0.44, wing);
    wingSpan(side, 11.3, 12.35, 2.05, 1.8, -0.5, -0.18, 0.5, 0.64, 0.44, 0.32, cream);
    // Wing root fairing blending wing into the hull.
    b.sphere(side * 1.55, -0.5, 1.05, 1.5, 0.62, 2.3, 14, 9,
      (p) => (p[1] > -0.42 ? wing : accent));
    // Subtle panel lines + aileron hinge on the top surface.
    const darkLine = hexRgb('#8a3c12');
    const topY = (x) => -0.02 + (x - 0.4) * 0.055 + Math.sin(clamp((x - 0.4) / 12, 0, 1) * Math.PI) * 0.12;
    for (const lx of [3.2, 5.5, 8.0, 9.6]) {
      const lz0 = 3.22 - (lx - 0.4) * 0.13, lz1 = -0.95 + (lx - 0.4) * 0.05;
      const ly = topY(lx) + 0.34;
      if (side > 0) b.quad([lx, ly, lz0], [lx + 0.1, ly + 0.006, lz0], [lx + 0.1, ly + 0.006, lz1], [lx, ly, lz1], darkLine);
      else b.quad([-lx - 0.1, ly + 0.006, lz0], [-lx, ly, lz0], [-lx, ly, lz1], [-lx - 0.1, ly + 0.006, lz1], darkLine);
    }
    if (side > 0) b.quad([2.4, topY(2.4) + 0.3, -0.62], [11.1, topY(11.1) + 0.22, -0.24], [11.1, topY(11.1) + 0.24, -0.1], [2.4, topY(2.4) + 0.32, -0.46], darkLine);
    else b.quad([-11.1, topY(11.1) + 0.22, -0.24], [-2.4, topY(2.4) + 0.3, -0.62], [-2.4, topY(2.4) + 0.32, -0.46], [-11.1, topY(11.1) + 0.24, -0.1], darkLine);
    // Tailplane: wide, rounded, cream tips, sitting high on the tail cone.
    wingSpan(side, 0.25, 2.9, -5.75, -6.2, -8.25, -8.35, 0.82, 0.96, 0.52, 0.4, wing);
    wingSpan(side, 2.9, 4.55, -6.2, -6.7, -8.35, -8.2, 0.96, 1.1, 0.4, 0.3, wing);
    wingSpan(side, 4.55, 5.1, -6.7, -6.92, -8.2, -7.95, 1.1, 1.16, 0.3, 0.22, cream);
    // No dangling gear in flight — the concept belly is clean teal hull.
    // Exhaust stacks sweeping back along the cowling.
    for (let k = 0; k < 3; k++) {
      b.cylinder(side * (1.42 - k * 0.13), -1.02 + k * 0.28, 4.55 - k * 0.5, 0.13, 0.1, 1.0, 6, hexRgb('#4a4038'));
    }
    // Pitot tube under the wing.
    if (side > 0) b.cylinder(8.9, -0.1, 2.35, 0.04, 0.04, 1.2, 5, hexRgb('#c8ccd2'));
  }
  // Fin: tall rounded D-shape like the concept — swept leading edge,
  // domed top, teal rudder aft, one big cream kestrel feather per face.
  const finProfile = [
    [-3.55, 1.2], [-4.25, 2.45], [-4.95, 3.65], [-5.7, 4.5], [-6.5, 4.92],
    [-7.25, 4.78], [-7.8, 4.12], [-8.08, 3.05], [-8.28, 1.75], [-8.32, 0.9],
    [-7.4, 0.58], [-5.4, 0.72], [-4.15, 0.92],
  ];
  const finHalf = (y) => 0.26 - y * 0.028; // taper toward the top
  const finColour = (z, y) => (z < -7.42 ? accent : wing); // teal rudder
  for (const side of [-1, 1]) {
    const pts = finProfile.map(([z, y]) => [side * finHalf(y), y, z]);
    const cols = finProfile.map(([z, y]) => finColour(z, y));
    for (let i = 1; i < pts.length - 1; i++) {
      if (side > 0) b.tri(pts[0], pts[i], pts[i + 1], [cols[0], cols[i], cols[i + 1]]);
      else b.tri(pts[0], pts[i + 1], pts[i], [cols[0], cols[i + 1], cols[i]]);
    }
    // One sweeping cream feather, not barcode stripes.
    const feather = [
      [-7.15, 1.15], [-6.55, 2.5], [-5.95, 3.85], [-5.35, 4.55], [-5.85, 3.55],
      [-6.3, 2.35], [-6.55, 1.3],
    ].map(([z, y]) => [side * (finHalf(y) + 0.04), y, z]);
    for (let i = 1; i < feather.length - 1; i++) {
      if (side > 0) b.tri(feather[0], feather[i], feather[i + 1], cream);
      else b.tri(feather[0], feather[i + 1], feather[i], cream);
    }
    // Rudder hinge line.
    const hinge = [[-7.42, 0.95], [-7.42, 4.35], [-7.32, 4.35], [-7.32, 0.95]]
      .map(([z, y]) => [side * (finHalf(y) + 0.015), y, z]);
    if (side > 0) b.quad(hinge[0], hinge[1], hinge[2], hinge[3], hexRgb('#8a3c12'));
    else b.quad(hinge[1], hinge[0], hinge[3], hinge[2], hexRgb('#8a3c12'));
  }
  for (let i = 0; i < finProfile.length; i++) {
    const [z0, y0] = finProfile[i], [z1, y1] = finProfile[(i + 1) % finProfile.length];
    b.quad([-finHalf(y0), y0, z0], [finHalf(y0), y0, z0],
           [finHalf(y1), y1, z1], [-finHalf(y1), y1, z1],
           [finColour(z0, y0), finColour(z0, y0), finColour(z1, y1), finColour(z1, y1)]);
  }
  // Blunt round cowling: teal ring with a rolled lip, dark radial face,
  // cylinder heads around the hub, chin intake scoop.
  const cowlProfile = [[6.15, 1.52], [6.9, 1.42], [7.6, 1.26], [8.15, 1.08], [8.45, 0.94]];
  for (let sIdx = 0; sIdx < cowlProfile.length - 1; sIdx++) {
    const [z0, r0] = cowlProfile[sIdx], [z1, r1] = cowlProfile[sIdx + 1];
    for (let i = 0; i < 28; i++) {
      const a0 = (i / 28) * Math.PI * 2, a1 = ((i + 1) / 28) * Math.PI * 2;
      const P = (a, z, r) => [Math.sin(a) * r * 0.9, 0.06 + Math.cos(a) * r * (Math.cos(a) >= 0 ? 1.0 : 1.1), z];
      const shade = i % 2 ? accent : mixC(accent, cream, 0.1);
      b.quad(P(a0, z0, r0), P(a1, z0, r0), P(a1, z1, r1), P(a0, z1, r1), shade);
    }
  }
  // Dark engine face + radial cylinder heads.
  b.disc(0, 0.06, 8.46, 0.92, 28, hexRgb('#22262c'), 1, 'z');
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    b.box(Math.sin(a) * 0.66, 0.06 + Math.cos(a) * 0.66, 8.5, 0.3, 0.3, 0.34, 0, hexRgb('#3a4149'), null);
  }
  b.sphere(0, -1.52, 6.55, 0.52, 0.42, 0.95, 12, 8, () => accent);
  b.box(0, -1.66, 7.3, 0.66, 0.36, 0.22, 0, hexRgb('#14181e'), null);
  // Antenna mast + aerial wire to the fin.
  b.cylinder(0, 2.15, -0.9, 0.045, 0.028, 1.25, 5, hexRgb('#33383f'));
  b.quad([0, 3.38, -0.9], [0.03, 3.38, -0.9], [0.03, 4.7, -6.4], [0, 4.7, -6.4], hexRgb('#22262c'));
  // Dorsal spine fairing sweeping from canopy into the fin leading edge.
  const spine = [[-0.9, 2.28, 0.34], [-2.2, 2.12, 0.3], [-3.4, 2.05, 0.26], [-4.3, 2.5, 0.22]];
  for (let i = 0; i < spine.length - 1; i++) {
    const [z0, y0, w0] = spine[i], [z1, y1, w1] = spine[i + 1];
    b.quad([-w0, y0 - 0.55, z0], [0, y0, z0], [0, y1, z1], [-w1, y1 - 0.55, z1], body);
    b.quad([0, y0, z0], [w0, y0 - 0.55, z0], [w1, y1 - 0.55, z1], [0, y1, z1], body);
  }
  return b;
}

function buildCanopy(craft) {
  const b = new Builder();
  const glass = hexRgb('#0d2a3a'), glint = hexRgb('#9fc8dc');
  // Big teardrop bubble, proud of the spine like the concept.
  b.sphere(0, 2.3, 1.55, 1.27, 1.46, 3.1, 28, 18, (p) => {
    const t = clamp((p[1] - 2.3) / 1.46 * 0.5 + 0.5, 0, 1);
    const side = clamp(Math.abs(p[0]) / 1.27, 0, 1);
    return mixC(mixC(glass, glint, t * t * 0.75), hexRgb('#f7b267'), side * 0.2);
  }, 0.68);
  return b;
}
function buildCanopyFrame(craft) {
  const b = new Builder();
  const frame = hexRgb(craft.accent);
  // Teal sill band wrapping the bubble base.
  for (let i = 0; i < 28; i++) {
    const a0 = (i / 28) * Math.PI * 2, a1 = ((i + 1) / 28) * Math.PI * 2;
    const P = (a, y, s) => [Math.cos(a) * 1.35 * s, y, 1.55 + Math.sin(a) * 3.15 * s];
    b.quad(P(a0, 1.86, 1), P(a1, 1.86, 1), P(a1, 2.24, 0.97), P(a0, 2.24, 0.97), frame);
  }
  // Arches following the ellipsoid cross-section + curved spine strip.
  for (const z of [0.05, 1.55, 3.1]) {
    const shrink = Math.sqrt(Math.max(0.12, 1 - ((z - 1.55) / 3.1) ** 2));
    for (let i = 0; i < 14; i++) {
      const a0 = (i / 14) * Math.PI, a1 = ((i + 1) / 14) * Math.PI;
      const P = (a) => [Math.cos(a) * 1.3 * shrink, 2.3 + Math.sin(a) * 1.48 * shrink, z];
      b.quad(P(a0), P(a1), [P(a1)[0], P(a1)[1], z + 0.15], [P(a0)[0], P(a0)[1], z + 0.15], frame);
    }
  }
  const spinePts = [[-1.3, 2.96], [-0.2, 3.54], [1.55, 3.8], [3.3, 3.46], [4.45, 2.78]];
  for (let i = 0; i < spinePts.length - 1; i++) {
    const [z0, y0] = spinePts[i], [z1, y1] = spinePts[i + 1];
    b.quad([-0.09, y0, z0], [0.09, y0, z0], [0.09, y1, z1], [-0.09, y1, z1], frame);
  }
  return b;
}
function buildPilot() {
  const b = new Builder();
  // Cream/orange helmet, dark visor, teal jacket, orange scarf, headrest.
  b.sphere(0, 2.72, 1.72, 0.62, 0.66, 0.62, 16, 12,
    (p) => (p[1] > 3.08 ? hexRgb('#f2762e') : hexRgb('#f2e3c8')));
  b.sphere(0, 2.76, 2.16, 0.48, 0.31, 0.31, 12, 8, () => hexRgb('#14181e'));
  b.sphere(0, 2.2, 1.66, 0.64, 0.27, 0.56, 12, 8, () => hexRgb('#f2762e'));
  b.sphere(0, 1.78, 1.58, 0.76, 0.78, 0.64, 14, 10, () => hexRgb('#17525e'));
  b.sphere(0, 2.62, 0.84, 0.54, 0.76, 0.3, 12, 9, () => hexRgb('#6e4a2f'));
  b.box(0, 0.95, 0.55, 1.15, 1.25, 0.45, 0, hexRgb('#6e4a2f'), null);
  return b;
}
function buildPropBlade() {
  const b = new Builder();
  const dark = hexRgb('#262b32'), tip = hexRgb('#f2c14e');
  // Wide paddle blade with rounded tip, slight pitch twist.
  const profile = [[0.28, 0.3], [1.1, 0.44], [2.2, 0.5], [3.3, 0.44], [4.05, 0.3], [4.38, 0.1]];
  for (let i = 0; i < profile.length - 1; i++) {
    const [y0, w0] = profile[i], [y1, w1] = profile[i + 1];
    const col = y0 > 3.6 ? tip : dark;
    const tw0 = 0.1 + y0 * 0.03, tw1 = 0.1 + y1 * 0.03;
    b.quad([-w0, y0, -tw0], [w0, y0, tw0], [w1, y1, tw1], [-w1, y1, -tw1], col);
    b.quad([w0, y0, tw0 - 0.09], [-w0, y0, -tw0 - 0.09], [-w1, y1, -tw1 - 0.09], [w1, y1, tw1 - 0.09], col);
  }
  return b;
}
function buildTorus(radius, tube, seg, ringSeg, emissive = 0.55, alpha = 0.96) {
  const b = new Builder();
  const gold = hexRgb('#ff9d1c');
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    for (let j = 0; j < ringSeg; j++) {
      const p0 = (j / ringSeg) * Math.PI * 2, p1 = ((j + 1) / ringSeg) * Math.PI * 2;
      const P = (a, p) => {
        const r = radius + Math.cos(p) * tube;
        return [Math.cos(a) * r, Math.sin(a) * r, Math.sin(p) * tube];
      };
      const N = (a, p) => [Math.cos(a) * Math.cos(p), Math.sin(a) * Math.cos(p), Math.sin(p)];
      const corners = [[a0, p0], [a1, p0], [a1, p1], [a0, p1]];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [a, pp] = corners[k];
        b.vert(P(a, pp), N(a, pp), gold, emissive, alpha);
      }
    }
  }
  return b;
}
function buildCloudPoints() {
  // Puff clusters on a wide ring; soft point sprites do the rest.
  const pts = [];
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 135; i++) {
    const a = rnd() * Math.PI * 2, d = 800 + rnd() * 2700;
    const cx = Math.sin(a) * d, cz = Math.cos(a) * d;
    const cy = 170 + rnd() * 430;
    const scale = 190 + rnd() * 340;
    const warm = rnd();
    const base = mixC(hexRgb('#9c7a9e'), hexRgb('#ffc9a0'), warm);
    const puffs = 6 + Math.floor(rnd() * 4);
    for (let k = 0; k < puffs; k++) {
      const ox = (rnd() - 0.5) * scale * 1.8, oy = (rnd() - 0.5) * scale * 0.36,
            oz = (rnd() - 0.5) * scale * 0.85;
      const col = mixC(base, hexRgb('#fff0d8'), clamp(oy / scale + 0.5, 0, 1) * 0.65);
      pts.push(cx + ox, cy + oy, cz + oz, col[0], col[1], col[2],
               0.58 + rnd() * 0.3, scale * (0.85 + rnd() * 0.8));
    }
  }
  // Low mist puffs drifting over the valleys and the river.
  for (let i = 0; i < 46; i++) {
    const cx = (rnd() - 0.5) * 3000, cz = (rnd() - 0.5) * 3000;
    const cy = Math.max(terrainHeight(cx, cz), 0) + 55 + rnd() * 80;
    const col = mixC(hexRgb('#f7d9c4'), hexRgb('#fff3e0'), rnd());
    pts.push(cx, cy, cz, col[0], col[1], col[2], 0.3 + rnd() * 0.18, 260 + rnd() * 340);
  }
  return new Float32Array(pts);
}

// --- renderer --------------------------------------------------------------
let R = null;

function upload(gl, builder) {
  const data = builder instanceof Float32Array ? builder : new Float32Array(builder.v);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return { buf, count: data.length / 11 };
}
function uploadPoints(gl, data) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  return { buf, count: data.length / 8 };
}

function initGL(canvas, scenery) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false }) ||
             canvas.getContext('experimental-webgl');
  if (!gl) return null;
  const lit = program(gl, LIT_VERT, LIT_FRAG,
    [['aPos', 0], ['aNormal', 1], ['aColour', 2], ['aEmissive', 3], ['aAlpha', 4]]);
  const sky = program(gl, SKY_VERT, SKY_FRAG, [['aPos', 0]]);
  const sea = program(gl, SEA_VERT, SEA_FRAG, [['aPos', 0]]);
  const points = program(gl, POINT_VERT, POINT_FRAG,
    [['aPos', 0], ['aColour', 2], ['aAlpha', 4], ['aSize', 5]]);
  if (!lit || !sky || !sea || !points) return null;

  const seaBuilder = new Builder();
  seaBuilder.quad([-9000, 0, -9000], [9000, 0, -9000], [9000, 0, 9000], [-9000, 0, 9000],
                  [1, 1, 1]);
  const skyBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  const discB = new Builder(); discB.disc(0, 0, 0, 1, 36, [1, 1, 1], 1, 'z');
  const flatDiscB = new Builder(); flatDiscB.disc(0, 0, 0, 1, 36, [1, 1, 1], 1, 'y');
  const beaconB = new Builder();
  beaconB.cylinder(0, 0, 0, 1, 1, 1, 14, hexRgb('#ffcf4d'), null, 1, 0.07);
  const parcelB = new Builder();
  parcelB.box(0, -0.8, 0, 2.6, 1.9, 2.6, 0.4, hexRgb('#c98a4a'), null);
  parcelB.cone(0, 2.2, 0, 3.4, 1.8, 10, hexRgb('#e14b4b'), hexRgb('#ff8a7a'));

  const river = buildRiver();
  return {
    gl, lit, sky, sea, points, skyBuf,
    backdrop: upload(gl, buildBackdrop()),
    riverBanks: upload(gl, river.banks),
    riverWater: upload(gl, river.water),
    terrain: upload(gl, buildTerrain()),
    forest: upload(gl, buildForest(scenery)),
    props: upload(gl, buildProps(scenery)),
    seaMesh: upload(gl, seaBuilder),
    disc: upload(gl, discB), flatDisc: upload(gl, flatDiscB),
    beacon: upload(gl, beaconB), parcel: upload(gl, parcelB),
    ringGlow: upload(gl, buildTorus(1.10, 0.075, 56, 8, 1.25, 0.14)),
    ringOuter: upload(gl, buildTorus(1, 0.042, 72, 12, 1.08, 0.99)),
    ringInner: upload(gl, buildTorus(0.72, 0.030, 64, 10, 1.15, 0.97)),
    ringCore: upload(gl, buildTorus(0.48, 0.030, 56, 10, 1.3, 0.97)),
    clouds: uploadPoints(gl, buildCloudPoints()),
    craftCache: new Map(),
    dynBuf: gl.createBuffer(),
  };
}

function craftMeshes(gl, craft) {
  let entry = R.craftCache.get(craft.id);
  if (!entry) {
    entry = {
      body: upload(gl, buildAircraft(craft)),
      canopy: upload(gl, buildCanopy(craft)),
      canopyFrame: upload(gl, buildCanopyFrame(craft)),
      pilot: upload(gl, buildPilot()),
      blade: upload(gl, buildPropBlade()),
    };
    R.craftCache.set(craft.id, entry);
  }
  return entry;
}

const FOG_COLOUR = [0.99, 0.72, 0.50];
const FOG_DENSITY = 0.000082;

function bindLit(gl, mesh) {
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
  const stride = 44;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 36);
  gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 40);
  gl.disableVertexAttribArray(5);
}
function drawLit(gl, mesh, vp, model, camPos, detail = 0) {
  const u = R.lit.uniforms;
  gl.uniformMatrix4fv(u.uMVP, false, multiply(vp, model));
  gl.uniformMatrix4fv(u.uModel, false, model);
  gl.uniform3fv(u.uSunDir, SUN_DIR);
  gl.uniform3fv(u.uCamPos, camPos);
  gl.uniform3fv(u.uFogColour, FOG_COLOUR);
  gl.uniform1f(u.uFogDensity, FOG_DENSITY);
  gl.uniform1f(u.uDetail, detail);
  bindLit(gl, mesh);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}
function drawPoints(gl, data, vp, drift, additive) {
  if (!data.length) return;
  const u = R.points.uniforms;
  gl.useProgram(R.points.p);
  gl.bindBuffer(gl.ARRAY_BUFFER, data.buf || R.dynBuf);
  if (!data.buf) gl.bufferData(gl.ARRAY_BUFFER, data.data, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.disableVertexAttribArray(1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 32, 12);
  gl.disableVertexAttribArray(3);
  gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 32, 24);
  gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 32, 28);
  gl.uniformMatrix4fv(u.uMVP, false, vp);
  gl.uniform1f(u.uProj, (R.canvas.height / 2) / Math.tan(0.40));
  gl.uniform1f(u.uDrift, drift || 0);
  gl.depthMask(false);
  gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.POINTS, 0, data.count);
  gl.depthMask(true);
  gl.useProgram(R.lit.p);
}

export function drawSceneGL(canvas, state) {
  const { f, scenery, rings, nextRing, pads, activePad, parcels, flares,
          particles, time, cameraMode } = state;
  if (!f) return false;
  if (!R) { R = initGL(canvas, scenery); if (!R) return false; R.canvas = canvas; }
  const gl = R.gl;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0.95, 0.66, 0.46, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // Chase camera: behind, above and offset so the aircraft sits left of
  // centre with the objective and the sunset to the right, like the concept.
  const ch = Math.cos(f.heading), sh = Math.sin(f.heading);
  const fwd = [sh * Math.cos(f.pitch), Math.sin(f.pitch), ch * Math.cos(f.pitch)];
  const right = [ch, 0, -sh];
  const back = cameraMode === 'cockpit' ? -3 : cameraMode === 'far' ? 50 : 32;
  const up = cameraMode === 'cockpit' ? 3.2 : cameraMode === 'far' ? 16 : 7.5;
  const side = cameraMode === 'cockpit' ? 0 : cameraMode === 'far' ? 32 : 22;
  const sway = Math.sin(time * 0.7) * 0.35;
  const camPos = [
    f.x - fwd[0] * back + right[0] * side,
    f.y + up + sway - fwd[1] * back * 0.4,
    f.z - fwd[2] * back + right[2] * side,
  ];
  const lookDist = cameraMode === 'cockpit' ? 120 : 50;
  const target = [f.x + fwd[0] * lookDist + right[0] * -10, f.y + fwd[1] * lookDist - 8.5, f.z + fwd[2] * lookDist + right[2] * -10];
  const view = lookAt(camPos, target, [Math.sin(f.roll) * 0.45, 1, 0]);
  const proj = perspective(0.80, canvas.width / canvas.height, 0.6, 16000);
  const vp = multiply(proj, view);
  // Camera basis for the sky shader.
  const camFwd = [target[0] - camPos[0], target[1] - camPos[1], target[2] - camPos[2]];
  const fl = Math.hypot(...camFwd); camFwd.forEach((v, i) => { camFwd[i] = v / fl; });
  const camRight = [camFwd[2] * 0 - camFwd[1] * 0 + ch, 0, -sh];
  const crl = Math.hypot(camRight[0], camRight[2]);
  camRight[0] /= crl; camRight[2] /= crl;
  const camUp = [
    camFwd[1] * camRight[2] - camFwd[2] * camRight[1],
    camFwd[2] * camRight[0] - camFwd[0] * camRight[2],
    camFwd[0] * camRight[1] - camFwd[1] * camRight[0],
  ];

  // Sky.
  gl.depthMask(false);
  gl.useProgram(R.sky.p);
  gl.bindBuffer(gl.ARRAY_BUFFER, R.skyBuf);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  for (let i = 1; i <= 5; i++) gl.disableVertexAttribArray(i);
  const su = R.sky.uniforms;
  gl.uniform3fv(su.uFwd, camFwd); gl.uniform3fv(su.uRight, camRight);
  gl.uniform3fv(su.uUp, camUp); gl.uniform3fv(su.uSunDir, SUN_DIR);
  gl.uniform1f(su.uTanH, Math.tan(0.40) * canvas.width / canvas.height);
  gl.uniform1f(su.uTanV, Math.tan(0.40));
  gl.uniform1f(su.uTime, time);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.depthMask(true);

  // Sea.
  gl.useProgram(R.sea.p);
  gl.bindBuffer(gl.ARRAY_BUFFER, R.seaMesh.buf);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 44, 0);
  for (let i = 1; i <= 5; i++) gl.disableVertexAttribArray(i);
  const eu = R.sea.uniforms;
  gl.uniformMatrix4fv(eu.uMVP, false, vp);
  gl.uniform3fv(eu.uSunDir, SUN_DIR);
  gl.uniform3fv(eu.uCamPos, camPos);
  gl.uniform3fv(eu.uFogColour, FOG_COLOUR);
  gl.uniform1f(eu.uFogDensity, FOG_DENSITY);
  gl.uniform1f(eu.uTime, time);
  gl.drawArrays(gl.TRIANGLES, 0, R.seaMesh.count);

  // Backdrop mountains, island, river, forest, props.
  gl.useProgram(R.lit.p);
  gl.uniform1f(R.lit.uniforms.uTime, time);
  drawLit(gl, R.backdrop, vp, IDENT, camPos, 0);
  drawLit(gl, R.terrain, vp, IDENT, camPos, 1);
  drawLit(gl, R.riverBanks, vp, IDENT, camPos, 0);
  drawLit(gl, R.riverWater, vp, IDENT, camPos, 4);
  drawLit(gl, R.forest, vp, IDENT, camPos, 5);
  drawLit(gl, R.props, vp, IDENT, camPos, 6);

  // Drop pads.
  pads.forEach((pad, i) => {
    const active = i === activePad;
    const h = terrainHeight(pad.x, pad.z);
    const pulse = active ? 1 + Math.sin(time * 4) * 0.08 : 1;
    gl.depthMask(false);
    const b = new Builder();
    b.disc(0, 0, 0, 1, 36, active ? hexRgb('#ffcf4d') : hexRgb('#fff6e3'), active ? 0.4 : 0.18, 'y');
    const mesh = upload(gl, b);
    drawLit(gl, mesh, vp, modelMatrix(pad.x, h + 1.4, pad.z, 0.4, 40 * pulse), camPos);
    gl.deleteBuffer(mesh.buf);
    gl.depthMask(true);
  });

  // Aircraft shadow blob on the ground below.
  if (cameraMode !== 'cockpit') {
    const gh = Math.max(terrainHeight(f.x, f.z), 0);
    const alt = clamp(f.y - gh, 0, 420);
    const b = new Builder();
    b.disc(0, 0, 0, 1, 28, [0.04, 0.08, 0.06], clamp(0.42 - alt / 900, 0.05, 0.42), 'y');
    const mesh = upload(gl, b);
    gl.depthMask(false);
    drawLit(gl, mesh, vp, modelMatrix(f.x + 14, gh + 1.1, f.z - 5, f.heading, 17 + alt * 0.05), camPos);
    gl.deleteBuffer(mesh.buf);
    gl.depthMask(true);
  }

  // Rings, far to near, additive gold.
  const sorted = rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - camPos[0], r.z - camPos[2]) }))
    .sort((a, b) => b.d - a.d);
  gl.depthMask(false);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  for (const { r, i } of sorted) {
    if (r.taken) continue;
    if (i > nextRing + 1) continue;
    const isNext = i === nextRing;
    const pulse = isNext ? 1 + Math.sin(time * 5) * 0.03 : 1;
    const model = modelMatrix(r.x, r.y, r.z, r.heading, r.radius * pulse);
    if (isNext) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      drawLit(gl, R.ringGlow, vp, model, camPos);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    drawLit(gl, R.ringOuter, vp, model, camPos);
    if (isNext) {
      drawLit(gl, R.ringInner, vp, model, camPos);
      drawLit(gl, R.ringCore, vp, model, camPos);
    }
  }
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(true);

  // Parcels.
  for (const parcel of parcels) {
    drawLit(gl, R.parcel, vp, modelMatrix(parcel.x, parcel.y, parcel.z, time * 0.7, 1.6), camPos);
  }

  // Aircraft.
  if (cameraMode !== 'cockpit') {
    const cp = Math.cos(f.pitch), sp = Math.sin(f.pitch);
    const cr = Math.cos(f.roll), sr = Math.sin(f.roll);
    const aRight = [ch * cr + sh * sp * sr, cp * sr, -sh * cr + ch * sp * sr];
    const aFwd = [sh * cp, sp, ch * cp];
    const aUp = [
      aFwd[1] * aRight[2] - aFwd[2] * aRight[1],
      aFwd[2] * aRight[0] - aFwd[0] * aRight[2],
      aFwd[0] * aRight[1] - aFwd[1] * aRight[0],
    ];
    const scale = cameraMode === 'far' ? 1.1 : 1.25;
    const model = basisMatrix(aRight, aUp, aFwd, [f.x, f.y, f.z], scale);
    const meshes = craftMeshes(gl, f.craft);
    drawLit(gl, meshes.pilot, vp, model, camPos);
    drawLit(gl, meshes.body, vp, model, camPos, 2);
    gl.depthMask(false);
    drawLit(gl, meshes.canopy, vp, model, camPos, 3);
    drawLit(gl, meshes.canopyFrame, vp, model, camPos, 2);
    // Prop blur disc + blades.
    const discB = new Builder();
    discB.disc(0, 0.06, 8.78, 4.15, 44, [0.97, 0.93, 0.88], 0.20, 'z');
    const discMesh = upload(gl, discB);
    drawLit(gl, discMesh, vp, model, camPos);
    gl.deleteBuffer(discMesh.buf);
    gl.depthMask(true);
    for (const off of [0, Math.PI]) {
      const bladeModel = multiply(model,
        modelMatrix(0, 0.06, 8.74, 0, 1, 0, f.propAngle + off));
      drawLit(gl, meshes.blade, vp, bladeModel, camPos);
    }
    // Spinner cone.
    const spinB = new Builder();
    spinB.cone(0, 0, 0, 0.52, 1.35, 18, hexRgb('#fff6e3'), hexRgb(f.craft.body));
    const spinMesh = upload(gl, spinB);
    const spinModel = multiply(model, modelMatrix(0, 0.06, 8.45, 0, 1, Math.PI / 2, 0));
    drawLit(gl, spinMesh, vp, spinModel, camPos);
    gl.deleteBuffer(spinMesh.buf);
    // Boost flame.
    if (f.boosting) {
      const flameB = new Builder();
      flameB.cone(0, 0, 0, 0.5, 3.1 + Math.random() * 0.9, 12,
                  hexRgb('#ff8a3c'), hexRgb('#ffe9a8'), 0.8, 0.55);
      const flameMesh = upload(gl, flameB);
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      drawLit(gl, flameMesh, vp,
              multiply(model, modelMatrix(0, 0.35, -9.4, 0, 1, -Math.PI / 2, 0)), camPos);
      gl.deleteBuffer(flameMesh.buf);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
    }
    // Wingtip vapour trails + nav lights as additive points.
    const trailPts = [];
    const local = (x, y, z) => [
      f.x + (aRight[0] * x + aUp[0] * y + aFwd[0] * z) * scale,
      f.y + (aRight[1] * x + aUp[1] * y + aFwd[1] * z) * scale,
      f.z + (aRight[2] * x + aUp[2] * y + aFwd[2] * z) * scale,
    ];
    if (f.speed > 40) {
      for (const sideSign of [-1, 1]) {
        for (let k = 0; k < 22; k++) {
          const t = k / 21;
          const p = local(sideSign * (12.25 + t * 3.0), 0.68 - t * 0.9, 0.75 - t * (20 + f.speed * 0.3));
          trailPts.push(p[0], p[1], p[2], 1, 0.98, 0.94, (1 - t) * 0.95, 2.6 + t * 11.0);
        }
      }
    }
    const nav = [[-12.3, 0.68, 0.75, [1, 0.32, 0.32]], [12.3, 0.68, 0.75, [0.35, 1, 0.54]],
                 [0, 1.05, -8.95, [1, 1, 1]]];
    for (const [x, y, z, col] of nav) {
      const p = local(x, y, z);
      trailPts.push(p[0], p[1], p[2], col[0], col[1], col[2], 1.0, 3.4);
    }
    drawPoints(gl, { data: new Float32Array(trailPts), count: trailPts.length / 8 }, vp, 0, true);
  }

  // Clouds drift slowly; drawn after the aircraft so low puffs veil it.
  drawPoints(gl, R.clouds, vp, (time * 4) % 600 - 300, false);

  // Particles and flares.
  const pPts = [];
  for (const p of particles) {
    const alpha = clamp(p.life / p.maxLife, 0, 1) * 0.85;
    const m = p.colour.match(/[\d.]+/g);
    pPts.push(p.x, p.y, p.z, +m[0] / 255, +m[1] / 255, +m[2] / 255, alpha, p.size * 2.2);
  }
  for (const flare of flares) {
    pPts.push(flare.x, flare.y, flare.z, 1, 0.92, 0.7, 0.95, 5.5);
  }
  // Sparkles orbiting the next ring.
  const next = rings[nextRing];
  if (next && !next.taken) {
    for (let i = 0; i < 34; i++) {
      const a = i * 2.39996 + time * (0.7 + (i % 3) * 0.25);
      const rr = next.radius * (0.3 + (i % 5) * 0.15);
      const s2 = Math.sin(next.heading), c2 = Math.cos(next.heading);
      const lx = Math.cos(a) * rr, ly = Math.sin(a) * rr;
      pPts.push(next.x + lx * c2, next.y + ly, next.z - lx * s2,
                1, 0.9, 0.62, 0.55 + 0.4 * Math.sin(time * 6 + i * 1.7), 3.0);
    }
  }
  // Runway edge lights, approach light bars and PAPI units.
  const rwPt = (across, along) => [
    WORLD.runway.x + across * Math.cos(WORLD.runway.heading) + along * Math.sin(WORLD.runway.heading),
    WORLD.runway.z - across * Math.sin(WORLD.runway.heading) + along * Math.cos(WORLD.runway.heading),
  ];
  for (let i = -8; i <= 8; i++) for (const sideSign of [-1, 1]) {
    const [x, z] = rwPt(sideSign * (WORLD.runway.width / 2 + 4), i * (rwLength() / 16));
    pPts.push(x, 29.5, z, 1, 0.88, 0.6, 0.95, 2.5);
  }
  for (const end of [-1, 1]) {
    for (let k = 1; k <= 5; k++) {
      const [x, z] = rwPt(0, end * (rwLength() / 2 + k * 42));
      pPts.push(x, 28.5, z, 1, 0.95, 0.8, 0.95, 3.2);
    }
    for (let k = 0; k < 4; k++) {
      const [x, z] = rwPt(-(WORLD.runway.width / 2 + 12) - k * 7, end * (rwLength() / 2 - 90));
      const red = k < 2;
      pPts.push(x, 29, z, red ? 1 : 1, red ? 0.3 : 0.95, red ? 0.3 : 0.9, 0.95, 2.4);
    }
  }
  drawPoints(gl, { data: new Float32Array(pPts), count: pPts.length / 8 }, vp, 0, true);
  return true;
}
function rwLength() { return WORLD.runway.length; }
