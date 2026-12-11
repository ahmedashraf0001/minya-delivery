// Builds offline MapLibre SDF PBF glyph ranges into map/glyphs/{fontstack}/{range}.pbf
// from self-hosted Alexandria WOFF2 files in map/fonts/.
// Uses TinySDF via headless Chrome/Edge (Playwright) and encodes standard Mapbox/MapLibre PBF v1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { PbfWriter } from 'pbf';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const FONTS_DIR = path.join(MAP_DIR, 'fonts');
const OUT_GLYPHS_DIR = path.join(MAP_DIR, 'glyphs');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp-dash\\chrome-profile-glyphs';

// MapLibre glyph ranges: Latin/digits, Arabic, General Punctuation, Arabic Presentation Forms A & B
const RANGES = [
  [0, 255],
  [1536, 1791],
  [8192, 8447],
  [64256, 64511],
  [64768, 65023],
  [65024, 65279],
];

const FONT_STACKS = [
  { name: 'Alexandria Regular', weight: '500' },
  { name: 'Alexandria Bold', weight: '700' },
];

// MapLibre expects glyph.top relative to the 24px em-box baseline (yOffset = -17 in shapeLines).
// With TinySDF at fontSize=24 (alphabetic baseline), subtracting 23 places baseline at y=+6 inside
// [-12, +12], centering Arabic ascenders (~18px) and descenders (~6px) symmetrically in the box.
const BASELINE_TOP_ADJUSTMENT = 23;

// Arabic Presentation Forms-B isolated & diacritic codepoints missing from Alexandria's WOFF2 cmap.
// Mapping them to canonical U+06xx codepoints renders true Alexandria glyphs instead of fallback.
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

function encodeGlyphsPbf(stackName, rangeLabel, glyphs) {
  const pbf = new PbfWriter();
  pbf.writeMessage(
    1,
    (stack, sPbf) => {
      sPbf.writeStringField(1, stack.name);
      sPbf.writeStringField(2, stack.range);
      for (const g of stack.glyphs) {
        sPbf.writeMessage(
          3,
          (gl, gPbf) => {
            gPbf.writeVarintField(1, gl.id);
            if (gl.width > 0 && gl.height > 0 && gl.bitmap && gl.bitmap.length > 0) {
              gPbf.writeBytesField(2, gl.bitmap);
            }
            gPbf.writeVarintField(3, gl.width);
            gPbf.writeVarintField(4, gl.height);
            gPbf.writeSVarintField(5, gl.left);
            gPbf.writeSVarintField(6, gl.top);
            gPbf.writeVarintField(7, gl.advance);
          },
          g
        );
      }
    },
    { name: stackName, range: rangeLabel, glyphs }
  );
  return Buffer.from(pbf.finish());
}

async function bundleTinySdf() {
  const res = await esbuild.build({
    stdin: {
      contents: `import TinySDF from '@mapbox/tiny-sdf'; window.__TinySDF = TinySDF;`,
      resolveDir: MAP_DIR,
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  return res.outputFiles[0].text;
}

function buildFontsCss() {
  const arabicB64 = fs.readFileSync(path.join(FONTS_DIR, 'alexandria-arabic.woff2')).toString('base64');
  const latinB64 = fs.readFileSync(path.join(FONTS_DIR, 'alexandria-latin.woff2')).toString('base64');
  return [
    `@font-face{font-family:'Alexandria';font-style:normal;font-weight:100 900;font-display:block;src:url(data:font/woff2;base64,${arabicB64}) format('woff2');unicode-range:U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC;}`,
    `@font-face{font-family:'Alexandria';font-style:normal;font-weight:100 900;font-display:block;src:url(data:font/woff2;base64,${latinB64}) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}`,
  ].join('\n');
}

async function launchContext() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = ['--no-first-run'];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, { channel, headless: true, args });
    } catch {
      // try next channel
    }
  }
  return chromium.launchPersistentContext(TMP_PROFILE, { headless: true, args });
}

async function main() {
  const fontsCss = buildFontsCss();
  const tinySdfBundle = await bundleTinySdf();

  const context = await launchContext();
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.setContent(
      `<!doctype html><html><head><style>${fontsCss}</style></head><body><span style="font-family:Alexandria;font-weight:500;">منيا القمح 123</span><span style="font-family:Alexandria;font-weight:700;">شارع سعد زغلول</span></body></html>`
    );
    await page.addScriptTag({ content: tinySdfBundle });

    await page.evaluate(async () => {
      await document.fonts.ready;
      await document.fonts.load('500 24px Alexandria', 'منيا القمح 123');
      await document.fonts.load('700 24px Alexandria', 'شارع سعد زغلول 123');
    });

    let totalBytes = 0;

    for (const stack of FONT_STACKS) {
      const stackDir = path.join(OUT_GLYPHS_DIR, stack.name);
      fs.mkdirSync(stackDir, { recursive: true });

      for (const [start, end] of RANGES) {
        const rangeLabel = `${start}-${end}`;
        const glyphsRaw = await page.evaluate(
          ({ weight, start, end, isoMap, topAdj }) => {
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
                top: Math.round(res.glyphTop - topAdj),
                advance: Math.max(0, adv),
                bitmap: res.glyphWidth > 0 && res.glyphHeight > 0 ? Array.from(res.data) : null,
              });
            }
            return list;
          },
          { weight: stack.weight, start, end, isoMap: PFB_ISOLATED_TO_BASE, topAdj: BASELINE_TOP_ADJUSTMENT }
        );

        const prepared = glyphsRaw.map((g) => ({
          ...g,
          bitmap: g.bitmap ? Uint8Array.from(g.bitmap) : null,
        }));
        const pbfBuf = encodeGlyphsPbf(stack.name, rangeLabel, prepared);
        totalBytes += pbfBuf.length;
        const outPath = path.join(stackDir, `${rangeLabel}.pbf`);
        fs.writeFileSync(outPath, pbfBuf);
        console.log(`Built ${stack.name}/${rangeLabel}.pbf (${prepared.length} glyphs, ${(pbfBuf.length / 1024).toFixed(1)} KB)`);
      }
    }

    console.log(`Built all SDF glyph PBFs (${(totalBytes / 1024).toFixed(1)} KB total)`);
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
