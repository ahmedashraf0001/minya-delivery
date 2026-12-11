// One PNG per screen and theme into design/v5/shots, at 360 wide, 2x. Fails on console errors or overflow.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = await import(pathToFileURL(path.resolve(here, '../../mockup/src/node_modules/playwright-core/index.mjs')).href);
const url = pathToFileURL(path.resolve(here, '../index.html')).href;
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch {} }
browser ??= await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url);
const ids = await page.evaluate(() => window.SCREEN_IDS);
for (const t of ['day', 'night']) {
  for (const id of ids) {
    await page.goto(`${url}?t=${t}&s=${id}`);
    await page.evaluate(() => document.fonts.ready);
    const over = await page.evaluate(() => [...document.querySelectorAll('.phone *')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'hidden'));
    if (over) errors.push(`${t}/${id}: horizontal overflow`);
    await page.locator('.phone').screenshot({ path: path.resolve(here, `../shots/${t}-${id}.png`) });
  }
}
await browser.close();
console.log(ids.length * 2, 'shots');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
