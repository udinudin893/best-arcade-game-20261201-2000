// LUMEN TIDE — a lantern-skiff arcade game.
// You sail a little lantern skiff across a night lagoon, gathering tide pearls
// while ink mines drift and razor eels cut across the water. Each tide asks for
// more pearls and brings faster hazards. Three lanterns: lose them all and the
// tide claims you. Keyboard (WASD / arrows + Space to dash) and mouse alike.
//
// All art is drawn on canvas at run time and all sound is synthesized; the game
// loads no file besides its own scripts and never touches the network.

import {
  ensureAudio,
  toggleMute,
  sfxCollect,
  sfxHit,
  sfxTideClear,
  sfxDash,
  sfxGameOver,
} from './audio.js';

// ---------------------------------------------------------------------------
// Small deterministic RNG (mulberry32) so screenshot runs can be seeded.
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const params = new URLSearchParams(window.location.search);
const SHOT = params.get('shot') || null; // start | play | tide | end
const SEED = Number(params.get('seed') || '20261201') >>> 0;
let rng = mulberry32(SEED);

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let W = 1280;
let H = 480;
let DPR = 1;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = canvas.clientWidth || 1280;
  H = canvas.clientHeight || 480;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;

const game = {
  state: 'title', // title | playing | gameover | paused
  score: 0,
  best: 0,
  lives: 3,
  tide: 1,
  quota: 10,
  collectedThisTide: 0,
  pearlsCollected: 0,
  bestCombo: 0,
  combo: 0,
  comboTimer: 0,
  time: 0,
  shake: 0,
  banner: null, // { text, sub, t, dur }
  overStats: null,
  autopilot: false,
  muted: false,
};

try {
  game.best = Number(window.localStorage.getItem('lumen-tide-best') || 0) || 0;
} catch {
  game.best = 0;
}

function saveBest() {
  if (game.score > game.best) {
    game.best = game.score;
    try {
      window.localStorage.setItem('lumen-tide-best', String(game.best));
    } catch {
      // storage unavailable: best score just lives for this session
    }
  }
}

const player = {
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  angle: -Math.PI / 2,
  r: 16,
  invuln: 0,
  dashT: 0,
  dashCd: 0,
  wake: 0,
};

let pearls = [];
let mines = [];
let eels = [];
let particles = [];
let popups = [];
let ripples = [];
let fireflies = [];

const PEARL_TYPES = [
  { kind: 'gold', color: '#ffd76a', glow: '#ff9d00', pts: 10, weight: 0.62, r: 9 },
  { kind: 'cyan', color: '#7fe7ff', glow: '#19b8ff', pts: 25, weight: 0.27, r: 10 },
  { kind: 'rose', color: '#ff9ecf', glow: '#ff4d9d', pts: 50, weight: 0.11, r: 11 },
];

function pickPearlType() {
  const roll = rng();
  let acc = 0;
  for (const t of PEARL_TYPES) {
    acc += t.weight;
    if (roll <= acc) return t;
  }
  return PEARL_TYPES[0];
}

function rand(min, max) {
  return min + rng() * (max - min);
}

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function spawnPearl() {
  const t = pickPearlType();
  const margin = 40;
  let x = rand(margin, W - margin);
  let y = rand(70, H - margin);
  // Keep new pearls off the player's nose.
  if (dist2(x, y, player.x, player.y) < 200 * 200) {
    x = W - x;
    y = H - y;
  }
  pearls.push({
    x, y,
    vx: rand(-14, 14),
    vy: rand(-8, 8),
    type: t,
    phase: rand(0, TAU),
    bob: rand(0.6, 1.4),
    born: game.time,
  });
}

function spawnMine() {
  const edge = Math.floor(rng() * 4);
  let x;
  let y;
  if (edge === 0) { x = rand(0, W); y = -24; }
  else if (edge === 1) { x = rand(0, W); y = H + 24; }
  else if (edge === 2) { x = -24; y = rand(0, H); }
  else { x = W + 24; y = rand(0, H); }
  mines.push({
    x, y,
    vx: rand(-22, 22) + (game.tide - 1) * 2,
    vy: rand(-16, 16),
    r: 15,
    phase: rand(0, TAU),
    pulse: rand(0.8, 1.3),
  });
}

function spawnEel() {
  const fromLeft = rng() < 0.5;
  const y = rand(90, H - 60);
  const speed = (90 + game.tide * 14) * (fromLeft ? 1 : -1);
  const segs = 7 + Math.min(4, game.tide);
  eels.push({
    x: fromLeft ? -80 : W + 80,
    y,
    vx: speed,
    baseY: y,
    phase: rand(0, TAU),
    amp: rand(18, 42),
    freq: rand(1.6, 2.6),
    segs,
    r: 11,
    t: 0,
  });
}

function tideTargets() {
  return {
    pearls: Math.min(6 + game.tide, 14),
    mines: Math.min(2 + game.tide, 9),
    eels: Math.min(1 + Math.floor(game.tide / 2), 4),
  };
}

function maintainSpawns() {
  const t = tideTargets();
  while (pearls.length < t.pearls) spawnPearl();
  while (mines.length < t.mines) spawnMine();
  while (eels.length < t.eels) spawnEel();
}

function resetWorld() {
  pearls = [];
  mines = [];
  eels = [];
  particles = [];
  popups = [];
  ripples = [];
  player.x = W / 2;
  player.y = H / 2 + 40;
  player.vx = 0;
  player.vy = 0;
  player.angle = -Math.PI / 2;
  player.invuln = 0;
  player.dashT = 0;
  player.dashCd = 0;
  for (let i = 0; i < 42; i++) {
    fireflies.push({ x: rand(0, W), y: rand(0, H), phase: rand(0, TAU), s: rand(0.4, 1.4) });
  }
  maintainSpawns();
}

function beginGame() {
  game.state = 'playing';
  game.score = 0;
  game.lives = 3;
  game.tide = 1;
  game.quota = 8 + game.tide * 2;
  game.collectedThisTide = 0;
  game.pearlsCollected = 0;
  game.bestCombo = 0;
  game.combo = 0;
  game.comboTimer = 0;
  game.banner = null;
  game.overStats = null;
  game.time = 0;
  resetWorld();
}

function setBanner(text, sub, dur = 2.2) {
  game.banner = { text, sub, t: 0, dur };
}

function addPopup(x, y, text, color) {
  popups.push({ x, y, text, color, t: 0, dur: 0.9 });
}

function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const s = rand(20, speed);
    particles.push({
      x, y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      t: 0,
      dur: rand(0.35, 0.8),
      color,
      r: rand(1.5, 3.5),
    });
  }
}

function addRipple(x, y, maxR) {
  ripples.push({ x, y, r: 6, maxR: maxR || 46, t: 0, dur: 0.7 });
}

function damagePlayer() {
  if (player.invuln > 0 || game.state !== 'playing') return;
  game.lives -= 1;
  game.combo = 0;
  game.comboTimer = 0;
  player.invuln = 2.0;
  game.shake = 14;
  burst(player.x, player.y, '#ff5a6e', 26, 260);
  burst(player.x, player.y, '#ffd76a', 12, 180);
  sfxHit();
  if (game.lives <= 0) {
    game.state = 'gameover';
    saveBest();
    game.overStats = {
      score: game.score,
      tide: game.tide,
      pearls: game.pearlsCollected,
      bestCombo: game.bestCombo,
      best: game.best,
    };
    burst(player.x, player.y, '#7fe7ff', 40, 320);
    sfxGameOver();
  }
}

function collectPearl(p, index) {
  pearls.splice(index, 1);
  game.combo = Math.min(game.combo + 1, 12);
  game.comboTimer = 2.5;
  if (game.combo > game.bestCombo) game.bestCombo = game.combo;
  const mult = 1 + Math.floor((game.combo - 1) / 3); // x1..x4
  const gained = p.type.pts * mult;
  game.score += gained;
  game.pearlsCollected += 1;
  game.collectedThisTide += 1;
  addPopup(p.x, p.y - 14, `+${gained}`, mult > 1 ? '#ffe9a8' : p.type.color);
  burst(p.x, p.y, p.type.color, 10, 150);
  addRipple(p.x, p.y, 40);
  sfxCollect(game.combo);
  if (game.collectedThisTide >= game.quota) {
    const bonus = 100 * game.tide;
    game.score += bonus;
    setBanner(`TIDE ${game.tide} CLEAR`, `Harvest bonus +${bonus}`, 2.4);
    sfxTideClear();
    game.tide += 1;
    game.quota = 8 + game.tide * 2;
    game.collectedThisTide = 0;
    game.combo = Math.min(game.combo + 2, 12);
  }
  spawnPearl();
}

function doDash() {
  if (player.dashCd > 0 || game.state !== 'playing') return;
  player.dashCd = 1.4;
  player.dashT = 0.28;
  player.invuln = Math.max(player.invuln, 0.35);
  sfxDash();
  for (let i = 0; i < 10; i++) {
    particles.push({
      x: player.x - Math.cos(player.angle) * (10 + i * 3),
      y: player.y - Math.sin(player.angle) * (10 + i * 3),
      vx: rand(-20, 20),
      vy: rand(-30, -5),
      t: 0,
      dur: rand(0.4, 0.7),
      color: '#bfefff',
      r: rand(2, 4.5),
    });
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const keys = new Set();
const mouse = { x: W / 2, y: H / 2, active: false, lastMove: -10 };

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
    e.preventDefault();
  }
  ensureAudio();
  const k = e.key.toLowerCase();
  if (k === 'm') {
    game.muted = toggleMute();
    return;
  }
  if (k === 'p' || k === 'escape') {
    if (game.state === 'playing') game.state = 'paused';
    else if (game.state === 'paused') game.state = 'playing';
    return;
  }
  if (k === 'enter' || k === ' ') {
    if (game.state === 'title' || game.state === 'gameover') {
      beginGame();
      return;
    }
    if (k === ' ') doDash();
    return;
  }
  keys.add(k);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
});

canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = e.clientX - rect.left;
  mouse.y = e.clientY - rect.top;
  mouse.active = true;
  mouse.lastMove = game.time;
});

canvas.addEventListener('mousedown', (e) => {
  ensureAudio();
  const rect = canvas.getBoundingClientRect();
  mouse.x = e.clientX - rect.left;
  mouse.y = e.clientY - rect.top;
  mouse.active = true;
  mouse.lastMove = game.time;
  if (game.state === 'title' || game.state === 'gameover') {
    beginGame();
    return;
  }
  doDash();
});

// ---------------------------------------------------------------------------
// Autopilot (title attract mode + deterministic screenshot runs)
// ---------------------------------------------------------------------------
function autopilotSteer() {
  // Returns { x, y } desired direction, -1..1 each.
  let tx = 0;
  let ty = 0;
  // Nearest pearl pulls.
  let bestD = Infinity;
  let bestP = null;
  for (const p of pearls) {
    const d = dist2(p.x, p.y, player.x, player.y);
    if (d < bestD) { bestD = d; bestP = p; }
  }
  if (bestP) {
    tx += (bestP.x - player.x) / Math.max(60, Math.sqrt(bestD));
    ty += (bestP.y - player.y) / Math.max(60, Math.sqrt(bestD));
  }
  // Hazards push away.
  const repel = (hx, hy, radius, weight) => {
    const d2 = dist2(hx, hy, player.x, player.y);
    if (d2 < radius * radius && d2 > 1) {
      const d = Math.sqrt(d2);
      const f = weight * (1 - d / radius);
      tx += ((player.x - hx) / d) * f;
      ty += ((player.y - hy) / d) * f;
    }
  };
  for (const m of mines) repel(m.x, m.y, 170, 2.4);
  for (const e of eels) {
    repel(e.x, e.y, 150, 2.2);
    // Eel body segments trail behind the head.
    for (let s = 1; s <= 3; s++) {
      repel(e.x - Math.sign(e.vx) * s * 16, e.y + Math.sin(e.phase + e.t * 3 - s * 0.7) * e.amp * 0.4, 120, 1.6);
    }
  }
  // Soft wall margins.
  if (player.x < 70) tx += (70 - player.x) / 70;
  if (player.x > W - 70) tx -= (player.x - (W - 70)) / 70;
  if (player.y < 80) ty += (80 - player.y) / 80;
  if (player.y > H - 50) ty -= (player.y - (H - 50)) / 50;
  const len = Math.hypot(tx, ty) || 1;
  return { x: tx / len, y: ty / len, far: bestD > 260 * 260 };
}

function autopilotStep() {
  const s = autopilotSteer();
  const accel = 1500;
  player.vx += s.x * accel * (1 / 60);
  player.vy += s.y * accel * (1 / 60);
  if (s.far && player.dashCd <= 0 && rng() < 0.02) doDash();
}

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------
function update(dt) {
  game.time += dt;
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 30);
  if (game.banner) {
    game.banner.t += dt;
    if (game.banner.t >= game.banner.dur) game.banner = null;
  }
  for (const p of particles) {
    p.t += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.98;
    p.vy *= 0.98;
  }
  particles = particles.filter((p) => p.t < p.dur);
  for (const p of popups) {
    p.t += dt;
    p.y -= 34 * dt;
  }
  popups = popups.filter((p) => p.t < p.dur);
  for (const r of ripples) {
    r.t += dt;
    r.r = 6 + (r.maxR - 6) * (r.t / r.dur);
  }
  ripples = ripples.filter((r) => r.t < r.dur);
  for (const f of fireflies) {
    f.phase += dt * 0.7;
    f.x += Math.sin(f.phase * 0.6) * 6 * dt;
    f.y += Math.cos(f.phase * 0.5) * 4 * dt;
  }

  if (game.state === 'title') {
    // Attract mode: the skiff sails itself and the lagoon lives behind the title.
    autopilotStep();
    stepPlayer(dt, true);
    stepWorld(dt, false);
    return;
  }
  if (game.state !== 'playing') return;

  // --- player input ---
  let ix = 0;
  let iy = 0;
  if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
  if (keys.has('d') || keys.has('arrowright')) ix += 1;
  if (keys.has('w') || keys.has('arrowup')) iy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) iy += 1;
  if (ix === 0 && iy === 0 && mouse.active && game.time - mouse.lastMove < 3) {
    const dx = mouse.x - player.x;
    const dy = mouse.y - player.y;
    const d = Math.hypot(dx, dy);
    if (d > 24) {
      ix = dx / d;
      iy = dy / d;
    }
  }
  if (game.autopilot) {
    const s = autopilotSteer();
    ix = s.x;
    iy = s.y;
    if (s.far && player.dashCd <= 0 && rng() < 0.02) doDash();
  }
  const len = Math.hypot(ix, iy);
  if (len > 0) {
    const accel = player.dashT > 0 ? 2600 : 1500;
    player.vx += (ix / Math.max(1, len)) * accel * dt;
    player.vy += (iy / Math.max(1, len)) * accel * dt;
  }
  stepPlayer(dt, false);
  stepWorld(dt, true);

  // Timers.
  if (player.invuln > 0) player.invuln -= dt;
  if (player.dashT > 0) player.dashT -= dt;
  if (player.dashCd > 0) player.dashCd -= dt;
  if (game.comboTimer > 0) {
    game.comboTimer -= dt;
    if (game.comboTimer <= 0) game.combo = 0;
  }
  maintainSpawns();
}

function stepPlayer(dt, attract) {
  const damp = Math.exp(-2.6 * dt);
  player.vx *= damp;
  player.vy *= damp;
  const max = player.dashT > 0 ? 560 : 265;
  const sp = Math.hypot(player.vx, player.vy);
  if (sp > max) {
    player.vx = (player.vx / sp) * max;
    player.vy = (player.vy / sp) * max;
  }
  player.x += player.vx * dt;
  player.y += player.vy * dt;
  player.x = Math.max(18, Math.min(W - 18, player.x));
  player.y = Math.max(56, Math.min(H - 16, player.y));
  if (sp > 30) player.angle = Math.atan2(player.vy, player.vx);
  player.wake += dt;
  if (sp > 60 && player.wake > 0.09) {
    player.wake = 0;
    ripples.push({
      x: player.x - Math.cos(player.angle) * 14,
      y: player.y - Math.sin(player.angle) * 14,
      r: 4, maxR: 26, t: 0, dur: 0.55,
    });
  }
  if (attract) {
    // Title screen: pearls picked up by the sailing skiff just respawn.
    for (let i = pearls.length - 1; i >= 0; i--) {
      const p = pearls[i];
      if (dist2(p.x, p.y, player.x, player.y) < 30 * 30) {
        burst(p.x, p.y, p.type.color, 8, 120);
        pearls.splice(i, 1);
        spawnPearl();
      }
    }
  }
}

function stepWorld(dt, collide) {
  for (const p of pearls) {
    p.phase += dt * p.bob;
    p.x += p.vx * dt + Math.sin(p.phase) * 6 * dt;
    p.y += p.vy * dt + Math.cos(p.phase * 0.8) * 8 * dt;
    // Gentle magnet toward the skiff.
    if (collide) {
      const d2 = dist2(p.x, p.y, player.x, player.y);
      if (d2 < 95 * 95 && d2 > 1) {
        const d = Math.sqrt(d2);
        p.x += ((player.x - p.x) / d) * 55 * dt;
        p.y += ((player.y - p.y) / d) * 55 * dt;
      }
    }
    if (p.x < 12) p.vx = Math.abs(p.vx);
    if (p.x > W - 12) p.vx = -Math.abs(p.vx);
    if (p.y < 64) p.vy = Math.abs(p.vy);
    if (p.y > H - 12) p.vy = -Math.abs(p.vy);
  }
  for (const m of mines) {
    m.phase += dt * m.pulse;
    m.x += m.vx * dt;
    m.y += m.vy * dt + Math.sin(m.phase) * 10 * dt;
    if (m.x < -30) { m.x = -30; m.vx = Math.abs(m.vx); }
    if (m.x > W + 30) { m.x = W + 30; m.vx = -Math.abs(m.vx); }
    if (m.y < 50) { m.y = 50; m.vy = Math.abs(m.vy); }
    if (m.y > H + 30) { m.y = H + 30; m.vy = -Math.abs(m.vy); }
  }
  for (const e of eels) {
    e.t += dt;
    e.x += e.vx * dt;
    e.y = e.baseY + Math.sin(e.t * e.freq + e.phase) * e.amp * 0.45;
    if (e.vx > 0 && e.x > W + 120) {
      e.x = -120;
      e.baseY = rand(90, H - 60);
    }
    if (e.vx < 0 && e.x < -120) {
      e.x = W + 120;
      e.baseY = rand(90, H - 60);
    }
  }
  if (!collide) return;
  // Pearl pickup.
  for (let i = pearls.length - 1; i >= 0; i--) {
    const p = pearls[i];
    if (dist2(p.x, p.y, player.x, player.y) < 30 * 30) collectPearl(p, i);
  }
  // Hazard hits.
  if (player.invuln <= 0) {
    for (const m of mines) {
      if (dist2(m.x, m.y, player.x, player.y) < (m.r + player.r - 4) ** 2) {
        damagePlayer();
        return;
      }
    }
    for (const e of eels) {
      const segs = eelSegments(e);
      for (const s of segs) {
        if (dist2(s.x, s.y, player.x, player.y) < (e.r + player.r - 6) ** 2) {
          damagePlayer();
          return;
        }
      }
    }
  }
}

function eelSegments(e) {
  const out = [];
  const dir = Math.sign(e.vx) || 1;
  for (let s = 0; s < e.segs; s++) {
    const bx = e.x - dir * s * 15;
    const by = e.y + Math.sin(e.t * e.freq * 1.4 + e.phase - s * 0.75) * e.amp * 0.5;
    out.push({ x: bx, y: by, r: Math.max(4, e.r - s * 1.1) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a3542');
  g.addColorStop(0.45, '#062530');
  g.addColorStop(1, '#03141d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Moon glow, top right.
  const mg = ctx.createRadialGradient(W - 150, 62, 4, W - 150, 62, 150);
  mg.addColorStop(0, 'rgba(255, 244, 200, 0.85)');
  mg.addColorStop(0.25, 'rgba(255, 236, 170, 0.28)');
  mg.addColorStop(1, 'rgba(255, 236, 170, 0)');
  ctx.fillStyle = mg;
  ctx.fillRect(W - 320, -80, 340, 300);
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(W - 150, 62, 26, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(214, 196, 130, 0.7)';
  ctx.beginPath();
  ctx.arc(W - 158, 56, 5, 0, TAU);
  ctx.arc(W - 142, 70, 3.5, 0, TAU);
  ctx.fill();

  // Moon path shimmer on the water: faint, broken glints under the moon.
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = '#ffe9a8';
  for (let i = 0; i < 7; i++) {
    const wob = Math.sin(game.time * 0.9 + i * 1.7) * 8;
    ctx.fillRect(W - 178 + wob, 108 + i * 30, 52 - i * 4, 3);
  }
  ctx.restore();

  // Slow current streaks drifting across the lagoon, so the water reads as moving.
  ctx.save();
  for (let i = 0; i < 7; i++) {
    const y = 96 + i * 52 + Math.sin(i * 2.3) * 10;
    const speed = 12 + i * 3;
    const x = ((game.time * speed + i * 271) % (W + 360)) - 180;
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#8cdceb';
    ctx.fillRect(x, y, 190 - i * 12, 2.5);
  }
  ctx.restore();

  // Fireflies / plankton sparkles.
  for (const f of fireflies) {
    const a = 0.25 + 0.55 * Math.abs(Math.sin(f.phase));
    ctx.globalAlpha = a;
    ctx.fillStyle = '#9ff5ff';
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.s, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Reef silhouettes along the bottom.
  ctx.fillStyle = '#02141c';
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, H - 34);
  for (let x = 0; x <= W; x += 46) {
    ctx.lineTo(x + 23, H - 34 - Math.abs(Math.sin(x * 0.013 + 1.2)) * 26 - Math.sin(x * 0.05) * 6);
    ctx.lineTo(x + 46, H - 30);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  // A few coral fans.
  ctx.strokeStyle = 'rgba(4, 32, 40, 0.9)';
  ctx.lineWidth = 3;
  for (const cx of [W * 0.12, W * 0.47, W * 0.83]) {
    for (let b = -2; b <= 2; b++) {
      ctx.beginPath();
      ctx.moveTo(cx, H);
      ctx.quadraticCurveTo(cx + b * 14, H - 34, cx + b * 26, H - 52 - Math.abs(b) * -6);
      ctx.stroke();
    }
  }
}

function drawPearl(p) {
  const pulse = 1 + Math.sin(p.phase * 2.2) * 0.12;
  const r = p.type.r * pulse;
  const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * 3.2);
  glow.addColorStop(0, p.type.glow);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r * 3.2, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.type.color;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(p.x - r * 0.3, p.y - r * 0.35, r * 0.28, 0, TAU);
  ctx.fill();
}

function drawMine(m) {
  const pulse = 1 + Math.sin(m.phase * 2.4) * 0.14;
  // Warning ring.
  ctx.strokeStyle = 'rgba(255, 70, 90, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(m.x, m.y, (m.r + 10) * pulse, 0, TAU);
  ctx.stroke();
  // Spikes.
  ctx.fillStyle = '#3a0d16';
  ctx.strokeStyle = '#ff4d6a';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + m.phase * 0.25;
    const x1 = m.x + Math.cos(a) * m.r * 0.7;
    const y1 = m.y + Math.sin(a) * m.r * 0.7;
    const x2 = m.x + Math.cos(a) * (m.r + 9) * pulse;
    const y2 = m.y + Math.sin(a) * (m.r + 9) * pulse;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  const body = ctx.createRadialGradient(m.x - 4, m.y - 5, 2, m.x, m.y, m.r);
  body.addColorStop(0, '#7a2233');
  body.addColorStop(1, '#2a070e');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(m.x, m.y, m.r, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ff5a6e';
  ctx.beginPath();
  ctx.arc(m.x, m.y, 3.4 + Math.sin(m.phase * 3) * 1.2, 0, TAU);
  ctx.fill();
}

function drawEel(e) {
  const segs = eelSegments(e);
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    const f = i / segs.length;
    ctx.fillStyle = i === 0 ? '#c9a7ff' : `rgba(124, 77, 214, ${0.95 - f * 0.45})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, TAU);
    ctx.fill();
  }
  // Eyes on the head.
  const head = segs[0];
  const dir = Math.sign(e.vx) || 1;
  ctx.fillStyle = '#1c0b33';
  ctx.beginPath();
  ctx.arc(head.x + dir * 5, head.y - 4, 2.6, 0, TAU);
  ctx.arc(head.x + dir * 5, head.y + 4, 2.6, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.arc(head.x + dir * 6, head.y - 4, 1.2, 0, TAU);
  ctx.arc(head.x + dir * 6, head.y + 4, 1.2, 0, TAU);
  ctx.fill();
}

function drawPlayer() {
  const blink = player.invuln > 0 && Math.floor(game.time * 12) % 2 === 0;
  ctx.save();
  ctx.translate(player.x, player.y);
  if (blink) ctx.globalAlpha = 0.35;
  // Lantern glow.
  const glow = ctx.createRadialGradient(0, -6, 2, 0, -6, 74);
  glow.addColorStop(0, 'rgba(255, 214, 106, 0.55)');
  glow.addColorStop(1, 'rgba(255, 214, 106, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, -6, 74, 0, TAU);
  ctx.fill();
  ctx.rotate(player.angle + Math.PI / 2);
  // Hull.
  ctx.fillStyle = '#8a5a2e';
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.quadraticCurveTo(13, -8, 11, 8);
  ctx.quadraticCurveTo(6, 16, 0, 16);
  ctx.quadraticCurveTo(-6, 16, -11, 8);
  ctx.quadraticCurveTo(-13, -8, 0, -18);
  ctx.fill();
  ctx.fillStyle = '#c98d4b';
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.quadraticCurveTo(9, -8, 8, 6);
  ctx.lineTo(-8, 6);
  ctx.quadraticCurveTo(-9, -8, 0, -18);
  ctx.fill();
  // Lantern mast.
  ctx.strokeStyle = '#5a3a1c';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(0, -26);
  ctx.stroke();
  // Lantern.
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  ctx.arc(0, -30, 6.5, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(0, -30, 3, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Dash cooldown ring under the skiff.
  if (player.dashCd > 0) {
    ctx.strokeStyle = 'rgba(191, 239, 255, 0.5)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(player.x, player.y + 26, 9, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - player.dashCd / 1.4));
    ctx.stroke();
  }
}

function drawParticles() {
  for (const p of particles) {
    const a = 1 - p.t / p.dur;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * a + 0.5, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(160, 220, 235, 0.5)';
  ctx.lineWidth = 1.5;
  for (const r of ripples) {
    ctx.globalAlpha = 0.55 * (1 - r.t / r.dur);
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.r, 0, TAU);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (const p of popups) {
    ctx.globalAlpha = 1 - p.t / p.dur;
    ctx.font = 'bold 20px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}

function drawLanternIcon(x, y, lit, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = lit ? 1 : 0.22;
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(0, 0, 3.4, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#c98d4b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-6, 6);
  ctx.lineTo(6, 6);
  ctx.stroke();
  ctx.restore();
}

function drawHUD() {
  // Top bar veil so text stays readable over the water.
  const veil = ctx.createLinearGradient(0, 0, 0, 64);
  veil.addColorStop(0, 'rgba(2, 16, 22, 0.72)');
  veil.addColorStop(1, 'rgba(2, 16, 22, 0)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, W, 64);

  // Score — top center.
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9fd8e2';
  ctx.font = '600 12px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('S C O R E', W / 2, 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(String(game.score), W / 2, 48);

  // Lives (lanterns) — top left corner.
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9fd8e2';
  ctx.font = '600 12px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('LANTERNS', 18, 20);
  for (let i = 0; i < 3; i++) {
    drawLanternIcon(28 + i * 26, 38, i < game.lives);
  }

  // Tide + pearl quota — top right corner.
  ctx.textAlign = 'right';
  ctx.fillStyle = '#9fd8e2';
  ctx.font = '600 12px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('TIDE', W - 18, 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(String(game.tide), W - 18, 48);
  // Quota dots under the tide number.
  const total = game.quota;
  const dots = Math.min(total, 12);
  for (let i = 0; i < dots; i++) {
    const filled = i < Math.min(game.collectedThisTide, dots);
    ctx.fillStyle = filled ? '#ffd76a' : 'rgba(255, 255, 255, 0.25)';
    ctx.beginPath();
    ctx.arc(W - 22 - i * 15, 60, 4, 0, TAU);
    ctx.fill();
  }

  // Combo meter — bottom center, only while a chain is alive.
  if (game.combo > 1 && game.state === 'playing') {
    const mult = 1 + Math.floor((game.combo - 1) / 3);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe9a8';
    ctx.font = 'bold 18px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(`COMBO x${mult}  ·  ${game.combo} pearls`, W / 2, H - 16);
    const bw = 180;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(W / 2 - bw / 2, H - 10, bw, 4);
    ctx.fillStyle = '#ffd76a';
    ctx.fillRect(W / 2 - bw / 2, H - 10, bw * Math.max(0, game.comboTimer / 2.5), 4);
  }

  // Dash hint — bottom right.
  if (game.state === 'playing') {
    ctx.textAlign = 'right';
    ctx.fillStyle = player.dashCd <= 0 ? '#7fe7ff' : 'rgba(159, 216, 226, 0.55)';
    ctx.font = '600 12px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(player.dashCd <= 0 ? 'SPACE / CLICK — DASH READY' : 'DASH RECHARGING…', W - 18, H - 14);
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(2, 14, 20, 0.45)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd76a';
  ctx.font = '600 15px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('A LANTERN-SKIFF ARCADE GAME', W / 2, H * 0.26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('LUMEN TIDE', W / 2, H * 0.26 + 66);
  ctx.fillStyle = '#bfe8ef';
  ctx.font = '17px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('Gather the tide pearls. Dodge the ink mines. Outswim the razor eels.', W / 2, H * 0.26 + 100);
  const blink = Math.floor(game.time * 1.6) % 2 === 0;
  if (blink) {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('CLICK OR PRESS ENTER TO SET SAIL', W / 2, H * 0.26 + 148);
  }
  ctx.fillStyle = '#8fc3cd';
  ctx.font = '14px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('Move — mouse or WASD / arrows    ·    Dash — Space or click    ·    Pause — P    ·    Mute — M', W / 2, H - 52);
  if (game.best > 0) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = '600 15px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(`BEST SAIL  ${game.best}`, W / 2, H - 28);
  }
}

function drawGameOver() {
  ctx.fillStyle = 'rgba(2, 10, 15, 0.72)';
  ctx.fillRect(0, 0, W, H);
  const s = game.overStats || { score: game.score, tide: game.tide, pearls: game.pearlsCollected, bestCombo: game.bestCombo, best: game.best };
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff8fa3';
  ctx.font = '600 15px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('THE TIDE CLAIMS YOU', W / 2, H * 0.24);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('GAME OVER', W / 2, H * 0.24 + 52);
  ctx.fillStyle = '#9fd8e2';
  ctx.font = '600 13px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('F I N A L   S C O R E', W / 2, H * 0.24 + 96);
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 56px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(String(s.score), W / 2, H * 0.24 + 152);
  ctx.fillStyle = '#bfe8ef';
  ctx.font = '17px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(`Reached tide ${s.tide}  ·  ${s.pearls} pearls gathered  ·  Best combo ${s.bestCombo}`, W / 2, H * 0.24 + 186);
  if (s.score >= s.best && s.score > 0) {
    ctx.fillStyle = '#ffe9a8';
    ctx.font = 'bold 16px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('★ NEW BEST SAIL ★', W / 2, H * 0.24 + 214);
  } else {
    ctx.fillStyle = '#8fc3cd';
    ctx.font = '15px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(`Best sail  ${s.best}`, W / 2, H * 0.24 + 214);
  }
  const blink = Math.floor(game.time * 1.6) % 2 === 0;
  if (blink) {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('PRESS ENTER OR CLICK TO SAIL AGAIN', W / 2, H - 40);
  }
}

function drawBanner() {
  if (!game.banner) return;
  const b = game.banner;
  const a = b.t < 0.25 ? b.t / 0.25 : b.t > b.dur - 0.4 ? Math.max(0, (b.dur - b.t) / 0.4) : 1;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(b.text, W / 2, H * 0.42);
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 20px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText(b.sub, W / 2, H * 0.42 + 30);
  ctx.restore();
}

function drawPaused() {
  ctx.fillStyle = 'rgba(2, 14, 20, 0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2 - 8);
  ctx.fillStyle = '#bfe8ef';
  ctx.font = '16px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillText('Press P to keep sailing', W / 2, H / 2 + 24);
}

function render() {
  ctx.save();
  if (game.shake > 0) {
    ctx.translate(rand(-game.shake, game.shake) * 0.5, rand(-game.shake, game.shake) * 0.5);
  }
  drawBackground();
  for (const p of pearls) drawPearl(p);
  for (const m of mines) drawMine(m);
  for (const e of eels) drawEel(e);
  if (game.state !== 'title') drawPlayer();
  else drawPlayer();
  drawParticles();
  drawHUD();
  drawBanner();
  if (game.state === 'title') drawTitle();
  if (game.state === 'gameover') drawGameOver();
  if (game.state === 'paused') drawPaused();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Main loop (fixed timestep)
// ---------------------------------------------------------------------------
let last = performance.now();
let acc = 0;
const STEP = 1 / 60;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  acc += dt;
  let n = 0;
  while (acc >= STEP && n < 5) {
    update(STEP);
    acc -= STEP;
    n++;
  }
  if (n === 5) acc = 0;
  render();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Screenshot (shot) mode: drive the real game to a real state, deterministically.
// ---------------------------------------------------------------------------
function setupShot() {
  if (!SHOT) return;
  game.autopilot = true;
  if (SHOT === 'start') {
    resetWorld();
    return;
  }
  if (SHOT === 'play') {
    beginGame();
    fastForward(11);
    return;
  }
  if (SHOT === 'tide') {
    beginGame();
    game.tide = 5;
    game.quota = 8 + game.tide * 2;
    game.score = 1250;
    game.pearlsCollected = 34;
    game.collectedThisTide = 3;
    resetWorldKeepScore();
    fastForward(12);
    return;
  }
  if (SHOT === 'end') {
    beginGame();
    game.score = 1840;
    game.tide = 3;
    game.pearlsCollected = 27;
    game.bestCombo = 6;
    game.lives = 1;
    resetWorldKeepScore();
    // A mine drifts onto the skiff: the real hit path ends the run.
    mines.push({
      x: player.x + 4, y: player.y,
      vx: 0, vy: 0, r: 15, phase: 0, pulse: 1,
    });
    player.invuln = 0;
    update(STEP);
    return;
  }
}

function resetWorldKeepScore() {
  const keep = {
    score: game.score,
    lives: game.lives,
    tide: game.tide,
    quota: game.quota,
    collectedThisTide: game.collectedThisTide,
    pearlsCollected: game.pearlsCollected,
    bestCombo: game.bestCombo,
  };
  resetWorld();
  Object.assign(game, keep);
}

function fastForward(seconds) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    if (game.state !== 'playing') break;
    update(STEP);
  }
}

resetWorld();
setupShot();
requestAnimationFrame(frame);

// Test hook for the screenshot script: real state, read back and asserted.
window.__lumen = {
  state: () => ({
    state: game.state,
    score: game.score,
    lives: game.lives,
    tide: game.tide,
    quota: game.quota,
    collectedThisTide: game.collectedThisTide,
    pearls: pearls.length,
    mines: mines.length,
    eels: eels.length,
    combo: game.combo,
    best: game.best,
  }),
};
