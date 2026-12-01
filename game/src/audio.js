// LUMEN TIDE — synthesized sound effects (WebAudio, no audio files).
// Every sound is built from oscillators and filtered noise at play time.

let ctx = null;
let muted = false;
let padNodes = null;

export function isMuted() {
  return muted;
}

export function toggleMute() {
  muted = !muted;
  if (padNodes) {
    padNodes.gain.gain.value = muted ? 0 : 0.035;
  }
  return muted;
}

// Must be called from a user gesture at least once; safe to call any time.
export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    startPad();
  } catch {
    ctx = null;
  }
}

function startPad() {
  if (!ctx || padNodes) return;
  // A very quiet two-oscillator night-drone, so the lagoon never feels silent.
  const gain = ctx.createGain();
  gain.gain.value = muted ? 0 : 0.035;
  gain.connect(ctx.destination);
  const o1 = ctx.createOscillator();
  o1.type = 'sine';
  o1.frequency.value = 110;
  const o2 = ctx.createOscillator();
  o2.type = 'sine';
  o2.frequency.value = 164.81;
  const o3 = ctx.createOscillator();
  o3.type = 'triangle';
  o3.frequency.value = 55;
  const g3 = ctx.createGain();
  g3.gain.value = 0.4;
  o1.connect(gain);
  o2.connect(gain);
  o3.connect(g3);
  g3.connect(gain);
  o1.start();
  o2.start();
  o3.start();
  // Slow swell.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.015;
  lfo.connect(lfoGain);
  lfoGain.connect(gain.gain);
  lfo.start();
  padNodes = { gain, oscs: [o1, o2, o3, lfo] };
}

function tone(freq, dur, type, vol, when = 0, slideTo = null) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noiseBurst(dur, vol, filterFreq, when = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + when;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = filterFreq;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(filter);
  filter.connect(g);
  g.connect(ctx.destination);
  src.start(t0);
}

// A bright pluck; pitch climbs with the combo so chains feel rewarding.
export function sfxCollect(combo) {
  if (!ctx) return;
  const steps = [523.25, 587.33, 659.25, 698.46, 783.99, 880.0, 1046.5, 1174.66];
  const f = steps[Math.min(combo, steps.length - 1)];
  tone(f, 0.28, 'triangle', 0.22);
  tone(f * 2, 0.18, 'sine', 0.1);
}

// Deep thud + hiss when the skiff is hit.
export function sfxHit() {
  if (!ctx) return;
  tone(160, 0.35, 'sine', 0.5, 0, 42);
  noiseBurst(0.25, 0.3, 900);
}

// Rising arpeggio when a tide is cleared.
export function sfxTideClear() {
  if (!ctx) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.4, 'triangle', 0.2, i * 0.09));
}

// Soft splash for the dash.
export function sfxDash() {
  if (!ctx) return;
  noiseBurst(0.22, 0.16, 2400);
  tone(320, 0.16, 'sine', 0.1, 0, 720);
}

// Low bell for game over.
export function sfxGameOver() {
  if (!ctx) return;
  tone(220, 0.9, 'sine', 0.3, 0, 110);
  tone(164.81, 1.1, 'triangle', 0.18, 0.15, 82);
}
