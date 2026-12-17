// Builds map/sprites/ deterministically:
//   1. MapLibre style sprites at 1x, 2x, 3x: sprite{,@2x,@3x}.{png,json}
//      Contains pin-shop (white diamond with ink stroke), pin-customer (ink dot with white ring),
//      and tag-pill (ink).
//   2. Toy-like delivery rider sprite sheets (geometry & lighting from design/live-map/rider.js):
//      - Covers all 72 headings (0..355 in 5 deg steps), 5 leans (-16, -8, 0, 8, 16 deg),
//        and 3 states (free, busy, lost), with crisp white outline included and separate ground shadow.
//      - One sheet per state and lean (15 sheets) holding the 37 headings 0..180 deg. Headings
//        185..355 deg are the mirror image (flipped around the ground anchor) of heading 360-H at
//        lean -L, which halves the sheets so that all of them stay under 1.5 MB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

sharp.concurrency(1);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const OUT_SPRITES_DIR = path.join(MAP_DIR, 'sprites');

const HEADINGS = 72;
const HEADING_STEP_DEG = 5;
const CAMERA_ELEVATION_DEG = 50;
const CANONICAL_HEADINGS = 37; // 0..180 deg inclusive
const LEANS = [-16, -8, 0, 8, 16];
const STATES = ['free', 'busy', 'lost'];
const RENDER_SIZE = 384; // supersampled source canvas
const OUTLINE_RADIUS_PX = (2.2 / 124) * RENDER_SIZE; // matches design/live-map/index.html
const TARGET_SCALE = 0.66; // 253 sheet px per nominal size S (2.04 px per CSS px at S = 124)
const SHEET_COLS = 8;
const MAX_TOTAL_BYTES = 1_500_000;

const SPRITE_SPECS = [
  { id: 'pin-shop', w: 28, h: 28 },
  { id: 'pin-customer', w: 28, h: 28 },
  {
    id: 'tag-pill',
    w: 44,
    h: 28,
    stretchX: [[10, 34]],
    stretchY: [[8, 20]],
    content: [8, 5, 36, 23],
  },
];

function packSprites(specs, ratio) {
  const pad = 2 * ratio;
  let x = pad;
  let maxH = 0;
  const placements = [];
  for (const sp of specs) {
    const pw = sp.w * ratio;
    const ph = sp.h * ratio;
    placements.push({ sp, x, y: pad, pw, ph });
    x += pw + pad;
    if (ph > maxH) maxH = ph;
  }
  return { width: x, height: maxH + pad * 2, placements };
}

function spriteSvgInner(id, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  if (id === 'pin-shop') {
    return `<g transform="translate(${cx} ${cy}) rotate(45)">
      <rect x="-7" y="-7" width="14" height="14" rx="2.5" fill="#FFFFFF" stroke="#14171C" stroke-width="3.6" />
    </g>`;
  }
  if (id === 'pin-customer') {
    return `<circle cx="${cx}" cy="${cy}" r="8" fill="#14171C" stroke="#FFFFFF" stroke-width="3.6" />`;
  }
  if (id === 'tag-pill') {
    return `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="8" fill="#14171C" />`;
  }
  throw new Error(`Unknown sprite id: ${id}`);
}

async function buildStyleSprites() {
  for (const ratio of [1, 2, 3]) {
    const layout = packSprites(SPRITE_SPECS, ratio);
    const groups = layout.placements
      .map(
        (p) =>
          `<g transform="translate(${p.x} ${p.y}) scale(${ratio})">${spriteSvgInner(p.sp.id, p.sp.w, p.sp.h)}</g>`
      )
      .join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">${groups}</svg>`;
    const png = await sharp(Buffer.from(svg, 'utf8')).png({ compressionLevel: 9, palette: false }).toBuffer();

    const manifest = {};
    for (const p of layout.placements) {
      const entry = {
        width: p.pw,
        height: p.ph,
        x: p.x,
        y: p.y,
        pixelRatio: ratio,
      };
      if (p.sp.stretchX) entry.stretchX = p.sp.stretchX.map(([a, b]) => [a * ratio, b * ratio]);
      if (p.sp.stretchY) entry.stretchY = p.sp.stretchY.map(([a, b]) => [a * ratio, b * ratio]);
      if (p.sp.content) entry.content = p.sp.content.map((v) => v * ratio);
      manifest[p.sp.id] = entry;
    }

    const suffix = ratio === 1 ? '' : `@${ratio}x`;
    fs.writeFileSync(path.join(OUT_SPRITES_DIR, `sprite${suffix}.png`), png);
    fs.writeFileSync(
      path.join(OUT_SPRITES_DIR, `sprite${suffix}.json`),
      JSON.stringify(manifest, null, 2) + '\n',
      'utf8'
    );
    console.log(`Built sprite${suffix}.png (${(png.length / 1024).toFixed(1)} KB) & sprite${suffix}.json`);
  }
}

async function buildShadowSprite() {
  // Matches design/live-map/index.html ground shadow:
  // rgba(38, 44, 51, 0.28), ellipse rx = 0.1 * S, ry = 0.29 * S, blur 2px at 1x
  const w = 128;
  const h = 288;
  const rx = RENDER_SIZE * 0.1;
  const ry = RENDER_SIZE * 0.29;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <ellipse cx="${w / 2}" cy="${h / 2}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="rgba(38,44,51,0.28)" />
  </svg>`;
  const buf = await sharp(Buffer.from(svg, 'utf8'))
    .blur(5.5)
    .webp({ quality: 84, alphaQuality: 90, effort: 6 })
    .toBuffer();

  const file = 'rider-shadow.webp';
  fs.writeFileSync(path.join(OUT_SPRITES_DIR, file), buf);
  console.log(`Built ${file} (${(buf.length / 1024).toFixed(1)} KB)`);
  return {
    file,
    width: w,
    height: h,
    sourceSize: RENDER_SIZE,
    offset: [0.03, 0.02],
    bytes: buf.length,
  };
}

function buildCanonicalPoseList() {
  // Headings 0..36 (0..180 deg). Headings 37..71 (185..355 deg) are served by mirroring
  // heading 72 - h at lean -L, so they are not stored.
  const poses = [];
  for (let hIdx = 0; hIdx < CANONICAL_HEADINGS; hIdx++) {
    poses.push({ hIdx, headingDeg: hIdx * HEADING_STEP_DEG });
  }
  return poses;
}

async function bundleRiderRenderer() {
  const code = `
    import * as T from 'three';
    import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

    const PALETTES = {
      free: {
        ink: '#262C33',
        teal: '#0F6B69',
        jacket: '#17908A',
        yellow: '#FFC629',
        lid: '#FFD15A',
        white: '#FFFFFF',
        cream: '#FFF3C9',
        grey: '#C9CEC9',
        red: '#D8402F',
        skin: '#3A4149',
        stripe: '#FFC629',
        isLost: false,
      },
      busy: {
        ink: '#262C33',
        teal: '#0A4E4D',
        jacket: '#0F6B69',
        yellow: '#FFC629',
        lid: '#FFD15A',
        white: '#FFFFFF',
        cream: '#FFF3C9',
        grey: '#C9CEC9',
        red: '#D8402F',
        skin: '#3A4149',
        stripe: '#FFC629',
        isLost: false,
      },
      lost: {
        ink: '#555B5E',
        teal: '#858C89',
        jacket: '#989F9C',
        yellow: '#BEC3C0',
        lid: '#CFD4D1',
        white: '#E5E8E6',
        cream: '#DDE0DE',
        grey: '#B6BBBA',
        red: '#8C9290',
        skin: '#6B7174',
        stripe: '#A8AEAB',
        isLost: true,
      },
    };

    function createRiderScene(size) {
      const r = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      r.setSize(size, size, false);
      r.setClearColor(0x000000, 0);
      const scene = new T.Scene();
      const lean = new T.Group();
      const turn = new T.Group();
      scene.add(turn);
      turn.add(lean);

      scene.add(new T.HemisphereLight(0xffffff, 0xd6c9ae, 2.05));
      const sun = new T.DirectionalLight(0xfff6e6, 1.35);
      sun.position.set(-2.2, 4, 1.6);
      scene.add(sun);

      const mats = {
        ink: new T.MeshLambertMaterial(),
        teal: new T.MeshLambertMaterial(),
        jacket: new T.MeshLambertMaterial(),
        yellow: new T.MeshLambertMaterial(),
        lid: new T.MeshLambertMaterial(),
        white: new T.MeshLambertMaterial(),
        cream: new T.MeshLambertMaterial(),
        grey: new T.MeshLambertMaterial(),
        red: new T.MeshLambertMaterial(),
        skin: new T.MeshLambertMaterial(),
        stripe: new T.MeshLambertMaterial(),
      };

      function applyState(stateName) {
        const p = PALETTES[stateName];
        const setM = (mat, hex, e = 0) => {
          mat.color.set(hex);
          mat.emissive.set(hex);
          mat.emissiveIntensity = e;
        };
        setM(mats.ink, p.ink, 0);
        setM(mats.teal, p.teal, 0);
        setM(mats.jacket, p.jacket, 0);
        setM(mats.yellow, p.yellow, p.isLost ? 0.04 : 0.12);
        setM(mats.lid, p.lid, p.isLost ? 0.04 : 0.12);
        setM(mats.white, p.white, 0.1);
        setM(mats.cream, p.cream, p.isLost ? 0.1 : 0.5);
        setM(mats.grey, p.grey, 0);
        setM(mats.red, p.red, p.isLost ? 0.05 : 0.4);
        setM(mats.skin, p.skin, 0);
        setM(mats.stripe, p.stripe, p.isLost ? 0.05 : 0.15);
      }
      applyState('free');

      const add = (g, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = lean) => {
        const o = new T.Mesh(g, mat);
        o.position.set(x, y, z);
        o.rotation.set(rx, ry, rz);
        parent.add(o);
        return o;
      };
      const limb = (a, b, rad, mat) => {
        const A = new T.Vector3(...a);
        const B = new T.Vector3(...b);
        const d = B.clone().sub(A);
        const o = new T.Mesh(new T.CapsuleGeometry(rad, d.length(), 6, 14), mat);
        o.position.copy(A).add(B).multiplyScalar(0.5);
        o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize());
        lean.add(o);
        return o;
      };

      for (const z of [-0.66, 0.62]) {
        add(new T.TorusGeometry(0.235, 0.105, 14, 32), mats.ink, 0, 0.34, z, 0, Math.PI / 2);
        add(new T.CylinderGeometry(0.17, 0.17, 0.1, 24), mats.grey, 0, 0.34, z, 0, 0, Math.PI / 2);
      }
      add(new RoundedBoxGeometry(0.2, 0.12, 0.5, 4, 0.06), mats.teal, 0, 0.66, -0.68, 0.12);
      add(new RoundedBoxGeometry(0.24, 0.12, 0.52, 4, 0.06), mats.teal, 0, 0.68, 0.64, -0.1);
      add(new RoundedBoxGeometry(0.3, 0.34, 0.74, 5, 0.12), mats.ink, 0, 0.5, 0);
      add(new RoundedBoxGeometry(0.36, 0.27, 0.52, 5, 0.13), mats.jacket, 0, 0.8, -0.24, 0.12);
      add(new RoundedBoxGeometry(0.32, 0.14, 0.7, 4, 0.07), mats.ink, 0, 0.84, 0.3);
      limb([-0.11, 0.36, -0.66], [-0.11, 0.98, -0.5], 0.04, mats.grey);
      limb([0.11, 0.36, -0.66], [0.11, 0.98, -0.5], 0.04, mats.grey);
      limb([-0.36, 1.06, -0.42], [0.36, 1.06, -0.42], 0.04, mats.ink);
      add(new T.SphereGeometry(0.135, 20, 16), mats.cream, 0, 0.92, -0.66);
      limb([0.2, 0.34, 0.05], [0.2, 0.42, 0.72], 0.06, mats.grey);
      add(new RoundedBoxGeometry(0.2, 0.08, 0.06, 3, 0.03), mats.red, 0, 0.72, 0.93);
      add(new RoundedBoxGeometry(0.66, 0.5, 0.56, 5, 0.07), mats.yellow, 0, 1.14, 0.68);
      add(new RoundedBoxGeometry(0.7, 0.12, 0.6, 4, 0.05), mats.lid, 0, 1.42, 0.68);
      add(new RoundedBoxGeometry(0.14, 0.14, 0.04, 3, 0.02), mats.ink, 0, 1.3, 0.98);

      const body = new T.Mesh(new T.CapsuleGeometry(0.22, 0.34, 8, 20), mats.jacket);
      body.position.set(0, 1.2, 0.1);
      body.rotation.x = -0.22;
      body.scale.set(1.12, 1, 0.86);
      lean.add(body);

      for (const s of [-1, 1]) {
        limb([0.25 * s, 1.42, 0.0], [0.37 * s, 1.17, -0.16], 0.085, mats.jacket);
        limb([0.37 * s, 1.17, -0.16], [0.31 * s, 1.09, -0.4], 0.075, mats.jacket);
        add(new T.SphereGeometry(0.09, 14, 12), mats.ink, 0.31 * s, 1.09, -0.42);
        limb([0.15 * s, 0.94, 0.16], [0.25 * s, 0.78, -0.18], 0.1, mats.skin);
        limb([0.25 * s, 0.78, -0.18], [0.22 * s, 0.42, -0.02], 0.085, mats.skin);
        add(new RoundedBoxGeometry(0.14, 0.1, 0.28, 3, 0.05), mats.ink, 0.23 * s, 0.36, -0.08);
      }

      const head = add(new T.SphereGeometry(0.245, 28, 22), mats.white, 0, 1.75, -0.07);
      head.scale.set(1, 1, 1.08);
      const visor = add(
        new T.SphereGeometry(0.2, 24, 16, 0, Math.PI * 2, 0, 1.05),
        mats.ink,
        0,
        1.745,
        -0.135,
        -Math.PI / 2 + 0.12
      );
      visor.scale.set(1.05, 1, 0.72);
      add(new RoundedBoxGeometry(0.07, 0.03, 0.42, 3, 0.015), mats.stripe, 0, 1.985, -0.04);

      const el = (${CAMERA_ELEVATION_DEG} * Math.PI) / 180;
      const cam = new T.OrthographicCamera(-1.32, 1.32, 1.32, -1.32, 0.1, 20);
      const at = new T.Vector3(0, 0.82, 0);
      cam.position.set(0, at.y + 8 * Math.sin(el), 8 * Math.cos(el));
      cam.lookAt(at);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();

      const g0 = new T.Vector3(0, 0, 0).project(cam);
      const anchor = [0.5, 0.5 - g0.y / 2];

      return {
        canvas: r.domElement,
        anchor,
        applyState,
        render(headingDeg, leanDeg) {
          turn.rotation.y = (-headingDeg * Math.PI) / 180;
          lean.rotation.z = (-leanDeg * Math.PI) / 180;
          lean.position.y = 0;
          r.render(scene, cam);
        },
        dispose() {
          r.dispose();
        },
      };
    }

    window.__BUILD_RIDER__ = { createRiderScene };
  `;

  const res = await esbuild.build({
    stdin: { contents: code, resolveDir: MAP_DIR, loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  return res.outputFiles[0].text;
}

async function launchBrowser() {
  const args = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true, args });
    } catch {
      // try next channel
    }
  }
  return chromium.launch({ headless: true, args });
}

async function encodeSheetWebP(rawRgbaBuf, width, height, opts) {
  // Set RGB of fully transparent pixels to white so VP8 DCT has zero discontinuity across the white outline
  const clean = Buffer.from(rawRgbaBuf);
  for (let i = 0; i < clean.length; i += 4) {
    if (clean[i + 3] < 10) {
      clean[i] = 255;
      clean[i + 1] = 255;
      clean[i + 2] = 255;
      clean[i + 3] = 0;
    }
  }
  return sharp(clean, { raw: { width, height, channels: 4 } })
    .webp({
      quality: opts.quality,
      alphaQuality: opts.alphaQuality,
      smartSubsample: true,
      exact: true,
      effort: 6,
    })
    .toBuffer();
}

async function buildRiderSheets() {

  const shadowMeta = await buildShadowSprite();
  const bundleJs = await bundleRiderRenderer();
  const poses = buildCanonicalPoseList();
  const sheetRows = Math.ceil(poses.length / SHEET_COLS);

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => {
      throw e;
    });
    await page.setContent('<!doctype html><html><body style="margin:0;background:transparent;"></body></html>');
    await page.addScriptTag({ content: bundleJs });

    // Initialize ONE persistent WebGLRenderer inside the page and measure union crop bounds
    const boundsInfo = await page.evaluate(
      ({ size, outlineR, leans }) => {
        const rider = window.__BUILD_RIDER__.createRiderScene(size);
        window.__RIDER__ = rider;

        const mask = document.createElement('canvas');
        mask.width = size;
        mask.height = size;
        const mctx = mask.getContext('2d');

        const comp = document.createElement('canvas');
        comp.width = size;
        comp.height = size;
        const cctx = comp.getContext('2d', { willReadFrequently: true });

        let minX = size;
        let minY = size;
        let maxX = -1;
        let maxY = -1;

        for (const leanDeg of leans) {
          for (let h = 0; h <= 180; h += 15) {
            rider.render(h, leanDeg);

            mctx.globalCompositeOperation = 'source-over';
            mctx.clearRect(0, 0, size, size);
            mctx.drawImage(rider.canvas, 0, 0);
            mctx.globalCompositeOperation = 'source-in';
            mctx.fillStyle = '#FFFFFF';
            mctx.fillRect(0, 0, size, size);

            cctx.clearRect(0, 0, size, size);
            for (let k = 0; k < 16; k++) {
              const a = (k * Math.PI) / 8;
              cctx.drawImage(mask, Math.cos(a) * outlineR, Math.sin(a) * outlineR);
            }
            cctx.drawImage(rider.canvas, 0, 0);

            const data = cctx.getImageData(0, 0, size, size).data;
            for (let y = 0; y < size; y++) {
              const rowOff = y * size * 4;
              for (let x = 0; x < size; x++) {
                if (data[rowOff + x * 4 + 3] > 8) {
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }
          }
        }

        return { minX, minY, maxX, maxY, anchor: rider.anchor };
      },
      { size: RENDER_SIZE, outlineR: OUTLINE_RADIUS_PX, leans: LEANS }
    );

    // Make crop horizontally symmetric around x = RENDER_SIZE / 2 so flipX keeps exact ground anchorX = 0.5!
    const halfSpanX = Math.max(
      RENDER_SIZE * 0.5 - boundsInfo.minX,
      boundsInfo.maxX - RENDER_SIZE * 0.5
    );
    const pad = 4;
    const cropHalfW = Math.min(RENDER_SIZE * 0.5, Math.ceil(halfSpanX + pad));
    const cropX = Math.round(RENDER_SIZE * 0.5 - cropHalfW);
    const cropW = cropHalfW * 2;
    const cropY = Math.max(0, boundsInfo.minY - pad);
    const cropH = Math.min(RENDER_SIZE - cropY, boundsInfo.maxY - cropY + 1 + pad * 2);

    // Output frame size scaled cleanly (every sheet <= 4096x4096)
    const frameWidth = Math.round((cropW * TARGET_SCALE) / 2) * 2;
    const frameHeight = Math.round((cropH * TARGET_SCALE) / 2) * 2;
    const effectiveSourceSize = Number((RENDER_SIZE * TARGET_SCALE).toFixed(3));
    const groundPxY = RENDER_SIZE * boundsInfo.anchor[1];
    const anchorX = 0.5;
    const anchorY = Number(((groundPxY - cropY) / cropH).toFixed(5));

    const sheetW = SHEET_COLS * frameWidth;
    const sheetH = sheetRows * frameHeight;
    console.log(
      `Rider crop (${cropX},${cropY}) ${cropW}x${cropH} -> frame ${frameWidth}x${frameHeight}, sheet ${sheetW}x${sheetH} (${poses.length} canonical poses), ground anchor=[${anchorX}, ${anchorY}]`
    );

    const rawSheets = [];
    for (const state of STATES) {
      for (const leanDeg of LEANS) {
      const b64 = await page.evaluate(
        ({ size, stateName, leanDeg: lean, poseList, cols, rows, cx, cy, cw, ch, fw, fh, outlineR }) => {
          const rider = window.__RIDER__;
          rider.applyState(stateName);

          const mask = document.createElement('canvas');
          mask.width = size;
          mask.height = size;
          const mctx = mask.getContext('2d');

          const comp = document.createElement('canvas');
          comp.width = size;
          comp.height = size;
          const cctx = comp.getContext('2d');

          const sheet = document.createElement('canvas');
          sheet.width = cols * fw;
          sheet.height = rows * fh;
          const sctx = sheet.getContext('2d');
          sctx.imageSmoothingEnabled = true;
          sctx.imageSmoothingQuality = 'high';

          for (let i = 0; i < poseList.length; i++) {
            const pose = poseList[i];
            rider.render(pose.headingDeg, lean);

            mctx.globalCompositeOperation = 'source-over';
            mctx.clearRect(0, 0, size, size);
            mctx.drawImage(rider.canvas, 0, 0);
            mctx.globalCompositeOperation = 'source-in';
            mctx.fillStyle = '#FFFFFF';
            mctx.fillRect(0, 0, size, size);

            cctx.clearRect(0, 0, size, size);
            for (let k = 0; k < 8; k++) {
              const a = (k * Math.PI) / 4;
              cctx.drawImage(mask, Math.cos(a) * (outlineR * 0.5), Math.sin(a) * (outlineR * 0.5));
            }
            for (let k = 0; k < 16; k++) {
              const a = (k * Math.PI) / 8;
              cctx.drawImage(mask, Math.cos(a) * outlineR, Math.sin(a) * outlineR);
            }
            cctx.drawImage(rider.canvas, 0, 0);

            const col = i % cols;
            const row = Math.floor(i / cols);
            sctx.drawImage(comp, cx, cy, cw, ch, col * fw, row * fh, fw, fh);
          }

          return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length);
        },
        {
          size: RENDER_SIZE,
          stateName: state,
          leanDeg,
          poseList: poses,
          cols: SHEET_COLS,
          rows: sheetRows,
          cx: cropX,
          cy: cropY,
          cw: cropW,
          ch: cropH,
          fw: frameWidth,
          fh: frameHeight,
          outlineR: OUTLINE_RADIUS_PX,
        }
      );

      const pngBuf = Buffer.from(b64, 'base64');
      const { data, info } = await sharp(pngBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      rawSheets.push({
        state,
        leanDeg,
        file: `rider-${state}-l${leanDeg}.webp`,
        raw: data,
        width: info.width,
        height: info.height,
      });
      }
    }

    await page.evaluate(() => window.__RIDER__?.dispose());

    // Pick crispest WebP settings that keep all 15 sheets + shadow strictly under 1.5 MB
    const attempts = [
      { quality: 62, alphaQuality: 62 },
      { quality: 58, alphaQuality: 58 },
      { quality: 54, alphaQuality: 52 },
      { quality: 46, alphaQuality: 44 },
    ];

    let encoded = null;
    let totalBytes = shadowMeta.bytes;
    let chosenOpts = null;

    for (const opts of attempts) {
      const candidate = [];
      let sum = shadowMeta.bytes;
      for (const s of rawSheets) {
        const buf = await encodeSheetWebP(s.raw, s.width, s.height, opts);
        sum += buf.length;
        candidate.push({ state: s.state, leanDeg: s.leanDeg, file: s.file, buf });
      }
      encoded = candidate;
      totalBytes = sum;
      chosenOpts = opts;
      console.log(
        `Attempt q=${opts.quality} aq=${opts.alphaQuality}: total=${(totalBytes / 1024).toFixed(1)} KB`
      );
      if (totalBytes < MAX_TOTAL_BYTES) break;
    }

    if (!encoded || totalBytes >= MAX_TOTAL_BYTES) {
      throw new Error(
        `Rider sprite sheets exceeded 1.5 MB budget: ${(totalBytes / 1024).toFixed(1)} KB`
      );
    }

    const sheetsManifest = {};
    for (const item of encoded) {
      fs.writeFileSync(path.join(OUT_SPRITES_DIR, item.file), item.buf);
      sheetsManifest[item.state] ??= {};
      sheetsManifest[item.state][String(item.leanDeg)] = `./${item.file}`;
    }

    const couriersManifest = {
      version: 2,
      sourceSize: effectiveSourceSize,
      frameWidth,
      frameHeight,
      cols: SHEET_COLS,
      rows: sheetRows,
      headings: HEADINGS,
      canonicalHeadings: CANONICAL_HEADINGS,
      headingStepDeg: HEADING_STEP_DEG,
    cameraElevationDeg: CAMERA_ELEVATION_DEG,
      leans: LEANS,
      mirrorSecondHalf: true,
      anchor: [anchorX, anchorY],
      shadow: {
        file: `./${shadowMeta.file}`,
        width: shadowMeta.width,
        height: shadowMeta.height,
        sourceSize: shadowMeta.sourceSize,
        offset: shadowMeta.offset,
      },
      sheets: sheetsManifest,
    };

    fs.writeFileSync(
      path.join(OUT_SPRITES_DIR, 'couriers.json'),
      JSON.stringify(couriersManifest, null, 2) + '\n',
      'utf8'
    );
    console.log(
      `Built couriers.json (q=${chosenOpts.quality}/aq=${chosenOpts.alphaQuality}, ${encoded.length} sheets + shadow = ${totalBytes} bytes < ${MAX_TOTAL_BYTES})`
    );
  } finally {
    await browser.close();
  }
}

async function main() {
  fs.mkdirSync(OUT_SPRITES_DIR, { recursive: true });
  await buildStyleSprites();
  await buildRiderSheets();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
