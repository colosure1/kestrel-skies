// Procedural audio: engine hum tied to throttle, wind with speed, and small
// musical cues for rings, parcels and landings. No audio files, no network.
let ctx = null, engine = null, wind = null, master = null;

export function startAudio() {
  if (ctx) { ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);

  engine = ctx.createOscillator(); engine.type = 'sawtooth'; engine.frequency.value = 62;
  const engineFilter = ctx.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.frequency.value = 420;
  const engineGain = ctx.createGain(); engineGain.gain.value = 0.05;
  engine.connect(engineFilter).connect(engineGain).connect(master);
  engine.start(); engine.gainNode = engineGain;

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  wind = ctx.createBufferSource(); wind.buffer = noise; wind.loop = true;
  const windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 700;
  const windGain = ctx.createGain(); windGain.gain.value = 0.02;
  wind.connect(windFilter).connect(windGain).connect(master);
  wind.start(); wind.gainNode = windGain;
}

export function updateAudio(f) {
  if (!ctx) return;
  const t = ctx.currentTime;
  engine.frequency.setTargetAtTime(48 + f.throttle * 74 + (f.boosting ? 38 : 0), t, 0.08);
  engine.gainNode.gain.setTargetAtTime(f.crashed ? 0 : 0.028 + f.throttle * 0.05, t, 0.1);
  wind.gainNode.gain.setTargetAtTime(Math.min(0.09, f.speed / 1600), t, 0.15);
}

function tone(freq, at, dur, type = 'sine', gain = 0.16) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + dur);
  o.connect(g).connect(master); o.start(at); o.stop(at + dur + 0.02);
}

export function cue(name) {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (name === 'ring') { tone(880, t, 0.22); tone(1318, t + 0.09, 0.3); }
  else if (name === 'parcel') { tone(523, t, 0.2, 'triangle'); tone(784, t + 0.12, 0.34, 'triangle'); }
  else if (name === 'landed') { tone(392, t, 0.25, 'triangle'); tone(523, t + 0.14, 0.25, 'triangle'); tone(659, t + 0.28, 0.45, 'triangle'); }
  else if (name === 'crash') { tone(110, t, 0.7, 'sawtooth', 0.22); tone(73, t + 0.08, 0.9, 'sawtooth', 0.18); }
  else if (name === 'warn') { tone(1174, t, 0.12, 'square', 0.06); tone(1174, t + 0.18, 0.12, 'square', 0.06); }
  else if (name === 'flare') { tone(1568, t, 0.35, 'sine', 0.1); }
}
