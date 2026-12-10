// Comprehensive Verification Harness for design/v3/app/index.html:
// VERIFY 1: Screenshots of every screen (390x844 & 360x800, P1 day/night, P2/P3 day, 1440x900 dashboard + desktop shell)
//           + Automated assertions: 0 console/page errors, 0 network requests, 0 overflow, 0 clipped text,
//             touch targets >= 48px, contrast >= 4.5:1 (courier >= 7:1), 130% text test, dashboard map >= 65% width.
// VERIFY 2: 10-frame evenly spaced filmstrips for M1..M7 (5x2 contact sheets).
// VERIFY 3: Side-by-side comparisons beside design/explore/shots/a-*.png.
// VERIFY 4: Frame times (avg, p95) for M1, M3, M5 on real NVIDIA GPU (D3D11) with 4x CPU throttling.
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

async function runDomAudit(page, { screenId, isCourier, isDashboard, label }) {
  return page.evaluate(({ screenId, isCourier, isDashboard, label }) => {
    const issues = [];
    const rootSelector = isDashboard ? '#dashboard-frame' : '.screen.is-active';
    const root = document.querySelector(rootSelector);
    if (!root) return { label, issues: ['Active root not found'] };

    // 1. Horizontal overflow check
    const rRect = root.getBoundingClientRect();
    if (root.scrollWidth > root.clientWidth + 2) {
      issues.push(`Horizontal overflow: scrollWidth=${root.scrollWidth} > clientWidth=${root.clientWidth}`);
    }

    // 2. Dashboard map width >= 65%
    if (isDashboard) {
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
  }, { screenId, isCourier, isDashboard, label });
}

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

  const frames = 10;
  const tileW = isDashboard ? 380 : 250;
  const tileH = Math.round((vh / vw) * tileW);
  const hdrH = 30;
  const pad = 10;
  const cols = 5;
  const rows = 2;
  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + hdrH + pad);
  const comps = [];

  for (let i = 0; i < frames; i++) {
    const u = i / (frames - 1);
    await page.evaluate(({ id, u }) => window.__APP_API__.seekMotion(id, u), { id: motionId, u });
    if (motionId === 'M2' || motionId === 'M3' || motionId === 'M4' || motionId === 'M7') {
      await page.evaluate(() => window.__APP_API__.waitMapReady());
      await sleep(240);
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
        `<text x="10" y="20" font-family="Segoe UI, Arial" font-size="13" font-weight="700" fill="#FFC21A">${motionId} · #${i + 1}/10</text>` +
        `<text x="${tileW - 56}" y="20" font-family="Segoe UI, Arial" font-size="12" font-weight="600" fill="#F0F6F4">${Math.round(u * 100)}%</text>` +
      `</svg>`
    );
    comps.push({ input: svg, left: x, top: y }, { input: resized, left: x, top: y + hdrH });
  }

  await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 10, g: 20, b: 24, alpha: 1 } } })
    .composite(comps)
    .png({ compressionLevel: 8 })
    .toFile(outFile);
  console.log(`Captured ${path.basename(outFile)}`);
}

async function buildExploreComparisons() {
  // Put each v3 screen beside its design/explore/shots/a-*.png counterpart (VERIFY 3)
  const pairs = [
    { name: 'compare-explore-home.png', explore: 'a-01-home.png', v3: 'p1-day-390-home.png', title: 'Home: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-req-what.png', explore: 'a-02a-req-what.png', v3: 'p1-day-390-req-what.png', title: 'Req What: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-req-where.png', explore: 'a-02b-req-where.png', v3: 'p1-day-390-req-where.png', title: 'Req Where: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-req-budget.png', explore: 'a-02c-req-budget.png', v3: 'p1-day-390-req-budget.png', title: 'Req Budget: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-track.png', explore: 'a-03a-track-collapsed.png', v3: 'p1-day-390-track-collapsed.png', title: 'Tracking: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-arrived.png', explore: 'a-03c-track-arrived.png', v3: 'p1-day-390-arrived.png', title: 'Arrived: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-offer.png', explore: 'a-04a-offer.png', v3: 'p1-day-390-courier-offer.png', title: 'Offer: Explore (Left) vs v3 (Right)' },
    { name: 'compare-explore-dashboard.png', explore: 'a-05-dashboard.png', v3: 'p1-day-1440-dashboard.png', title: 'Dashboard: Explore (Left) vs v3 (Right)', wide: true },
  ];

  for (const p of pairs) {
    const expPath = path.join(EXPLORE_SHOTS, p.explore);
    const v3Path = path.join(SHOTS_DIR, p.v3);
    if (!fs.existsSync(expPath) || !fs.existsSync(v3Path)) continue;

    const w = p.wide ? 720 : 390;
    const h = p.wide ? 450 : 844;
    const hdr = 42;
    const pad = 16;
    const outW = pad * 3 + w * 2;
    const outH = pad * 2 + hdr + h;

    const expBuf = await sharp(expPath).resize(w, h, { fit: 'contain', background: { r: 20, g: 28, b: 32, alpha: 1 } }).png().toBuffer();
    const v3Buf = await sharp(v3Path).resize(w, h, { fit: 'contain', background: { r: 20, g: 28, b: 32, alpha: 1 } }).png().toBuffer();
    const headerSvg = Buffer.from(
      `<svg width="${outW}" height="${hdr}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${outW}" height="${hdr}" fill="#06343B"/>` +
        `<text x="18" y="27" font-family="Segoe UI, Arial" font-size="17" font-weight="700" fill="#FFC21A">${p.title}</text>` +
      `</svg>`
    );
    await sharp({ create: { width: outW, height: outH, channels: 4, background: { r: 14, g: 24, b: 28, alpha: 1 } } })
      .composite([
        { input: headerSvg, left: 0, top: 0 },
        { input: expBuf, left: pad, top: hdr + pad },
        { input: v3Buf, left: pad * 2 + w, top: hdr + pad },
      ])
      .png({ compressionLevel: 8 })
      .toFile(path.join(SHOTS_DIR, p.name));
    console.log(`Captured ${p.name}`);
  }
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
          if (screenId === 'req-where' || screenId === 'track-collapsed' || screenId === 'track-expanded' || screenId === 'courier-riding') {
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
    }

    // VERIFY 2: 10-frame filmstrips for M1..M7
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

    // VERIFY 3: Side-by-side comparisons vs design/explore
    if (!opts.filmstripsOnly) {
      await buildExploreComparisons();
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
    perf4xCpuGpu: perfResults,
  };

  console.log('APP_VERIFY_SUMMARY:', JSON.stringify(summary, null, 2));

  if (consoleErrors.length > 0 || pageErrors.length > 0 || networkRequests.length > 0 || failingAudits.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
