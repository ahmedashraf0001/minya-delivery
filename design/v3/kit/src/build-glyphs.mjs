// Generates offline MapLibre SDF PBF glyph ranges for Alexandria (Regular 500 + Bold 700)
// covering Latin, digits, Arabic (U+0600-06FF), and Arabic Presentation Forms A & B (U+FB50-FEFF)
// so MapLibre GL JS renders Arabic street names along streets with zero network requests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { PbfWriter } from 'pbf';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const EXPLORE_FONTS = path.resolve(KIT_DIR, '../../explore/src/data/fonts.json');
const OUT_GLYPHS = path.join(KIT_DIR, 'data/glyphs-pbf.json');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-glyphs';

// MapLibre glyph ranges needed for Latin, digits, punctuation, and full Arabic shaping (Presentation Forms A & B)
const RANGES = [
  [0, 255],
  [1536, 1791],   // Arabic U+0600..U+06FF
  [64256, 64511], // Arabic Presentation Forms-A U+FB00..U+FBFF
  [64768, 65023], // Arabic Presentation Forms-A U+FD00..U+FDFF
  [65024, 65279], // Arabic Presentation Forms-B U+FE00..U+FEFF (shaped isolated/initial/medial/final & lam-alef)
];

const FONT_STACKS = [
  { name: 'Alexandria Regular', weight: '500' },
  { name: 'Alexandria Bold', weight: '700' },
];

function encodeGlyphsPbf(stackName, rangeLabel, glyphs) {
  const pbf = new PbfWriter();
  pbf.writeMessage(1, (stack, sPbf) => {
    sPbf.writeStringField(1, stack.name);
    sPbf.writeStringField(2, stack.range);
    for (const g of stack.glyphs) {
      sPbf.writeMessage(3, (gl, gPbf) => {
        gPbf.writeVarintField(1, gl.id);
        if (gl.width > 0 && gl.height > 0 && gl.bitmap && gl.bitmap.length > 0) {
          gPbf.writeBytesField(2, gl.bitmap);
        }
        gPbf.writeVarintField(3, gl.width);
        gPbf.writeVarintField(4, gl.height);
        gPbf.writeSVarintField(5, gl.left);
        gPbf.writeSVarintField(6, gl.top);
        gPbf.writeVarintField(7, gl.advance);
      }, g);
    }
  }, { name: stackName, range: rangeLabel, glyphs });
  return Buffer.from(pbf.finish());
}

async function bundleTinySdf() {
  const res = await esbuild.build({
    stdin: {
      contents: `import TinySDF from '@mapbox/tiny-sdf'; window.__TinySDF = TinySDF;`,
      resolveDir: KIT_DIR,
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  return res.outputFiles[0].text;
}

function buildFontsCss(fontsJson) {
  return fontsJson.faces
    .map(
      (f) =>
        `@font-face{font-family:'${fontsJson.family}';font-style:normal;font-weight:${f.weight};font-display:block;src:url(data:font/woff2;base64,${f.woff2Base64}) format('woff2');unicode-range:${f.range};}`
    )
    .join('\n');
}

async function launchContext() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = ['--no-first-run'];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, { channel, headless: true, args });
    } catch (_) {}
  }
  return chromium.launchPersistentContext(TMP_PROFILE, { headless: true, args });
}

async function main() {
  const fontsJson = JSON.parse(fs.readFileSync(EXPLORE_FONTS, 'utf8'));
  const fontsCss = buildFontsCss(fontsJson);
  const tinySdfBundle = await bundleTinySdf();

  const context = await launchContext();
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.setContent(`<!doctype html><html><head><style>${fontsCss}</style></head><body><span style="font-family:Alexandria;font-weight:500;">منيا القمح 123</span><span style="font-family:Alexandria;font-weight:700;">شارع سعد زغلول</span></body></html>`);
    await page.addScriptTag({ content: tinySdfBundle });

    await page.evaluate(async () => {
      await document.fonts.ready;
      await document.fonts.load('500 24px Alexandria');
      await document.fonts.load('700 24px Alexandria');
    });

    const out = {};
    let totalBytes = 0;

    for (const stack of FONT_STACKS) {
      out[stack.name] = {};
      for (const [start, end] of RANGES) {
        const rangeLabel = `${start}-${end}`;
        const glyphsRaw = await page.evaluate(
          ({ weight, start, end }) => {
            const sdf = new window.__TinySDF({
              fontSize: 24,
              buffer: 3,
              radius: 8,
              cutoff: 0.25,
              fontFamily: 'Alexandria',
              fontWeight: weight,
            });
            const list = [];
            for (let cp = start; cp <= end; cp++) {
              // Skip control chars & unassigned surrogates
              if (cp < 32 || (cp >= 127 && cp < 160)) continue;
              const ch = String.fromCodePoint(cp);
              const res = sdf.draw(ch);
              const adv = Math.round(res.glyphAdvance);
              if (res.glyphWidth === 0 && res.glyphHeight === 0 && cp !== 32 && cp !== 160) continue;
              list.push({
                id: cp,
                width: res.glyphWidth,
                height: res.glyphHeight,
                left: Math.round(res.glyphLeft),
                top: Math.round(res.glyphTop),
                advance: Math.max(0, adv),
                bitmap: res.glyphWidth > 0 && res.glyphHeight > 0 ? Array.from(res.data) : null,
              });
            }
            return list;
          },
          { weight: stack.weight, start, end }
        );

        const prepared = glyphsRaw.map((g) => ({
          ...g,
          bitmap: g.bitmap ? Uint8Array.from(g.bitmap) : null,
        }));
        const pbfBuf = encodeGlyphsPbf(stack.name, rangeLabel, prepared);
        totalBytes += pbfBuf.length;
        out[stack.name][rangeLabel] = pbfBuf.toString('base64');
        console.log(`Generated ${stack.name} [${rangeLabel}]: ${prepared.length} glyphs, ${(pbfBuf.length / 1024).toFixed(1)} KB`);
      }
    }

    fs.mkdirSync(path.dirname(OUT_GLYPHS), { recursive: true });
    fs.writeFileSync(OUT_GLYPHS, JSON.stringify(out), 'utf8');
    console.log(`Saved ${OUT_GLYPHS} (raw PBF total: ${(totalBytes / 1024).toFixed(1)} KB)`);
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
