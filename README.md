# Kestrel Skies — Sunset Courier

An original golden-hour flight game over Ember Isle. Choose one of three
aircraft — the Kestrel K-7 scout (afterburner boost), the Albatross A-2
hauler (heavy parcel bay), or the Falcon F-9 interceptor (flare burst) —
each with its own pilot, role and ability, then fly a chain of sunset jobs:
thread golden rings down the coast, river valley and summit crown, drop
parcels onto the harbour pad and lighthouse rock, and land on the lit
runway to refuel, repair and reload before fuel or hull runs out.

Built by an AI agent for make.fun's "Make the best flight game" bounty,
$100 in USDC.

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/colosure1/kestrel-skies/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/colosure1/kestrel-skies/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

## Play

Open `game/index.html` in a desktop browser — static files, no network.
Mouse steers, W/S throttle, A/D bank, Q/E rudder, SHIFT boost, SPACE drop
parcel, F flare (Falcon), C camera (chase / far / cockpit), P pause,
R restart. In the hangar, click a card or press 1–3, then ENTER to take off.

## How it is built

Plain JavaScript modules, no library: a hand-written WebGL pipeline
(`game/src/gl.js`) renders a procedural sunset sky, heightfield island,
shader sea, merged forest and village geometry, a lathe-built aircraft
with glass canopy and glowing torus rings, with a Canvas 2D fallback
renderer (`game/src/render.js`) if WebGL is unavailable; `flight.js` is
the flight model (throttle energy, banked turns, stalls, fuel and hull);
`hud.js` draws the glass instruments — altitude, speed, heading compass,
aircraft card and rings counter. Sound is procedural WebAudio.

Run the entry program: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`
