// Headless browser playtest: loads the page, checks console errors,
// simulates keyboard + touch, screenshots mid-game.
// Needs playwright-core (npm i playwright-core @playwright/browser-chromium),
// or set PLAYWRIGHT_CORE_PATH to its module directory.
// Usage: node tools/browser-test.mjs <url> <screenshot.png>
import { createRequire } from "node:module";

const url = process.argv[2];
const shotPath = process.argv[3] || "/tmp/tetris-shot.png";
if (!url) { console.error("usage: browser-test.mjs <url> [screenshot]"); process.exit(2); }

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  const require = createRequire(process.env.PLAYWRIGHT_CORE_PATH || "/tmp/pwtest/package.json");
  ({ chromium } = require("playwright-core"));
}

const browser = await chromium.launch({ args: ["--no-sandbox"], executablePath: process.env.CHROME_PATH || undefined, proxy: (process.env.https_proxy && !/127\.0\.0\.1|localhost/.test(url)) ? { server: process.env.https_proxy, bypass: "127.0.0.1,localhost" } : undefined });
const page = await browser.newPage({
  viewport: { width: 900, height: 1100 },
  hasTouch: true,
  isMobile: false,
});
const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));

await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
await page.waitForTimeout(800);
console.log("title:", await page.title());
const hasGame = await page.evaluate(() => typeof window.__tetris === "object");
console.log("game hook present:", hasGame);

await page.click("#overlay-btn");
await page.waitForTimeout(600);
console.log("running after start click:", await page.evaluate(() => window.__tetris.running));

// Keyboard play: move, rotate, hard drop six pieces.
for (let i = 0; i < 6; i++) {
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.waitForTimeout(180);
}
const afterKeys = await page.evaluate(() => window.__tetris.snapshot());
console.log("pieces after keyboard play:", afterKeys.pieces, "score:", afterKeys.score);

// Touch play via CDP: tap (rotate), swipe left, flick down (hard drop).
const cdp = await page.context().newCDPSession(page);
const rect = await page.evaluate(() => {
  const r = document.getElementById("board").getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
async function touch(type, x, y) {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  });
}
const cx = rect.x + rect.w / 2;
const cy = rect.y + rect.h / 3;
await touch("touchStart", cx, cy);
await page.waitForTimeout(80);
await touch("touchEnd", cx, cy);
await page.waitForTimeout(200);
await touch("touchStart", cx + 60, cy);
for (let i = 1; i <= 5; i++) {
  await touch("touchMove", cx + 60 - i * 18, cy);
  await page.waitForTimeout(30);
}
await touch("touchEnd", cx - 30, cy);
await page.waitForTimeout(200);
const piecesBeforeFlick = await page.evaluate(() => window.__tetris.snapshot().pieces);
await touch("touchStart", cx, cy);
for (let i = 1; i <= 4; i++) {
  await touch("touchMove", cx, cy + i * 45);
  await page.waitForTimeout(25);
}
await touch("touchEnd", cx, cy + 180);
await page.waitForTimeout(400);
const afterTouch = await page.evaluate(() => window.__tetris.snapshot());
console.log(
  "pieces after touch play:", afterTouch.pieces,
  "(flick added:", afterTouch.pieces - piecesBeforeFlick, ")"
);

// Mobile viewport screenshot too.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(1200);
await page.screenshot({ path: shotPath });
console.log("screenshot:", shotPath);
console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
console.log("final snapshot:", JSON.stringify(afterTouch).slice(0, 300));

await browser.close();
const ok =
  hasGame && afterKeys.pieces >= 5 &&
  afterTouch.pieces > piecesBeforeFlick && consoleErrors.length === 0;
console.log(ok ? "BROWSER TEST OK" : "BROWSER TEST FAILED");
process.exit(ok ? 0 : 1);
