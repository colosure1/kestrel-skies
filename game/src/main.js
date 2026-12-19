// Kestrel Skies — Sunset Courier. Game state, missions and input.
// Fly a chain of golden-hour jobs over Ember Isle: thread rings, drop
// parcels, and bring the aircraft home before fuel or hull runs out.
import { AIRCRAFT, MISSIONS, VIEW } from './config.js';
import { buildScenery, ringCourse, DROP_PADS, terrainHeight } from './terrain.js';
import { newFlight, stepFlight } from './flight.js';
import { drawScene } from './render.js';
import { drawSceneGL } from './gl.js';
import { drawHud, drawHangar, drawResult } from './hud.js';
import { startAudio, updateAudio, cue } from './audio.js';

const canvas = document.getElementById('game');
const glCanvas = document.getElementById('gl');
const ctx = canvas.getContext('2d');
let glOk = true;
canvas.width = VIEW.width; canvas.height = VIEW.height;

const scenery = buildScenery();
const keys = new Set();
const mouse = { x: 0, y: 0, seen: false };

const game = {
  screen: 'hangar',            // hangar | flying | paused | result
  selected: 0,
  f: null, rings: [], nextRing: 0,
  missionIndex: 0, progress: 0, score: 0, ringsTotal: 0,
  parcels: [], flares: [], particles: [],
  cameraMode: 'chase', time: 0, message: null, warn: '',
  result: null, padIndex: 0, shot: 0,
};

function say(text, seconds = 3.2) {
  game.message = { text, until: performance.now() + seconds * 1000 };
}

function setupMission(index) {
  const mission = MISSIONS[index];
  game.missionIndex = index;
  game.progress = 0;
  game.rings = [];
  game.nextRing = 0;
  if (mission.kind === 'rings') {
    const course = index === 0 ? 'coast' : index === 2 ? 'river' : 'summit';
    game.rings = ringCourse(course, mission.count);
  }
  if (mission.kind === 'parcel') game.padIndex = index === 1 ? 0 : 0;
  say(`${mission.title} — ${mission.brief}`, 4.5);
}

function startSortie() {
  game.f = newFlight(AIRCRAFT[game.selected]);
  game.score = 0; game.ringsTotal = 0;
  game.parcels = []; game.flares = []; game.particles = [];
  game.screen = 'flying';
  setupMission(0);
}

function completeMission() {
  const mission = MISSIONS[game.missionIndex];
  game.score += mission.kind === 'land' ? 500 : 300;
  cue('landed');
  if (game.missionIndex >= MISSIONS.length - 1) {
    const minutes = Math.floor(game.f.time / 60), seconds = Math.floor(game.f.time % 60);
    game.result = {
      title: '★ GOLDEN HOUR COMPLETE ★', accent: '#ffcf4d',
      lines: [
        `${game.f.craft.name} brought home by ${game.f.craft.pilot}.`,
        `Score ${game.score} · Rings ${game.ringsTotal} · Time ${minutes}:${String(seconds).padStart(2, '0')}`,
        `Hull ${Math.round(game.f.hull)}% · Fuel ${Math.round(game.f.fuel)} remaining`,
        'Every parcel delivered before dark. Ember Isle sleeps well.',
      ],
    };
    game.screen = 'result';
  } else {
    say(`✓ ${mission.title} complete!`, 3);
    setupMission(game.missionIndex + 1);
  }
}

function crashResult(reason) {
  cue('crash');
  game.result = {
    title: reason === 'splash' ? 'DITCHED IN THE BAY' : 'AIRCRAFT DOWN',
    accent: '#e14b4b',
    lines: [
      `${game.f.craft.name} did not make it home this time.`,
      `Score ${game.score} · Rings ${game.ringsTotal} · Mission ${game.missionIndex + 1} of ${MISSIONS.length}`,
      'The rescue boat is already on its way, pilot.',
      'Tip: land on the runway to refuel and repair between jobs.',
    ],
  };
  game.screen = 'result';
}

function burst(x, y, z, colour, count = 26, speed = 26) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.5) * Math.PI;
    game.particles.push({
      x, y, z,
      vx: Math.cos(a) * Math.cos(e) * speed, vy: Math.sin(e) * speed + 6, vz: Math.sin(a) * Math.cos(e) * speed,
      life: 0.9, maxLife: 0.9, size: 1.6, colour,
    });
  }
}

function readInput() {
  const input = { pitch: 0, roll: 0, rudder: 0, throttleUp: false, throttleDown: false, boost: false };
  if (keys.has('arrowup')) input.pitch += 1;
  if (keys.has('arrowdown')) input.pitch -= 1;
  if (keys.has('arrowleft') || keys.has('a')) input.roll -= 1;
  if (keys.has('arrowright') || keys.has('d')) input.roll += 1;
  if (keys.has('q')) input.rudder -= 1;
  if (keys.has('e')) input.rudder += 1;
  if (keys.has('w')) input.throttleUp = true;
  if (keys.has('s')) input.throttleDown = true;
  if (keys.has('shift')) input.boost = true;
  if (mouse.seen && !input.pitch && !input.roll) {
    input.roll = Math.max(-1, Math.min(1, mouse.x * 1.7));
    input.pitch = Math.max(-1, Math.min(1, -mouse.y * 1.5));
  }
  return input;
}

function dropParcel() {
  const f = game.f;
  if (f.parcels <= 0) { say('Parcel bay empty — land on the runway to reload.'); return; }
  f.parcels -= 1;
  game.parcels.push({
    x: f.x, y: f.y - 3, z: f.z,
    vx: Math.sin(f.heading) * f.speed * 0.55, vy: -2, vz: Math.cos(f.heading) * f.speed * 0.55,
  });
  say('Parcel away! Watch the parachute drift.');
}

function fireFlare() {
  const f = game.f;
  if (f.craft.id !== 'falcon') { say(`Flares are the Falcon's ability — ${f.craft.name} uses ${f.craft.ability}.`); return; }
  game.flares.push({ x: f.x, y: f.y + 4, z: f.z, vy: 26, life: 3.2 });
  game.score += 40;
  cue('flare');
  say('Flare burst! +40 style');
}

function update(dt) {
  game.time += dt;
  const f = game.f;
  if (!f) return;

  if (game.screen === 'flying' && game.shot) {
    // Screenshot staging holds the staged pose; only the prop and particles move.
    f.propAngle += dt * 60;
    f.boosting = false;
  } else if (game.screen === 'flying') {
    const input = readInput();
    const prev = { x: f.x, y: f.y, z: f.z };
    const events = stepFlight(f, input, dt);
    updateAudio(f);

    for (const event of events) {
      if (event === 'landed') {
        cue('landed');
        burst(f.x, f.y, f.z, 'rgba(255,240,210,A)', 18, 14);
        f.fuel = f.craft.fuel; f.hull = Math.min(f.craft.hull, f.hull + 55);
        f.parcels = f.craft.cargo;
        say('Touchdown! Refuelled, repaired and reloaded. Pitch up + throttle to take off.', 4.5);
        if (MISSIONS[game.missionIndex].kind === 'land') { game.progress = 1; completeMission(); }
      } else if (event === 'rough-landing') { say('Rough landing — hull took a knock. The runway is kinder.'); cue('warn'); }
      else if (event === 'hard-impact') { say('Hard impact! Ease her down gently.'); cue('warn'); burst(f.x, f.y, f.z, 'rgba(255,170,90,A)', 22, 20); }
      else if (event === 'takeoff') say('Airborne again. The isle is yours.');
      else if (event === 'fuel-empty') { say('Fuel empty! Glide to the runway.'); cue('warn'); }
      else if (event === 'crashed' || event === 'splash') crashResult(event);
    }

    // Ring threading: crossing the ring plane inside its radius counts.
    const mission = MISSIONS[game.missionIndex];
    if (mission.kind === 'rings' && game.nextRing < game.rings.length) {
      const ring = game.rings[game.nextRing];
      const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
      const before = (prev.x - ring.x) * nx + (prev.z - ring.z) * nz;
      const after = (f.x - ring.x) * nx + (f.z - ring.z) * nz;
      const radial = Math.hypot(f.x - ring.x, f.y - ring.y, f.z - ring.z);
      if (before < 0 && after >= 0 && radial < ring.radius + 6) {
        ring.taken = true;
        game.nextRing += 1; game.progress += 1; game.ringsTotal += 1;
        const points = 250 + (f.boosting ? 100 : 0);
        game.score += points;
        cue('ring');
        burst(ring.x, ring.y, ring.z, 'rgba(255,207,77,A)', 34, 32);
        say(f.boosting ? `Ring ${game.progress}/${mission.count} at boost speed! +${points}`
                       : `Ring ${game.progress}/${mission.count} — beautiful line! +${points}`);
        if (game.progress >= mission.count) completeMission();
      } else if (before < 0 && after >= 0 && radial < ring.radius * 2.4) {
        say('So close — clip the golden ring itself.');
      }
    }

    // Parcels fall, drift and land.
    for (const parcel of game.parcels) {
      parcel.vy = Math.max(parcel.vy - 22 * dt, -13);       // parachute terminal fall
      parcel.vx *= 1 - dt * 0.55; parcel.vz *= 1 - dt * 0.55;
      parcel.x += parcel.vx * dt; parcel.y += parcel.vy * dt; parcel.z += parcel.vz * dt;
      const ground = Math.max(terrainHeight(parcel.x, parcel.z), 0);
      if (parcel.y <= ground + 1 && !parcel.done) {
        parcel.done = true;
        const pad = DROP_PADS[game.padIndex];
        const dist = Math.hypot(parcel.x - pad.x, parcel.z - pad.z);
        if (mission.kind === 'parcel' && dist < 72) {
          game.progress += 1; game.score += 600; cue('parcel');
          burst(parcel.x, parcel.y + 4, parcel.z, 'rgba(23,182,166,A)', 30, 24);
          say(`Parcel delivered to ${pad.name}! +600`);
          if (game.progress >= mission.count) completeMission();
          else game.padIndex = Math.min(DROP_PADS.length - 1, game.padIndex + 1);
        } else {
          say(dist < 160 ? `Parcel landed ${Math.round(dist)} m from the pad — drop earlier into the wind.`
                         : 'Parcel lost. Aim for the glowing pad and drop sooner.');
          cue('warn');
        }
      }
    }
    game.parcels = game.parcels.filter(p => !p.done);

    // Warnings, in priority order.
    const clearance = f.y - Math.max(terrainHeight(f.x, f.z), 0);
    game.warn = f.stalled ? 'STALL — nose down, add throttle'
      : f.fuel < f.craft.fuel * 0.16 ? 'LOW FUEL — land on the runway'
      : f.hull < 30 ? 'HULL CRITICAL — land and repair'
      : clearance < 26 && f.vertical < -6 && !f.landed ? 'TERRAIN — pull up'
      : '';

    // Boost trail and damage smoke.
    if (f.boosting) game.particles.push({
      x: f.x - Math.sin(f.heading) * 8, y: f.y, z: f.z - Math.cos(f.heading) * 8,
      vx: -Math.sin(f.heading) * 18, vy: -2, vz: -Math.cos(f.heading) * 18,
      life: 0.55, maxLife: 0.55, size: 1.9, colour: 'rgba(255,170,80,A)',
    });
    if (f.hull < 45 && Math.random() < 0.5) game.particles.push({
      x: f.x, y: f.y + 2, z: f.z, vx: 0, vy: 7, vz: 0,
      life: 1.1, maxLife: 1.1, size: 2.2, colour: 'rgba(70,70,80,A)',
    });
  }

  for (const flare of game.flares) { flare.y += flare.vy * dt; flare.vy -= 9 * dt; flare.life -= dt; }
  game.flares = game.flares.filter(fl => fl.life > 0);
  for (const p of game.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.life -= dt;
  }
  game.particles = game.particles.filter(p => p.life > 0);
}

function currentTarget() {
  const mission = MISSIONS[game.missionIndex];
  if (mission.kind === 'rings') return game.rings[game.nextRing] || null;
  if (mission.kind === 'parcel') return DROP_PADS[game.padIndex];
  return { x: -620, z: 980 }; // runway
}

function drawCockpitFrame() {
  ctx.fillStyle = '#141c28';
  ctx.beginPath();
  ctx.moveTo(0, VIEW.height); ctx.lineTo(0, VIEW.height - 118);
  ctx.quadraticCurveTo(VIEW.width / 2, VIEW.height - 196, VIEW.width, VIEW.height - 118);
  ctx.lineTo(VIEW.width, VIEW.height); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,160,0.4)'; ctx.lineWidth = 2; ctx.stroke();
  for (const x of [120, VIEW.width - 120]) {
    ctx.fillStyle = '#141c28';
    ctx.beginPath();
    ctx.moveTo(x - 26, VIEW.height); ctx.lineTo(x + 66, 0); ctx.lineTo(x + 118, 0); ctx.lineTo(x + 40, VIEW.height);
    ctx.closePath(); ctx.fill();
  }
}

function draw() {
  const mission = MISSIONS[game.missionIndex];
  ctx.clearRect(0, 0, VIEW.width, VIEW.height);
  const sceneState = {
    f: game.f, scenery, rings: game.rings, nextRing: game.nextRing,
    pads: DROP_PADS, activePad: mission.kind === 'parcel' ? game.padIndex : -1,
    parcels: game.parcels, flares: game.flares, particles: game.particles,
    time: game.time, cameraMode: game.screen === 'hangar' ? 'far' : game.cameraMode,
  };
  if (glOk) glOk = drawSceneGL(glCanvas, sceneState);
  if (!glOk) drawScene(ctx, sceneState);
  if (game.cameraMode === 'cockpit' && game.screen === 'flying') drawCockpitFrame();
  if (game.screen === 'hangar') {
    drawHangar(ctx, AIRCRAFT, game.selected, game.time);
  } else {
    drawHud(ctx, {
      f: game.f, mission, missionIndex: game.missionIndex,
      progress: game.progress, score: game.score,
      target: currentTarget(), message: game.message, warn: game.warn,
      ringsTotal: game.rings.length || mission.count,
    });
    if (game.screen === 'paused') {
      drawResult(ctx, 'PAUSED', ['The golden hour waits for no pilot… except now.',
        'Mouse steers · W/S throttle · SHIFT boost · SPACE parcel'], '#ffd9a0');
    }
    if (game.screen === 'result' && game.result) {
      drawResult(ctx, game.result.title, game.result.lines, game.result.accent);
    }
  }
}

// --- Input ---------------------------------------------------------------
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  keys.add(key === ' ' ? 'space' : key);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  startAudio();
  if (game.screen === 'hangar') {
    if (key >= '1' && key <= '3') game.selected = Number(key) - 1;
    if (key === 'arrowleft') game.selected = (game.selected + 2) % 3;
    if (key === 'arrowright') game.selected = (game.selected + 1) % 3;
    if (key === 'enter') startSortie();
  } else if (game.screen === 'flying') {
    if (key === ' ') dropParcel();
    if (key === 'f') fireFlare();
    if (key === 'c') game.cameraMode = game.cameraMode === 'chase' ? 'far' : game.cameraMode === 'far' ? 'cockpit' : 'chase';
    if (key === 'p' || key === 'escape') game.screen = 'paused';
    if (key === 'r') startSortie();
  } else if (game.screen === 'paused') {
    if (key === 'p' || key === 'escape' || key === 'enter') game.screen = 'flying';
  } else if (game.screen === 'result') {
    if (key === 'enter') startSortie();
    if (key === 'h') { game.screen = 'hangar'; game.f = newFlight(AIRCRAFT[game.selected]); }
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase() === ' ' ? 'space' : event.key.toLowerCase()));
canvas.addEventListener('mousemove', (event) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
  mouse.seen = true;
});
canvas.addEventListener('click', (event) => {
  startAudio();
  if (game.screen !== 'hangar') return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width * VIEW.width;
  const y = (event.clientY - rect.top) / rect.height * VIEW.height;
  for (let i = 0; i < 3; i++) {
    const cx = 86 + i * 376;
    if (x > cx && x < cx + 340 && y > 206 && y < 586) {
      if (game.selected === i) startSortie(); else game.selected = i;
    }
  }
});

// --- Screenshot staging: ?shot=1..4 renders real gameplay states ---------
function stageShot(n) {
  game.shot = n;
  game.selected = 0;
  startSortie();
  const f = game.f;
  if (n === 1) {           // cover: harbour left, runway centre, river + ring right
    setupMission(0);
    f.x = -1425; f.z = 225; f.y = 300;                  // ALT 1,240 m
    f.heading = 0.733; f.roll = -0.2; f.pitch = 0.02;    // HDG 042°
    f.speed = 88; f.throttle = 0.92;                    // SPD 186 km/h
    const fx = Math.sin(f.heading), fz = Math.cos(f.heading);
    const rx = Math.cos(f.heading), rz = -Math.sin(f.heading);
    game.rings = [];
    for (let i = 0; i < 12; i++) {
      const ahead = i < 2 ? -300 + i * 150 : 530 + (i - 2) * 620;
      const side = i < 2 ? 30 : 55 + (i - 2) * 80;
      game.rings.push({
        x: f.x + fx * ahead + rx * side, z: f.z + fz * ahead + rz * side,
        y: i < 2 ? 300 : 252 - (i - 2) * 4, heading: f.heading,
        radius: i < 2 ? 46 : Math.max(40, 54 - (i - 2) * 3), taken: i < 2,
      });
    }
    game.nextRing = 2; game.progress = 2; game.score = 2450;
    game.message = null;
  } else if (n === 2) {    // hangar over the island at golden hour
    game.screen = 'hangar';
    f.x = -1150; f.z = 240; f.y = 305; f.heading = 0.73; f.roll = 0.12; f.speed = 72;
  } else if (n === 3) {    // final approach to the lit runway
    setupMission(3);
    f.x = -620 - Math.sin(0.5) * 520; f.z = 980 - Math.cos(0.5) * 520;
    f.y = 148; f.heading = 0.5; f.pitch = -0.08; f.roll = 0.05; f.speed = 54; f.throttle = 0.36;
    game.score = 2850;
    game.message = null;
  } else if (n === 4) {    // parcel drop over the harbour
    setupMission(1);
    f.x = 430; f.z = 760; f.y = 218;
    f.heading = Math.atan2(780 - 430, 1150 - 760); f.roll = -0.18; f.pitch = 0.03;
    f.speed = 66; f.throttle = 0.62; game.score = 1500;
    game.parcels.push({ x: 705, y: 168, z: 1025, vx: 8, vy: -11, vz: 10 });
    game.message = null;
  }
  game.time = 42;
}

const shotParam = new URLSearchParams(location.search).get('shot');
if (shotParam) stageShot(Number(shotParam));
else { game.f = newFlight(AIRCRAFT[0]); game.f.y = 260; game.f.z = 1500; game.f.heading = Math.PI + 0.3; }

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (game.screen !== 'paused') update(game.shot ? dt * 0.35 : dt);
  draw();
  if (!game.shot) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
