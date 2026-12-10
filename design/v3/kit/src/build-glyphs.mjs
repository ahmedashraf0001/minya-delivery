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
      await document.fonts.load('500 24px Alexandria', 'منيا القمح 123');
      await document.fonts.load('700 24px Alexandria', 'شارع سعد زغلول 123');
    });

    const out = {};
    let totalBytes = 0;

    // Arabic Presentation Forms-B isolated & diacritic codepoints missing from Alexandria's WOFF2 cmap.
    // Mapping them to their canonical U+06xx base codepoints renders true Alexandria glyphs instead of Arial fallback.
    const PFB_ISOLATED_TO_BASE = {
      0xfe70: 0x064b, 0xfe71: 0x064b, 0xfe72: 0x064c, 0xfe74: 0x064d,
      0xfe76: 0x064e, 0xfe77: 0x064e, 0xfe78: 0x064f, 0xfe79: 0x064f,
      0xfe7a: 0x0650, 0xfe7b: 0x0650, 0xfe7c: 0x0651, 0xfe7d: 0x0651,
      0xfe7e: 0x0652, 0xfe7f: 0x0652,
      0xfe80: 0x0621, 0xfe81: 0x0622, 0xfe83: 0x0623, 0xfe85: 0x0624,
      0xfe87: 0x0625, 0xfe89: 0x0626, 0xfe8d: 0x0627, 0xfe8f: 0x0628,
      0xfe93: 0x0629, 0xfe95: 0x062a, 0xfe99: 0x062b, 0xfe9d: 0x062c,
      0xfea1: 0x062d, 0xfea5: 0x062e, 0xfea9: 0x062f, 0xfeab: 0x0630,
      0xfead: 0x0631, 0xfeaf: 0x0632, 0xfeb1: 0x0633, 0xfeb5: 0x0634,
      0xfeb9: 0x0635, 0xfebd: 0x0636, 0xfec1: 0x0637, 0xfec5: 0x0638,
      0xfec9: 0x0639, 0xfecd: 0x063a, 0xfed1: 0x0641, 0xfed5: 0x0642,
      0xfed9: 0x0643, 0xfedd: 0x0644, 0xfee1: 0x0645, 0xfee5: 0x0646,
      0xfee9: 0x0647, 0xfeed: 0x0648, 0xfeef: 0x0649, 0xfef1: 0x064a,
    };

    for (const stack of FONT_STACKS) {
      out[stack.name] = {};
      for (const [start, end] of RANGES) {
        const rangeLabel = `${start}-${end}`;
        const glyphsRaw = await page.evaluate(
          ({ weight, start, end, isoMap }) => {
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
              const drawCp = isoMap[cp] || cp;
              const ch = String.fromCodePoint(drawCp);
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
          { weight: stack.weight, start, end, isoMap: PFB_ISOLATED_TO_BASE }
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
