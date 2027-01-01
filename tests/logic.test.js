import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, COLS, ROWS, GRAVITY_MS, lockDelayForLevel } from "../js/logic.js";

function fillRow(game, y, except = []) {
  for (let x = 0; x < COLS; x++) {
    if (!except.includes(x)) game.board[y][x] = "J";
  }
}

test("7-bag: every 7 consecutive pieces contain all types", () => {
  const game = new Game({ seed: 42 });
  const seen = [game.current.type, ...game.nextPieces(13)];
  for (let bag = 0; bag < 2; bag++) {
    const slice = seen.slice(bag * 7, bag * 7 + 7);
    assert.deepEqual(new Set(slice), new Set(["I", "O", "T", "S", "Z", "J", "L"]));
  }
});

test("seeded games are deterministic", () => {
  const a = new Game({ seed: 7 });
  const b = new Game({ seed: 7 });
  assert.equal(a.current.type, b.current.type);
  assert.deepEqual(a.nextPieces(10), b.nextPieces(10));
});

test("hard drop locks piece, scores 2 per cell, spawns next", () => {
  const game = new Game({ seed: 1 });
  const first = game.current.type;
  const dist = game.hardDrop();
  assert.ok(dist > 10);
  assert.equal(game.score, dist * 2);
  assert.equal(game.pieces, 1);
  assert.ok(game.current);
  const filled = game.board.flat().filter(Boolean).length;
  assert.equal(filled, 4);
  assert.ok(game.board.flat().includes(first));
});

test("single line clear scores 100 and removes the row", () => {
  const game = new Game({ seed: 3 });
  fillRow(game, ROWS - 1, [4, 5]);
  game.spawn("O");
  game.current.x = 4;
  const before = game.score;
  game.hardDrop();
  assert.equal(game.lines, 1);
  assert.ok(game.score - before >= 100);
  assert.equal(game.board[ROWS - 1].filter(Boolean).length, 2); // top half of O remains
});

test("tetris scores 800 and sets back-to-back", () => {
  const game = new Game({ seed: 5 });
  for (let y = ROWS - 4; y < ROWS; y++) fillRow(game, y, [9]);
  game.spawn("I");
  game.rotate(1); // vertical
  // Move to the well at column 9.
  while (game.current.x < 7) game.move(1);
  // Vertical I occupies column x+2.
  assert.equal(game.cellsOf()[0].x, 9);
  const before = game.score;
  game.hardDrop();
  assert.equal(game.lines, 4);
  assert.ok(game.score - before >= 800);
  assert.equal(game.b2b, true);
  assert.equal(game.board.flat().filter(Boolean).length, 0);
});

test("combo increments on consecutive clears and resets on no clear", () => {
  const game = new Game({ seed: 9 });
  for (let round = 0; round < 2; round++) {
    fillRow(game, ROWS - 1, [4, 5]);
    game.spawn("O");
    game.current.x = 4;
    game.hardDrop();
    // Clean the leftover half-row so the next round is identical.
    game.board[ROWS - 1] = Array(COLS).fill(null);
  }
  assert.equal(game.combo, 1);
  game.spawn("O");
  game.current.x = 0;
  game.hardDrop();
  assert.equal(game.combo, -1);
});

test("wall kick: T rotates against the left wall", () => {
  const game = new Game({ seed: 11 });
  game.spawn("T");
  game.current.y = 10;
  while (game.move(-1)) { /* to wall */ }
  assert.equal(game.rotate(1), true);
  assert.ok(game.cellsOf().every((c) => c.x >= 0));
});

test("floor kick: I rotates on the floor via kick table", () => {
  const game = new Game({ seed: 13 });
  game.spawn("I");
  game.current.y = game.ghostY();
  assert.equal(game.isGrounded(), true);
  assert.equal(game.rotate(1), true);
  assert.ok(game.cellsOf().every((c) => c.y < ROWS));
});

test("hold swaps once per piece", () => {
  const game = new Game({ seed: 17 });
  const first = game.current.type;
  assert.equal(game.holdPiece(), true);
  assert.equal(game.hold, first);
  const second = game.current.type;
  assert.equal(game.holdPiece(), false); // already used
  assert.equal(game.current.type, second);
  game.hardDrop();
  assert.equal(game.holdPiece(), true);
  assert.equal(game.current.type, first);
});

test("lock delay: grounded piece locks after 500ms, move resets timer", () => {
  const game = new Game({ seed: 19 });
  game.current.y = game.ghostY();
  game.tick(400);
  assert.equal(game.pieces, 0);
  game.move(1); // reset
  game.tick(400);
  assert.equal(game.pieces, 0);
  game.tick(200);
  assert.equal(game.pieces, 1);
});

test("gravity pulls piece down and level speeds up", () => {
  const game = new Game({ seed: 23 });
  const y0 = game.current.y;
  game.tick(GRAVITY_MS[0] + 10);
  assert.ok(game.current.y > y0);
  assert.ok(GRAVITY_MS[9] < GRAVITY_MS[0] / 3);
  game.lines = 95;
  fillRow(game, ROWS - 1, [4, 5]);
  game.spawn("O");
  game.current.x = 4;
  game.hardDrop();
  assert.equal(game.level, 10);
});

test("game over when stack reaches the top", () => {
  const game = new Game({ seed: 29 });
  for (let y = 0; y < ROWS; y++) fillRow(game, y, [0]);
  game.spawn("O");
  game.hardDrop(); // locks above the visible field
  assert.equal(game.gameOver, true);
});

test("ghost Y is the resting position", () => {
  const game = new Game({ seed: 31 });
  fillRow(game, ROWS - 1);
  const gy = game.ghostY();
  const lowest = Math.max(...game.cellsOf({ ...game.current, y: gy }).map((c) => c.y));
  assert.equal(lowest, ROWS - 2);
});

test("soft drop scores 1 per cell", () => {
  const game = new Game({ seed: 37 });
  const before = game.score;
  assert.equal(game.softDropStep(), true);
  assert.equal(game.score, before + 1);
});

test("gravity keeps accelerating past level 20 (round 2 tuning)", () => {
  const game = new Game({ seed: 7 });
  game.level = 20;
  assert.equal(game.gravityMs(), 48);
  game.level = 25;
  assert.ok(game.gravityMs() < 48);
  game.level = 30;
  assert.equal(game.gravityMs(), 15);
  game.level = 99;
  assert.equal(game.gravityMs(), 15); // floor, never zero/negative
  for (let i = 1; i < GRAVITY_MS.length; i++) {
    assert.ok(GRAVITY_MS[i] < GRAVITY_MS[i - 1], "strictly faster each level");
  }
});

test("lock delay shrinks at high level with a floor", () => {
  assert.equal(lockDelayForLevel(1), 500);
  assert.equal(lockDelayForLevel(15), 500);
  assert.equal(lockDelayForLevel(20), 425);
  assert.equal(lockDelayForLevel(27), 320);
  assert.equal(lockDelayForLevel(99), 320);
});

test("perfect clear: emptying the board pays the bonus and counts stats", () => {
  const game = new Game({ seed: 3 });
  fillRow(game, ROWS - 1, [4, 5]);
  fillRow(game, ROWS - 2, [4, 5]);
  game.spawn("O"); // spawns at x=4, drops straight into the gap
  const before = game.score;
  game.hardDrop();
  assert.equal(game.perfectClears, 1);
  assert.equal(game.maxCombo, 1);
  assert.ok(game.score - before >= 3500, "perfect clear bonus included");
  const ev = game.drainEvents().find((e) => e.type === "clear");
  assert.equal(ev.perfectClear, true);
  assert.equal(game.stackHeight(), 0);
});

test("stackHeight reports the tallest column for the danger warning", () => {
  const game = new Game({ seed: 5 });
  assert.equal(game.stackHeight(), 0);
  game.board[ROWS - 1][0] = "J";
  game.board[ROWS - 6][3] = "J";
  assert.equal(game.stackHeight(), 6);
});
