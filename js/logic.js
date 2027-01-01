// Pure Tetris logic. Runs in the browser and in Node (tests + playtest bot).
// Board: 10 wide, 20 tall. Cells hold a piece letter or null.

export const COLS = 10;
export const ROWS = 20;

export const SHAPES = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  O: [[1, 1], [1, 1]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
};

export const COLORS = {
  I: "#22d3ee", O: "#facc15", T: "#c084fc", S: "#4ade80",
  Z: "#fb7185", J: "#60a5fa", L: "#fb923c",
};

const KICKS_JLSTZ = {
  "0>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "1>0": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "1>2": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "2>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "2>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "3>2": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "3>0": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "0>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};

const KICKS_I = {
  "0>1": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "1>0": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "1>2": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "2>1": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "2>3": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "3>2": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "3>0": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "0>3": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

// Milliseconds per gravity cell, index = level - 1. Tuned by bot playtests.
export const GRAVITY_MS = [
  900, 780, 670, 575, 490, 415, 350, 295, 250, 210,
  178, 150, 128, 110, 95, 82, 72, 63, 55, 48,
  // Round 2: keep accelerating past level 20 (bot playtests showed the
  // 48ms cap let strong players live forever). Floor 15ms from level 30.
  44, 40, 36, 32, 28, 25, 22, 19, 17, 15,
];

export const LOCK_DELAY_MS = 500;
// Lock delay shrinks at high level so endgame stays tense: 500ms through
// level 15, then -15ms per level down to a 320ms floor.
export function lockDelayForLevel(level) {
  return Math.max(320, LOCK_DELAY_MS - Math.max(0, level - 15) * 15);
}
export const MAX_LOCK_RESETS = 15;
export const LINES_PER_LEVEL = 10;

const LINE_SCORES = [0, 100, 300, 500, 800];
const TSPIN_SCORES = [400, 800, 1200, 1600];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rotateMatrix(matrix, dir) {
  const n = matrix.length;
  const out = Array.from({ length: n }, () => Array(n).fill(0));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!matrix[y][x]) continue;
      if (dir > 0) out[x][n - 1 - y] = 1;
      else out[n - 1 - x][y] = 1;
    }
  }
  return out;
}

export function emptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

export class Game {
  constructor({ seed = null, rng = null } = {}) {
    this.rng = rng || (seed !== null ? mulberry32(seed) : Math.random);
    this.board = emptyBoard();
    this.queue = [];
    this.current = null;
    this.hold = null;
    this.canHold = true;
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.combo = -1;
    this.b2b = false;
    this.pieces = 0;
    // Round 3 stats for the game-over summary.
    this.tetrises = 0;
    this.tspins = 0;
    this.maxCombo = 0;
    this.perfectClears = 0;
    this.gameOver = false;
    this.events = [];
    this.gravityAcc = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastActionWasRotate = false;
    this.lastKickIndex = 0;
    this.elapsedMs = 0;
    this.refillQueue();
    this.spawn();
  }

  refillQueue() {
    while (this.queue.length < 14) {
      const bag = ["I", "O", "T", "S", "Z", "J", "L"];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.queue.push(...bag);
    }
  }

  nextPieces(n = 5) {
    this.refillQueue();
    return this.queue.slice(0, n);
  }

  spawn(type = null) {
    this.refillQueue();
    const t = type || this.queue.shift();
    const matrix = SHAPES[t].map((row) => [...row]);
    const x = t === "O" ? 4 : 3;
    const y = t === "I" ? -2 : t === "O" ? -1 : -1;
    this.current = { type: t, matrix, x, y, rot: 0 };
    this.gravityAcc = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastActionWasRotate = false;
    if (this.collides(this.current)) {
      // Try nudging up once, guideline style, then declare game over.
      this.current.y -= 1;
      if (this.collides(this.current)) {
        this.gameOver = true;
        this.events.push({ type: "gameover", score: this.score, lines: this.lines });
      }
    }
    return this.current;
  }

  cellsOf(piece = this.current) {
    const cells = [];
    const m = piece.matrix;
    for (let y = 0; y < m.length; y++) {
      for (let x = 0; x < m[y].length; x++) {
        if (m[y][x]) cells.push({ x: piece.x + x, y: piece.y + y });
      }
    }
    return cells;
  }

  collides(piece) {
    for (const { x, y } of this.cellsOf(piece)) {
      if (x < 0 || x >= COLS || y >= ROWS) return true;
      if (y >= 0 && this.board[y][x]) return true;
    }
    return false;
  }

  isGrounded() {
    if (!this.current) return false;
    return this.collides({ ...this.current, y: this.current.y + 1 });
  }

  ghostY() {
    let y = this.current.y;
    while (!this.collides({ ...this.current, y: y + 1 })) y++;
    return y;
  }

  touchLockReset() {
    if (this.isGrounded() && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  move(dx) {
    if (this.gameOver || !this.current) return false;
    const trial = { ...this.current, x: this.current.x + dx };
    if (this.collides(trial)) return false;
    this.current.x += dx;
    this.lastActionWasRotate = false;
    this.touchLockReset();
    return true;
  }

  rotate(dir) {
    if (this.gameOver || !this.current) return false;
    const p = this.current;
    if (p.type === "O") return false;
    const from = p.rot;
    const to = (from + dir + 4) % 4;
    const matrix = rotateMatrix(p.matrix, dir);
    const table = p.type === "I" ? KICKS_I : KICKS_JLSTZ;
    const kicks = table[`${from}>${to}`] || [[0, 0]];
    for (let i = 0; i < kicks.length; i++) {
      const [kx, ky] = kicks[i];
      const trial = { ...p, matrix, x: p.x + kx, y: p.y + ky, rot: to };
      if (!this.collides(trial)) {
        this.current = trial;
        this.lastActionWasRotate = true;
        this.lastKickIndex = i;
        this.touchLockReset();
        return true;
      }
    }
    return false;
  }

  softDropStep() {
    if (this.gameOver || !this.current) return false;
    if (!this.isGrounded()) {
      this.current.y++;
      this.score += 1;
      this.lastActionWasRotate = false;
      return true;
    }
    return false;
  }

  hardDrop() {
    if (this.gameOver || !this.current) return 0;
    const target = this.ghostY();
    const distance = target - this.current.y;
    this.current.y = target;
    this.score += distance * 2;
    this.events.push({ type: "harddrop", distance });
    this.lockPiece();
    return distance;
  }

  holdPiece() {
    if (this.gameOver || !this.current || !this.canHold) return false;
    const cur = this.current.type;
    if (this.hold === null) {
      this.hold = cur;
      this.spawn();
    } else {
      const swap = this.hold;
      this.hold = cur;
      this.spawn(swap);
    }
    this.canHold = false;
    this.events.push({ type: "hold", hold: this.hold });
    return true;
  }

  // Height of the tallest column, for the danger warning.
  stackHeight() {
    for (let y = 0; y < ROWS; y++) {
      if (this.board[y].some((c) => c)) return ROWS - y;
    }
    return 0;
  }

  gravityMs() {
    return GRAVITY_MS[Math.min(this.level - 1, GRAVITY_MS.length - 1)];
  }

  // Advance time. softDropping makes gravity 20x faster (min 20ms per cell).
  tick(dtMs, { softDropping = false } = {}) {
    if (this.gameOver || !this.current) return;
    this.elapsedMs += dtMs;
    if (this.isGrounded()) {
      this.lockTimer += dtMs;
      if (this.lockTimer >= lockDelayForLevel(this.level)) this.lockPiece();
      return;
    }
    this.lockTimer = 0;
    const interval = softDropping
      ? Math.max(20, this.gravityMs() / 20)
      : this.gravityMs();
    this.gravityAcc += dtMs;
    while (this.gravityAcc >= interval) {
      this.gravityAcc -= interval;
      if (!this.isGrounded()) {
        this.current.y++;
        if (softDropping) this.score += 1;
        this.lastActionWasRotate = false;
      } else {
        break;
      }
    }
    if (this.isGrounded()) this.lockTimer = 0;
  }

  isTSpin() {
    const p = this.current;
    if (!p || p.type !== "T" || !this.lastActionWasRotate) return false;
    // Center of the T in its 3x3 box.
    const cx = p.x + 1;
    const cy = p.y + 1;
    let corners = 0;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || x >= COLS || y >= ROWS) corners++;
      else if (y >= 0 && this.board[y][x]) corners++;
    }
    return corners >= 3;
  }

  lockPiece() {
    const p = this.current;
    if (!p) return;
    const tspin = this.isTSpin();
    const cells = this.cellsOf(p);
    let lockedAbove = false;
    for (const { x, y } of cells) {
      if (y < 0) lockedAbove = true;
      else this.board[y][x] = p.type;
    }
    this.pieces++;
    this.events.push({ type: "lock", piece: p.type, cells });

    const fullRows = [];
    for (let y = 0; y < ROWS; y++) {
      if (this.board[y].every((c) => c)) fullRows.push(y);
    }
    const cleared = fullRows.length;
    if (cleared > 0) {
      this.board = this.board.filter((_, y) => !fullRows.includes(y));
      while (this.board.length < ROWS) this.board.unshift(Array(COLS).fill(null));
    }

    const difficult = cleared === 4 || (tspin && cleared > 0);
    let gained = 0;
    if (tspin) {
      gained = TSPIN_SCORES[Math.min(cleared, 3)] * this.level;
    } else if (cleared > 0) {
      gained = LINE_SCORES[cleared] * this.level;
    }
    let b2bBonus = false;
    if (difficult && this.b2b) {
      gained = Math.floor(gained * 1.5);
      b2bBonus = true;
    }
    if (cleared > 0) {
      this.combo++;
      if (this.combo > 0) gained += 50 * this.combo * this.level;
      if (difficult) this.b2b = true;
      else this.b2b = false;
    } else {
      this.combo = -1;
      if (tspin) gained = TSPIN_SCORES[0] * this.level;
    }
    // Perfect Clear: board completely empty after a clear. Rare, juicy.
    const perfectClear =
      cleared > 0 && this.board.every((row) => row.every((c) => !c));
    if (perfectClear) {
      gained += 3500 * this.level;
      this.perfectClears++;
    }
    if (cleared === 4) this.tetrises++;
    if (tspin && cleared > 0) this.tspins++;
    if (cleared > 0) this.maxCombo = Math.max(this.maxCombo, this.combo + 1);
    this.score += gained;
    this.lines += cleared;

    if (cleared > 0 || tspin) {
      this.events.push({
        type: "clear",
        count: cleared,
        rows: fullRows,
        combo: this.combo,
        b2b: b2bBonus,
        tspin,
        perfectClear,
        gained,
      });
    }

    const newLevel = Math.floor(this.lines / LINES_PER_LEVEL) + 1;
    if (newLevel > this.level) {
      this.level = newLevel;
      this.events.push({ type: "levelup", level: this.level });
    }

    this.canHold = true;
    if (lockedAbove) {
      this.gameOver = true;
      this.current = null;
      this.events.push({ type: "gameover", score: this.score, lines: this.lines });
      return;
    }
    this.spawn();
  }

  drainEvents() {
    const ev = this.events;
    this.events = [];
    return ev;
  }

  snapshot() {
    return {
      board: this.board.map((row) => [...row]),
      current: this.current
        ? { type: this.current.type, x: this.current.x, y: this.current.y, rot: this.current.rot }
        : null,
      hold: this.hold,
      canHold: this.canHold,
      queue: this.nextPieces(5),
      score: this.score,
      lines: this.lines,
      level: this.level,
      combo: this.combo,
      b2b: this.b2b,
      pieces: this.pieces,
      gameOver: this.gameOver,
      elapsedMs: this.elapsedMs,
    };
  }
}
