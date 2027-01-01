import { Game, SHAPES, COLORS, COLS, ROWS } from "./logic.js";

// ---------- DOM ----------
const boardCanvas = document.getElementById("board");
const ctx = boardCanvas.getContext("2d");
const holdCanvas = document.getElementById("hold-canvas");
const nextCanvas = document.getElementById("next-canvas");
const overlay = document.getElementById("overlay");
const overlayEmoji = document.getElementById("overlay-emoji");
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
let floaters = [];
let shake = 0;
let clearFlash = []; // {row, until}
let lastTime = performance.now();
let softDropping = false;

els.best.textContent = best.toLocaleString();

// ---------- Audio: synthesized music + sfx ----------
const AudioEngine = {
  ctx: null,
  master: null,
  musicGain: null,
  muted: localStorage.getItem("xiaomonsteer-tetris-muted") === "1",
  playing: false,
  step: 0,
  nextNoteTime: 0,
  timer: null,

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
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.5;
    this.musicGain.connect(this.master);
  },

  setMuted(m) {
    this.muted = m;
    localStorage.setItem("xiaomonsteer-tetris-muted", m ? "1" : "0");
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
    els.musicBtn.classList.toggle("off", m);
    els.musicBtn.textContent = m ? "🔇" : "🎵";
  },

  tone(freq, time, dur, { type = "square", gain = 0.16, dest = null, slideTo = null } = {}) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, time + dur);
    g.gain.setValueAtTime(gain, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(g).connect(dest || this.master);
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
    src.connect(filter).connect(g).connect(this.musicGain);
    src.start(time);
  },

  // Korobeiniki, the classic Tetris folk melody. [note, beats]
  melody: [
    ["E5", 1], ["B4", .5], ["C5", .5], ["D5", 1], ["C5", .5], ["B4", .5],
    ["A4", 1], ["A4", .5], ["C5", .5], ["E5", 1], ["D5", .5], ["C5", .5],
    ["B4", 1.5], ["C5", .5], ["D5", 1], ["E5", 1], ["C5", 1], ["A4", 1], ["A4", 1], [null, 1],
    ["D5", 1.5], ["F5", .5], ["A5", 1], ["G5", .5], ["F5", .5],
    ["E5", 1.5], ["C5", .5], ["E5", 1], ["D5", .5], ["C5", .5],
    ["B4", 1], ["B4", .5], ["C5", .5], ["D5", 1], ["E5", 1], ["C5", 1], ["A4", 1], ["A4", 1], [null, 1],
  ],
  // One bass note per beat, 32 beats per loop (A minor groove).
  bass: [
    "A2", "E3", "A2", "E3", "A2", "E3", "A2", "E3",
    "F2", "C3", "F2", "C3", "E2", "B2", "E2", "B2",
    "A2", "E3", "A2", "E3", "F2", "C3", "F2", "C3",
    "E2", "B2", "E2", "B2", "A2", "E3", "A2", "E3",
  ],

  freq(note) {
    const map = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const m = /^([A-G])(\d)$/.exec(note);
    const semis = map[m[1]] + (Number(m[2]) - 4) * 12 - 9;
    return 440 * Math.pow(2, semis / 12);
  },

  bpm() {
    return Math.min(132 + (game.level - 1) * 4, 196);
  },

  startMusic() {
    this.ensure();
    if (!this.ctx || this.playing) return;
    this.playing = true;
    this.step = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.06;
    this.timer = setInterval(() => this.schedule(), 25);
  },

  stopMusic() {
    this.playing = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  },

  schedule() {
    if (!this.playing) return;
    // Flatten melody into eighth-note steps.
    if (!this.flat) {
      this.flat = [];
      for (const [note, beats] of this.melody) {
        const steps = Math.round(beats * 2);
        this.flat.push({ note, steps });
        for (let i = 1; i < steps; i++) this.flat.push({ note: null, steps: 0, sustain: true });
      }
    }
    const stepDur = 60 / this.bpm() / 2;
    while (this.nextNoteTime < this.ctx.currentTime + 0.14) {
      const idx = this.step % this.flat.length;
      const item = this.flat[idx];
      const t = this.nextNoteTime;
      if (item.note) {
        this.tone(this.freq(item.note), t, stepDur * item.steps * 0.92, {
          type: "square", gain: 0.11, dest: this.musicGain,
        });
        this.tone(this.freq(item.note) * 2, t, stepDur * item.steps * 0.5, {
          type: "triangle", gain: 0.035, dest: this.musicGain,
        });
      }
      if (this.step % 2 === 0) {
        const bassNote = this.bass[(this.step / 2) % this.bass.length];
        this.tone(this.freq(bassNote), t, stepDur * 1.8, {
          type: "triangle", gain: 0.2, dest: this.musicGain,
        });
        // Kick on beats 1 and 3, hat on offbeats.
        if ((this.step / 2) % 2 === 0) {
          this.tone(120, t, 0.12, { type: "sine", gain: 0.32, slideTo: 42, dest: this.musicGain });
        }
      } else {
        this.noise(t, 0.04, { gain: 0.05 });
      }
      if (this.step % 8 === 4) this.noise(t, 0.09, { gain: 0.1, highpass: 2500 });
      this.nextNoteTime += stepDur;
      this.step++;
    }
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
function drawBlock(c, x, y, size, type, { ghost = false, alpha = 1, eyes = false } = {}) {
  const px = x * size;
  const py = y * size;
  const r = Math.max(3, size * 0.18);
  c.save();
  c.globalAlpha = alpha;
  if (ghost) {
    c.strokeStyle = COLORS[type];
    c.lineWidth = 2;
    c.globalAlpha = 0.4;
    roundRect(c, px + 2, py + 2, size - 4, size - 4, r);
    c.stroke();
    c.restore();
    return;
  }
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

function render(now) {
  ctx.save();
  ctx.clearRect(0, 0, COLS * CELL, ROWS * CELL);
  if (shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }
  // Grid
  ctx.strokeStyle = "rgba(120,130,220,0.10)";
  ctx.lineWidth = 1;
  for (let x = 1; x < COLS; x++) {
    ctx.beginPath(); ctx.moveTo(x * CELL, 0); ctx.lineTo(x * CELL, ROWS * CELL); ctx.stroke();
  }
  for (let y = 1; y < ROWS; y++) {
    ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(COLS * CELL, y * CELL); ctx.stroke();
  }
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
  // Ghost + current
  if (game.current && !game.gameOver) {
    const gy = game.ghostY();
    if (gy !== game.current.y) {
      for (const cell of game.cellsOf({ ...game.current, y: gy })) {
        if (cell.y >= 0) drawBlock(ctx, cell.x, cell.y, CELL, game.current.type, { ghost: true });
      }
    }
    const cells = game.cellsOf();
    cells.forEach((cell, i) => {
      if (cell.y >= 0) {
        drawBlock(ctx, cell.x, cell.y, CELL, game.current.type, { eyes: i === 1 });
      }
    });
  }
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
  // Floating texts
  floaters = floaters.filter((f) => f.until > now);
  for (const f of floaters) {
    const t = 1 - (f.until - now) / f.dur;
    ctx.save();
    ctx.globalAlpha = 1 - t * t;
    ctx.font = `900 ${f.size}px "PingFang SC", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(10,10,30,0.85)";
    const y = f.y - t * 56;
    ctx.strokeText(f.text, COLS * CELL / 2, y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, COLS * CELL / 2, y);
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

function addFloater(text, color = "#fde047", size = 30) {
  floaters.push({
    text, color, size,
    y: ROWS * CELL * 0.42,
    dur: 1150,
    until: performance.now() + 1150,
  });
}

function handleEvents() {
  for (const ev of game.drainEvents()) {
    if (ev.type === "lock") AudioEngine.sfx("lock");
    else if (ev.type === "harddrop") {
      AudioEngine.sfx("harddrop");
      if (ev.distance > 8) shake = Math.max(shake, 5);
    } else if (ev.type === "hold") AudioEngine.sfx("hold");
    else if (ev.type === "clear") {
      const now = performance.now();
      for (const row of ev.rows) clearFlash.push({ row, until: now + 130 });
      spawnParticles(ev.rows);
      if (ev.tspin) {
        addFloater(ev.count ? `T-SPIN ${["", "SINGLE", "DOUBLE", "TRIPLE"][ev.count]}!` : "T-SPIN!", "#c084fc", 30);
        AudioEngine.sfx("tetris");
        shake = Math.max(shake, 7);
      } else if (ev.count === 4) {
        addFloater(ev.b2b ? "B2B TETRIS!!" : "TETRIS!", "#fde047", 38);
        AudioEngine.sfx("tetris");
        shake = Math.max(shake, 10);
      } else {
        addFloater(["", "SINGLE", "DOUBLE", "TRIPLE"][ev.count], "#a5f3fc", 24);
        AudioEngine.sfx("clear");
      }
      if (ev.perfectClear) {
        setTimeout(() => addFloater("PERFECT CLEAR 全清!!", "#f472b6", 34), 220);
        shake = Math.max(shake, 12);
      }
      if (ev.combo >= 1) {
        setTimeout(() => addFloater(`${ev.combo + 1} 连消 COMBO!`, "#4ade80", 24), 160);
      }
      if (ev.gained > 0) {
        setTimeout(() => addFloater(`+${ev.gained}`, "#ffffff", 20), 320);
      }
    } else if (ev.type === "levelup") {
      addFloater(`LEVEL ${ev.level} 加速!`, "#fb923c", 30);
      AudioEngine.sfx("levelup");
    } else if (ev.type === "gameover") {
      onGameOver();
    }
  }
}

// ---------- Game flow ----------
function showOverlay(emoji, title, html, btnText) {
  overlayEmoji.textContent = emoji;
  overlayTitle.textContent = title;
  overlayText.innerHTML = html;
  overlayBtn.textContent = btnText;
  overlay.classList.remove("hidden");
}

function startGame() {
  AudioEngine.ensure();
  game = new Game();
  particles = [];
  floaters = [];
  clearFlash = [];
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
    AudioEngine.stopMusic();
    showOverlay("⏸️", "暂停中", "肉牛喘口气，方块等你。", "继续游戏");
  } else {
    pausedAccum += performance.now() - pauseStarted;
    overlay.classList.add("hidden");
    AudioEngine.startMusic();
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
    isBest ? "🏆" : "🐂💨",
    isBest ? "新纪录！" : "游戏结束",
    `分数 <strong>${game.score.toLocaleString()}</strong> · 消行 ${game.lines} · 等级 ${game.level}<br>` +
    `存活 ${mins}:${String(secs).padStart(2, "0")} · 最高分 ${best.toLocaleString()}<br>` +
    `TETRIS ×${game.tetrises} · T-Spin ×${game.tspins} · 最高连消 ×${game.maxCombo}` +
    (game.perfectClears ? ` · 全清 ×${game.perfectClears}!!` : "") + `<br>` +
    (game.lines >= 100 ? "一百行！肉牛都给你让路。" :
     game.lines >= 40 ? "打得不错，肉牛点头了。" : "肉牛说：再来一局，刚才不算。"),
    "再来一局"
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
  document.body.classList.toggle(
    "danger", running && !paused && game.stackHeight() >= 15);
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
  snapshot: () => game.snapshot(),
};
