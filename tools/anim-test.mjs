// Animation verification (round 4): samples the drawn (animated) piece
// position every animation frame while driving real keyboard input, and
// asserts intermediate frames exist (slide/rotate/fall are interpolated,
// not teleports), DAS does not overshoot or queue up, and hard drop /
// locking snap exactly to the logic position with no residual offset.
// Usage: node tools/anim-test.mjs <url> [screenshot-prefix]
import { createRequire } from "node:module";

const url = process.argv[2];
const shotPrefix = process.argv[3] || "/tmp/tetris-anim";
if (!url) { console.error("usage: anim-test.mjs <url> [screenshot-prefix]"); process.exit(2); }

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  const require = createRequire(process.env.PLAYWRIGHT_CORE_PATH || "/tmp/pwtest/package.json");
  ({ chromium } = require("playwright-core"));
}

const browser = await chromium.launch({
  args: ["--no-sandbox"],
  executablePath: process.env.CHROME_PATH || undefined,
});
const page = await browser.newPage({ viewport: { width: 900, height: 1100 }, hasTouch: true });
const consoleErrors = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));

await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
await page.click("#overlay-btn");
await page.waitForTimeout(500);

// Record animState() on every rAF for `ms` milliseconds.
function record(ms) {
  return page.evaluate((dur) => new Promise((resolve) => {
    const samples = [];
    const t0 = performance.now();
    (function loop() {
      const s = window.__tetris.animState();
      samples.push({ t: performance.now() - t0, ...s });
      if (performance.now() - t0 < dur) requestAnimationFrame(loop);
      else resolve(samples);
    })();
  }), ms);
}

const checks = [];
const check = (name, ok, detail = "") => {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};

// 1) Horizontal slide: intermediate x between start and target, settles exact.
{
  const rec = record(450);
  await page.waitForTimeout(60);
  await page.keyboard.press("ArrowLeft");
  const s = await rec;
  const target = s[s.length - 1].logic.x;
  const mid = s.filter((a) => a.logic.x === target && a.x > target + 0.08 && a.x < target + 0.92);
  const settled = Math.abs(s[s.length - 1].x - target) < 0.001;
  check("move slide has intermediate frames", mid.length >= 2,
    `${mid.length} mid frames, e.g. x=${mid[0]?.x.toFixed(2)} -> target ${target}`);
  check("move slide settles exactly on logic x", settled);
}

// 2) Rotation: angle passes through intermediate values, settles at 0.
//    (O piece cannot rotate; hard-drop past it if needed.)
{
  for (let i = 0; i < 7; i++) {
    const type = await page.evaluate(() => window.__tetris.snapshot().current?.type);
    if (type !== "O") break;
    await page.keyboard.press("Space");
    await page.waitForTimeout(200);
  }
  const rec = record(500);
  await page.waitForTimeout(60);
  await page.keyboard.press("ArrowUp");
  const s = await rec;
  // Separate rotation just for the mid-turn screenshot (screenshotting
  // during recording stalls rAF and eats the intermediate frames).
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(50);
  await page.screenshot({ path: `${shotPrefix}-rotate-mid.png` });
  await page.waitForTimeout(200);
  const mid = s.filter((a) => Math.abs(a.angle) > 0.12 && Math.abs(a.angle) < 1.5);
  const minAngle = Math.min(...s.map((a) => a.angle));
  check("rotation has intermediate angles", mid.length >= 3,
    `${mid.length} mid frames, min angle ${(minAngle * 180 / Math.PI).toFixed(0)}deg`);
  check("rotation settles at angle 0", Math.abs(s[s.length - 1].angle) < 0.001);
}

// 3) Falling is continuous: drawn y takes fractional values.
{
  const s = await record(900);
  const frac = s.filter((a) => Math.abs(a.y - Math.round(a.y)) > 0.05);
  check("fall is continuous (fractional y)", frac.length >= 5,
    `${frac.length}/${s.length} frames fractional`);
}

// 4) DAS hold: drawn x never overshoots logic x, catches up after release.
{
  const rec = record(1100);
  await page.waitForTimeout(60);
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(650);
  await page.keyboard.up("ArrowRight");
  const s = await rec;
  const overshoot = s.filter((a) => a.x > a.logic.x + 0.02);
  const last = s[s.length - 1];
  check("DAS slide never overshoots logic x", overshoot.length === 0,
    overshoot.length ? `worst +${Math.max(...overshoot.map((a) => a.x - a.logic.x)).toFixed(2)}` : "no overshoot");
  check("DAS slide catches up after release", Math.abs(last.x - last.logic.x) < 0.001,
    `anim x=${last.x.toFixed(2)} logic x=${last.logic.x}`);
}

// 5) Hard drop: locks instantly, new piece drawn exactly at logic pos.
{
  const before = await page.evaluate(() => window.__tetris.snapshot().pieces);
  await page.keyboard.press("Space");
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => ({
    pieces: window.__tetris.snapshot().pieces,
    anim: window.__tetris.animState(),
  }));
  check("hard drop locks immediately", after.pieces === before + 1);
  check("new piece snapped to logic position (no residual offset)",
    Math.abs(after.anim.x - after.anim.logic.x) < 0.001 && after.anim.angle === 0,
    `anim x=${after.anim.x} logic x=${after.anim.logic.x}`);
}

// 6) No danger warning class, no floating-text canvas text (source-level
//    removal is grep-verified; here we assert the body never gets .danger).
{
  const danger = await page.evaluate(() => document.body.classList.contains("danger"));
  check("no danger-warning class on body", danger === false);
}

await page.screenshot({ path: `${shotPrefix}-final.png` });
check("no console errors", consoleErrors.length === 0, consoleErrors.join("; ") || "none");

await browser.close();
const ok = checks.every(Boolean);
console.log(ok ? "ANIM TEST OK" : "ANIM TEST FAILED");
process.exit(ok ? 0 : 1);
