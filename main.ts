// Kestrel Skies entrypoint (Node 22, standard library only).
// Hands the game in: copies game/ and screenshots/ from beside this file to
// the output directory and writes dossier.json there with the vendored
// make.fun library, after checking the entry against the scorer's caps so a
// local run fails loudly instead of a submitted one failing silently.
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The caps the scorer enforces: at most 4 screenshots of 256 KiB, a game of
// at most 993 entries and 48 MiB, and a 160 KiB dossier text budget.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function countTree(dir: string): { files: number; bytes: number } {
  let files = 0, bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = countTree(path);
      files += sub.files; bytes += sub.bytes;
    } else {
      files += 1; bytes += statSync(path).size;
    }
  }
  return { files, bytes };
}

const problems: string[] = [];
const gameDir = join(here, 'game');
if (!existsSync(join(gameDir, 'index.html'))) problems.push('game/index.html is missing');
const game = countTree(gameDir);
if (game.files > caps.game_max_files) problems.push(`game/ holds ${game.files} files, cap is ${caps.game_max_files}`);
if (game.bytes > caps.game_max_bytes) problems.push(`game/ is ${game.bytes} bytes, cap is ${caps.game_max_bytes}`);

const shotsDir = join(here, 'screenshots');
const shots = existsSync(shotsDir) ? readdirSync(shotsDir).filter(name => !name.startsWith('.')) : [];
if (shots.length < 3 || shots.length > caps.screenshots.max) {
  problems.push(`screenshots/ holds ${shots.length} images, need 3 or ${caps.screenshots.max}`);
}
for (const shot of shots) {
  const size = statSync(join(shotsDir, shot)).size;
  if (size > caps.screenshots.max_bytes) problems.push(`screenshots/${shot} is ${size} bytes, cap is ${caps.screenshots.max_bytes}`);
}

if (problems.length) {
  console.error('Kestrel Skies entry check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`Kestrel Skies handed in: ${game.files} game files, ${shots.length} screenshots, dossier written.`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`Dossier refused: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
