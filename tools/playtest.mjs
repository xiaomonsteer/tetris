// Bot playtest: a heuristic player with human-ish action speed plays full
// games against the real logic (gravity, lock delay, levels) so we can tune
// difficulty from data instead of vibes.
//
// Usage: node tools/playtest.mjs [--games 20] [--skill casual|regular|pro] [--assert]
import { Game, SHAPES, COLS, ROWS, rotateMatrix, mulberry32 } from "../js/logic.js";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const GAMES = Number(opt("games", 20));
const SKILL = opt("skill", "regular");
const ASSERT = args.includes("--assert");

const SKILLS = {
  casual: { actionMs: 190, thinkMs: 260, mistakeRate: 0.10 },
  regular: { actionMs: 125, thinkMs: 170, mistakeRate: 0.04 },
  pro: { actionMs: 75, thinkMs: 90, mistakeRate: 0.01 },
};
const skill = SKILLS[SKILL] || SKILLS.regular;

function boardFeatures(board) {
  const heights = [];
  let holes = 0;
  for (let x = 0; x < COLS; x++) {
    let top = ROWS;
    for (let y = 0; y < ROWS; y++) {
      if (board[y][x]) { top = y; break; }
    }
    heights.push(ROWS - top);
    for (let y = top + 1; y < ROWS; y++) if (!board[y][x]) holes++;
  }
  const aggregateHeight = heights.reduce((a, b) => a + b, 0);
  let bumpiness = 0;
  for (let x = 0; x < COLS - 1; x++) bumpiness += Math.abs(heights[x] - heights[x + 1]);
  const maxHeight = Math.max(...heights);
  // Reward keeping a clean well for Tetris when the stack is healthy.
  const wells = heights.filter((h) => h <= maxHeight - 4).length;
  return { aggregateHeight, holes, bumpiness, maxHeight, wells };
}

function evaluate(board, linesCleared) {
  const f = boardFeatures(board);
  return (
    -0.510066 * f.aggregateHeight +
    0.760666 * linesCleared * 2.2 +
    -0.85663 * f.holes +
    -0.184483 * f.bumpiness +
    (f.maxHeight < 12 ? 0.12 * Math.min(f.wells, 1) : 0) -
    Math.max(0, f.maxHeight - 15) * 1.4
  );
}

// Try every rotation and column for a piece type on a board copy.
function bestPlacement(game, type, rng) {
  const placements = [];
  let matrix = SHAPES[type].map((r) => [...r]);
  const seen = new Set();
  for (let rot = 0; rot < 4; rot++) {
    const key = JSON.stringify(matrix);
    if (!seen.has(key)) {
      seen.add(key);
      for (let x = -2; x < COLS; x++) {
        const cells = [];
        for (let yy = 0; yy < matrix.length; yy++)
          for (let xx = 0; xx < matrix[yy].length; xx++)
            if (matrix[yy][xx]) cells.push({ x: x + xx, y: yy });
        if (cells.some((c) => c.x < 0 || c.x >= COLS)) continue;
        // Drop.
        let dropY = -4;
        const collidesAt = (dy) =>
          cells.some((c) => {
            const y = c.y + dy;
            return y >= ROWS || (y >= 0 && game.board[y][c.x]);
          });
        while (!collidesAt(dropY + 1)) dropY++;
        if (cells.some((c) => c.y + dropY < 0)) continue;
        const board = game.board.map((r) => [...r]);
        for (const c of cells) board[c.y + dropY][c.x] = type;
        let cleared = 0;
        for (let y = 0; y < ROWS; y++) if (board[y].every(Boolean)) cleared++;
        const kept = board.filter((r) => !r.every(Boolean));
        while (kept.length < ROWS) kept.unshift(Array(COLS).fill(null));
        placements.push({ rot, x, score: evaluate(kept, cleared), cleared });
      }
    }
    matrix = rotateMatrix(matrix, 1);
  }
  placements.sort((a, b) => b.score - a.score);
  if (!placements.length) return null;
  if (rng() < skill.mistakeRate && placements.length > 3) {
    return placements[1 + Math.floor(rng() * Math.min(4, placements.length - 1))];
  }
  return placements[0];
}

function playGame(seed) {
  const game = new Game({ seed });
  const rng = mulberry32(seed * 7919 + 13);
  const dt = 16;
  const maxMs = 12 * 60 * 1000;
  let plan = null;
  let planForPiece = -1;
  let actionCooldown = skill.thinkMs;
  let simMs = 0;

  while (!game.gameOver && simMs < maxMs) {
    if (planForPiece !== game.pieces) {
      planForPiece = game.pieces;
      // Consider hold if it clearly helps and hold is available.
      plan = bestPlacement(game, game.current.type, rng);
      if (game.canHold) {
        const holdType = game.hold || game.nextPieces(1)[0];
        const holdPlan = bestPlacement(game, holdType, rng);
        if (holdPlan && plan && holdPlan.score > plan.score + 1.6) {
          game.holdPiece();
          plan = bestPlacement(game, game.current.type, rng);
        }
      }
      actionCooldown = skill.thinkMs;
    }
    actionCooldown -= dt;
    if (plan && actionCooldown <= 0 && game.current) {
      actionCooldown = skill.actionMs;
      const cur = game.current;
      if (cur.rot !== plan.rot) {
        // Rotate the shorter way.
        const diff = (plan.rot - cur.rot + 4) % 4;
        game.rotate(diff === 3 ? -1 : 1);
      } else if (cur.x < plan.x) {
        if (!game.move(1)) game.hardDrop();
      } else if (cur.x > plan.x) {
        if (!game.move(-1)) game.hardDrop();
      } else {
        game.hardDrop();
      }
    }
    game.tick(dt);
    game.drainEvents();
    simMs += dt;
  }
  return {
    seed,
    score: game.score,
    lines: game.lines,
    level: game.level,
    pieces: game.pieces,
    seconds: Math.round(simMs / 1000),
    survivedCap: !game.gameOver,
  };
}

const results = [];
for (let i = 0; i < GAMES; i++) results.push(playGame(1000 + i * 37));

const avg = (k) => results.reduce((a, r) => a + r[k], 0) / results.length;
const sorted = [...results].sort((a, b) => a.lines - b.lines);
const median = sorted[Math.floor(sorted.length / 2)];
console.log(`skill=${SKILL} games=${GAMES}`);
for (const r of results) {
  console.log(
    `seed=${r.seed} lines=${r.lines} level=${r.level} score=${r.score} ` +
    `pieces=${r.pieces} time=${r.seconds}s${r.survivedCap ? " (hit cap)" : ""}`
  );
}
console.log(
  `AVG lines=${avg("lines").toFixed(1)} level=${avg("level").toFixed(1)} ` +
  `score=${Math.round(avg("score"))} time=${avg("seconds").toFixed(0)}s | ` +
  `MEDIAN lines=${median.lines} time=${median.seconds}s`
);

if (ASSERT) {
  const ok = avg("lines") >= 25 && median.seconds >= 75;
  console.log(ok ? "ASSERT OK" : "ASSERT FAILED: difficulty curve looks off");
  process.exit(ok ? 0 : 1);
}
