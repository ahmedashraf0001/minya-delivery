// Bundles everything into a single self-contained design/v3/kit/index.html (< 8 MB, zero network requests).
// Full 192px/frame Android sprite atlases stay intact in design/v3/kit/export/;
// the web prototype embeds compact display-sized sheets (p0: 96px for 44px overview, p50: 128px for 72px follow, shadow: 64px).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import sharp from 'sharp';
import { BASE_PALETTES, PALETTE_ORDER } from './palettes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const EXPLORE_FONTS = path.resolve(KIT_DIR, '../../explore/src/data/fonts.json');
const EXPORT_DIR = path.join(KIT_DIR, 'export');
const OUT_HTML = path.join(KIT_DIR, 'index.html');

// Active MapLibre glyph ranges for Latin, digits, Arabic (U+0600-06FF), and shaped Presentation Forms-B (U+FE00-FEFF)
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

async function packWebAtlas(filePath, cols, rows, targetFrameSize, { quality, alphaQuality }) {
  const srcBuf = fs.readFileSync(filePath);
  const { data, info } = await sharp(srcBuf)
    .resize(cols * targetFrameSize, rows * targetFrameSize, { kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 3) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    }
  }

  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality, alphaQuality, smartSubsample: true, effort: 5 })
    .toBuffer();
}

async function main() {
  const fontsJson = JSON.parse(fs.readFileSync(EXPLORE_FONTS, 'utf8'));
  const fontsCss = buildFontsCss(fontsJson);
  const maplibreCss = fs.readFileSync(path.join(KIT_DIR, 'node_modules/maplibre-gl/dist/maplibre-gl.css'), 'utf8');
  // Convert ESM maplibre-gl-worker.mjs into classic IIFE so blob WebWorker loads cleanly under file://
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

  // Embed only the glyph ranges actually used by Latin + Arabic road shaping
  const fullGlyphs = JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'data/glyphs-pbf.json'), 'utf8'));
  const compactGlyphs = {};
  for (const [stack, ranges] of Object.entries(fullGlyphs)) {
    compactGlyphs[stack] = {};
    for (const [r, b64] of Object.entries(ranges)) {
      if (ACTIVE_GLYPH_RANGES.has(r)) compactGlyphs[stack][r] = b64;
    }
  }
  const glyphsRaw = JSON.stringify(compactGlyphs);

  const atlasIndex = JSON.parse(fs.readFileSync(path.join(EXPORT_DIR, 'rider-atlas.json'), 'utf8'));
  const webFrameSizes = { p0: 72, p50: 96, shadowP0: 48, shadowP50: 48 };
  const webAtlasIndex = {
    version: atlasIndex.version,
    cols: atlasIndex.cols,
    rows: atlasIndex.rows,
    frameSize: atlasIndex.frameSize,
    frameSizes: webFrameSizes,
    anchor: atlasIndex.anchor,
    headingStepDeg: atlasIndex.headingStepDeg,
    headings: atlasIndex.headings,
    pitches: atlasIndex.pitches,
    leans: atlasIndex.leans,
    modes: atlasIndex.modes,
    palettes: atlasIndex.palettes,
  };

  // Build compact display-sized WebP data URLs for the web page (keeping full 192px atlases in export/)
  const atlasUrls = {};
  let embeddedAtlasRawBytes = 0;
  for (const pitch of atlasIndex.pitches) {
    const file = atlasIndex.shadows[`p${pitch}`].file;
    const targetFs = pitch === 0 ? webFrameSizes.shadowP0 : webFrameSizes.shadowP50;
    const buf = await packWebAtlas(path.join(EXPORT_DIR, file), atlasIndex.cols, atlasIndex.rows, targetFs, {
      quality: 30,
      alphaQuality: 40,
    });
    embeddedAtlasRawBytes += buf.length;
    atlasUrls[`shadow-p${pitch}`] = `data:image/webp;base64,${buf.toString('base64')}`;
  }
  for (const pal of PALETTE_ORDER) {
    for (const mode of atlasIndex.modes) {
      for (const pitch of atlasIndex.pitches) {
        const file = atlasIndex.sheets[pal][mode][`p${pitch}`].file;
        const targetFs = pitch === 0 ? webFrameSizes.p0 : webFrameSizes.p50;
        const buf = await packWebAtlas(path.join(EXPORT_DIR, file), atlasIndex.cols, atlasIndex.rows, targetFs, {
          quality: 40,
          alphaQuality: 44,
        });
        embeddedAtlasRawBytes += buf.length;
        atlasUrls[`${pal}-${mode}-p${pitch}`] = `data:image/webp;base64,${buf.toString('base64')}`;
      }
    }
  }

  // Bundle app.js (includes three + maplibre-gl + palettes + rider-model + map-style + map-controller + turntable)
  const bundleRes = await esbuild.build({
    entryPoints: [path.join(__dirname, 'app.js')],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  const appBundleJs = bundleRes.outputFiles[0].text;

  let html = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
  const atlasUrlsRaw = JSON.stringify(atlasUrls);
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
    .replace('/*__ATLAS_URLS__*/', () => escapeScriptText(atlasUrlsRaw))
    .replace('/*__APP_BUNDLE__*/', () => escapeScriptText(appBundleJs));

  fs.writeFileSync(OUT_HTML, html, 'utf8');
  const sizeBytes = fs.statSync(OUT_HTML).size;
  console.log(
    `Breakdown: atlases=${(atlasUrlsRaw.length / 1048576).toFixed(2)} MB (raw ${(embeddedAtlasRawBytes / 1048576).toFixed(2)} MB), ` +
      `glyphs=${(glyphsRaw.length / 1048576).toFixed(2)} MB, osm=${(osmRaw.length / 1048576).toFixed(2)} MB, ` +
      `app=${(appBundleJs.length / 1048576).toFixed(2)} MB, worker=${(maplibreWorker.length / 1048576).toFixed(2)} MB`
  );
  console.log(`Built ${OUT_HTML} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB / ${sizeBytes} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
