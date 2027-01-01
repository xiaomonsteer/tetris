// Headless music test: every new game draws a random track (never the
// previous game's), a finished track auto-advances to a different random
// track (no looping), pause/resume keeps the same track, mute works.
// Usage: node tools/music-test.mjs <url> [screenshot.png]
import { createRequire } from "node:module";

const url = process.argv[2];
const shotPath = process.argv[3] || "/tmp/tetris-music-shot.png";
if (!url) { console.error("usage: music-test.mjs <url> [screenshot]"); process.exit(2); }

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  const require = createRequire(process.env.PLAYWRIGHT_CORE_PATH || "/tmp/pwtest/package.json");
  ({ chromium } = require("playwright-core"));
}

const browser = await chromium.launch({
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
  executablePath: process.env.CHROME_PATH || undefined,
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
const mp3Requests = [];
page.on("request", (r) => { if (r.url().endsWith(".mp3")) mp3Requests.push(r.url()); });

await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
await page.waitForTimeout(500);
console.log("mp3 fetched before Start:", mp3Requests.length);

const music = () => page.evaluate(() => window.__tetris.music());
async function waitPlaying() {
  await page.waitForFunction(() => {
    const m = window.__tetris.music();
    return m.loaded && !m.paused && m.readyState >= 3 && m.currentTime > 0.05;
  }, null, { timeout: 15000 });
}

// 12 new games: track must differ from previous game every time.
const seen = [];
await page.click("#overlay-btn");
for (let i = 0; i < 12; i++) {
  if (i > 0) await page.evaluate(() => window.__tetris.start());
  await waitPlaying();
  const m = await music();
  seen.push(m.src);
  console.log(`game ${i + 1}: ${m.src} loop=${m.loop} rate=${m.playbackRate}`);
}
const noRepeat = seen.every((s, i) => i === 0 || s !== seen[i - 1]);
const distinct = new Set(seen).size;
console.log("no consecutive repeat:", noRepeat, "| distinct in 12 games:", distinct);
const loopOff = (await music()).loop === false;
console.log("loop attribute off:", loopOff);

// Seek to near the end: must auto-advance to a different track.
const before = (await music()).src;
await page.evaluate(() => {
  const el = window.__tetris.musicEl();
  el.currentTime = Math.max(0, el.duration - 0.4);
});
await page.waitForFunction((prev) => {
  const m = window.__tetris.music();
  return m.src !== prev && !m.paused;
}, before, { timeout: 15000 });
const afterEnd = await music();
console.log("ended -> next:", before, "=>", afterEnd.src, "| different:", afterEnd.src !== before);

// Pause keeps track; resume continues same track.
await page.evaluate(() => document.getElementById("btn-pause").click());
await page.waitForTimeout(400);
const pausedState = await music();
await page.evaluate(() => document.getElementById("overlay-btn").click()); // Resume
await page.waitForTimeout(600);
const resumedState = await music();
console.log("pause:", pausedState.paused, pausedState.src,
            "| resume same track:", resumedState.src === pausedState.src,
            "playing:", !resumedState.paused);

// Mute toggle.
await page.evaluate(() => document.getElementById("btn-music").click());
await page.waitForTimeout(200);
const muted = (await music()).muted;
await page.evaluate(() => document.getElementById("btn-music").click());
await page.waitForTimeout(200);
const unmuted = (await music()).muted;
console.log("mute on/off:", muted, unmuted);

await page.screenshot({ path: shotPath });
console.log("screenshot:", shotPath);
console.log("console errors:", errors.length ? errors : "none");
await browser.close();

const ok = noRepeat && distinct >= 6 && loopOff &&
  afterEnd.src !== before && pausedState.paused &&
  resumedState.src === pausedState.src && !resumedState.paused &&
  muted === true && unmuted === false && errors.length === 0;
console.log(ok ? "MUSIC TEST OK" : "MUSIC TEST FAILED");
process.exit(ok ? 0 : 1);
