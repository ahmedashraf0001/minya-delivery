import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCKUP_DIR = path.resolve(__dirname, '..');
const OUT_HTML = path.join(MOCKUP_DIR, 'index.html');

function read(rel) {
  return fs.readFileSync(path.join(__dirname, rel), 'utf8');
}

function buildFontsCss(fontsJson) {
  return fontsJson.faces
    .map(
      (f) =>
        `@font-face{font-family:'${fontsJson.family}';font-style:normal;font-weight:${f.weight};font-display:block;src:url(data:font/woff2;base64,${f.woff2Base64}) format('woff2');unicode-range:${f.range};}`
    )
    .join('\n');
}

// Inline map-engine.js + app.js into one clean IIFE with zero external requests or module fetches
function bundleJs(mapEngineSrc, appSrc) {
  const cleanEngine = mapEngineSrc.replace(/^export\s+/gm, '');
  const cleanApp = appSrc.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/map-engine\.js['"];?\s*/m, '');
  return `(function(){\n'use strict';\n${cleanEngine}\n${cleanApp}\n})();`;
}

function main() {
  const fontsJson = JSON.parse(read('data/fonts.json'));
  const osmRaw = read('data/minya-osm.json');
  const osmStats = JSON.parse(osmRaw).stats;
  const stylesCss = read('styles.css');
  const mapEngineJs = read('map-engine.js');
  const appJs = read('app.js');
  const templateHtml = read('template.html');

  const fontsCss = buildFontsCss(fontsJson);
  const bundledJs = bundleJs(mapEngineJs, appJs);

  const html = templateHtml
    .replace('/*__FONTS_CSS__*/', () => fontsCss)
    .replace('/*__STYLES_CSS__*/', () => stylesCss)
    .replace('/*__OSM_DATA__*/', () => osmRaw)
    .replace('/*__APP_BUNDLE__*/', () => bundledJs);

  fs.writeFileSync(OUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUT_HTML).size;
  const sizeKb = (sizeBytes / 1024).toFixed(1);
  console.log(`Built ${OUT_HTML}`);
  console.log(`Size: ${sizeBytes} bytes (${sizeKb} KB)`);
  console.log(`OSM features:`, osmStats);
}

main();
