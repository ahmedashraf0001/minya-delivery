// Renders the procedural 3D motorcycle + rider via headless Chrome + Three.js:
//   --round N  : Renders shots/rider-round-N.png contact sheet (12 large angles + detail views + 44px/72px map previews)
//   --export   : Exports 3x 1200px transparent PNGs + WebP sprite atlases (72 headings x 2 pitches x 3 leans x 2 modes) + shadow layer + JSON index
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import sharp from 'sharp';
import { chromium } from 'playwright-core';
import { PALETTE_ORDER, resolveTheme } from './palettes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const EXPORT_DIR = path.join(KIT_DIR, 'export');
const SHOTS_DIR = path.join(KIT_DIR, 'shots');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp\\chrome-profile-rider';

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { round: null, doExport: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--round' && args[i + 1]) out.round = Number(args[++i]);
    if (args[i] === '--export') out.doExport = true;
  }
  if (!out.round && !out.doExport) out.round = 1;
  return out;
}

async function bundleRendererScript() {
  const entryCode = `
    import * as THREE from 'three';
    import { createRiderRig, createStudioScene, positionMapCamera } from './src/rider-model.js';
    import { resolveTheme } from './src/palettes.js';

    window.__RIDER_KIT__ = { THREE, createRiderRig, createStudioScene, positionMapCamera, resolveTheme };
  `;
  const res = await esbuild.build({
    stdin: { contents: entryCode, resolveDir: KIT_DIR, loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
  });
  return res.outputFiles[0].text;
}

async function launchContext() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, {
        channel,
        headless: true,
        args,
        viewport: { width: 1280, height: 1280 },
        deviceScaleFactor: 1,
      });
    } catch (_) {}
  }
  return chromium.launchPersistentContext(TMP_PROFILE, {
    headless: true,
    args,
    viewport: { width: 1280, height: 1280 },
    deviceScaleFactor: 1,
  });
}

async function createRenderPage(context, bundleJs) {
  const page = context.pages()[0] || (await context.newPage());
  page.on('pageerror', (e) => console.error('PAGEERROR:', e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('CONSOLE ERROR:', m.text());
  });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent;"></body></html>`);
  await page.addScriptTag({ content: bundleJs });

  // Initialize persistent WebGL renderer & helper functions inside the page
  const glInfo = await page.evaluate(() => {
    const { THREE, createRiderRig, createStudioScene, positionMapCamera } = window.__RIDER_KIT__;
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    renderer.setClearColor(0x000000, 0);

    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const studio = createStudioScene('day', renderer);
    const rig = createRiderRig('nile', 'day');
    studio.scene.add(rig.root);

    // Collect all rider meshes (excluding ContactAOPlane) for shadow-only pass toggling
    const riderMeshes = [];
    rig.root.traverse((obj) => {
      if (obj.isMesh && obj.name !== 'ContactAOPlane') riderMeshes.push(obj);
    });

    function setShadowOnly(shadowOnly) {
      // Camera layer 1 sees ContactAOPlane + ShadowPlane while rider meshes stay visible on layer 0 to cast real shadows!
      studio.shadowPlane.visible = shadowOnly;
      rig.aoPlane.visible = shadowOnly;
      renderer.shadowMap.enabled = true;
      for (const m of riderMeshes) {
        m.visible = true;
      }
      camera.layers.set(shadowOnly ? 1 : 0);
      rig.aoMat.opacity = shadowOnly ? 0.94 : 0.90;
    }

    function setIncludeContactShadow(showShadow, enableSelfShadow = true) {
      studio.shadowPlane.visible = showShadow;
      rig.aoPlane.visible = showShadow;
      renderer.shadowMap.enabled = enableSelfShadow;
      for (const m of riderMeshes) {
        m.visible = true;
      }
      camera.layers.set(0);
    }

    // Measure lit-side delivery box rendered hex colour for each palette (R2 verification)
    window.__measureBoxColors = function () {
      const results = {};
      const size = 512;
      renderer.setSize(size, size, false);
      camera.fov = 30;
      camera.aspect = 1;
      camera.updateProjectionMatrix();
      studio.setLightingMode('day');
      setIncludeContactShadow(true, true);

      const gl = renderer.getContext();
      const px = new Uint8Array(size * size * 4);
      const { resolveTheme } = window.__RIDER_KIT__;

      for (const pal of ['nile', 'orange', 'field']) {
        rig.setPose({
          paletteId: pal,
          mode: 'day',
          leanDeg: 0,
          steerDeg: 0,
          lidOpen: 0,
          suspension: 0,
          headlightOn: false,
          signalLost: false,
        });
        // Rotate so key light (2.6, 4.4, 2.8) directly illuminates the visible box side face toward camera
        rig.root.rotation.y = (-45 * Math.PI) / 180;
        positionMapCamera(camera, { pitchDeg: 66, distance: 3.4, targetY: 0.92 });
        renderer.render(studio.scene, camera);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);

        // Project a 3D point on the lit right-rear side of the box body & top lid into screen coordinates
        const targetHex = resolveTheme(pal, 'day').tokens.brand;
        const samplePatch = (wx, wy, wz) => {
          const v = new THREE.Vector3(wx, wy, wz);
          rig.root.updateWorldMatrix(true, true);
          v.applyMatrix4(rig.root.matrixWorld);
          v.project(camera);
          const sx = Math.round((v.x * 0.5 + 0.5) * size);
          const sy = Math.round((v.y * 0.5 + 0.5) * size); // WebGL bottom-up matches readPixels!
          let r = 0, g = 0, b = 0, n = 0;
          for (let dy = -6; dy <= 6; dy++) {
            for (let dx = -6; dx <= 6; dx++) {
              const x = sx + dx, y = sy + dy;
              if (x < 0 || x >= size || y < 0 || y >= size) continue;
              const off = (y * size + x) * 4;
              if (px[off + 3] > 240) {
                r += px[off];
                g += px[off + 1];
                b += px[off + 2];
                n++;
              }
            }
          }
          if (!n) return null;
          r = Math.round(r / n);
          g = Math.round(g / n);
          b = Math.round(b / n);
          const hex = '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase();
          return { hex, r, g, b, sx, sy, n };
        };

        // Lit top of lid and lit side wall (+X face faces key light when yaw = -45 deg -> +X goes toward +X/+Z)
        const lidSample = samplePatch(0.08, 1.15, -0.64);
        const sideSample = samplePatch(0.226, 0.97, -0.58);
        results[pal] = { targetHex, litSide: sideSample, litTop: lidSample };
      }
      return results;
    };

    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);

    window.__renderFrame = function (opts) {
      const {
        size = 512,
        palette = 'nile',
        mode = 'day',
        yawDeg = 35,
        pitchDeg = 68, // 0 = straight top-down, 72 = near eye-level side view
        distance = 3.05,
        targetY = 0.68,
        leanDeg = 0,
        steerDeg = 0,
        lidOpen = 0,
        suspension = 0,
        headlightOn = mode === 'night',
        signalLost = false,
        showShadow = true,
        shadowOnly = false,
        fov = 32,
      } = opts;

      renderer.setSize(size, size, false);
      camera.fov = fov;
      camera.aspect = 1;
      camera.updateProjectionMatrix();

      studio.setLightingMode(mode);
      rig.setPose({
        paletteId: palette,
        mode,
        leanDeg,
        steerDeg,
        lidOpen,
        suspension,
        headlightOn,
        signalLost,
      });

      rig.root.rotation.y = (-yawDeg * Math.PI) / 180;
      positionMapCamera(camera, { pitchDeg, distance, targetY });

      if (shadowOnly) setShadowOnly(true);
      else setIncludeContactShadow(showShadow);

      renderer.render(studio.scene, camera);
      return renderer.domElement.toDataURL('image/png');
    };

    // Fast batched sheet renderer: 216 frames (72 headings x 3 leans) onto one 2304x3456 canvas
    window.__renderAtlasSheet = function (opts) {
      const {
        palette = 'nile',
        mode = 'day',
        pitchDeg = 50,
        shadowOnly = false,
        frameSize = 192,
        supersample = 2,
      } = opts;

      const cols = 12;
      const leans = [-8, 0, 8]; // realistic city utility-bike lean angles (3 x 72 = 216 frames -> 12 cols x 18 rows)
      const rows = (72 * leans.length) / cols;
      const renderSize = frameSize * supersample;

      renderer.setSize(renderSize, renderSize, false);
      camera.fov = 30;
      camera.aspect = 1;
      camera.updateProjectionMatrix();

      studio.setLightingMode(mode);
      if (shadowOnly) setShadowOnly(true);
      else setIncludeContactShadow(false, false); // separate shadow layer; fast clean studio shading for 192px sprites!

      // Analytical pitch-matched framing (matches map-controller.js getSpriteSpec so tires sit on exact road px & never clip)
      const frac = Math.max(0, Math.min(60, pitchDeg)) / 60;
      const distance = 3.85 + (4.45 - 3.85) * frac;
      const targetY = 0.52;
      const targetZ = -0.02;

      const sheet = document.createElement('canvas');
      sheet.width = cols * frameSize;
      sheet.height = rows * frameSize;
      const ctx = sheet.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      let idx = 0;
      for (let li = 0; li < leans.length; li++) {
        const leanDeg = leans[li];
        const steerDeg = leanDeg * 0.35; // lean right (+16) steers gently right (+5.6)
        for (let hi = 0; hi < 72; hi++) {
          const headingDeg = hi * 5;
          rig.setPose({
            paletteId: palette,
            mode,
            leanDeg,
            steerDeg,
            lidOpen: 0,
            suspension: 0,
            wheelSpin: (hi * 0.25) % (Math.PI * 2),
            headlightOn: mode === 'night',
            signalLost: false,
          });
          rig.root.rotation.y = (-headingDeg * Math.PI) / 180;
          positionMapCamera(camera, { pitchDeg, distance, targetY, targetZ });
          renderer.render(studio.scene, camera);

          const col = idx % cols;
          const row = Math.floor(idx / cols);
          ctx.drawImage(renderer.domElement, col * frameSize, row * frameSize, frameSize, frameSize);
          idx++;
        }
      }

      return sheet.toDataURL('image/png');
    };

    return glRenderer;
  });

  console.log('Headless WebGL renderer:', glInfo);
  return page;
}

function dataUrlToBuffer(dataUrl) {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Buffer.from(b64, 'base64');
}

async function renderContactSheet(page, roundNum) {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const boxColors = await page.evaluate(() => window.__measureBoxColors());
  console.log('BOX_COLORS_MEASURED:', JSON.stringify(boxColors, null, 2));

  const cell = 340;
  const cols = 4;
  const rows = 5; // 12 angles (rows 0-2) + 4 states/scale (row 3) + 4 steering/palette checks (row 4)
  const W = cols * cell;
  const H = rows * cell + 54;

  // Render 12 turntable angles (30 deg steps) at clear 3/4 eye-level elevation with full margin
  const tiles = [];
  for (let i = 0; i < 12; i++) {
    const yaw = i * 30;
    const png = await page.evaluate(
      (o) => window.__renderFrame(o),
      {
        size: cell,
        palette: 'nile',
        mode: 'day',
        yawDeg: yaw,
        pitchDeg: 68,
        distance: 3.78,
        targetY: 0.74,
        showShadow: true,
        fov: 31,
      }
    );
    tiles.push({
      buf: dataUrlToBuffer(png),
      left: (i % cols) * cell,
      top: 54 + Math.floor(i / cols) * cell,
      label: `${yaw}°`,
    });
  }

  // Row 3 (4 special diagnostic tiles):
  // [0] Rear 3/4 with box lid OPEN + steering turned + lean
  const openPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    {
      size: cell,
      palette: 'nile',
      mode: 'day',
      yawDeg: 38,
      pitchDeg: 66,
      distance: 3.85,
      targetY: 0.78,
      lidOpen: 0.90,
      steerDeg: 18,
      leanDeg: -10,
      showShadow: true,
      fov: 31,
    }
  );
  tiles.push({ buf: dataUrlToBuffer(openPng), left: 0, top: 54 + 3 * cell, label: 'Rear 3/4 Lid Open + Lean' });

  // [1] Palette 2 (Orange) Night + Headlight ON + Pitch 50
  const nightPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    {
      size: cell,
      palette: 'orange',
      mode: 'night',
      yawDeg: 140,
      pitchDeg: 50,
      distance: 3.55,
      targetY: 0.72,
      leanDeg: 16,
      headlightOn: true,
      showShadow: true,
      fov: 31,
    }
  );
  tiles.push({ buf: dataUrlToBuffer(nightPng), left: cell, top: 54 + 3 * cell, label: 'P2 Night Pitch50 Lean', dark: true });

  // [2] Palette 3 (Field) Signal Lost (desaturated, headlight off)
  const lostPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    {
      size: cell,
      palette: 'field',
      mode: 'day',
      yawDeg: 135,
      pitchDeg: 50,
      distance: 3.55,
      targetY: 0.72,
      signalLost: true,
      headlightOn: false,
      showShadow: true,
      fov: 31,
    }
  );
  tiles.push({ buf: dataUrlToBuffer(lostPng), left: 2 * cell, top: 54 + 3 * cell, label: 'Signal Lost (desat)' });

  // [3] Map scale readability check: 44px (overview pitch 0) and 72px (follow pitch 50) on actual palette road tones!
  const p0_44_buf = await sharp(
    dataUrlToBuffer(
      await page.evaluate(
        (o) => window.__renderFrame(o),
        { size: 384, palette: 'nile', mode: 'day', yawDeg: 40, pitchDeg: 0, distance: 3.12, targetY: 0.58, showShadow: true, fov: 30 }
      )
    )
  )
    .resize(44, 44, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const p50_72_day = await sharp(
    dataUrlToBuffer(
      await page.evaluate(
        (o) => window.__renderFrame(o),
        { size: 384, palette: 'nile', mode: 'day', yawDeg: 40, pitchDeg: 50, distance: 3.24, targetY: 0.68, leanDeg: 12, showShadow: true, fov: 30 }
      )
    )
  )
    .resize(72, 72, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const p50_72_night = await sharp(
    dataUrlToBuffer(
      await page.evaluate(
        (o) => window.__renderFrame(o),
        { size: 384, palette: 'nile', mode: 'night', yawDeg: 320, pitchDeg: 50, distance: 3.24, targetY: 0.68, leanDeg: -12, headlightOn: true, showShadow: true, fov: 30 }
      )
    )
  )
    .resize(72, 72, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const p0_44_field = await sharp(
    dataUrlToBuffer(
      await page.evaluate(
        (o) => window.__renderFrame(o),
        { size: 384, palette: 'field', mode: 'day', yawDeg: 110, pitchDeg: 0, distance: 3.12, targetY: 0.58, showShadow: true, fov: 30 }
      )
    )
  )
    .resize(44, 44, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  // Row 4: R1 Steering Lock Verification (Full Left -28°, Centre 0°, Full Right +28°) + R2 Palette 3 Field Box Check
  const steerLeftPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    { size: cell, palette: 'nile', mode: 'day', yawDeg: 155, pitchDeg: 58, distance: 3.35, targetY: 0.84, steerDeg: -28, leanDeg: -14, showShadow: true, fov: 30 }
  );
  tiles.push({ buf: dataUrlToBuffer(steerLeftPng), left: 0, top: 54 + 4 * cell, label: 'Steer Full Left (-28° + Lean)' });

  const steerCenterPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    { size: cell, palette: 'nile', mode: 'day', yawDeg: 180, pitchDeg: 58, distance: 3.35, targetY: 0.84, steerDeg: 0, leanDeg: 0, showShadow: true, fov: 30 }
  );
  tiles.push({ buf: dataUrlToBuffer(steerCenterPng), left: cell, top: 54 + 4 * cell, label: 'Steer Centre (0°)' });

  const steerRightPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    { size: cell, palette: 'nile', mode: 'day', yawDeg: 205, pitchDeg: 58, distance: 3.35, targetY: 0.84, steerDeg: 28, leanDeg: 14, showShadow: true, fov: 30 }
  );
  tiles.push({ buf: dataUrlToBuffer(steerRightPng), left: 2 * cell, top: 54 + 4 * cell, label: 'Steer Full Right (+28° + Lean)' });

  const p3DayPng = await page.evaluate(
    (o) => window.__renderFrame(o),
    { size: cell, palette: 'field', mode: 'day', yawDeg: 45, pitchDeg: 66, distance: 3.65, targetY: 0.78, steerDeg: 0, leanDeg: 0, showShadow: true, fov: 31 }
  );
  tiles.push({ buf: dataUrlToBuffer(p3DayPng), left: 3 * cell, top: 54 + 4 * cell, label: 'P3 Field Day (#1FB56B Box)' });

  // Build SVG background grid + headers + mock map swatch for tile [3]
  const thDay = resolveTheme('nile', 'day');
  const thNight = resolveTheme('nile', 'night');
  const svgOverlay = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#EAF0EE"/>
    <rect width="${W}" height="54" fill="${thDay.tokens.deep}"/>
    <text x="20" y="34" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#FFFFFF">3D Rider Inspection — Round ${roundNum} (12 Angles + States + 44px/72px Map Scale)</text>
    ${tiles
      .map((t) => {
        const bg = t.dark ? thNight.map.townFootprint : '#F5F8F7';
        return `<rect x="${t.left + 4}" y="${t.top + 4}" width="${cell - 8}" height="${cell - 8}" rx="10" fill="${bg}" stroke="#CBD5D2" stroke-width="1"/>`;
      })
      .join('')}
    <!-- Tile 4,3: Real map scale preview -->
    <rect x="${3 * cell + 4}" y="${54 + 3 * cell + 4}" width="${cell - 8}" height="${(cell - 8) / 2}" rx="10" fill="${thDay.map.townFootprint}" stroke="#CBD5D2"/>
    <line x1="${3 * cell + 20}" y1="${54 + 3 * cell + 140}" x2="${4 * cell - 20}" y2="${54 + 3 * cell + 28}" stroke="${thDay.map.routeCasing}" stroke-width="13" stroke-linecap="round"/>
    <line x1="${3 * cell + 20}" y1="${54 + 3 * cell + 140}" x2="${4 * cell - 20}" y2="${54 + 3 * cell + 28}" stroke="${thDay.map.routeAhead}" stroke-width="8" stroke-linecap="round"/>
    <rect x="${3 * cell + 4}" y="${54 + 3 * cell + 4 + (cell - 8) / 2}" width="${cell - 8}" height="${(cell - 8) / 2}" rx="10" fill="${thNight.map.townFootprint}" stroke="#23373D"/>
    <line x1="${3 * cell + 20}" y1="${54 + 3 * cell + 200}" x2="${4 * cell - 20}" y2="${54 + 3 * cell + 315}" stroke="${thNight.map.routeCasing}" stroke-width="13" stroke-linecap="round"/>
    <line x1="${3 * cell + 20}" y1="${54 + 3 * cell + 200}" x2="${4 * cell - 20}" y2="${54 + 3 * cell + 315}" stroke="${thNight.map.routeAhead}" stroke-width="8" stroke-linecap="round"/>
  </svg>`;

  const labelSvg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    ${tiles
      .map(
        (t) =>
          `<rect x="${t.left + 12}" y="${t.top + 12}" width="${t.label.length * 8 + 18}" height="24" rx="6" fill="rgba(6,52,59,0.78)"/>
           <text x="${t.left + 21}" y="${t.top + 29}" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="600" fill="#FFFFFF">${t.label}</text>`
      )
      .join('')}
    <rect x="${3 * cell + 12}" y="${54 + 3 * cell + 12}" width="175" height="24" rx="6" fill="rgba(6,52,59,0.78)"/>
    <text x="${3 * cell + 21}" y="${54 + 3 * cell + 29}" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="600" fill="#FFFFFF">44px &amp; 72px on Map</text>
    <text x="${3 * cell + 20}" y="${54 + 3 * cell + 158}" font-family="Segoe UI, Arial" font-size="11" fill="${thDay.tokens.deep}">44px P0 (Nile)   72px P50 (Follow)   44px (Field)</text>
    <text x="${3 * cell + 20}" y="${54 + 3 * cell + 324}" font-family="Segoe UI, Arial" font-size="11" fill="${thNight.tokens.ground}">72px P50 Night Follow</text>
  </svg>`;

  const composites = [
    ...tiles.map((t) => ({ input: t.buf, left: t.left, top: t.top })),
    { input: p0_44_buf, left: 3 * cell + 42, top: 54 + 3 * cell + 88 },
    { input: p50_72_day, left: 3 * cell + 132, top: 54 + 3 * cell + 58 },
    { input: p0_44_field, left: 3 * cell + 252, top: 54 + 3 * cell + 70 },
    { input: p50_72_night, left: 3 * cell + 132, top: 54 + 3 * cell + 218 },
    { input: Buffer.from(labelSvg), left: 0, top: 0 },
  ];

  const outPath = path.join(SHOTS_DIR, `rider-round-${roundNum}.png`);
  await sharp(Buffer.from(svgOverlay)).composite(composites).png({ compressionLevel: 9 }).toFile(outPath);
  console.log(`Wrote contact sheet: ${outPath}`);
}

async function exportProductionAssets(page) {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });

  // 1. Three large 1200x1200 transparent PNG renders
  const largeSpecs = [
    {
      file: 'render-front-3q.png',
      opts: { size: 1200, palette: 'nile', mode: 'day', yawDeg: 142, pitchDeg: 70, distance: 3.55, targetY: 0.74, steerDeg: 10, leanDeg: 4, lidOpen: 0, headlightOn: true, showShadow: true, fov: 30 },
    },
    {
      file: 'render-side.png',
      opts: { size: 1200, palette: 'nile', mode: 'day', yawDeg: 90, pitchDeg: 76, distance: 3.65, targetY: 0.74, steerDeg: 0, leanDeg: 0, lidOpen: 0, headlightOn: true, showShadow: true, fov: 29 },
    },
    {
      file: 'render-rear-3q-open.png',
      opts: { size: 1200, palette: 'nile', mode: 'day', yawDeg: 36, pitchDeg: 68, distance: 3.72, targetY: 0.78, steerDeg: -10, leanDeg: 0, lidOpen: 0.90, headlightOn: false, showShadow: true, fov: 30 },
    },
  ];

  for (const spec of largeSpecs) {
    const pngData = await page.evaluate((o) => window.__renderFrame(o), spec.opts);
    const outPath = path.join(EXPORT_DIR, spec.file);
    await sharp(dataUrlToBuffer(pngData)).png({ compressionLevel: 9 }).toFile(outPath);
    const sz = fs.statSync(outPath).size;
    console.log(`Exported ${spec.file} (${(sz / 1024).toFixed(1)} KB)`);
  }

  // 2. Transparent WebP atlases (72 headings x 2 pitches x 3 leans x 2 modes, 192px/frame) + separate shadow layer
  const pitches = [0, 50];
  const modes = ['day', 'night'];
  const leans = ['left', 'none', 'right'];
  const cols = 12;
  const frameSize = 192;

  const index = {
    version: 2,
    format: 'webp',
    frameSize,
    anchor: [0.5, 0.491],
    anchorsByPitch: { p0: [0.5, 0.491], p50: [0.5, 0.659] },
    cols,
    rows: 18,
    headingStepDeg: 5,
    headings: 72,
    pitches,
    leans,
    modes,
    palettes: PALETTE_ORDER,
    frameOrder: 'row-major: leanIndex * 72 + headingIndex (headingDeg = headingIndex * 5, 0=North, CW)',
    sheets: {},
    shadows: {},
    bytesByPalette: {},
  };

  // Shadow layer first (shared across palettes)
  let shadowTotalBytes = 0;
  for (const pitch of pitches) {
    const sheetName = `rider-shadow-p${pitch}.webp`;
    const pngUrl = await page.evaluate(
      (o) => window.__renderAtlasSheet(o),
      { palette: 'nile', mode: 'day', pitchDeg: pitch, shadowOnly: true, frameSize, supersample: 2 }
    );
    const outPath = path.join(EXPORT_DIR, sheetName);
    await sharp(dataUrlToBuffer(pngUrl))
      .webp({ quality: 52, alphaQuality: 62, effort: 6 })
      .toFile(outPath);
    const sz = fs.statSync(outPath).size;
    shadowTotalBytes += sz;
    index.shadows[`p${pitch}`] = { file: sheetName, bytes: sz };
    console.log(`Exported ${sheetName} (${(sz / 1024).toFixed(1)} KB)`);
  }

  // Per-palette atlases
  for (const pal of PALETTE_ORDER) {
    index.sheets[pal] = {};
    let palBytes = shadowTotalBytes;
    for (const mode of modes) {
      index.sheets[pal][mode] = {};
      for (const pitch of pitches) {
        const sheetName = `rider-${pal}-${mode}-p${pitch}.webp`;
        const pngUrl = await page.evaluate(
          (o) => window.__renderAtlasSheet(o),
          { palette: pal, mode, pitchDeg: pitch, shadowOnly: false, frameSize, supersample: 2 }
        );
        const outPath = path.join(EXPORT_DIR, sheetName);
        await sharp(dataUrlToBuffer(pngUrl))
          .webp({ quality: 68, alphaQuality: 78, smartSubsample: true, effort: 6 })
          .toFile(outPath);
        const sz = fs.statSync(outPath).size;
        palBytes += sz;
        index.sheets[pal][mode][`p${pitch}`] = { file: sheetName, bytes: sz };
        console.log(`Exported ${sheetName} (${(sz / 1024).toFixed(1)} KB)`);
      }
    }
    index.bytesByPalette[pal] = palBytes;
    console.log(`TOTAL for palette '${pal}' (incl. shadows): ${(palBytes / (1024 * 1024)).toFixed(3)} MB (${palBytes} bytes)`);
  }

  const indexPath = path.join(EXPORT_DIR, 'rider-atlas.json');
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
  console.log(`Wrote ${indexPath}`);
}

async function main() {
  const { round, doExport } = parseArgs();
  const bundleJs = await bundleRendererScript();
  const context = await launchContext();
  try {
    const page = await createRenderPage(context, bundleJs);
    if (round) await renderContactSheet(page, round);
    if (doExport) await exportProductionAssets(page);
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
