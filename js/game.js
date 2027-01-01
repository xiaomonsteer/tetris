import { Game, SHAPES, COLORS, COLS, ROWS } from "./logic.js";

// ---------- DOM ----------
const boardCanvas = document.getElementById("board");
const ctx = boardCanvas.getContext("2d");
const holdCanvas = document.getElementById("hold-canvas");
const nextCanvas = document.getElementById("next-canvas");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlay-title");
const overlayText = document.getElementById("overlay-text");
const overlayBtn = document.getElementById("overlay-btn");
const els = {
  score: document.getElementById("stat-score"),
  best: document.getElementById("stat-best"),
  level: document.getElementById("stat-level"),
  lines: document.getElementById("stat-lines"),
  time: document.getElementById("stat-time"),
  musicBtn: document.getElementById("btn-music"),
  pauseBtn: document.getElementById("btn-pause"),
};

// HiDPI crispness: internal resolution 300x600 CSS, scale backing store.
const CELL = 30;
function fitCanvas(canvas, w, h) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas(boardCanvas, COLS * CELL, ROWS * CELL);
fitCanvas(holdCanvas, 96, 72);
fitCanvas(nextCanvas, 96, 300);

// ---------- State ----------
let game = new Game();
let running = false;
let paused = false;
let startedAt = 0;
let pausedAccum = 0;
let pauseStarted = 0;
let best = Number(localStorage.getItem("xiaomonsteer-tetris-best") || 0);
let particles = [];
let shake = 0;
let clearFlash = []; // {row, until}
let lastTime = performance.now();
let softDropping = false;

els.best.textContent = best.toLocaleString();

// ---------- Audio: classical mp3 music + synthesized sfx ----------
// Music: public-domain / CC classical recordings, self-hosted in audio/
// (see CREDITS.md). Every new game starts on a random track (never the
// previous game's), and when a track ends the next one is drawn at
// random too — no track ever loops, music is decoupled from levels.
// Level-ups nudge playbackRate up a touch (max +6%, pitch preserved).
const MUSIC_TRACKS = [
  "audio/mozart-eine-kleine-nachtmusik.mp3",
  "audio/grieg-hall-of-the-mountain-king.mp3",
  "audio/strauss-radetzky-march.mp3",
  "audio/bach-goldberg-variation-5.mp3",
  "audio/bach-goldberg-variation-29.mp3",
  "audio/beethoven-pathetique-rondo.mp3",
  "audio/beethoven-egmont-overture.mp3",
  "audio/beethoven-ode-to-joy.mp3",
  "audio/chopin-fantaisie-impromptu.mp3",
  "audio/chopin-minute-waltz.mp3",
  "audio/chopin-waltz-op64-no2.mp3",
  "audio/chopin-scherzo-no2.mp3",
  "audio/mozart-symphony40-1.mp3",
  "audio/mozart-symphony40-4.mp3",
  "audio/bach-brandenburg2-3.mp3",
  "audio/bach-brandenburg1-1.mp3",
  "audio/bizet-toreador.mp3",
  "audio/brahms-hungarian-dance-1.mp3",
  "audio/brahms-hungarian-dance-4.mp3",
  "audio/offenbach-can-can.mp3",
  "audio/mendelssohn-wedding-march.mp3",
  "audio/elgar-pomp-and-circumstance.mp3",
  "audio/mussorgsky-night-on-bald-mountain.mp3",
  "audio/handel-water-music-allegro.mp3",
  "audio/strauss-thunder-and-lightning.mp3",
  "audio/sousa-liberty-bell.mp3",
  "audio/sousa-washington-post.mp3",
  "audio/schubert-sonata-d664-3.mp3",
  "audio/laurendeau-thunder-and-blazes.mp3",
];
const MUSIC_VOLUME = 0.55;

const AudioEngine = {
  ctx: null,
  master: null,
  muted: localStorage.getItem("xiaomonsteer-tetris-muted") === "1",
  musicEl: null,
  currentTrack: -1, // index into MUSIC_TRACKS, -1 = nothing played yet
  fadeTimer: null,

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
  },

  setMuted(m) {
    this.muted = m;
    localStorage.setItem("xiaomonsteer-tetris-muted", m ? "1" : "0");
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
    if (this.musicEl) this.musicEl.muted = m;
    els.musicBtn.classList.toggle("off", m);
    els.musicBtn.textContent = m ? "🔇" : "🎵";
  },

  tone(freq, time, dur, { type = "square", gain = 0.16, slideTo = null } = {}) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, time + dur);
    g.gain.setValueAtTime(gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(g).connect(this.master);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  },

  noise(time, dur, { gain = 0.12, highpass = 6000 } = {}) {
    if (!this.ctx) return;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = highpass;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(time);
  },

  // Random track index, never the one that just played / is playing.
  pickTrack() {
    if (MUSIC_TRACKS.length < 2) return 0;
    let idx;
    do {
      idx = Math.floor(Math.random() * MUSIC_TRACKS.length);
    } while (idx === this.currentTrack);
    return idx;
  },

  loadTrack(idx) {
    if (!this.musicEl) {
      this.musicEl = new Audio();
      this.musicEl.preload = "auto"; // only the current track is fetched
      this.musicEl.loop = false; // never loop: ended -> random next
      this.musicEl.addEventListener("ended", () => {
        this.loadTrack(this.pickTrack());
        this.playMusic();
      });
    }
    this.currentTrack = idx;
    this.musicEl.src = MUSIC_TRACKS[idx];
    this.musicEl.muted = this.muted;
    this.musicEl.volume = MUSIC_VOLUME;
    this.updateRate();
  },

  updateRate() {
    if (!this.musicEl) return;
    // +0.4% per level, capped at +6%: subtle push, no chipmunk.
    this.musicEl.playbackRate = 1 + Math.min(Math.max(game.level - 1, 0), 15) * 0.004;
  },

  playMusic() {
    if (!this.musicEl) return;
    const p = this.musicEl.play();
    if (p) p.catch(() => {}); // autoplay refusal: stay silent, no crash
  },

  // New game: always a fresh random track (not the previous game's),
  // from the very first level.
  startMusic() {
    if (this.fadeTimer) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
    this.loadTrack(this.pickTrack());
    this.musicEl.volume = MUSIC_VOLUME;
    this.updateRate();
    this.playMusic();
  },

  // Resume after pause: same track, same spot — no reshuffle.
  resumeMusic() {
    if (this.fadeTimer) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
    if (!this.musicEl) { this.startMusic(); return; }
    this.musicEl.volume = MUSIC_VOLUME;
    this.updateRate();
    if (this.musicEl.paused) this.playMusic();
  },

  pauseMusic() {
    if (this.musicEl && !this.musicEl.paused) this.musicEl.pause();
  },

  stopMusic() {
    // Fade out on game over instead of cutting the orchestra off.
    if (!this.musicEl || this.musicEl.paused) return;
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => {
      if (!this.musicEl) { clearInterval(this.fadeTimer); this.fadeTimer = null; return; }
      this.musicEl.volume = Math.max(0, this.musicEl.volume - 0.05);
      if (this.musicEl.volume <= 0) {
        this.musicEl.pause();
        this.musicEl.currentTime = 0;
        this.musicEl.volume = MUSIC_VOLUME;
        clearInterval(this.fadeTimer);
        this.fadeTimer = null;
      }
    }, 60);
  },

  musicState() {
    if (!this.musicEl) return { loaded: false };
    return {
      loaded: true,
      src: this.musicEl.getAttribute("src"),
      trackCount: MUSIC_TRACKS.length,
      loop: this.musicEl.loop,
      paused: this.musicEl.paused,
      readyState: this.musicEl.readyState,
      currentTime: this.musicEl.currentTime,
      duration: this.musicEl.duration,
      playbackRate: this.musicEl.playbackRate,
      muted: this.musicEl.muted,
    };
  },

  sfx(name) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case "move": this.tone(220, t, 0.04, { type: "square", gain: 0.045 }); break;
      case "rotate": this.tone(330, t, 0.06, { type: "square", gain: 0.06, slideTo: 440 }); break;
      case "hold": this.tone(520, t, 0.09, { type: "triangle", gain: 0.1, slideTo: 700 }); break;
      case "lock": this.tone(140, t, 0.09, { type: "sine", gain: 0.22, slideTo: 70 }); break;
      case "harddrop":
        this.tone(180, t, 0.14, { type: "sine", gain: 0.34, slideTo: 45 });
        this.noise(t, 0.08, { gain: 0.12, highpass: 900 });
        break;
      case "clear":
        [660, 880, 1100].forEach((f, i) =>
          this.tone(f, t + i * 0.05, 0.12, { type: "square", gain: 0.09 }));
        break;
      case "tetris":
        [523, 659, 784, 1047, 1319].forEach((f, i) =>
          this.tone(f, t + i * 0.06, 0.2, { type: "square", gain: 0.12 }));
        this.noise(t, 0.3, { gain: 0.08, highpass: 4000 });
        break;
      case "levelup":
        [440, 554, 659, 880].forEach((f, i) =>
          this.tone(f, t + i * 0.07, 0.16, { type: "triangle", gain: 0.14 }));
        break;
      case "gameover":
        [392, 370, 349, 311].forEach((f, i) =>
          this.tone(f, t + i * 0.22, 0.3, { type: "triangle", gain: 0.16 }));
        break;
    }
  },
};
AudioEngine.setMuted(AudioEngine.muted);

// ---------- Rendering ----------
function drawBlock(c, x, y, size, type, { alpha = 1, eyes = false } = {}) {
  const px = x * size;
  const py = y * size;
  const r = Math.max(3, size * 0.18);
  c.save();
  c.globalAlpha = alpha;
  const grad = c.createLinearGradient(px, py, px, py + size);
  grad.addColorStop(0, lighten(COLORS[type], 0.35));
  grad.addColorStop(0.5, COLORS[type]);
  grad.addColorStop(1, darken(COLORS[type], 0.25));
  c.fillStyle = grad;
  roundRect(c, px + 1, py + 1, size - 2, size - 2, r);
  c.fill();
  c.fillStyle = "rgba(255,255,255,0.35)";
  roundRect(c, px + size * 0.14, py + size * 0.1, size * 0.72, size * 0.26, r * 0.7);
  c.fill();
  if (eyes) {
    // Little monster eyes on the falling piece. Blink occasionally.
    const blink = Math.floor(performance.now() / 2800) % 9 === 0;
    c.fillStyle = "#14142b";
    const ey = py + size * 0.52;
    const er = size * (blink ? 0.03 : 0.09);
    for (const ex of [px + size * 0.36, px + size * 0.64]) {
      c.beginPath();
      c.ellipse(ex, ey, size * 0.09, er, 0, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.restore();
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) {
    r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt;
  } else {
    r *= 1 + amt; g *= 1 + amt; b *= 1 + amt;
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
const lighten = (hex, amt) => shade(hex, amt);
const darken = (hex, amt) => shade(hex, -amt);

function drawMini(canvas, type, centerY, dimmed = false) {
  const c = canvas.getContext("2d");
  if (!type) return;
  const matrix = SHAPES[type];
  const size = 20;
  const w = matrix[0].length * size;
  const h = matrix.length * size;
  const ox = (96 - w) / 2;
  const oy = centerY - h / 2;
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix[y].length; x++) {
      if (!matrix[y][x]) continue;
      c.save();
      c.translate(ox, oy);
      drawBlock(c, x, y, size, type, { alpha: dimmed ? 0.3 : 1 });
      c.restore();
    }
  }
}

// ---------- Piece animation (round 4: silky movement) ----------
// Logic stays instantaneous (collision, locking, scoring unchanged);
// only the drawn position eases toward the logic position. Every tween
// retargets from the current drawn position, so fast inputs and DAS
// never queue up behind an animation.
const MOVE_MS = 80; // one-cell slide
const ROTATE_MS = 130; // quarter turn around the piece centre
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutQuad = (t) => 1 - (1 - t) * (1 - t);
// Even-paced turn: accelerates in, decelerates out, settles exact.
// (A front-loaded ease made the rotation feel like a snap again.)
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const anim = {
  x: 0, y: 0, angle: 0, scale: 1,
  last: null, // last logic {x, y, rot, type} we reacted to
  xTween: null, // {from, to, start, dur}
  rotTween: null, // {from, start, dur} angle eases from -> 0
  spawnAt: 0,
  snapNext: true, // set on spawn / hold / lock / restart
};
let dropTrail = null; // brief hard-drop motion streak {cells, distance, type, start}
let pendingDropDistance = 0;

function snapAnim(now) {
  const p = game.current;
  anim.xTween = null;
  anim.rotTween = null;
  anim.angle = 0;
  anim.scale = 1;
  anim.snapNext = false;
  if (!p) { anim.last = null; return; }
  anim.x = p.x;
  anim.y = p.y;
  anim.last = { x: p.x, y: p.y, rot: p.rot, type: p.type };
  anim.spawnAt = now;
}

function updateAnim(now, dt) {
  const p = game.current;
  if (!p || game.gameOver) { anim.last = null; return; }
  if (anim.snapNext || !anim.last) { snapAnim(now); return; }
  const last = anim.last;
  // Safety net: a new piece arrived without an event flag.
  if (p.type !== last.type || p.y < last.y - 3) { snapAnim(now); return; }

  if (p.rot !== last.rot) {
    const step = (((p.rot - last.rot) % 4) + 4) % 4;
    const dir = step === 3 ? -1 : 1;
    // Continue from wherever the angle is now: interrupting a turn
    // mid-flight adds the next quarter turn instead of restarting.
    anim.rotTween = { from: anim.angle - dir * Math.PI / 2, start: now, dur: ROTATE_MS };
    anim.xTween = { from: anim.x, to: p.x, start: now, dur: ROTATE_MS };
  } else if (p.x !== last.x) {
    const dist = Math.abs(p.x - anim.x);
    anim.xTween = {
      from: anim.x, to: p.x, start: now,
      dur: Math.min(90, MOVE_MS + Math.max(0, dist - 1) * 15),
    };
  }
  anim.last = { x: p.x, y: p.y, rot: p.rot, type: p.type };

  // Horizontal slide.
  if (anim.xTween) {
    const t = Math.min(1, (now - anim.xTween.start) / anim.xTween.dur);
    anim.x = anim.xTween.from + (anim.xTween.to - anim.xTween.from) * easeOutQuad(t);
    if (t >= 1) { anim.x = anim.xTween.to; anim.xTween = null; }
  } else {
    anim.x = p.x;
  }

  // Rotation around the piece centre, slight shrink mid-turn.
  if (anim.rotTween) {
    const t = Math.min(1, (now - anim.rotTween.start) / anim.rotTween.dur);
    anim.angle = anim.rotTween.from * (1 - easeInOutCubic(t));
    anim.scale = 1 - 0.05 * Math.sin(Math.PI * t);
    if (t >= 1) { anim.angle = 0; anim.scale = 1; anim.rotTween = null; }
  } else {
    anim.angle = 0;
    // Small spawn pop-in.
    const t = Math.min(1, (now - anim.spawnAt) / 130);
    anim.scale = 0.88 + 0.12 * easeOutCubic(t);
  }

  // Vertical: continuous fall. The target includes the gravity
  // fraction, so the piece glides between rows instead of stepping;
  // an exponential chase (tau ~20ms, 9ms soft-dropping) keeps it
  // glued to the logic position without lagging behind inputs.
  const interval = softDropping
    ? Math.max(20, game.gravityMs() / 20)
    : game.gravityMs();
  const frac = game.isGrounded() ? 0 : Math.min(0.98, game.gravityAcc / interval);
  const targetY = p.y + frac;
  const tau = softDropping ? 9 : 20;
  anim.y += (targetY - anim.y) * (1 - Math.exp(-dt / tau));
  if (Math.abs(targetY - anim.y) < 0.002) anim.y = targetY;
  // Never draw below the resting row: locking aligns exactly, no
  // residual offset when the piece merges into the stack.
  const rest = game.dropY();
  if (anim.y > rest) anim.y = rest;
}

function drawCurrentPiece() {
  const p = game.current;
  if (!p || game.gameOver) return;
  const n = p.matrix.length;
  const cx = (anim.x + n / 2) * CELL;
  const cy = (anim.y + n / 2) * CELL;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, COLS * CELL, ROWS * CELL);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(anim.angle);
  ctx.scale(anim.scale, anim.scale);
  ctx.translate(-cx, -cy);
  game.cellsOf().forEach((cell, i) => {
    drawBlock(ctx, anim.x + (cell.x - p.x), anim.y + (cell.y - p.y), CELL, p.type, {
      eyes: i === 1,
    });
  });
  ctx.restore();
}

function drawDropTrail(now) {
  if (!dropTrail) return;
  const t = (now - dropTrail.start) / 130;
  if (t >= 1) { dropTrail = null; return; }
  ctx.save();
  for (const cell of dropTrail.cells) {
    if (cell.y < 0) continue;
    const top = Math.max(0, cell.y - dropTrail.distance) * CELL;
    const bottom = (cell.y + 1) * CELL;
    const grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(1, COLORS[dropTrail.type]);
    ctx.globalAlpha = (1 - t) * 0.3;
    ctx.fillStyle = grad;
    ctx.fillRect(cell.x * CELL + 3, top, CELL - 6, bottom - top);
  }
  ctx.restore();
}

function render(now) {
  ctx.save();
  ctx.clearRect(0, 0, COLS * CELL, ROWS * CELL);
  if (shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }
  // No grid: clean board, blocks carry the picture.
  // Stack
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const cell = game.board[y][x];
      if (cell) drawBlock(ctx, x, y, CELL, cell);
    }
  }
  // Clear flash
  clearFlash = clearFlash.filter((f) => f.until > now);
  for (const f of clearFlash) {
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillRect(0, f.row * CELL, COLS * CELL, CELL);
  }
  // Hard-drop streak, then the falling piece (animated position).
  drawDropTrail(now);
  drawCurrentPiece();
  // Particles
  particles = particles.filter((p) => p.life > 0);
  for (const p of particles) {
    p.x += p.vx; p.y += p.vy; p.vy += 0.35; p.life -= 16;
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x, p.y, p.size, p.size);
    ctx.restore();
  }
  ctx.restore();
  shake *= 0.86;

  // Hold / next
  const hc = holdCanvas.getContext("2d");
  hc.clearRect(0, 0, 96, 72);
  drawMini(holdCanvas, game.hold, 38, !game.canHold);
  const nc = nextCanvas.getContext("2d");
  nc.clearRect(0, 0, 96, 300);
  game.nextPieces(5).forEach((type, i) => drawMini(nextCanvas, type, 34 + i * 56));

  // Stats
  els.score.textContent = game.score.toLocaleString();
  els.level.textContent = game.level;
  els.lines.textContent = game.lines;
  if (game.score > best) {
    best = game.score;
    els.best.textContent = best.toLocaleString();
  }
  const elapsed = running
    ? (paused ? pauseStarted : now) - startedAt - pausedAccum
    : 0;
  const s = Math.max(0, Math.floor(elapsed / 1000));
  els.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---------- Effects from game events ----------
function spawnParticles(rows) {
  for (const row of rows) {
    for (let x = 0; x < COLS; x++) {
      for (let i = 0; i < 3; i++) {
        particles.push({
          x: x * CELL + Math.random() * CELL,
          y: row * CELL + Math.random() * CELL,
          vx: (Math.random() - 0.5) * 6,
          vy: -Math.random() * 6 - 1,
          size: 3 + Math.random() * 5,
          color: Object.values(COLORS)[Math.floor(Math.random() * 7)],
          life: 500 + Math.random() * 450,
          maxLife: 950,
        });
      }
    }
  }
}

// Round 4: no floating text at all. Feedback is purely visual
// (particles, flash, shake, drop streak) plus sound.
function spawnDust(cells, type) {
  for (const cell of cells) {
    if (cell.y < 0) continue;
    for (let i = 0; i < 2; i++) {
      particles.push({
        x: cell.x * CELL + Math.random() * CELL,
        y: (cell.y + 1) * CELL - 2,
        vx: (Math.random() - 0.5) * 5,
        vy: -Math.random() * 2.5,
        size: 2 + Math.random() * 4,
        color: COLORS[type],
        life: 320 + Math.random() * 260,
        maxLife: 580,
      });
    }
  }
}

function handleEvents() {
  for (const ev of game.drainEvents()) {
    if (ev.type === "harddrop") {
      AudioEngine.sfx("harddrop");
      pendingDropDistance = ev.distance;
      if (ev.distance > 8) shake = Math.max(shake, 5);
    } else if (ev.type === "lock") {
      AudioEngine.sfx("lock");
      // The locked cells are already in the stack at their logic
      // position; snap the animation to the freshly spawned piece.
      anim.snapNext = true;
      if (pendingDropDistance > 1) {
        dropTrail = {
          cells: ev.cells, distance: pendingDropDistance,
          type: ev.piece, start: performance.now(),
        };
        spawnDust(ev.cells, ev.piece);
      }
      pendingDropDistance = 0;
    } else if (ev.type === "hold") {
      AudioEngine.sfx("hold");
      anim.snapNext = true;
    } else if (ev.type === "clear") {
      const now = performance.now();
      for (const row of ev.rows) clearFlash.push({ row, until: now + 130 });
      spawnParticles(ev.rows);
      if (ev.tspin) {
        AudioEngine.sfx("tetris");
        shake = Math.max(shake, 7);
      } else if (ev.count === 4) {
        AudioEngine.sfx("tetris");
        shake = Math.max(shake, ev.b2b ? 12 : 10);
        spawnParticles(ev.rows); // double burst for a Tetris
      } else if (ev.count > 0) {
        AudioEngine.sfx("clear");
      }
      if (ev.perfectClear) {
        spawnParticles(ev.rows);
        spawnParticles(ev.rows);
        shake = Math.max(shake, 12);
        AudioEngine.sfx("tetris");
      }
      if (ev.combo >= 1) {
        shake = Math.max(shake, Math.min(3 + ev.combo * 1.5, 9));
      }
    } else if (ev.type === "levelup") {
      AudioEngine.sfx("levelup");
      AudioEngine.updateRate();
      // A quiet burst along the floor; the music nudges faster too.
      spawnDust(
        Array.from({ length: COLS }, (_, x) => ({ x, y: ROWS - 1 })), "O");
    } else if (ev.type === "gameover") {
      onGameOver();
    }
  }
}

// ---------- Game flow ----------
function showOverlay(title, html, btnText) {
  overlayTitle.textContent = title;
  overlayText.innerHTML = html;
  overlayBtn.textContent = btnText;
  overlay.classList.remove("hidden");
}

function startGame() {
  AudioEngine.ensure();
  game = new Game();
  particles = [];
  clearFlash = [];
  dropTrail = null;
  pendingDropDistance = 0;
  anim.snapNext = true;
  running = true;
  paused = false;
  startedAt = performance.now();
  pausedAccum = 0;
  overlay.classList.add("hidden");
  els.pauseBtn.textContent = "⏸️";
  AudioEngine.startMusic();
}

function togglePause() {
  if (!running || game.gameOver) return;
  paused = !paused;
  if (paused) {
    pauseStarted = performance.now();
    AudioEngine.pauseMusic();
    showOverlay("Pause", "", "Resume");
  } else {
    pausedAccum += performance.now() - pauseStarted;
    overlay.classList.add("hidden");
    AudioEngine.resumeMusic();
  }
  els.pauseBtn.textContent = paused ? "▶️" : "⏸️";
}

function onGameOver() {
  running = false;
  AudioEngine.stopMusic();
  AudioEngine.sfx("gameover");
  const isBest = game.score >= best && game.score > 0;
  localStorage.setItem("xiaomonsteer-tetris-best", String(best));
  const mins = Math.floor(game.elapsedMs / 60000);
  const secs = Math.floor((game.elapsedMs % 60000) / 1000);
  showOverlay(
    "Game Over",
    `Score <strong>${game.score.toLocaleString()}</strong>${isBest ? " · Best!" : ""}<br>` +
    `Lines ${game.lines} · Level ${game.level}<br>` +
    `Time ${mins}:${String(secs).padStart(2, "0")} · Best ${best.toLocaleString()}`,
    "Again"
  );
}

// Switching apps / locking the phone mid-game should not kill the run.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && running && !paused && !game.gameOver) togglePause();
});

overlayBtn.addEventListener("click", () => {
  if (paused) togglePause();
  else startGame();
});
document.getElementById("btn-restart").addEventListener("click", startGame);
els.pauseBtn.addEventListener("click", togglePause);
els.musicBtn.addEventListener("click", () => {
  AudioEngine.ensure();
  AudioEngine.setMuted(!AudioEngine.muted);
});

// ---------- Actions ----------
const actions = {
  left() { if (game.move(-1)) AudioEngine.sfx("move"); },
  right() { if (game.move(1)) AudioEngine.sfx("move"); },
  rotate() { if (game.rotate(1)) AudioEngine.sfx("rotate"); },
  rotateCCW() { if (game.rotate(-1)) AudioEngine.sfx("rotate"); },
  down() { softDropping = true; },
  drop() { game.hardDrop(); },
  hold() { game.holdPiece(); },
};

function canAct() {
  return running && !paused && !game.gameOver;
}

// ---------- Keyboard with DAS/ARR ----------
const DAS_MS = 120;
const ARR_MS = 28;
const held = { left: 0, right: 0 };
const keyState = {};

window.addEventListener("keydown", (e) => {
  const k = e.key;
  if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", " "].includes(k)) e.preventDefault();
  if (e.repeat) return;
  AudioEngine.ensure();
  if (!running || game.gameOver) {
    if (k === "Enter" || k === " ") startGame();
    return;
  }
  if (k === "p" || k === "P" || k === "Escape") { togglePause(); return; }
  if (k === "m" || k === "M") { AudioEngine.setMuted(!AudioEngine.muted); return; }
  if (k === "r" || k === "R") { startGame(); return; }
  if (!canAct()) return;
  keyState[k] = true;
  switch (k) {
    case "ArrowLeft": actions.left(); held.left = performance.now(); break;
    case "ArrowRight": actions.right(); held.right = performance.now(); break;
    case "ArrowDown": actions.down(); break;
    case "ArrowUp": case "x": case "X": actions.rotate(); break;
    case "z": case "Z": actions.rotateCCW(); break;
    case " ": actions.drop(); break;
    case "c": case "C": case "Shift": actions.hold(); break;
  }
});

window.addEventListener("keyup", (e) => {
  keyState[e.key] = false;
  if (e.key === "ArrowDown") softDropping = false;
  if (e.key === "ArrowLeft") held.left = 0;
  if (e.key === "ArrowRight") held.right = 0;
});

let arrAcc = 0;
function processHeldKeys(dt, now) {
  // Most recently pressed direction wins.
  const dir = held.left > held.right ? -1 : held.right > 0 ? 1 : 0;
  if (!dir) { arrAcc = 0; return; }
  const since = now - Math.max(held.left, held.right);
  if (since < DAS_MS) return;
  arrAcc += dt;
  while (arrAcc >= ARR_MS) {
    arrAcc -= ARR_MS;
    if (dir < 0) actions.left(); else actions.right();
  }
}

// ---------- Touch: swipe on board + buttons ----------
let touch = null;
boardCanvas.addEventListener("pointerdown", (e) => {
  AudioEngine.ensure();
  touch = {
    id: e.pointerId, x: e.clientX, y: e.clientY,
    lastX: e.clientX, lastY: e.clientY,
    startTime: performance.now(), moved: false, softCells: 0,
  };
  boardCanvas.setPointerCapture(e.pointerId);
});

boardCanvas.addEventListener("pointermove", (e) => {
  if (!touch || e.pointerId !== touch.id || !canAct()) return;
  const rect = boardCanvas.getBoundingClientRect();
  const cellPx = rect.width / COLS;
  const dx = e.clientX - touch.lastX;
  const dy = e.clientY - touch.lastY;
  if (Math.abs(e.clientX - touch.x) > 8 || Math.abs(e.clientY - touch.y) > 8) touch.moved = true;
  // Horizontal: one cell per cellPx of swipe.
  if (Math.abs(dx) >= cellPx * 0.55) {
    const steps = Math.floor(Math.abs(dx) / (cellPx * 0.55));
    for (let i = 0; i < steps; i++) dx > 0 ? actions.right() : actions.left();
    touch.lastX += Math.sign(dx) * steps * cellPx * 0.55;
  }
  // Vertical down: soft drop cells.
  if (dy > cellPx * 0.7) {
    const steps = Math.floor(dy / (cellPx * 0.7));
    for (let i = 0; i < steps; i++) game.softDropStep();
    touch.lastY += steps * cellPx * 0.7;
    touch.softCells += steps;
  } else if (dy < -cellPx * 1.2) {
    // Swipe up: hold.
    actions.hold();
    touch.lastY = e.clientY;
    touch.moved = true;
  }
});

boardCanvas.addEventListener("pointerup", (e) => {
  if (!touch || e.pointerId !== touch.id) return;
  const dt = performance.now() - touch.startTime;
  const totalDy = e.clientY - touch.y;
  const rect = boardCanvas.getBoundingClientRect();
  if (canAct()) {
    if (!touch.moved && dt < 300) {
      actions.rotate(); // tap = rotate
    } else if (
      (totalDy > rect.height * 0.14 && dt < 400) ||
      (totalDy > 50 && totalDy / Math.max(dt, 1) > 0.35)
    ) {
      actions.drop(); // fast flick down = hard drop (velocity-based)
    }
  }
  touch = null;
});
boardCanvas.addEventListener("pointercancel", () => { touch = null; });

// On-screen buttons with hold-to-repeat for left/right/down.
document.querySelectorAll("#touch-controls button").forEach((btn) => {
  const action = btn.dataset.action;
  let repeatTimer = null;
  let repeatInterval = null;
  const fire = () => { if (canAct()) actions[action](); };
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    AudioEngine.ensure();
    fire();
    if (["left", "right", "down"].includes(action)) {
      repeatTimer = setTimeout(() => {
        repeatInterval = setInterval(() => {
          if (action === "down") game.softDropStep();
          else fire();
        }, action === "down" ? 45 : 55);
      }, 220);
    }
  });
  const stop = () => {
    clearTimeout(repeatTimer);
    clearInterval(repeatInterval);
    if (action === "down") softDropping = false;
  };
  btn.addEventListener("pointerup", stop);
  btn.addEventListener("pointercancel", stop);
  btn.addEventListener("pointerleave", stop);
});

// ---------- Main loop ----------
function frame(now) {
  const dt = Math.min(now - lastTime, 100);
  lastTime = now;
  if (canAct()) {
    processHeldKeys(dt, now);
    game.tick(dt, { softDropping });
  }
  // Always drain events: a hard drop from keyboard/touch can end the game
  // outside tick(), and canAct() is already false by the next frame.
  handleEvents();
  updateAnim(now, dt);
  render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Test hooks for headless playtests.
window.__tetris = {
  get game() { return game; },
  get running() { return running; },
  get paused() { return paused; },
  start: startGame,
  actions,
  music: () => AudioEngine.musicState(),
  musicEl: () => AudioEngine.musicEl,
  snapshot: () => game.snapshot(),
  // Drawn (animated) vs logic position, for verifying smooth motion.
  animState: () => ({
    x: anim.x, y: anim.y, angle: anim.angle, scale: anim.scale,
    logic: game.current
      ? { x: game.current.x, y: game.current.y, rot: game.current.rot }
      : null,
  }),
};
