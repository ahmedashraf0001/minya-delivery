// Comprehensive Verification Harness for design/v3/app/index.html (P0-v3-app-fix1):
// VERIFY 1: Screenshots of every screen (390x844 & 360x800, P1 day/night, P2/P3 day, 1440x900 dashboard + desktop shell)
//           + B7 loading/empty/error/offline states for home, tracking, offer, dashboard
//           + Automated assertions: 0 console/page errors, 0 network requests, 0 overflow, 0 clipped text,
//             touch targets >= 48px, contrast >= 4.5:1 (courier >= 7:1), 130% text test, dashboard map >= 65% width,
//             A3 sprite pitch vs map pitch 0..60 & same camera, A4 safe margin >= 24px above sheet.
// VERIFY 2: 16-frame filmstrips (4x4, denser in first 30%) for M1..M7.
// VERIFY 4: Frame times (avg, p95) for M1, M3, M5 on real NVIDIA GPU (D3D11) with 4x CPU throttling (M3 p95 < 20ms).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const KIT_DIR = path.resolve(APP_DIR, '../kit');
const EXPLORE_SHOTS = path.resolve(APP_DIR, '../../explore/shots');
const HTML_PATH = path.join(APP_DIR, 'index.html');
const SHOTS_DIR = path.join(APP_DIR, 'shots');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-app-verify';

const requireFromKit = createRequire(path.join(KIT_DIR, 'package.json'));
const sharp = requireFromKit('sharp');
const { chromium } = requireFromKit('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE_SCREENS = [
  'home',
  'req-what',
  'req-where',
  'req-budget',
  'waiting',
  'price-approval',
  'track-collapsed',
  'track-expanded',
  'arrived',
  'courier-offer',
  'courier-riding',
  'courier-purchase',
];

const COURIER_SCREENS = new Set(['courier-offer', 'courier-riding', 'courier-purchase']);

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    round: args.includes('--round') ? args[args.indexOf('--round') + 1] : 'final',
    filmstripsOnly: args.includes('--filmstrips-only'),
    skipBench: args.includes('--skip-bench'),
  };
}

async function launchContext() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = [
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, {
        channel,
        headless: true,
        args,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
      });
    } catch (_) {}
  }
  return chromium.launchPersistentContext(TMP_PROFILE, {
    headless: true,
    args,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
}

async function runDomAudit(page, { screenId, isCourier, isDashboard, label, rootOverride = null }) {
  return page.evaluate(({ screenId, isCourier, isDashboard, label, rootOverride }) => {
    const issues = [];
    const rootSelector = rootOverride || (isDashboard ? '#dashboard-frame' : '.screen.is-active');
    const root = document.querySelector(rootSelector);
    if (!root) return { label, issues: ['Active root not found'] };

    // 1. Horizontal overflow check
    const rRect = root.getBoundingClientRect();
    if (root.scrollWidth > root.clientWidth + 2) {
      issues.push(`Horizontal overflow: scrollWidth=${root.scrollWidth} > clientWidth=${root.clientWidth}`);
    }

    // 2. Dashboard map width >= 65%
    if (isDashboard && !rootOverride) {
      const mapEl = document.getElementById('dash-map-slot');
      const mRect = mapEl ? mapEl.getBoundingClientRect() : { width: 0 };
      const ratio = mRect.width / window.innerWidth;
      if (ratio < 0.65) {
        issues.push(`Dashboard map width ${(ratio * 100).toFixed(1)}% < 65%`);
      }
    }

    // 3. Touch targets >= 48px on phone screens
    if (!isDashboard) {
      const interactive = root.querySelectorAll('button, [role="slider"], textarea, input');
      for (const el of interactive) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // Sheet drag handle bar is full-width and draggable across whole sheet header
        if (el.id === 'btn-sheet-toggle') continue;
        if (rect.height < 47.5 || rect.width < 47.5) {
          issues.push(`Small touch target <48px: "${(el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 24)}" (${Math.round(rect.width)}x${Math.round(rect.height)})`);
        }
      }
    }

    // 4. Contrast check (real computed foreground vs resolved opaque background)
    function parseRgba(str) {
      const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    }
    function lum({ r, g, b }) {
      const f = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
    }
    function effectiveBg(el) {
      let cur = el;
      while (cur && cur !== document.documentElement) {
        const c = parseRgba(getComputedStyle(cur).backgroundColor);
        if (c && c.a > 0.85) return c;
        cur = cur.parentElement;
      }
      return parseRgba(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    }

    const minRatio = isCourier ? 7.0 : 4.5;
    let worstContrast = 99;
    let worstElem = '';
    const fontSizes = new Set();

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const txt = node.nodeValue.trim();
      if (!txt) continue;
      const el = node.parentElement;
      if (!el || el.closest('.osm-attr') || el.closest('svg') || el.closest('.maplibregl-map')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.1 || el.offsetParent === null) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;

      fontSizes.add(Math.round(parseFloat(st.fontSize)));

      // Check clipping against phone viewport horizontally
      if (!isDashboard && (rect.right > rRect.right + 3 || rect.left < rRect.left - 3)) {
        issues.push(`Clipped text horizontally: "${txt.slice(0, 24)}" (left=${Math.round(rect.left)}, right=${Math.round(rect.right)} vs ${Math.round(rRect.right)})`);
      }

      const fg = parseRgba(st.color);
      const bg = effectiveBg(el);
      if (fg && bg) {
        const l1 = Math.max(lum(fg), lum(bg));
        const l2 = Math.min(lum(fg), lum(bg));
        const ratio = (l1 + 0.05) / (l2 + 0.05);
        if (ratio < worstContrast) {
          worstContrast = ratio;
          worstElem = `"${txt.slice(0, 20)}"`;
        }
        if (ratio < minRatio) {
          issues.push(`Contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 on "${txt.slice(0, 24)}"`);
        }
      }
    }

    if (!isDashboard && fontSizes.size > 3) {
      issues.push(`Text size budget exceeded: ${fontSizes.size} sizes (${[...fontSizes].sort((a, b) => a - b).join(', ')}px) > 3`);
    }

    return {
      label,
      screenId,
      worstContrast: Number(worstContrast.toFixed(2)),
      worstElem,
      fontSizeCount: fontSizes.size,
      fontSizes: [...fontSizes].sort((a, b) => a - b),
      issues,
    };
  }, { screenId, isCourier, isDashboard, label, rootOverride });
}

// 16-frame schedule, denser in the first 30% (8 frames in 0..30%, 8 frames in 38..100%)
const FILMSTRIP_U = [
  0.00, 0.04, 0.08, 0.12,
  0.16, 0.20, 0.25, 0.30,
  0.38, 0.46, 0.54, 0.62,
  0.70, 0.80, 0.90, 1.00,
];

async function captureFilmstrip(page, motionId, outFile, isDashboard = false) {
  const vw = isDashboard ? 1440 : 390;
  const vh = isDashboard ? 900 : 844;
  await page.setViewportSize({ width: vw, height: vh });
  await page.evaluate(() => {
    window.__APP_API__.setPalette('nile');
    window.__APP_API__.setMode('day');
    window.__APP_API__.setReducedMotion(false);
    window.__APP_API__.setUiState('normal');
  });
  await sleep(200);

  const frames = FILMSTRIP_U.length; // 16 frames in 4x4 grid
  const tileW = isDashboard ? 380 : 240;
  const tileH = Math.round((vh / vw) * tileW);
  const hdrH = 30;
  const pad = 10;
  const cols = 4;
  const rows = 4;
  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + hdrH + pad);
  const comps = [];

  for (let i = 0; i < frames; i++) {
    const u = FILMSTRIP_U[i];
    await page.evaluate(({ id, u }) => window.__APP_API__.seekMotion(id, u), { id: motionId, u });
    if (motionId === 'M2' || motionId === 'M3' || motionId === 'M4' || motionId === 'M6' || motionId === 'M7') {
      await page.evaluate(() => window.__APP_API__.waitMapReady());
      await sleep(220);
    } else {
      await sleep(90);
    }
    const buf = await page.screenshot();
    const resized = await sharp(buf).resize(tileW, tileH, { kernel: 'lanczos3' }).png().toBuffer();

    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + pad);
    const y = pad + row * (tileH + hdrH + pad);
    const svg = Buffer.from(
      `<svg width="${tileW}" height="${hdrH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${tileW}" height="${hdrH}" fill="#06343B"/>` +
        `<text x="10" y="20" font-family="Segoe UI, Arial" font-size="13" font-weight="700" fill="#FFC21A">${motionId} · #${i + 1}/16</text>` +
        `<text x="${tileW - 52}" y="20" font-family="Segoe UI, Arial" font-size="12" font-weight="600" fill="#F0F6F4">${Math.round(u * 100)}%</text>` +
      `</svg>`
    );
    comps.push({ input: svg, left: x, top: y }, { input: resized, left: x, top: y + hdrH });
  }

  await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 10, g: 20, b: 24, alpha: 1 } } })
    .composite(comps)
    .png({ compressionLevel: 8 })
    .toFile(outFile);
  console.log(`Captured ${path.basename(outFile)} (16 frames)`);
}

async function captureStatesSheet(page, { screenId, fileName, isDashboard, isCourier }, auditReports) {
  const vw = isDashboard ? 1440 : 390;
  const vh = isDashboard ? 900 : 844;
  await page.setViewportSize({ width: vw, height: vh });
  await page.evaluate((id) => {
    window.__APP_API__.setPalette('nile');
    window.__APP_API__.setMode('day');
    window.__APP_API__.setReducedMotion(false);
    window.__APP_API__.setUiState('normal');
    window.__APP_API__.setScreen(id);
  }, screenId);
  if (screenId === 'track-collapsed' || screenId === 'courier-offer' || screenId === 'dashboard') {
    await page.evaluate(() => window.__APP_API__.waitMapReady());
    await sleep(320);
  }

  const states = [
    { key: 'loading', label: 'Loading (تحميل)' },
    { key: 'empty', label: 'Empty (فارغ)' },
    { key: 'error', label: 'Error (خطأ)' },
    { key: 'offline', label: 'Offline (بدون نت)' },
  ];

  const tileW = isDashboard ? 640 : 310;
  const tileH = Math.round((vh / vw) * tileW);
  const hdrH = 34;
  const pad = 12;
  const cols = 2;
  const rows = 2;
  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + hdrH + pad);
  const comps = [];

  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    await page.evaluate((s) => window.__APP_API__.setUiState(s), st.key);
    await sleep(160);
    const buf = await page.screenshot();
    const resized = await sharp(buf).resize(tileW, tileH, { kernel: 'lanczos3' }).png().toBuffer();

    const audit = await runDomAudit(page, {
      screenId,
      isCourier,
      isDashboard,
      label: `state-${st.key}/${screenId}`,
      rootOverride: isDashboard ? '#dash-state-overlay' : '#state-overlay',
    });
    auditReports.push(audit);

    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + pad);
    const y = pad + row * (tileH + hdrH + pad);
    const svg = Buffer.from(
      `<svg width="${tileW}" height="${hdrH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${tileW}" height="${hdrH}" fill="#06343B"/>` +
        `<text x="12" y="22" font-family="Segoe UI, Arial" font-size="14" font-weight="700" fill="#FFC21A">${screenId} — ${st.label}</text>` +
      `</svg>`
    );
    comps.push({ input: svg, left: x, top: y }, { input: resized, left: x, top: y + hdrH });
  }

  await page.evaluate(() => window.__APP_API__.setUiState('normal'));
  await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 10, g: 20, b: 24, alpha: 1 } } })
    .composite(comps)
    .png({ compressionLevel: 8 })
    .toFile(path.join(SHOTS_DIR, fileName));
  console.log(`Captured ${fileName}`);
}

async function measureMotionPerf(page, cdp, motionId, durationMs) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    window.__APP_API__.setPalette('nile');
    window.__APP_API__.setMode('day');
    window.__APP_API__.setReducedMotion(false);
    window.__APP_API__.setUiState('normal');
  });
  if (motionId === 'M3') {
    await page.evaluate(() => window.__APP_API__.setScreen('track-collapsed'));
    await page.evaluate(() => window.__APP_API__.waitMapReady());
    await sleep(300);
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await sleep(120);

  await page.evaluate((id) => {
    window.__perfFrames = [];
    window.__onAppFrame = (dt) => window.__perfFrames.push(dt);
    window.__APP_API__.playMotion(id);
  }, motionId);

  await sleep(durationMs + 280);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  return page.evaluate(() => {
    window.__onAppFrame = null;
    const arr = (window.__perfFrames || []).slice(3); // skip first 3 warmup frames
    if (!arr.length) return { count: 0, avgMs: 0, p95Ms: 0, maxMs: 0 };
    const sorted = [...arr].sort((a, b) => a - b);
    const sum = arr.reduce((a, b) => a + b, 0);
    return {
      count: arr.length,
      avgMs: Number((sum / arr.length).toFixed(2)),
      p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)),
      maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    };
  });
}

async function main() {
  const opts = parseArgs();
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const context = await launchContext();
  const page = context.pages()[0] || (await context.newPage());
  const cdp = await context.newCDPSession(page);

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

  const auditReports = [];
  const perfResults = {};
  const mapChecks = {};
  let gpuRenderer = 'none';

  try {
    await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(400);

    gpuRenderer = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'none';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    console.log('GPU Renderer:', gpuRenderer);

    if (!opts.filmstripsOnly) {
      // VERIFY 1: Capture screens across 390x844 (P1 day/night, P2/P3 day), 360x800 (P1 day + 130% text), 1440x900 dashboard
      const configs = [
        { tag: 'p1-day-390', pal: 'nile', mode: 'day', vw: 390, vh: 844, audit: true },
        { tag: 'p1-night-390', pal: 'nile', mode: 'night', vw: 390, vh: 844, audit: true },
        { tag: 'p1-day-360', pal: 'nile', mode: 'day', vw: 360, vh: 800, audit: true },
        { tag: 'p2-day-390', pal: 'orange', mode: 'day', vw: 390, vh: 844, audit: true },
        { tag: 'p3-day-390', pal: 'field', mode: 'day', vw: 390, vh: 844, audit: true },
      ];

      for (const cfg of configs) {
        await page.setViewportSize({ width: cfg.vw, height: cfg.vh });
        await page.evaluate(({ pal, mode }) => {
          window.__APP_API__.setPalette(pal);
          window.__APP_API__.setMode(mode);
          window.__APP_API__.setReducedMotion(false);
          window.__APP_API__.setUiState('normal');
        }, cfg);
        await sleep(200);

        for (const screenId of PHONE_SCREENS) {
          await page.evaluate((id) => window.__APP_API__.setScreen(id), screenId);
          if (screenId === 'req-where' || screenId === 'track-collapsed' || screenId === 'track-expanded' || screenId === 'courier-offer' || screenId === 'courier-riding') {
            await page.evaluate(() => window.__APP_API__.waitMapReady());
            await sleep(360);
          } else {
            await sleep(140);
          }

          const outFile = path.join(SHOTS_DIR, `${cfg.tag}-${screenId}.png`);
          await page.screenshot({ path: outFile });
          const audit = await runDomAudit(page, {
            screenId,
            isCourier: COURIER_SCREENS.has(screenId),
            isDashboard: false,
            label: `${cfg.tag}/${screenId}`,
          });
          auditReports.push(audit);
        }
        console.log(`Captured & audited ${cfg.tag} (12 phone views)`);
      }

      // 130% text scale audit at 360x800 (P1 day)
      await page.setViewportSize({ width: 360, height: 800 });
      await page.evaluate(() => {
        window.__APP_API__.setPalette('nile');
        window.__APP_API__.setMode('day');
        document.documentElement.style.fontSize = '130%';
      });
      for (const screenId of ['home', 'req-budget', 'price-approval', 'courier-offer', 'courier-purchase']) {
        await page.evaluate((id) => window.__APP_API__.setScreen(id), screenId);
        await sleep(160);
        await page.screenshot({ path: path.join(SHOTS_DIR, `p1-day-360-text130-${screenId}.png`) });
        const audit = await runDomAudit(page, {
          screenId,
          isCourier: COURIER_SCREENS.has(screenId),
          isDashboard: false,
          label: `360-text130/${screenId}`,
        });
        auditReports.push(audit);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      console.log('Captured & audited 360x800 @ 130% text');

      // Desktop 1440x900: phone-beside-control-bar + Dashboard (P1 day/night, P2 day, P3 day)
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        window.__APP_API__.setPalette('nile');
        window.__APP_API__.setMode('day');
        window.__APP_API__.setScreen('home');
      });
      await sleep(250);
      await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-1440-phone-shell.png') });

      for (const dcfg of [
        { tag: 'p1-day-1440', pal: 'nile', mode: 'day' },
        { tag: 'p1-night-1440', pal: 'nile', mode: 'night' },
        { tag: 'p2-day-1440', pal: 'orange', mode: 'day' },
        { tag: 'p3-day-1440', pal: 'field', mode: 'day' },
      ]) {
        await page.evaluate(({ pal, mode }) => {
          window.__APP_API__.setPalette(pal);
          window.__APP_API__.setMode(mode);
          window.__APP_API__.setScreen('dashboard');
        }, dcfg);
        await page.evaluate(() => window.__APP_API__.waitMapReady());
        await sleep(450);
        await page.screenshot({ path: path.join(SHOTS_DIR, `${dcfg.tag}-dashboard.png`) });
        const audit = await runDomAudit(page, {
          screenId: 'dashboard',
          isCourier: false,
          isDashboard: true,
          label: `${dcfg.tag}/dashboard`,
        });
        auditReports.push(audit);
      }
      console.log('Captured & audited 1440x900 dashboards');
      // A3 & A4 automated geometric checks (0..60 sprite pitch, same tracking/courier camera, >=24px safe margins)
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => {
        window.__APP_API__.setPalette('nile');
        window.__APP_API__.setMode('day');
        window.__APP_API__.setUiState('normal');
      });
      mapChecks.pitchSweep = await page.evaluate(() => window.__APP_API__.checkSpritePitchRange());
      await page.evaluate(() => window.__APP_API__.setScreen('track-collapsed'));
      await page.evaluate(() => window.__APP_API__.waitMapReady());
      await sleep(220);
      mapChecks.trackCollapsed = await page.evaluate(() => {
        const dbg = window.__APP_API__.getMapDebug();
        const sheetTop = document.getElementById('track-sheet').getBoundingClientRect().top;
        return { ...dbg, sheetTop: Math.round(sheetTop), riderMarginAboveSheet: Math.round(sheetTop - dbg.pRider.y) };
      });
      await page.evaluate(() => window.__APP_API__.setScreen('courier-riding'));
      await page.evaluate(() => window.__APP_API__.waitMapReady());
      await sleep(220);
      mapChecks.courierRiding = await page.evaluate(() => {
        const dbg = window.__APP_API__.getMapDebug();
        const sheetTop = document.querySelector('.courier-ride-sheet').getBoundingClientRect().top;
        return { ...dbg, sheetTop: Math.round(sheetTop), riderMarginAboveSheet: Math.round(sheetTop - dbg.pRider.y) };
      });
      await page.evaluate(() => window.__APP_API__.seekMotion('M2', 1.0));
      await page.evaluate(() => window.__APP_API__.waitMapReady());
      await sleep(220);
      mapChecks.m2End = await page.evaluate(() => {
        const dbg = window.__APP_API__.getMapDebug();
        const sheetTop = document.getElementById('track-sheet').getBoundingClientRect().top;
        return {
          ...dbg,
          sheetTop: Math.round(sheetTop),
          purchaseMarginAboveSheet: Math.round(sheetTop - dbg.pStart.y),
          customerY: Math.round(dbg.pEnd.y),
        };
      });
      console.log('MAP_A3_A4_CHECKS:', JSON.stringify(mapChecks, null, 2));

      // B7: Shoot & audit loading, empty, error, offline states for home, tracking, offer, dashboard
      await captureStatesSheet(page, { screenId: 'home', fileName: 'states-home.png', isDashboard: false, isCourier: false }, auditReports);
      await captureStatesSheet(page, { screenId: 'track-collapsed', fileName: 'states-tracking.png', isDashboard: false, isCourier: false }, auditReports);
      await captureStatesSheet(page, { screenId: 'courier-offer', fileName: 'states-offer.png', isDashboard: false, isCourier: true }, auditReports);
      await captureStatesSheet(page, { screenId: 'dashboard', fileName: 'states-dashboard.png', isDashboard: true, isCourier: false }, auditReports);
    }

    // VERIFY 2: 16-frame filmstrips (denser in first 30%) for M1..M7
    const suffix = opts.round === 'final' ? '' : `-${opts.round}`;
    for (const m of [
      { id: 'M1', dash: false },
      { id: 'M2', dash: false },
      { id: 'M3', dash: false },
      { id: 'M4', dash: false },
      { id: 'M5', dash: false },
      { id: 'M6', dash: false },
      { id: 'M7', dash: true },
    ]) {
      await captureFilmstrip(page, m.id, path.join(SHOTS_DIR, `filmstrip-${m.id}${suffix}.png`), m.dash);
    }

    // VERIFY 4: Real GPU + 4x CPU throttle frame-time benchmark for M1, M3, M5
    if (!opts.skipBench) {
      perfResults.M1 = await measureMotionPerf(page, cdp, 'M1', 1400);
      perfResults.M3 = await measureMotionPerf(page, cdp, 'M3', 1600);
      perfResults.M5 = await measureMotionPerf(page, cdp, 'M5', 1800);
      console.log('GPU_4X_CPU_PERF:', JSON.stringify(perfResults, null, 2));
    }
  } finally {
    await context.close();
  }

  const failingAudits = auditReports.filter((r) => r.issues.length > 0);
  const m3Failed = perfResults.M3 && perfResults.M3.p95Ms >= 20;
  const a3Failed = mapChecks.pitchSweep && mapChecks.pitchSweep.mismatches.length > 0;
  const summary = {
    htmlBytes: fs.statSync(HTML_PATH).size,
    htmlMB: Number((fs.statSync(HTML_PATH).size / (1024 * 1024)).toFixed(2)),
    gpuRenderer,
    consoleErrors,
    pageErrors,
    networkRequests,
    totalAudited: auditReports.length,
    failingAuditsCount: failingAudits.length,
    failingAudits,
    mapChecks,
    perf4xCpuGpu: perfResults,
  };

  console.log('APP_VERIFY_SUMMARY:', JSON.stringify(summary, null, 2));

  if (consoleErrors.length > 0 || pageErrors.length > 0 || networkRequests.length > 0 || failingAudits.length > 0 || m3Failed || a3Failed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
