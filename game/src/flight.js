// Flight model: arcade-true. Throttle sets energy, pitch trades speed for
// height, bank turns the nose, and a stall drops it. Fuel and hull turn
// every sortie into decisions about when to land.
import { WORLD } from './config.js';
import { terrainHeight } from './terrain.js';

export function newFlight(aircraft) {
  return {
    craft: aircraft,
    x: -620, y: 190, z: 1750,          // south of the runway, island ahead
    heading: Math.PI,                  // facing -z, toward the summit
    pitch: 0, roll: 0,
    speed: 58, throttle: 0.62, vertical: 0,
    fuel: aircraft.fuel, hull: aircraft.hull,
    boostHeat: 0, boosting: false, stalled: false,
    landed: false, crashed: false, splash: false,
    parcels: aircraft.cargo, propAngle: 0, time: 0,
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function stepFlight(f, input, dt) {
  if (f.crashed) return [];
  const events = [];
  const c = f.craft;
  f.time += dt;
  f.propAngle += dt * (14 + f.throttle * 46 + (f.boosting ? 30 : 0));

  // Throttle and boost.
  if (input.throttleUp) f.throttle = clamp(f.throttle + dt * 0.55, 0, 1);
  if (input.throttleDown) f.throttle = clamp(f.throttle - dt * 0.55, 0, 1);
  f.boosting = input.boost && f.fuel > 0 && f.boostHeat < 1;
  f.boostHeat = clamp(f.boostHeat + dt * (f.boosting ? 0.34 : -0.22), 0, 1);

  const targetSpeed = (16 + f.throttle * (c.maxSpeed - 16)) * (f.boosting ? c.boost : 1);
  const accel = c.accel * (targetSpeed > f.speed ? 1 : 0.7);
  f.speed += clamp(targetSpeed - f.speed, -accel * dt, accel * dt);
  f.speed -= Math.sin(f.pitch) * 21 * dt;              // climb costs speed
  f.speed = clamp(f.speed, 0, c.maxSpeed * 1.65);

  // Attitude: mouse or keys ask for pitch/roll, the airframe answers with lag.
  const authority = clamp(f.speed / 46, 0.25, 1.15);
  const wantPitch = clamp(input.pitch, -1, 1) * 0.62 * c.climb;
  const wantRoll = clamp(input.roll, -1, 1) * 1.05;
  f.pitch = lerp(f.pitch, wantPitch, 1 - Math.exp(-dt * 3.2 * authority));
  f.roll = lerp(f.roll, wantRoll, 1 - Math.exp(-dt * 3.8 * authority));

  f.stalled = f.speed < 30 && !f.landed;
  if (f.stalled) f.pitch = lerp(f.pitch, -0.5, 1 - Math.exp(-dt * 1.6));

  // Coordinated turn from bank, plus a little rudder.
  f.heading += (Math.tan(f.roll) * 9.8 / Math.max(24, f.speed)) * c.turn * dt
             + input.rudder * 0.22 * dt;

  const lift = clamp((f.speed - 26) / 30, 0, 1);
  f.vertical = Math.sin(f.pitch) * f.speed * lift - (1 - lift) * 13;
  f.x += Math.sin(f.heading) * Math.cos(f.pitch) * f.speed * dt;
  f.z += Math.cos(f.heading) * Math.cos(f.pitch) * f.speed * dt;
  f.y += f.vertical * dt;
  f.y = Math.min(f.y, WORLD.ceiling);

  // Fuel: cruise sips, boost gulps.
  if (!f.landed) f.fuel = Math.max(0, f.fuel - dt * (0.32 + f.throttle * 0.75 + (f.boosting ? 2.6 : 0)));
  if (f.fuel <= 0) { f.throttle = 0; if (!f.outOfFuel) { f.outOfFuel = true; events.push('fuel-empty'); } }

  // Ground contact: runway landing, rough landing, or crash.
  const ground = Math.max(terrainHeight(f.x, f.z), WORLD.seaLevel);
  const clearance = f.y - ground;
  if (clearance <= 3.2) {
    const onRunway = runwayCheck(f);
    const gentle = f.vertical > -9 && Math.abs(f.roll) < 0.35 && f.speed < 62;
    if (ground <= 1.2 && !onRunway) {
      f.crashed = true; f.splash = true; f.y = 1.2; events.push('splash');
    } else if (onRunway && gentle) {
      if (!f.landed) events.push('landed');
      f.landed = true; f.y = ground + 3.2; f.vertical = 0;
      f.speed = Math.max(0, f.speed - dt * 26);
      f.pitch = lerp(f.pitch, 0, dt * 4); f.roll = lerp(f.roll, 0, dt * 4);
      if (f.speed > 34 && input.pitch > 0.55) { f.landed = false; f.y += 6; events.push('takeoff'); }
    } else if (gentle && f.speed < 44) {
      if (!f.landed) { f.hull -= 12; events.push('rough-landing'); }
      f.landed = true; f.y = ground + 3.2; f.speed = Math.max(0, f.speed - dt * 34);
      if (f.speed > 36 && input.pitch > 0.55) { f.landed = false; f.y += 7; events.push('takeoff'); }
    } else {
      f.hull -= 34 + Math.max(0, -f.vertical) * 2.2;
      events.push('hard-impact');
      if (f.hull <= 0 || f.vertical < -26) { f.crashed = true; f.y = ground + 2; events.push('crashed'); }
      else { f.y = ground + 9; f.vertical = Math.abs(f.vertical) * 0.3; f.speed *= 0.72; }
    }
  } else if (clearance > 14) {
    f.landed = false;
  }
  if (f.hull <= 0 && !f.crashed) { f.crashed = true; events.push('crashed'); }
  return events;
}

export function runwayCheck(f) {
  const rw = WORLD.runway;
  const dx = f.x - rw.x, dz = f.z - rw.z;
  const along = dx * Math.sin(rw.heading) + dz * Math.cos(rw.heading);
  const across = dx * Math.cos(rw.heading) - dz * Math.sin(rw.heading);
  return Math.abs(along) < rw.length / 2 && Math.abs(across) < rw.width / 2 + 6;
}

export function headingDegrees(f) {
  const deg = (f.heading * 180 / Math.PI) % 360;
  return (deg + 360) % 360;
}

export function compassPoint(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}
