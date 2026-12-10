// Verification harness for design/v3/kit/index.html:
// 1. Captures map screenshots for all 3 palettes x day/night x overview/follow at 390x844 + 1440x900 overview + signal-lost + turntable
// 2. Captures shots/labels-zoom.png: 8x 4x-upscaled pixel-exact crops of Arabic labels (straight, rotated, pitched, day & night)
// 3. Captures shots/follow-strip.png: 10 frames across the full 60-second loop (5x2 contact sheet)
// 4. Asserts zero console errors, zero page errors, zero network requests (http/https)
// 5. Measures 20-second follow-mode frame times (avg, p50, p95) at 390x844 DPR 2 on REAL hardware NVIDIA GPU (ANGLE D3D11) + SwiftShader
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(KIT_DIR, 'index.html');
const SHOTS_DIR = path.join(KIT_DIR, 'shots');
const TMP_PROFILE_HW = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-verify-hw';
const TMP_PROFILE_SW = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-verify-sw';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchContext(backend = 'd3d11') {
  const profileDir = backend === 'd3d11' ? TMP_PROFILE_HW : TMP_PROFILE_SW;
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    '--use-gl=angle',
    `--use-angle=${backend}`,
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    ...(backend === 'd3d11' ? ['--enable-gpu-rasterization'] : []),
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(profileDir, {
        channel,
        headless: true,
        args,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
      });
    } catch (_) {}
  }
  return chromium.launchPersistentContext(profileDir, {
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

async function measure20sFollow(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    window.__KIT_API__.setTab('map');
    window.__KIT_API__.setPalette('nile');
    window.__KIT_API__.setMode('day');
  });
  await waitMapIdle(page);
  await page.evaluate(() => {
    window.__frameTimes = [];
    window.__onMapFrame = (dt) => window.__frameTimes.push(dt);
    window.__KIT_API__.seekMap(15.0, true);
  });
  await sleep(20300);
  return page.evaluate(() => {
    window.__onMapFrame = null;
    const mc = window.__KIT_API__.getMapController();
    if (mc) mc.setPlaying(false);
    const arr = (window.__frameTimes || []).slice(12); // skip initial seek warmup
    if (!arr.length) return { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
    const sorted = [...arr].sort((a, b) => a - b);
    const sum = arr.reduce((a, b) => a + b, 0);
    return {
      count: arr.length,
      avgMs: Number((sum / arr.length).toFixed(2)),
      p50Ms: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(2)),
      p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)),
      maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    };
  });
}

async function captureLabelsZoom(page) {
  // Build a 3x3 contact sheet of 9 pixel-exact 4x-CSS (2x physical @ DPR 2, nearest-neighbor) crops
  // taken from the real rendered overview/follow screenshots + live pitched capture of شارع الالفى (straight, rotated, pitched, day & night).
  const cropW = 240; // physical px at DPR 2 (= 120 CSS px)
  const cropH = 140; // physical px at DPR 2 (= 70 CSS px)
  const cellW = cropW * 2; // 480 px = exact 4x CSS scale!
  const cellH = cropH * 2; // 280 px = exact 4x CSS scale!
  const headerH = 36;
  const pad = 14;
  const cols = 3;
  const rows = 3;
  const outW = pad + cols * (cellW + pad);
  const outH = pad + rows * (cellH + headerH + pad);

  // Capture live pitched view centered on شارع الالفى (and auto-find the exact text centroid near the road)
  await page.setViewportSize({ width: 520, height: 420 });
  await page.evaluate(() => {
    window.__KIT_API__.setPalette('nile');
    window.__KIT_API__.setMode('day');
  });
  await waitMapIdle(page);
  const alfyInfo = await page.evaluate(() => {
    const mc = window.__KIT_API__.getMapController();
    mc.setPlaying(false);
    const map = mc.map;
    const hud = document.querySelector('.map-hud');
    if (hud) hud.style.visibility = 'hidden';
    const ov = document.getElementById('map-overlay');
    if (ov) ov.style.visibility = 'hidden';
    const matches = mc.preparedOsm.layers.roads.features.filter((x) => x.properties?.name === 'شارع الالفى');
    matches.sort((a, b) => b.geometry.coordinates.length - a.geometry.coordinates.length);
    const c = matches[0].geometry.coordinates;
    // Center directly on شارع الالفى at close pitched zoom so its label renders unobstructed (without touching production style)
    const mid = c[Math.floor(c.length / 2)];
    map.jumpTo({ center: mid, zoom: 17.6, pitch: 60, bearing: 45 });
    const rect = map.getContainer().getBoundingClientRect();
    const pr = map.project(mid);
    return { cx: rect.left + pr.x, cy: rect.top + pr.y };
  });
  await sleep(500);
  const alfyPng = await page.screenshot();
  await page.evaluate(() => {
    const hud = document.querySelector('.map-hud');
    if (hud) hud.style.visibility = '';
    const ov = document.getElementById('map-overlay');
    if (ov) ov.style.visibility = '';
  });

  const alfyMeta = await sharp(alfyPng).metadata();
  const dprA = alfyMeta.width / 520;
  const alfyCx = Math.round(alfyInfo.cx * dprA);
  const alfyCy = Math.round(alfyInfo.cy * dprA);

  const shotDayOv = path.join(SHOTS_DIR, 'map-p1-day-overview.png');
  const shotDayFl = path.join(SHOTS_DIR, 'map-p1-day-follow.png');
  const shotNightOv = path.join(SHOTS_DIR, 'map-p1-night-overview.png');
  const shotNightFl = path.join(SHOTS_DIR, 'map-p1-night-follow.png');

  const items = [
    { title: '1. منيا القمح (straight, day)', src: shotDayOv, cx: 304, cy: 1022 },
    { title: '2. شارع الرشاح (rotated, day)', src: shotDayOv, cx: 488, cy: 1072 },
    { title: '3. شارع الالفى (pitched 60, day)', buf: alfyPng, cx: alfyCx, cy: alfyCy },
    { title: '4. شارع وجيه أباظة (rotated, day)', src: shotDayOv, cx: 512, cy: 662 },
    { title: '5. شارع سعد زغلول (pitched 60, day)', src: shotDayFl, cx: 446, cy: 882 },
    { title: '6. شارع الشربيني (pitched 60, day)', src: shotDayFl, cx: 618, cy: 904 },
    { title: '7. شارع ابو العلا (pitched 60, day)', src: shotDayFl, cx: 220, cy: 912 },
    { title: '8. شارع الرشاح (rotated, night)', src: shotNightOv, cx: 488, cy: 1072 },
    { title: '9. شارع ابو العلا (pitched 60, night)', src: shotNightFl, cx: 220, cy: 912 },
  ];

  const composites = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const img = sharp(it.buf || it.src);
    const meta = await img.metadata();
    const left = Math.max(0, Math.min(meta.width - cropW, Math.round(it.cx - cropW / 2)));
    const top = Math.max(0, Math.min(meta.height - cropH, Math.round(it.cy - cropH / 2)));

    const zoomedBuf = await sharp(it.buf || it.src)
      .extract({ left, top, width: cropW, height: cropH })
      .resize(cellW, cellH, { kernel: 'nearest' })
      .png()
      .toBuffer();

    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cellW + pad);
    const y = pad + row * (cellH + headerH + pad);

    const headerSvg = Buffer.from(
      `<svg width="${cellW}" height="${headerH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${cellW}" height="${headerH}" fill="#06343B"/>` +
        `<text x="12" y="24" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="#F0F6F4">${it.title}</text>` +
      `</svg>`
    );

    composites.push({ input: headerSvg, left: x, top: y });
    composites.push({ input: zoomedBuf, left: x, top: y + headerH });
  }

  await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 16, g: 24, b: 28, alpha: 1 } } })
    .composite(composites)
    .png()
    .toFile(path.join(SHOTS_DIR, 'labels-zoom.png'));
  console.log('Captured labels-zoom.png');
}

async function captureFollowStrip(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    window.__KIT_API__.setTab('map');
    window.__KIT_API__.setPalette('nile');
    window.__KIT_API__.setMode('day');
  });
  await waitMapIdle(page);

  const times = [3, 9, 15, 21, 27, 33, 39, 45, 51, 57];
  const tileW = 280;
  const tileH = Math.round((844 / 390) * tileW);
  const headerH = 34;
  const pad = 12;
  const cols = 5;
  const rows = 2;
  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + headerH + pad);
  const composites = [];

  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    await page.evaluate((sec) => window.__KIT_API__.seekMap(sec, false), t);
    await sleep(420);
    const shotBuf = await page.screenshot();
    const resized = await sharp(shotBuf).resize(tileW, tileH, { kernel: 'lanczos3' }).png().toBuffer();

    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + pad);
    const y = pad + row * (tileH + headerH + pad);

    const phaseLabel =
      t < 8 ? 'Overview' : t < 14 ? 'Flight-in' : t < 36 ? 'Follow 3/4' : t < 44 ? 'Signal Lost' : t < 53 ? 'Resumed' : 'Arrival';
    const headerSvg = Buffer.from(
      `<svg width="${tileW}" height="${headerH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${tileW}" height="${headerH}" fill="#06343B"/>` +
        `<text x="12" y="23" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#FFC21A">t = ${t}s</text>` +
        `<text x="86" y="23" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#F0F6F4">${phaseLabel}</text>` +
      `</svg>`
    );

    composites.push({ input: headerSvg, left: x, top: y });
    composites.push({ input: resized, left: x, top: y + headerH });
  }

  await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 12, g: 20, b: 24, alpha: 1 } } })
    .composite(composites)
    .png()
    .toFile(path.join(SHOTS_DIR, 'follow-strip.png'));
  console.log('Captured follow-strip.png');
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const context = await launchContext('d3d11');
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

  let hwRenderer = 'none';
  let hwPerf = null;
  let swRenderer = 'none';
  let swPerf = null;

  try {
    await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(450);

    hwRenderer = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'none';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    console.log('Hardware WebGL Renderer:', hwRenderer);

    // 1. Desktop 1440x900 Turntable screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      window.__KIT_API__.setTab('rider');
      window.__KIT_API__.setPalette('nile');
      window.__KIT_API__.setMode('day');
      window.__KIT_API__.setTurntable({ angleDeg: 142, tiltDeg: 68, leanDeg: 6, steerDeg: 10, lidOpen: 0 });
    });
    await sleep(300);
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
    await sleep(250);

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

        await page.evaluate(() => window.__KIT_API__.seekMap(5.0, false));
        await sleep(500);
        const ovName = `map-${pal.tag}-${mode}-overview.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, ovName) });
        console.log(`Captured ${ovName}`);

        await page.evaluate(() => window.__KIT_API__.seekMap(23.5, false));
        await sleep(500);
        const flName = `map-${pal.tag}-${mode}-follow.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, flName) });
        console.log(`Captured ${flName}`);
      }
    }

    // Signal-lost screenshot (p1 day at t = 39.5s)
    await page.evaluate(() => {
      window.__KIT_API__.setPalette('nile');
      window.__KIT_API__.setMode('day');
    });
    await waitMapIdle(page);
    await page.evaluate(() => window.__KIT_API__.seekMap(39.5, false));
    await sleep(450);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'map-p1-day-signal-lost.png') });
    console.log('Captured map-p1-day-signal-lost.png');

    // 4. F4 / Loop proof: 10-frame follow-strip.png across full 60s loop
    await captureFollowStrip(page);

    // 5. F1 proof: 4x zoomed crops of 8 Arabic labels (straight, rotated, pitched, day & night)
    await captureLabelsZoom(page);

    // 6. F8: 20s follow-mode frame-time benchmark on REAL hardware NVIDIA GPU (390x844, DPR 2)
    console.log('Measuring 20s follow-mode frame times on real hardware GPU...');
    hwPerf = await measure20sFollow(page);
    console.log('Hardware GPU follow perf (20s):', hwPerf);
  } finally {
    await context.close();
  }

  // 7. Also measure SwiftShader software renderer for comparison
  const swContext = await launchContext('swiftshader');
  const swPage = swContext.pages()[0] || (await swContext.newPage());
  try {
    await swPage.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
    await swPage.evaluate(() => document.fonts.ready);
    await sleep(350);
    swRenderer = await swPage.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'none';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    console.log('Software WebGL Renderer:', swRenderer);
    swPerf = await measure20sFollow(swPage);
    console.log('Software GPU follow perf (20s):', swPerf);
  } finally {
    await swContext.close();
  }

  const summary = {
    hardwareGpu: { renderer: hwRenderer, followPerf20s: hwPerf },
    softwareGpu: { renderer: swRenderer, followPerf20s: swPerf },
    consoleErrors,
    pageErrors,
    networkRequests,
    htmlBytes: fs.statSync(HTML_PATH).size,
    htmlMB: Number((fs.statSync(HTML_PATH).size / (1024 * 1024)).toFixed(2)),
  };

  console.log('VERIFY_SUMMARY:', JSON.stringify(summary, null, 2));

  if (consoleErrors.length > 0 || pageErrors.length > 0 || networkRequests.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
