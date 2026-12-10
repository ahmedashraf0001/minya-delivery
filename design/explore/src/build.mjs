import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPLORE_DIR = path.resolve(__dirname, '..');
const OUT_HTML = path.join(EXPLORE_DIR, 'index.html');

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

function stripModuleSyntax(src) {
  return src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:class|function|const|let|var|async)\b)/gm, '');
}

function bundleJs(files) {
  const body = files.map((f) => `// --- ${f} ---\n${stripModuleSyntax(read(f))}`).join('\n\n');
  return `(function(){\n'use strict';\n${body}\n})();`;
}

function main() {
  const fontsJson = JSON.parse(read('data/fonts.json'));
  const osmRaw = read('data/minya-osm.json');
  const stylesCss = read('styles.css');
  const bundledJs = bundleJs(['map-engine.js', 'illustrations.js', 'app.js']);

  // Validate syntax at build time
  new Function(bundledJs);

  const templateHtml = read('template.html');
  const fontsCss = buildFontsCss(fontsJson);

  const html = templateHtml
    .replace('/*__FONTS_CSS__*/', () => fontsCss)
    .replace('/*__STYLES_CSS__*/', () => stylesCss)
    .replace('/*__OSM_DATA__*/', () => osmRaw)
    .replace('/*__APP_BUNDLE__*/', () => bundledJs);

  fs.writeFileSync(OUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUT_HTML).size;
  console.log(`Built ${OUT_HTML} (${(sizeBytes / 1024).toFixed(1)} KB)`);
}

main();
