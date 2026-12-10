// Verification harness for design/v3/kit/index.html:
// 1. Captures map screenshots for all 3 palettes x day/night x overview/follow at 390x844 + 1440x900 overview + signal-lost + turntable
// 2. Asserts zero console errors, zero page errors, zero network requests (http/https)
// 3. Measures 20-second follow-mode frame times (average & p95) and reports WebGL renderer
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(KIT_DIR, 'index.html');
const SHOTS_DIR = path.join(KIT_DIR, 'shots');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-verify';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchContext() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, {
        channel,
        headless: true,
        args,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
      });
    } catch (_) {}
  }
  return chromium.launchPersistentContext(TMP_PROFILE, {
    headless: true,
    args,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
}

async function waitMapIdle(page) {
  await page.evaluate(async () => {
    await window.__KIT_API__.waitMapReady();
    const mc = window.__KIT_API__.getMapController();
    if (mc) mc.setPlaying(false);
  });
  await sleep(350);
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const context = await launchContext();
  const page = context.pages()[0] || (await context.newPage());

  const consoleErrors = [];
  const pageErrors = [];
  const networkRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      console.error('CONSOLE_ERROR:', msg.text());
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    console.error('PAGE_ERROR:', err.message);
    pageErrors.push(err.message);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url)) networkRequests.push(url);
  });

  try {
    await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(500);

    // Report WebGL renderer
    const webglRenderer = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'none';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    console.log('WebGL Renderer:', webglRenderer);

    // 1. Desktop 1440x900 Turntable screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      window.__KIT_API__.setTab('rider');
      window.__KIT_API__.setPalette('nile');
      window.__KIT_API__.setMode('day');
      window.__KIT_API__.setTurntable({ angleDeg: 142, tiltDeg: 68, leanDeg: 6, steerDeg: 10, lidOpen: 0 });
    });
    await sleep(350);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'turntable-1440.png') });
    console.log('Captured turntable-1440.png');

    // 2. Desktop 1440x900 Map Overview screenshot
    await page.evaluate(() => {
      window.__KIT_API__.setTab('map');
      window.__KIT_API__.setPalette('nile');
      window.__KIT_API__.setMode('day');
    });
    await waitMapIdle(page);
    await page.evaluate(() => window.__KIT_API__.seekMap(5.0, false));
    await sleep(450);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'map-p1-day-overview-1440.png') });
    console.log('Captured map-p1-day-overview-1440.png');

    // 3. Phone 390x844 Map screenshots: all 3 palettes x day/night x overview/follow
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(300);

    const palettes = [
      { id: 'nile', tag: 'p1' },
      { id: 'orange', tag: 'p2' },
      { id: 'field', tag: 'p3' },
    ];
    const modes = ['day', 'night'];

    for (const pal of palettes) {
      for (const mode of modes) {
        await page.evaluate(({ id, m }) => {
          window.__KIT_API__.setPalette(id);
          window.__KIT_API__.setMode(m);
        }, { id: pal.id, m: mode });
        await waitMapIdle(page);

        // Overview (t = 5.0s, pitch 0, rider 44px)
        await page.evaluate(() => window.__KIT_API__.seekMap(5.0, false));
        await sleep(600);
        const ovName = `map-${pal.tag}-${mode}-overview.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, ovName) });
        console.log(`Captured ${ovName}`);

        // Follow (t = 23.5s, pitch 58, rider 72px near a real turn)
        await page.evaluate(() => window.__KIT_API__.seekMap(23.5, false));
        await sleep(600);
        const flName = `map-${pal.tag}-${mode}-follow.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, flName) });
        console.log(`Captured ${flName}`);
      }
    }

    // Signal-lost screenshot (p1 day & p1 night at t = 39.5s)
    await page.evaluate(() => {
      window.__KIT_API__.setPalette('nile');
      window.__KIT_API__.setMode('day');
    });
    await waitMapIdle(page);
    await page.evaluate(() => window.__KIT_API__.seekMap(39.5, false));
    await sleep(450);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'map-p1-day-signal-lost.png') });
    console.log('Captured map-p1-day-signal-lost.png');

    // 4. Measure 20-second follow-mode frame times (avg and p95)
    console.log('Measuring 20s follow-mode frame times...');
    await page.evaluate(() => {
      window.__frameTimes = [];
      window.__onMapFrame = (dt) => window.__frameTimes.push(dt);
      window.__KIT_API__.seekMap(15.0, true);
    });
    await sleep(20200);
    const perf = await page.evaluate(() => {
      window.__onMapFrame = null;
      const arr = (window.__frameTimes || []).slice(5); // skip initial seek warmup
      if (!arr.length) return { count: 0, avgMs: 0, p95Ms: 0 };
      const sorted = [...arr].sort((a, b) => a - b);
      const sum = arr.reduce((a, b) => a + b, 0);
      const avgMs = sum / arr.length;
      const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      const p50Ms = sorted[Math.floor(sorted.length * 0.5)];
      return {
        count: arr.length,
        avgMs: Number(avgMs.toFixed(2)),
        p50Ms: Number(p50Ms.toFixed(2)),
        p95Ms: Number(p95Ms.toFixed(2)),
      };
    });

    const summary = {
      webglRenderer,
      consoleErrors,
      pageErrors,
      networkRequests,
      followPerf20s: perf,
      htmlBytes: fs.statSync(HTML_PATH).size,
    };

    console.log('VERIFY_SUMMARY:', JSON.stringify(summary, null, 2));

    if (consoleErrors.length > 0 || pageErrors.length > 0 || networkRequests.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
