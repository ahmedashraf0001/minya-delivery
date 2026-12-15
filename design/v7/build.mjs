// Builds design/v7/index.html from design/v6/index.html: same styles, illustrations and helpers, v7 screens.
// Then shoots one PNG per screen into design/v7/shots (360 wide, 2x). Run: node design/v7/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const v6 = fs.readFileSync(path.resolve(here, '../v6/index.html'), 'utf8');
const v7 = fs.readFileSync(path.resolve(here, 'screens.js'), 'utf8');
const start = v6.indexOf('const screens = [');
const end = v6.indexOf('\n];', start) + 3;
if (start < 0 || end < 3) throw new Error('screens array not found in v6');
const html = v6.slice(0, start) + v7 + '\nconst screens = screens7;\nwindow.SCREEN_IDS = screens.map(([id]) => id);' + v6.slice(end)
  .replace('<title>مشوار · v6 باقي التطبيق</title>', '<title>مشوار · v7</title>');
fs.writeFileSync(path.resolve(here, 'index.html'), html);

const { chromium } = await import(pathToFileURL(path.resolve(here, '../mockup/src/node_modules/playwright-core/index.mjs')).href);
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch {} }
browser ??= await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const url = pathToFileURL(path.resolve(here, 'index.html')).href;
await page.goto(url);
const ids = await page.evaluate(() => window.SCREEN_IDS);
fs.mkdirSync(path.resolve(here, 'shots'), { recursive: true });
for (const id of ids) {
  await page.goto(`${url}?s=${id}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  await page.locator('.phone').first().screenshot({ path: path.resolve(here, `shots/${id}.png`) });
}
await browser.close();
console.log(ids.length, 'shots');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
