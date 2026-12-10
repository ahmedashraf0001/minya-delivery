// Bundles design/v3/app/index.html — 100% self-contained, zero network requests, target < 12 MB.
// Directly reuses kit's node_modules (esbuild, three, maplibre-gl), OSM GeoJSON, Alexandria SDF glyphs & fonts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { BASE_PALETTES } from '../../kit/src/palettes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const KIT_DIR = path.resolve(APP_DIR, '../kit');
const EXPLORE_FONTS = path.resolve(APP_DIR, '../../explore/src/data/fonts.json');
const OUT_HTML = path.join(APP_DIR, 'index.html');

const requireFromKit = createRequire(path.join(KIT_DIR, 'package.json'));
const esbuild = requireFromKit('esbuild');

const ACTIVE_GLYPH_RANGES = new Set(['0-255', '1536-1791', '65024-65279']);

function buildFontsCss(fontsJson) {
  return fontsJson.faces
    .map(
      (f) =>
        `@font-face{font-family:'${fontsJson.family}';font-style:normal;font-weight:${f.weight};font-display:block;src:url(data:font/woff2;base64,${f.woff2Base64}) format('woff2');unicode-range:${f.range};}`
    )
    .join('\n');
}

function escapeScriptText(str) {
  return str.replace(/<\/script>/gi, '<\\/script>');
}

async function main() {
  const fontsJson = JSON.parse(fs.readFileSync(EXPLORE_FONTS, 'utf8'));
  const fontsCss = buildFontsCss(fontsJson);
  const maplibreCss = fs.readFileSync(path.join(KIT_DIR, 'node_modules/maplibre-gl/dist/maplibre-gl.css'), 'utf8');

  const workerBundleRes = await esbuild.build({
    entryPoints: [path.join(KIT_DIR, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs')],
    bundle: false,
    minify: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  const maplibreWorker = workerBundleRes.outputFiles[0].text;
  const stylesCss = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const osmRaw = fs.readFileSync(path.join(KIT_DIR, 'data/minya-geojson.json'), 'utf8');

  const fullGlyphs = JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'data/glyphs-pbf.json'), 'utf8'));
  const compactGlyphs = {};
  for (const [stack, ranges] of Object.entries(fullGlyphs)) {
    compactGlyphs[stack] = {};
    for (const [r, b64] of Object.entries(ranges)) {
      if (ACTIVE_GLYPH_RANGES.has(r)) compactGlyphs[stack][r] = b64;
    }
  }
  const glyphsRaw = JSON.stringify(compactGlyphs);

  const atlasIndex = JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'export/rider-atlas.json'), 'utf8'));
  const webAtlasIndex = {
    version: atlasIndex.version,
    cols: atlasIndex.cols,
    rows: atlasIndex.rows,
    frameSize: atlasIndex.frameSize,
    anchor: atlasIndex.anchor,
    headingStepDeg: atlasIndex.headingStepDeg,
    headings: atlasIndex.headings,
    pitches: atlasIndex.pitches,
    leans: atlasIndex.leans,
    modes: atlasIndex.modes,
    palettes: atlasIndex.palettes,
  };

  // Bundle app.js resolving third-party packages (three, maplibre-gl) from kit's node_modules
  const bundleRes = await esbuild.build({
    entryPoints: [path.join(__dirname, 'app.js')],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    nodePaths: [path.join(KIT_DIR, 'node_modules')],
  });
  const appBundleJs = bundleRes.outputFiles[0].text;

  let html = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
  html = html
    .replace('/*__FONTS_CSS__*/', () => fontsCss)
    .replace('/*__MAPLIBRE_CSS__*/', () => maplibreCss)
    .replace('/*__STYLES_CSS__*/', () => stylesCss)
    .replace('/*__SWATCH_NILE__*/', () => BASE_PALETTES.nile.brand)
    .replace('/*__SWATCH_ORANGE__*/', () => BASE_PALETTES.orange.brand)
    .replace('/*__SWATCH_FIELD__*/', () => BASE_PALETTES.field.brand)
    .replace('/*__MAPLIBRE_WORKER__*/', () => escapeScriptText(maplibreWorker))
    .replace('/*__OSM_GEOJSON__*/', () => escapeScriptText(osmRaw))
    .replace('/*__GLYPHS_PBF__*/', () => escapeScriptText(glyphsRaw))
    .replace('/*__ATLAS_INDEX__*/', () => escapeScriptText(JSON.stringify(webAtlasIndex)))
    .replace('/*__APP_BUNDLE__*/', () => escapeScriptText(appBundleJs));

  fs.writeFileSync(OUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUT_HTML).size;
  console.log(
    `Breakdown: glyphs=${(glyphsRaw.length / 1048576).toFixed(2)} MB, osm=${(osmRaw.length / 1048576).toFixed(2)} MB, ` +
      `app=${(appBundleJs.length / 1048576).toFixed(2)} MB, worker=${(maplibreWorker.length / 1048576).toFixed(2)} MB`
  );
  console.log(`Built ${OUT_HTML} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB / ${sizeBytes} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
