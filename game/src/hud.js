// HUD and screens: lit instruments (altitude, speed, heading tapes, attitude
// ball, compass strip), mission and aircraft cards, minimap, and the hangar /
// briefing / result screens. Everything is drawn, nothing is an image.
import { PALETTE, VIEW, WORLD } from './config.js';
import { headingDegrees, compassPoint } from './flight.js';
import { terrainHeight } from './terrain.js';

const W = VIEW.width, H = VIEW.height;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function panel(ctx, x, y, w, h, r = 14) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PALETTE.panel; ctx.fill();
  ctx.strokeStyle = PALETTE.panelEdge; ctx.lineWidth = 1.4; ctx.stroke();
}
function text(ctx, str, x, y, size, colour = PALETTE.cream, align = 'left', weight = 700) {
  ctx.font = `${weight} ${size}px system-ui, 'Segoe UI', sans-serif`;
  ctx.textAlign = align; ctx.fillStyle = colour;
  ctx.fillText(str, x, y);
}

function tape(ctx, x, y, label, value, unit, step, colour) {
  panel(ctx, x, y, 118, 86, 12);
  text(ctx, label, x + 59, y + 22, 13, '#ffd9a0', 'center', 800);
  text(ctx, String(Math.round(value)), x + 59, y + 56, 34, colour, 'center', 800);
  text(ctx, unit, x + 59, y + 76, 12, 'rgba(255,246,227,0.75)', 'center', 600);
  // Rolling ticks either side of the readout.
  ctx.fillStyle = 'rgba(255,246,227,0.5)';
  for (let i = -2; i <= 2; i++) {
    if (!i) continue;
    const frac = ((value / step) % 1 + 1) % 1;
    const ty = y + 46 + (i - frac) * 13;
    if (ty > y + 26 && ty < y + 66) ctx.fillRect(x + 8, ty, 12, 2), ctx.fillRect(x + 98, ty, 12, 2);
  }
}

function attitudeBall(ctx, cx, cy, r, f) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(-f.roll);
  const pitchPx = clamp(f.pitch, -0.9, 0.9) * r * 1.15;
  ctx.fillStyle = '#4a7fb8'; ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a5a34'; ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = PALETTE.cream; ctx.fillRect(-r * 1.6, pitchPx - 1.5, r * 3.2, 3);
  ctx.fillStyle = 'rgba(255,246,227,0.75)';
  for (const deg of [-20, -10, 10, 20]) ctx.fillRect(-r * 0.32, pitchPx + deg * r / 32, r * 0.64, 2);
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = PALETTE.panelEdge; ctx.lineWidth = 2; ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = PALETTE.gold; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.2, cy); ctx.lineTo(cx, cy + r * 0.16);
  ctx.lineTo(cx + r * 0.2, cy); ctx.lineTo(cx + r * 0.62, cy);
  ctx.stroke();
}

function compassStrip(ctx, f) {
  const w = 430, x = W / 2 - w / 2, y = 16;
  panel(ctx, x, y, w, 44, 12);
  const deg = headingDegrees(f);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 4, y + 4, w - 8, 36, 9); ctx.clip();
  for (let d = -60; d <= 60; d += 5) {
    let heading = Math.round((deg + d) / 5) * 5;
    const px = W / 2 + (heading - deg) * 3.4;
    heading = ((heading % 360) + 360) % 360;
    if (heading % 45 === 0) text(ctx, compassPoint(heading), px, y + 30, 17, PALETTE.gold, 'center', 800);
    else if (heading % 30 === 0) text(ctx, String(heading / 10).padStart(2, '0'), px, y + 29, 13, PALETTE.cream, 'center', 700);
    else { ctx.fillStyle = 'rgba(255,246,227,0.55)'; ctx.fillRect(px - 1, y + 24, 2, 9); }
  }
  ctx.restore();
  ctx.fillStyle = PALETTE.orange;
  ctx.beginPath(); ctx.moveTo(W / 2 - 8, y + 2); ctx.lineTo(W / 2 + 8, y + 2); ctx.lineTo(W / 2, y + 14); ctx.closePath(); ctx.fill();
  text(ctx, `HDG ${String(Math.round(deg)).padStart(3, '0')}°`, W / 2, y + 66, 15, PALETTE.cream, 'center', 800);
}

function bar(ctx, x, y, w, label, frac, colour) {
  text(ctx, label, x, y + 4, 12, '#ffd9a0', 'left', 800);
  ctx.beginPath(); ctx.roundRect(x + 52, y - 8, w, 13, 6);
  ctx.fillStyle = 'rgba(255,246,227,0.16)'; ctx.fill();
  ctx.beginPath(); ctx.roundRect(x + 52, y - 8, w * clamp(frac, 0, 1), 13, 6);
  ctx.fillStyle = frac < 0.22 ? PALETTE.red : colour; ctx.fill();
}

function minimap(ctx, cx, cy, r, f, target) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#1d6f7a'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  const scale = r / 2200;
  for (let gy = -10; gy <= 10; gy++) for (let gx = -10; gx <= 10; gx++) {
    const wx = gx * 200, wz = gy * 200;
    const h = terrainHeight(wx, wz);
    if (h < 2) continue;
    ctx.fillStyle = h > 200 ? '#c9b8a6' : h > 90 ? '#4a8a52' : '#67b364';
    ctx.fillRect(cx + wx * scale - 5, cy + wz * scale - 5, 10, 10);
  }
  // Runway tick and target pulse.
  const rw = WORLD.runway;
  ctx.save();
  ctx.translate(cx + rw.x * scale, cy + rw.z * scale); ctx.rotate(-rw.heading);
  ctx.fillStyle = '#fff6e3'; ctx.fillRect(-2, -13, 4, 26);
  ctx.restore();
  if (target) {
    const tx = cx + target.x * scale, ty = cy + target.z * scale;
    ctx.beginPath(); ctx.arc(tx, ty, 7 + Math.sin(performance.now() / 220) * 2, 0, Math.PI * 2);
    ctx.strokeStyle = PALETTE.gold; ctx.lineWidth = 3; ctx.stroke();
  }
  // Aircraft arrow.
  ctx.save();
  ctx.translate(cx + f.x * scale, cy + f.z * scale); ctx.rotate(f.heading);
  ctx.fillStyle = PALETTE.orange;
  ctx.beginPath(); ctx.moveTo(0, 11); ctx.lineTo(-7, -8); ctx.lineTo(0, -3); ctx.lineTo(7, -8); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = PALETTE.panelEdge; ctx.lineWidth = 2; ctx.stroke();
  text(ctx, 'N', cx, cy - r - 7, 14, PALETTE.cream, 'center', 800);
}

// Sleek glass HUD in the concept layout: ALT top-left, compass top-centre,
// SPD top-right, aircraft card bottom-left, rings counter bottom-right.
function glassPanel(ctx, x, y, w, h, skew = 10) {
  ctx.beginPath();
  ctx.moveTo(x + skew, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - skew, y + h); ctx.lineTo(x, y + h);
  ctx.closePath();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, 'rgba(20,32,48,0.82)'); g.addColorStop(1, 'rgba(10,18,30,0.78)');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(190,230,240,0.4)'; ctx.lineWidth = 1.3; ctx.stroke();
}

export function drawHud(ctx, state) {
  const { f, mission, missionIndex, progress, score, target, message, warn, ringsTotal } = state;
  const altM = Math.max(0, Math.round(f.y * 4.1333));
  const spdKmh = Math.round(f.speed * 2.11);
  const deg = headingDegrees(f);

  // ALT, top-left.
  glassPanel(ctx, 22, 22, 196, 82);
  text(ctx, '▲ ALT', 44, 50, 15, 'rgba(255,246,227,0.85)', 'left', 800);
  text(ctx, altM.toLocaleString('en-US'), 44, 92, 38, PALETTE.cream, 'left', 800);
  ctx.font = '800 38px system-ui, sans-serif';
  text(ctx, 'm', 52 + ctx.measureText(altM.toLocaleString('en-US')).width, 92, 20, 'rgba(255,246,227,0.8)', 'left', 700);
  ctx.fillStyle = PALETTE.teal; ctx.fillRect(44, 98, 120, 3);

  // SPD, top-right, with a little gauge arc and segment bar.
  glassPanel(ctx, W - 218, 22, 196, 82);
  text(ctx, 'SPD', W - 196, 50, 15, 'rgba(255,246,227,0.85)', 'left', 800);
  ctx.beginPath(); ctx.arc(W - 182, 78, 17, Math.PI * 0.85, Math.PI * 2.15);
  ctx.strokeStyle = 'rgba(255,246,227,0.75)'; ctx.lineWidth = 3; ctx.stroke();
  const needle = Math.PI * 0.85 + clamp(f.speed / 150, 0, 1) * Math.PI * 1.3;
  ctx.beginPath(); ctx.moveTo(W - 182, 78);
  ctx.lineTo(W - 182 + Math.cos(needle) * 13, 78 + Math.sin(needle) * 13);
  ctx.strokeStyle = PALETTE.gold; ctx.lineWidth = 3; ctx.stroke();
  text(ctx, String(spdKmh), W - 152, 92, 38, PALETTE.cream, 'left', 800);
  ctx.font = '800 38px system-ui, sans-serif';
  text(ctx, 'km/h', W - 144 + ctx.measureText(String(spdKmh)).width, 92, 17, 'rgba(255,246,227,0.8)', 'left', 700);

  // Compass strip, top-centre, slim and translucent.
  const cw = 460, cx0 = W / 2 - cw / 2;
  glassPanel(ctx, cx0, 26, cw, 34, 14);
  ctx.save();
  ctx.beginPath(); ctx.rect(cx0 + 8, 28, cw - 16, 30); ctx.clip();
  for (let d = -70; d <= 70; d += 5) {
    let heading = Math.round((deg + d) / 5) * 5;
    const px = W / 2 + (heading - deg) * 3.1;
    heading = ((heading % 360) + 360) % 360;
    if (heading % 45 === 0) text(ctx, compassPoint(heading), px, 50, 16, PALETTE.cream, 'center', 800);
    else { ctx.fillStyle = 'rgba(255,246,227,0.5)'; ctx.fillRect(px - 1, 42, 2, 8); }
  }
  ctx.restore();
  ctx.fillStyle = PALETTE.orange;
  ctx.beginPath();
  ctx.moveTo(W / 2, 18); ctx.lineTo(W / 2 + 9, 30); ctx.lineTo(W / 2, 42); ctx.lineTo(W / 2 - 9, 30);
  ctx.closePath(); ctx.fill();
  text(ctx, 'HDG', W / 2, 78, 13, PALETTE.gold, 'center', 800);
  text(ctx, `${String(Math.round(deg)).padStart(3, '0')}°`, W / 2, 108, 30, PALETTE.cream, 'center', 800);

  // Aircraft card, bottom-left: top-view icon, name, role, boost segments.
  glassPanel(ctx, 22, H - 118, 288, 96, 12);
  ctx.save();
  ctx.translate(74, H - 70); ctx.rotate(-0.5);
  ctx.fillStyle = f.craft.wing;
  ctx.beginPath(); ctx.moveTo(0, -30); ctx.lineTo(7, -4); ctx.lineTo(30, 14); ctx.lineTo(30, 22);
  ctx.lineTo(6, 12); ctx.lineTo(5, 26); ctx.lineTo(14, 34); ctx.lineTo(14, 40); ctx.lineTo(0, 34);
  ctx.lineTo(-14, 40); ctx.lineTo(-14, 34); ctx.lineTo(-5, 26); ctx.lineTo(-6, 12);
  ctx.lineTo(-30, 22); ctx.lineTo(-30, 14); ctx.lineTo(-7, -4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = f.craft.accent; ctx.fillRect(-4, -26, 8, 52);
  ctx.restore();
  text(ctx, f.craft.name.replace(/ [A-Z]-\d$/, ''), 122, H - 82, 23, PALETTE.cream, 'left', 800);
  text(ctx, `— ${f.craft.role} / ${f.craft.ability.replace('Afterburner ', '')}`, 122, H - 58, 15, PALETTE.teal, 'left', 700);
  text(ctx, '⚡ BOOST', 122, H - 34, 12, 'rgba(255,246,227,0.85)', 'left', 800);
  const boostFrac = clamp(1 - f.boostHeat, 0, 1) * clamp(f.fuel / (f.craft.fuel * 0.5), 0, 1);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i / 10 < boostFrac ? '#2ee6c8' : 'rgba(255,246,227,0.18)';
    ctx.fillRect(186 + i * 11, H - 44, 8, 11);
  }
  glassPanel(ctx, 322, H - 66, 76, 30, 6);
  text(ctx, '⇧ SHIFT', 360, H - 46, 13, PALETTE.cream, 'center', 800);
  if (f.hull < 45) text(ctx, `HULL ${Math.round(f.hull)}%`, 122, H - 96, 12, PALETTE.red, 'left', 800);
  if (f.parcels > 0) text(ctx, `▣ ×${f.parcels}`, 268, H - 82, 15, PALETTE.cream, 'left', 800);

  // Rings counter, bottom-right.
  glassPanel(ctx, W - 212, H - 118, 190, 96, 12);
  ctx.beginPath(); ctx.arc(W - 158, H - 72, 24, 0, Math.PI * 2);
  ctx.strokeStyle = PALETTE.gold; ctx.lineWidth = 7;
  ctx.shadowColor = '#ffb84d'; ctx.shadowBlur = 12; ctx.stroke(); ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(W - 158, H - 72, 15, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,224,150,0.8)'; ctx.lineWidth = 3; ctx.stroke();
  const counterLabel = mission.kind === 'rings' ? 'RINGS' : mission.kind === 'parcel' ? 'PARCELS' : 'LANDING';
  text(ctx, counterLabel, W - 44, H - 84, 14, 'rgba(255,246,227,0.85)', 'right', 800);
  text(ctx, `${progress}/${ringsTotal || mission.count}`, W - 44, H - 48, 34, PALETTE.cream, 'right', 800);
  for (let i = 0; i < Math.min(ringsTotal || mission.count, 12); i++) {
    ctx.beginPath(); ctx.arc(W - 176 + i * 14, H - 34, 4, 0, Math.PI * 2);
    ctx.fillStyle = i < progress ? PALETTE.gold : 'rgba(255,246,227,0.25)'; ctx.fill();
  }

  // Target direction arrow, subtle, above the heading readout.
  if (target) {
    const want = Math.atan2(target.x - f.x, target.z - f.z);
    let diff = want - f.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const dist = Math.round(Math.hypot(target.x - f.x, target.z - f.z));
    ctx.save();
    ctx.translate(W / 2, 150); ctx.rotate(diff);
    ctx.fillStyle = PALETTE.gold;
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(-8, 8); ctx.lineTo(0, 3); ctx.lineTo(8, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
    text(ctx, `${dist} m`, W / 2, 176, 12, 'rgba(255,246,227,0.85)', 'center', 700);
  }

  if (warn) {
    const blink = Math.floor(performance.now() / 320) % 2 === 0;
    if (blink) text(ctx, `⚠ ${warn}`, W / 2, H - 150, 24, PALETTE.red, 'center', 800);
  }
  if (message && message.until > performance.now()) {
    ctx.font = '700 17px system-ui, sans-serif';
    const tw = Math.min(560, ctx.measureText(message.text).width + 48);
    glassPanel(ctx, W / 2 - tw / 2, 214, tw, 40, 10);
    text(ctx, message.text, W / 2, 240, 17, PALETTE.cream, 'center', 700);
  }
  // Boost speed lines.
  if (f.boosting) {
    ctx.strokeStyle = 'rgba(255,246,227,0.32)'; ctx.lineWidth = 2;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + performance.now() / 900;
      const r0 = 340 + (i % 3) * 60;
      ctx.beginPath();
      ctx.moveTo(W / 2 + Math.cos(a) * r0, H / 2 + Math.sin(a) * r0 * 0.62);
      ctx.lineTo(W / 2 + Math.cos(a) * (r0 + 74), H / 2 + Math.sin(a) * (r0 + 74) * 0.62);
      ctx.stroke();
    }
  }
  // Gentle vignette.
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.48, W / 2, H / 2, H * 1.0);
  v.addColorStop(0, 'rgba(20,14,24,0)'); v.addColorStop(1, 'rgba(20,14,24,0.26)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

function wrapText(ctx, str, x, y, maxWidth, size, lineHeight) {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'left'; ctx.fillStyle = PALETTE.cream;
  const words = str.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxWidth && line) {
      ctx.fillText(line, x, yy); line = ''; yy += lineHeight;
    }
    line += word + ' ';
  }
  if (line) ctx.fillText(line.trim(), x, yy);
}

export function drawHangar(ctx, aircraft, selected, time) {
  // Dim the sunset scene behind the hangar cards.
  ctx.fillStyle = 'rgba(14,18,34,0.42)'; ctx.fillRect(0, 0, W, H);
  text(ctx, 'KESTREL SKIES', W / 2, 92, 64, PALETTE.cream, 'center', 800);
  text(ctx, '— SUNSET COURIER —', W / 2, 130, 24, PALETTE.gold, 'center', 700);
  text(ctx, 'Choose your aircraft. Every pilot has a role, every aircraft an ability.', W / 2, 166, 18, PALETTE.cream, 'center', 600);

  aircraft.forEach((craft, i) => {
    const x = 86 + i * 376, y = 196, w = 340, h = 404;
    const isSel = i === selected;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 20);
    ctx.fillStyle = isSel ? 'rgba(28,38,58,0.94)' : 'rgba(16,24,36,0.86)'; ctx.fill();
    ctx.strokeStyle = isSel ? PALETTE.gold : 'rgba(255,217,160,0.35)';
    ctx.lineWidth = isSel ? 4 : 1.6; ctx.stroke();
    // Painted side profile of the aircraft.
    const cy = y + 108 + Math.sin(time * 1.6 + i) * 4;
    ctx.fillStyle = craft.wing;
    ctx.beginPath();
    ctx.moveTo(x + 150, cy + 6); ctx.lineTo(x + 96, cy + 52); ctx.lineTo(x + 196, cy + 52); ctx.lineTo(x + 206, cy + 6);
    ctx.closePath(); ctx.fill();
    const bg = ctx.createLinearGradient(x, cy - 30, x, cy + 20);
    bg.addColorStop(0, craft.body); bg.addColorStop(1, craft.accent);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(x + 34, cy);
    ctx.quadraticCurveTo(x + 60, cy - 30, x + 150, cy - 26);
    ctx.quadraticCurveTo(x + 262, cy - 20, x + 306, cy - 2);
    ctx.quadraticCurveTo(x + 262, cy + 16, x + 140, cy + 18);
    ctx.quadraticCurveTo(x + 58, cy + 16, x + 34, cy);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,246,227,0.9)'; ctx.fillRect(x + 52, cy + 4, 228, 3);
    const cg = ctx.createLinearGradient(x + 160, cy - 42, x + 230, cy - 10);
    cg.addColorStop(0, '#bfe0ee'); cg.addColorStop(0.55, craft.canopy); cg.addColorStop(1, '#16283a');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.ellipse(x + 196, cy - 24, 42, 19, -0.12, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = craft.accent; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = 'rgba(255,246,227,0.95)';
    ctx.beginPath(); ctx.moveTo(x + 44, cy - 12); ctx.lineTo(x + 56, cy - 46);
    ctx.lineTo(x + 64, cy - 46); ctx.lineTo(x + 58, cy - 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = craft.wing;
    ctx.beginPath();
    ctx.moveTo(x + 48, cy - 8); ctx.lineTo(x + 30, cy - 58); ctx.lineTo(x + 66, cy - 58); ctx.lineTo(x + 78, cy - 10);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,246,227,0.55)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x + 312, cy - 2, 6, 40, 0, 0, Math.PI * 2); ctx.stroke();

    text(ctx, craft.name, x + w / 2, y + 196, 26, PALETTE.cream, 'center', 800);
    text(ctx, `${craft.role.toUpperCase()} · ${craft.pilot}`, x + w / 2, y + 224, 15, PALETTE.gold, 'center', 700);
    text(ctx, `✦ ${craft.ability} [${craft.abilityKey}]`, x + w / 2, y + 252, 16, PALETTE.teal, 'center', 800);
    wrapText(ctx, craft.blurb, x + 26, y + 282, w - 52, 14.5, 19);
    let sy = y + 322;
    for (const [label, value] of Object.entries(craft.stats)) {
      text(ctx, label, x + 30, sy + 4, 12, '#ffd9a0', 'left', 800);
      for (let p = 0; p < 5; p++) {
        ctx.beginPath(); ctx.roundRect(x + 92 + p * 42, sy - 7, 34, 12, 5);
        ctx.fillStyle = p < value ? craft.body : 'rgba(255,246,227,0.15)'; ctx.fill();
      }
      sy += 21;
    }
    if (isSel) text(ctx, '▶ SELECTED', x + w - 18, y + 30, 14, PALETTE.gold, 'right', 800);
  });

  panel(ctx, W / 2 - 470, H - 96, 940, 72, 14);
  text(ctx, 'Mouse steers · W/S throttle · A/D bank · SHIFT boost · SPACE drop parcel · F flare · C camera · P pause', W / 2, H - 62, 17, PALETTE.cream, 'center', 700);
  text(ctx, 'Click a card or press 1–3, then ENTER to take off into the golden hour', W / 2, H - 36, 16, PALETTE.gold, 'center', 700);
}

export function drawResult(ctx, title, lines, accent) {
  ctx.fillStyle = 'rgba(14,18,34,0.55)'; ctx.fillRect(0, 0, W, H);
  panel(ctx, W / 2 - 360, H / 2 - 190, 720, 380, 22);
  text(ctx, title, W / 2, H / 2 - 104, 46, accent, 'center', 800);
  lines.forEach((line, i) => text(ctx, line, W / 2, H / 2 - 40 + i * 38, 21, PALETTE.cream, 'center', 600));
  text(ctx, 'Press ENTER to fly again · H for hangar', W / 2, H / 2 + 140, 17, PALETTE.gold, 'center', 700);
}
