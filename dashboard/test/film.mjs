// Films the live map of the real dashboard into test/shots/live.mp4, frame by frame on a stopped clock,
// so the film is smooth on any machine. Needs ffmpeg on PATH. Run: node test/film.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const DASH_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DASH_DIR, 'test', 'shots', 'live.mp4');
const FPS = 30;
const SECONDS = 21;

const server = await createServer({ root: DASH_DIR, server: { host: '127.0.0.1', port: 4181, strictPort: true } });
await server.listen();
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 });
  page.on('pageerror', (err) => console.error('Page error:', err.message));
  await page.goto('http://127.0.0.1:4181/test/index.html');
  await page.waitForFunction(() => Boolean(window.__DASH_TEST__));
  await page.evaluate(() => window.__DASH_TEST__.waitReady());
  await page.evaluate(() => window.__DASH_TEST__.selectOrder(null));
  await page.waitForTimeout(1500);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await page.evaluate(() => window.__DASH_TEST__.startCouriers(12));

  const clickCourier = async (id) => {
    const at = await page.evaluate((c) => window.__DASH_TEST__.getCourierClientPos(c), id);
    await page.mouse.click(at.x, at.y);
  };
  const story = [
    [1.5, () => clickCourier('c-7')],
    [9, () => page.locator('[data-testid="card-all-map"]').click()],
    [11.5, () => page.locator('[data-order-id="ord-1"]').click()],
    [14, () => page.locator('[data-courier-rank="2"]').click()],
    [18.5, () => page.keyboard.press('Escape')],
  ];

  const ffmpeg = spawn(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-']
      .concat(['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '20', '-preset', 'fast'])
      .concat(['-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT]),
    { stdio: ['pipe', 'inherit', 'inherit'] }
  );
  const closed = new Promise((resolve) => ffmpeg.on('close', resolve));
  for (let frame = 0; frame < SECONDS * FPS; frame++) {
    while (story.length > 0 && frame / FPS >= story[0][0]) await story.shift()[1]();
    await page.clock.runFor(1000 / FPS);
    const shot = await page.screenshot({ type: 'jpeg', quality: 92 });
    if (!ffmpeg.stdin.write(shot)) await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
  }
  ffmpeg.stdin.end();
  if ((await closed) !== 0) throw new Error('ffmpeg failed');
  console.log(`Film saved: ${OUT}`);
} finally {
  await browser.close();
  await server.close();
}
