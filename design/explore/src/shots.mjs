import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPLORE_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(EXPLORE_DIR, 'index.html');
const SHOTS_DIR = path.join(EXPLORE_DIR, 'shots');

// Import playwright-core installed in design/mockup/src/node_modules (read-only reuse)
const pwEntry = pathToFileURL(
  path.resolve(EXPLORE_DIR, '../mockup/src/node_modules/playwright-core/index.mjs')
).href;
const { chromium } = await import(pwEntry);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (_) {}
  }
  return chromium.launch({ headless: true });
}

async function assertScreenHealth(page, label, opts = {}) {
  const res = await page.evaluate(({ dir, checkOfferPrimary }) => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const bodyOverflow = document.body.scrollWidth > window.innerWidth;
    const phone = document.getElementById('phoneApp');
    const phoneVis = phone && phone.offsetParent !== null;
    const phoneOverflow = phoneVis ? phone.scrollWidth > phone.clientWidth : false;

    const isVisible = (el) => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const parseRgba = (str) => {
      const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };

    const compositeOver = (fg, bg) => {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      };
    };

    const getEffectiveBg = (el) => {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) chain.push(bg);
        if (bg && bg.a >= 0.99) break;
        cur = cur.parentElement;
      }
      let out = dir === 'b' ? { r: 14, g: 20, b: 32, a: 1 } : { r: 250, g: 248, b: 242, a: 1 };
      for (let i = chain.length - 1; i >= 0; i--) {
        out = compositeOver(chain[i], out);
      }
      return out;
    };

    const lum = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };

    const contrastRatio = (c1, c2) => {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const clipped = [];
    const lowContrast = [];
    const fontSizes = new Set();
    const scrollAllow = new Set(['dash-queue-list', 'dash-others-list', 'eta-roller']);

    const nodes = document.querySelectorAll('h1, h2, p, span, div, label, button, input');
    for (const el of nodes) {
      if (el.tagName === 'TEXTAREA') continue;
      if (el.closest('.studio-rail')) continue;
      if (!isVisible(el)) continue;

      const isInput = el.tagName === 'INPUT';
      const hasDirectText =
        isInput ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0);
      if (!hasDirectText || el.clientHeight === 0) continue;

      const st = getComputedStyle(el);
      fontSizes.add(Math.round(parseFloat(st.fontSize)));

      let skipScroll = false;
      for (const cls of el.classList) {
        if (scrollAllow.has(cls)) skipScroll = true;
      }
      if (!skipScroll && el.scrollHeight > el.clientHeight + 2) {
        clipped.push({
          tag: el.tagName.toLowerCase(),
          cls: el.className,
          text: (isInput ? el.value : el.textContent).trim().slice(0, 42),
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        });
      }

      // Contrast check
      const fg = parseRgba(st.color);
      if (fg && fg.a > 0.5) {
        const bg = getEffectiveBg(el);
        const effFg = fg.a < 1 ? compositeOver(fg, bg) : fg;
        const ratio = contrastRatio(effFg, bg);
        const minReq = dir === 'b' ? 7.0 : 4.5;
        if (ratio < minReq) {
          lowContrast.push({
            cls: el.className,
            text: (isInput ? el.value : el.textContent).trim().slice(0, 32),
            ratio: Number(ratio.toFixed(2)),
            minReq,
            color: st.color,
            bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
          });
        }
      }
    }

    const smallButtons = [];
    for (const btn of document.querySelectorAll('button')) {
      if (btn.closest('.studio-rail')) continue;
      if (!isVisible(btn)) continue;
      const r = btn.getBoundingClientRect();
      if (r.height < 47.9) {
        smallButtons.push({
          id: btn.id,
          cls: btn.className,
          text: btn.textContent.trim().slice(0, 28),
          height: Number(r.height.toFixed(1)),
        });
      }
    }

    let offerPrimaryH = null;
    if (checkOfferPrimary) {
      const acc = document.getElementById('btnOfferAccept');
      if (acc && isVisible(acc)) offerPrimaryH = Number(acc.getBoundingClientRect().height.toFixed(1));
    }

    return {
      docOverflow,
      bodyOverflow,
      phoneOverflow,
      clipped,
      lowContrast,
      smallButtons,
      offerPrimaryH,
      fontSizes: [...fontSizes].sort((a, b) => a - b),
    };
  }, { dir: opts.dir || 'a', checkOfferPrimary: !!opts.checkOfferPrimary });

  if (res.docOverflow || res.bodyOverflow || res.phoneOverflow) {
    throw new Error(`Overflow on ${label}: ${JSON.stringify(res)}`);
  }
  if (res.clipped.length > 0) {
    throw new Error(`Clipped text on ${label}: ${JSON.stringify(res.clipped, null, 2)}`);
  }
  if (res.smallButtons.length > 0) {
    throw new Error(`Buttons < 48px on ${label}: ${JSON.stringify(res.smallButtons, null, 2)}`);
  }
  if (opts.checkOfferPrimary && res.offerPrimaryH !== null && res.offerPrimaryH < 55.9) {
    throw new Error(`Offer primary button < 56px on ${label}: ${res.offerPrimaryH}`);
  }
  if (res.lowContrast.length > 0) {
    throw new Error(`Contrast violation on ${label}: ${JSON.stringify(res.lowContrast, null, 2)}`);
  }
  if (opts.maxFontSizes && res.fontSizes.length > opts.maxFontSizes) {
    throw new Error(`Too many text sizes on ${label}: ${res.fontSizes.join(', ')} (max ${opts.maxFontSizes})`);
  }
  return res;
}

async function main() {
  if (!fs.existsSync(HTML_PATH)) {
    throw new Error(`Missing ${HTML_PATH}. Run node build.mjs first.`);
  }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const fileUrl = pathToFileURL(HTML_PATH).href;
  const browser = await launchBrowser();
  const consoleErrors = [];
  const pageErrors = [];
  const networkRequests = [];

  const attachGuards = (page) => {
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('request', (req) => {
      const u = req.url();
      if (u.startsWith('data:')) return;
      const clean = u.split('?')[0].split('#')[0];
      if (clean === fileUrl && req.resourceType() === 'document') return;
      networkRequests.push(`${req.resourceType()}: ${u}`);
    });
  };

  try {
    // 1. PHONE 390x844 — BOTH DIRECTIONS A & B
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await phoneCtx.newPage();
    attachGuards(page);

    await page.goto(`${fileUrl}?dir=a&view=home`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(450);

    for (const dir of ['a', 'b']) {
      await page.evaluate((d) => window.__explore.setDirection(d), dir);
      await sleep(250);

      // Screen 1: Home
      await page.evaluate(() => window.__explore.navigate('home'));
      await sleep(420);
      await assertScreenHealth(page, `${dir}-01-home`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-01-home.png`) });
      console.log(`Captured ${dir}-01-home.png`);

      // Screen 2: Request 3 Steps
      await page.evaluate(() => {
        window.__explore.navigate('request');
        window.__explore.setRequestStep(1);
      });
      await sleep(340);
      await assertScreenHealth(page, `${dir}-02a-req-what`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-02a-req-what.png`) });
      console.log(`Captured ${dir}-02a-req-what.png`);

      await page.evaluate(() => window.__explore.setRequestStep(2));
      await sleep(340);
      await assertScreenHealth(page, `${dir}-02b-req-where`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-02b-req-where.png`) });
      console.log(`Captured ${dir}-02b-req-where.png`);

      await page.evaluate(() => window.__explore.setRequestStep(3));
      await sleep(340);
      await assertScreenHealth(page, `${dir}-02c-req-budget`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-02c-req-budget.png`) });
      console.log(`Captured ${dir}-02c-req-budget.png`);

      // Verify post-send copy ("بنراجع طلبك")
      await page.click('#btnSendRequest');
      await sleep(220);
      const sendTitle = (await page.textContent('.send-confirm-title')).trim();
      if (sendTitle !== 'بنراجع طلبك') {
        throw new Error(`Expected post-send title "بنراجع طلبك", got "${sendTitle}"`);
      }

      // Screen 3: Tracking (collapsed, expanded, arrived)
      await page.evaluate(() => {
        window.__explore.navigate('tracking');
        window.__explore.setTrackMode('live');
        window.__explore.setSheetExpanded(false);
      });
      await sleep(450);
      const t0 = await page.evaluate(() => window.__explore.getTrackingTelemetry());
      await assertScreenHealth(page, `${dir}-03a-track-collapsed`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-03a-track-collapsed.png`) });
      console.log(`Captured ${dir}-03a-track-collapsed.png`);

      await sleep(1600);
      const t1 = await page.evaluate(() => window.__explore.getTrackingTelemetry());
      if (t1.distanceMeters - t0.distanceMeters <= 4) {
        throw new Error(`Tracking did not advance in dir=${dir}: ${t0.distanceMeters} -> ${t1.distanceMeters}`);
      }

      await page.evaluate(() => window.__explore.setSheetExpanded(true));
      await sleep(380);
      await assertScreenHealth(page, `${dir}-03b-track-expanded`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-03b-track-expanded.png`) });
      console.log(`Captured ${dir}-03b-track-expanded.png`);

      await page.evaluate(() => {
        window.__explore.setSheetExpanded(false);
        window.__explore.setTrackMode('arrived');
      });
      await sleep(380);
      await assertScreenHealth(page, `${dir}-03c-track-arrived`, { dir, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-03c-track-arrived.png`) });
      console.log(`Captured ${dir}-03c-track-arrived.png`);

      // Screen 4: Courier Offer (default + expanded details)
      await page.evaluate(() => {
        window.__explore.navigate('offer');
        window.__explore.setOfferExpanded(false);
      });
      await sleep(360);
      await assertScreenHealth(page, `${dir}-04a-offer`, { dir, checkOfferPrimary: true, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-04a-offer.png`) });
      console.log(`Captured ${dir}-04a-offer.png`);

      await page.evaluate(() => window.__explore.setOfferExpanded(true));
      await sleep(260);
      await assertScreenHealth(page, `${dir}-04b-offer-details`, { dir, checkOfferPrimary: true, maxFontSizes: 3 });
      await page.screenshot({ path: path.join(SHOTS_DIR, `${dir}-04b-offer-details.png`) });
      console.log(`Captured ${dir}-04b-offer-details.png`);
    }

    await phoneCtx.close();

    // 2. SMALL PHONE CHECK 360x740 (binding VISUAL_RULES)
    const smallCtx = await browser.newContext({
      viewport: { width: 360, height: 740 },
      deviceScaleFactor: 2,
    });
    const smallPage = await smallCtx.newPage();
    attachGuards(smallPage);
    await smallPage.goto(`${fileUrl}?dir=a&view=home`, { waitUntil: 'load' });
    await smallPage.evaluate(() => document.fonts.ready);
    await sleep(300);
    for (const dir of ['a', 'b']) {
      await smallPage.evaluate((d) => window.__explore.setDirection(d), dir);
      for (const view of ['home', 'request', 'tracking', 'offer']) {
        await smallPage.evaluate((v) => window.__explore.navigate(v), view);
        await sleep(240);
        await assertScreenHealth(smallPage, `360-${dir}-${view}`, { dir, maxFontSizes: 3 });
      }
    }
    console.log('Verified 360x740 viewport across all phone screens in both directions');
    await smallCtx.close();

    // 3. DASHBOARD 1440x900 — BOTH DIRECTIONS A & B
    const dashCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const dashPage = await dashCtx.newPage();
    attachGuards(dashPage);
    await dashPage.goto(`${fileUrl}?dir=a&view=dashboard`, { waitUntil: 'load' });
    await dashPage.evaluate(() => document.fonts.ready);
    await sleep(450);

    for (const dir of ['a', 'b']) {
      await dashPage.evaluate((d) => {
        window.__explore.setDirection(d);
        window.__explore.setDashOthersOpen(false);
      }, dir);
      await sleep(420);

      const mapShare = await dashPage.evaluate(() => {
        const r = document.getElementById('dashMapWrap').getBoundingClientRect();
        return { width: Math.round(r.width), pct: Number(((r.width / window.innerWidth) * 100).toFixed(1)) };
      });
      if (mapShare.pct < 65) {
        throw new Error(`Dashboard map width < 65% in dir=${dir}: ${mapShare.pct}%`);
      }

      await assertScreenHealth(dashPage, `${dir}-05-dashboard`, { dir });
      await dashPage.screenshot({ path: path.join(SHOTS_DIR, `${dir}-05-dashboard.png`) });
      console.log(`Captured ${dir}-05-dashboard.png (map ${mapShare.width}px = ${mapShare.pct}%)`);
    }
    await dashCtx.close();

    if (consoleErrors.length) throw new Error(`Console errors:\n${consoleErrors.join('\n')}`);
    if (pageErrors.length) throw new Error(`Page errors:\n${pageErrors.join('\n')}`);
    if (networkRequests.length) throw new Error(`Network requests:\n${networkRequests.join('\n')}`);

    console.log('ALL EXPLORE CHECKS PASSED: 0 console errors, 0 page errors, 0 network requests, 0 overflow, 0 clipped text, >=48px targets, AAA contrast on B (>=7:1), <=3 text sizes per phone view, dashboard map >=65%.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('EXPLORE VERIFY FAILED:', err);
  process.exit(1);
});
