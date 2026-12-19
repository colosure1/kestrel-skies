// Kestrel Skies — Sunset Courier: roster, palette and mission table.
// Every aircraft is an original design with a role and one signature ability
// that changes how a sortie is flown, not just its numbers.

export const VIEW = { width: 1280, height: 720, fov: 1.04 };

export const PALETTE = {
  skyTop: '#4a7fb8', skyMid: '#a8a8c8', skyLow: '#f7b267', horizon: '#ffe3ae',
  sun: '#fff6d8', sea: '#1595a3', seaDeep: '#0b6e8c', foam: '#d8f4ec',
  sand: '#eed49a', grass: '#63b34c', grassDark: '#3f8a44', forest: '#256b3a',
  rock: '#9a7d68', rockDark: '#6e5648', snow: '#f7f2e8',
  gold: '#ffcf4d', goldGlow: 'rgba(255,190,60,0.55)',
  ink: '#17202b', panel: 'rgba(13,22,34,0.78)', panelEdge: 'rgba(190,230,240,0.45)',
  cream: '#fff6e3', teal: '#0e8a94', orange: '#f2762e', red: '#e14b4b',
};

export const AIRCRAFT = [
  {
    id: 'kestrel', name: 'KESTREL K-7', role: 'Scout', pilot: 'Mira Vale',
    ability: 'Afterburner Boost', abilityKey: 'SHIFT',
    blurb: 'A nimble sunset scout. Boost through tight ring lines and climb out of trouble.',
    body: '#ee5a12', wing: '#ee5a12', accent: '#075e6e', canopy: '#40657f',
    maxSpeed: 96, accel: 26, turn: 1.25, climb: 1.1, fuel: 100, hull: 100,
    boost: 1.9, cargo: 1, stats: { SPD: 4, TURN: 5, CARGO: 2, ARMOR: 3 },
  },
  {
    id: 'albatross', name: 'ALBATROSS A-2', role: 'Hauler', pilot: 'Jonas Pru',
    ability: 'Heavy Parcel Bay', abilityKey: 'SPACE',
    blurb: 'A steady harbour hauler. Carries three parcels and shrugs off rough landings.',
    body: '#2e7fb8', wing: '#f2c14e', accent: '#fff6e3', canopy: '#40657f',
    maxSpeed: 74, accel: 18, turn: 0.82, climb: 0.85, fuel: 150, hull: 160,
    boost: 1.35, cargo: 3, stats: { SPD: 2, TURN: 2, CARGO: 5, ARMOR: 5 },
  },
  {
    id: 'falcon', name: 'FALCON F-9', role: 'Interceptor', pilot: 'Sable Quinn',
    ability: 'Flare Burst', abilityKey: 'F',
    blurb: 'A fast twilight interceptor. Flares light the course and bank extra style points.',
    body: '#7e4fa3', wing: '#e14b4b', accent: '#ffd9a0', canopy: '#3a5470',
    maxSpeed: 122, accel: 34, turn: 1.05, climb: 1.3, fuel: 82, hull: 78,
    boost: 1.6, cargo: 1, stats: { SPD: 5, TURN: 4, CARGO: 1, ARMOR: 2 },
  },
];

// A sortie is a chain of jobs. Rings teach the line, parcels teach the drop,
// and every sortie ends with a landing decision: fuel and hull are finite.
export const MISSIONS = [
  { kind: 'rings', count: 6, title: 'Golden Hour Run', brief: 'Thread 6 golden rings over Ember Isle.' },
  { kind: 'parcel', count: 1, title: 'Harbour Post', brief: 'Drop a parcel on the glowing harbour pad (SPACE).' },
  { kind: 'rings', count: 8, title: 'Riverline Slalom', brief: '8 rings down the river valley. Mind the cliffs.' },
  { kind: 'land', count: 1, title: 'Home Before Dark', brief: 'Land gently on the runway to refuel and repair.' },
  { kind: 'rings', count: 10, title: 'Crown of the Isle', brief: '10 rings around the summit. Boost is your friend.' },
  { kind: 'parcel', count: 2, title: 'Last Light Delivery', brief: 'Two parcels: harbour pad, then the lighthouse rock.' },
  { kind: 'land', count: 1, title: 'Final Approach', brief: 'Bring her home. A smooth touchdown wins the day.' },
];

export const WORLD = {
  size: 4200,          // island playfield is size x size metres, centred on 0,0
  seaLevel: 0,
  ceiling: 620,
  runway: { x: -620, z: 980, heading: 0.5, length: 560, width: 46 },
  harbour: { x: 780, z: 1150 },
  lighthouse: { x: 1480, z: -1240 },
};
