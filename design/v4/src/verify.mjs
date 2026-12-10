// Verification & Screenshot Harness for design/v4/index.html
// Captures every state at 390x844 day/night, 360x800 day (+ 130% text), 1440x900 dashboard day/night + phone shell.
// Audits: 0 console/page errors, 0 network requests, 0 overflow, 0 clipped text, touch targets >= 48px,
// contrast >= 4.5:1 (courier >= 7:1), <= 3 font sizes & <= 2 weights, rider 64px follow / 40px overview.
// Builds design/v4/shots/compare.png: mockup, v3 and v4 side by side for home, tracking, offer and dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V4_DIR = path.resolve(__dirname, '..');
const KIT_DIR = path.resolve(V4_DIR, '../v3/kit');
const V3_SHOTS = path.resolve(V4_DIR, '../v3/app/shots');
const MOCKUP_SHOTS = path.resolve(V4_DIR, '../mockup/shots');
const HTML_PATH = path.join(V4_DIR, 'index.html');
const SHOTS_DIR = path.join(V4_DIR, 'shots');
const TMP_ROOT = 'E:\\minya-delivery\\.agents\\runs\\tmp';
const TMP_PROFILE = path.join(TMP_ROOT, 'chrome-profile-v4-verify');

const requireFromKit = createRequire(path.join(KIT_DIR, 'package.json'));
const sharp = requireFromKit('sharp');
const { chromium } = requireFromKit('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function auditDom(page, { label, isCourier = false, isDashboard = false, rootOverride = null }) {
  return page.evaluate(({ label, isCourier, isDashboard, rootOverride }) => {
    const issues = [];
    const rootSel = rootOverride || (isDashboard ? '#dashboard-frame' : '.screen.is-active');
    const root = document.querySelector(rootSel);
    if (!root) return { label, issues: ['Active root not found'] };

    const rRect = root.getBoundingClientRect();
    if (root.scrollWidth > root.clientWidth + 2) {
      issues.push(`Horizontal overflow: scrollWidth=${root.scrollWidth} > clientWidth=${root.clientWidth}`);
    }

    // Touch targets >= 48px on phone screens
    if (!isDashboard) {
      const interactive = root.querySelectorAll('button, textarea, input');
      for (const el of interactive) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.height < 47.5 || rect.width < 47.5) {
          issues.push(
            `Small touch target <48px: "${(el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 24)}" (${Math.round(rect.width)}x${Math.round(rect.height)})`
          );
        }
      }
    }

    // Contrast, clipping, font sizes & weights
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
    const fontWeights = new Set();

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const txt = node.nodeValue.trim();
      if (!txt) continue;
      const el = node.parentElement;
      if (!el || el.closest('.osm-attr') || el.closest('.maplibregl-map')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.1 || el.offsetParent === null) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;

      fontSizes.add(Math.round(parseFloat(st.fontSize)));
      fontWeights.add(Number(st.fontWeight));

      if (!isDashboard && (rect.right > rRect.right + 3 || rect.left < rRect.left - 3)) {
        issues.push(`Clipped text horizontally: "${txt.slice(0, 24)}"`);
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

    if (fontSizes.size > 3) {
      issues.push(`Font size budget exceeded: ${fontSizes.size} sizes (${[...fontSizes].sort((a, b) => a - b).join(', ')}px) > 3`);
    }
    if (fontWeights.size > 2) {
      issues.push(`Font weight budget exceeded: ${fontWeights.size} weights (${[...fontWeights].join(', ')}) > 2`);
    }

    return {
      label,
      worstContrast: Number(worstContrast.toFixed(2)),
      worstElem,
      fontSizes: [...fontSizes].sort((a, b) => a - b),
      fontWeights: [...fontWeights].sort((a, b) => a - b),
      issues,
    };
  }, { label, isCourier, isDashboard, rootOverride });
}

async function buildContactSheet() {
  // 4 rows: Home, Tracking, Offer, Dashboard
  // 3 cols: Mockup | v3 | v4
  const pad = 20;
  const colGap = 16;
  const rowGap = 24;
  const hdrH = 36;
  const subHdrH = 28;

  const phoneW = 340;
  const phoneH = Math.round((844 / 390) * phoneW); // 736
  const dashW = 540;
  const dashH = Math.round((900 / 1440) * dashW); // 338

  const totalW = Math.max(pad * 2 + 3 * phoneW + 2 * colGap, pad * 2 + 3 * dashW + 2 * colGap);
  const phoneStartX = Math.round((totalW - (3 * phoneW + 2 * colGap)) / 2);
  const dashStartX = Math.round((totalW - (3 * dashW + 2 * colGap)) / 2);

  const rows = [
    {
      title: '1. Home',
      isDash: false,
      files: [
        path.join(MOCKUP_SHOTS, '01-home.png'),
        path.join(V3_SHOTS, 'p1-day-390-home.png'),
        path.join(SHOTS_DIR, 'day-390-home.png'),
      ],
    },
    {
      title: '2. Live Tracking',
      isDash: false,
      files: [
        path.join(MOCKUP_SHOTS, '04-tracking-t0.png'),
        path.join(V3_SHOTS, 'p1-day-390-track-collapsed.png'),
        path.join(SHOTS_DIR, 'day-390-track-collapsed.png'),
      ],
    },
    {
      title: '3. Courier Offer',
      isDash: false,
      files: [
        path.join(MOCKUP_SHOTS, '19-courier-offer.png'),
        path.join(V3_SHOTS, 'p1-day-390-courier-offer.png'),
        path.join(SHOTS_DIR, 'day-390-offer.png'),
      ],
    },
    {
      title: '4. Dashboard',
      isDash: true,
      files: [
        path.join(MOCKUP_SHOTS, '05-dashboard.png'),
        path.join(V3_SHOTS, 'p1-day-1440-dashboard.png'),
        path.join(SHOTS_DIR, 'day-1440-dashboard-assign.png'),
      ],
    },
  ];

  const colNames = ['mockup (too bare)', 'v3 (too much)', 'v4 (calm)'];
  const comps = [];
  let curY = pad;

  for (const row of rows) {
    const w = row.isDash ? dashW : phoneW;
    const h = row.isDash ? dashH : phoneH;
    const startX = row.isDash ? dashStartX : phoneStartX;

    const rowTitleSvg = Buffer.from(
      `<svg width="${totalW - pad * 2}" height="${hdrH}" xmlns="http://www.w3.org/2000/svg">` +
        `<text x="0" y="25" font-family="Segoe UI, Arial" font-size="20" font-weight="700" fill="#06343B">${row.title}</text>` +
      `</svg>`
    );
    comps.push({ input: rowTitleSvg, left: pad, top: curY });
    curY += hdrH;

    for (let c = 0; c < 3; c++) {
      const x = startX + c * (w + colGap);
      const labelBg = c === 2 ? '#06343B' : '#DCE6E4';
      const labelFg = c === 2 ? '#FFFFFF' : '#06343B';
      const subSvg = Buffer.from(
        `<svg width="${w}" height="${subHdrH}" xmlns="http://www.w3.org/2000/svg">` +
          `<rect width="${w}" height="${subHdrH}" rx="6" fill="${labelBg}"/>` +
          `<text x="12" y="19" font-family="Segoe UI, Arial" font-size="13" font-weight="600" fill="${labelFg}">${colNames[c]}</text>` +
        `</svg>`
      );
      comps.push({ input: subSvg, left: x, top: curY });

      const resized = await sharp(row.files[c])
        .resize(w, h, { fit: 'contain', background: { r: 244, g: 247, b: 246, alpha: 1 }, kernel: 'lanczos3' })
        .png()
        .toBuffer();
      comps.push({ input: resized, left: x, top: curY + subHdrH + 6 });
    }

    curY += subHdrH + 6 + h + rowGap;
  }

  const totalH = curY;
  const outPath = path.join(SHOTS_DIR, 'compare.png');
  await sharp({
    create: { width: totalW, height: totalH, channels: 4, background: { r: 244, g: 247, b: 246, alpha: 1 } },
  })
    .composite(comps)
    .png({ compressionLevel: 8 })
    .toFile(outPath);

  console.log(`Built contact sheet ${outPath} (${totalW}x${totalH})`);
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

  const audits = [];
  const mapMetricsLog = {};

  try {
    await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(300);

    async function capturePhone(tag, mode, vw, vh, textScale = 100) {
      await page.setViewportSize({ width: vw, height: vh });
      await page.evaluate(({ mode, textScale }) => {
        document.documentElement.style.fontSize = `${textScale}%`;
        window.__V4_API__.setMode(mode);
        window.__V4_API__.setUiState('normal');
      }, { mode, textScale });
      await sleep(160);

      // 1. Home
      await page.evaluate(() => window.__V4_API__.setScreen('home'));
      await sleep(280);
      await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-home.png`) });
      audits.push(await auditDom(page, { label: `${tag}/home` }));

      // 2a. Tracking collapsed (follow, 64px rider)
      if (textScale === 100) {
        await page.evaluate(() => {
          window.__V4_API__.setTrackExpanded(false);
          window.__V4_API__.setTrackView('follow');
          window.__V4_API__.setScreen('tracking');
          window.__V4_API__.setTrackPlaying(false);
          window.__V4_API__.seekTrack(0.44);
        });
        await page.evaluate(() => window.__V4_API__.waitMapReady());
        await sleep(360);
        await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-track-collapsed.png`) });
        audits.push(await auditDom(page, { label: `${tag}/track-collapsed` }));
        if (tag === 'day-390') {
          mapMetricsLog.trackFollow = await page.evaluate(() => window.__V4_API__.getMapMetrics());
        }
      }

      // 2b. Tracking overview (40px rider) on day-390
      if (tag === 'day-390') {
        await page.evaluate(() => {
          window.__V4_API__.setTrackView('overview');
          window.__V4_API__.setTrackPlaying(false);
        });
        await page.evaluate(() => window.__V4_API__.waitMapReady());
        await sleep(360);
        await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-track-overview.png`) });
        mapMetricsLog.trackOverview = await page.evaluate(() => window.__V4_API__.getMapMetrics());
        await page.evaluate(() => window.__V4_API__.setTrackView('follow'));
      }

      // 2c. Tracking expanded
      await page.evaluate(() => {
        window.__V4_API__.setScreen('tracking');
        window.__V4_API__.setTrackView('follow');
        window.__V4_API__.setTrackExpanded(true);
        window.__V4_API__.setTrackPlaying(false);
        window.__V4_API__.seekTrack(0.44);
      });
      await page.evaluate(() => window.__V4_API__.waitMapReady());
      await sleep(360);
      await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-track-expanded.png`) });
      audits.push(await auditDom(page, { label: `${tag}/track-expanded` }));

      // 3. Courier Offer (7:1 contrast)
      await page.evaluate(() => window.__V4_API__.setScreen('offer'));
      await page.evaluate(() => window.__V4_API__.waitMapReady());
      await sleep(360);
      await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-offer.png`) });
      audits.push(await auditDom(page, { label: `${tag}/offer`, isCourier: true }));
      if (tag === 'day-390') {
        mapMetricsLog.offer = await page.evaluate(() => window.__V4_API__.getMapMetrics());
      }
    }

    await capturePhone('day-390', 'day', 390, 844, 100);
    await capturePhone('night-390', 'night', 390, 844, 100);
    await capturePhone('day-360', 'day', 360, 800, 100);
    await capturePhone('day-360-text130', 'day', 360, 800, 130);

    // Programmatic state checks (loading, empty, error, offline) at 390x844 day
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '100%';
      window.__V4_API__.setMode('day');
      window.__V4_API__.setScreen('home');
    });
    for (const st of ['loading', 'empty', 'error', 'offline']) {
      await page.evaluate((s) => window.__V4_API__.setUiState(s), st);
      await sleep(100);
      audits.push(await auditDom(page, { label: `state-${st}/home`, rootOverride: '#state-overlay' }));
    }
    await page.evaluate(() => window.__V4_API__.setUiState('normal'));

    // 4. Wide window phone shell (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      window.__V4_API__.setMode('day');
      window.__V4_API__.setScreen('home');
    });
    await sleep(280);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'day-1440-phone-shell.png') });

    // 5. Dashboard 1440x900 Day (assigning a courier + orders list) & Night
    await page.evaluate(() => {
      window.__V4_API__.setMode('day');
      window.__V4_API__.setDashView('assign');
      window.__V4_API__.setScreen('dashboard');
    });
    await page.evaluate(() => window.__V4_API__.waitMapReady());
    await sleep(400);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'day-1440-dashboard-assign.png') });
    audits.push(await auditDom(page, { label: 'day-1440/dashboard-assign', isDashboard: true }));
    mapMetricsLog.dashboard = await page.evaluate(() => window.__V4_API__.getMapMetrics());

    await page.evaluate(() => window.__V4_API__.setDashView('orders'));
    await sleep(320);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'day-1440-dashboard-orders.png') });
    audits.push(await auditDom(page, { label: 'day-1440/dashboard-orders', isDashboard: true }));

    await page.evaluate(() => {
      window.__V4_API__.setMode('night');
      window.__V4_API__.setDashView('assign');
    });
    await page.evaluate(() => window.__V4_API__.waitMapReady());
    await sleep(400);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'night-1440-dashboard-assign.png') });
    audits.push(await auditDom(page, { label: 'night-1440/dashboard-assign', isDashboard: true }));

    // Interactive check: tap-and-hold on offer accept button
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      window.__V4_API__.setMode('day');
      window.__V4_API__.setScreen('offer');
    });
    await sleep(250);
    const btnBox = await page.locator('#btn-offer-accept').boundingBox();
    await page.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
    await page.mouse.down();
    await sleep(650);
    await page.mouse.up();
    const acceptedLabel = await page.locator('#offer-accept-label').textContent();
    console.log('Hold-to-accept result:', acceptedLabel);
    if (acceptedLabel !== 'تم قبول المشوار') {
      throw new Error(`Hold-to-accept failed: got "${acceptedLabel}"`);
    }

    await buildContactSheet();
  } finally {
    await context.close();
  }

  // Clean up tmp directory completely
  fs.rmSync(TMP_PROFILE, { recursive: true, force: true });

  console.log('\n--- MAP METRICS ---');
  console.log(JSON.stringify(mapMetricsLog, null, 2));

  const failedAudits = audits.filter((a) => a.issues.length > 0);
  console.log('\n--- DOM AUDIT SUMMARY ---');
  for (const a of audits) {
    const status = a.issues.length ? 'FAIL' : 'PASS';
    console.log(
      `[${status}] ${a.label}: worstContrast=${a.worstContrast}:1 (${a.worstElem}), sizes=${JSON.stringify(a.fontSizes)}, weights=${JSON.stringify(a.fontWeights)}`
    );
    for (const iss of a.issues) console.log(`   ! ${iss}`);
  }

  console.log(
    `\nTotals: audits=${audits.length}, failed=${failedAudits.length}, consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, networkRequests=${networkRequests.length}`
  );

  // Validate rider sizes strictly
  if (mapMetricsLog.trackFollow?.riderPx !== 64) {
    throw new Error(`Follow riderPx expected 64, got ${mapMetricsLog.trackFollow?.riderPx}`);
  }
  if (mapMetricsLog.trackOverview?.riderPx !== 40 || mapMetricsLog.offer?.riderPx !== 40 || mapMetricsLog.dashboard?.riderPx !== 40) {
    throw new Error(`Overview riderPx expected 40, got ${JSON.stringify(mapMetricsLog)}`);
  }

  if (consoleErrors.length || pageErrors.length || networkRequests.length || failedAudits.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
