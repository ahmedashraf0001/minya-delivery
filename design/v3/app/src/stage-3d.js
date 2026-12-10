// Shared Three.js Asset Baker & Live 3D Motion Stage (M1 Sending, M2 Bike Ride-in, M5 Arrival).
// Strictly reuses createRiderRig, createStudioScene, positionMapCamera & resolveTheme from design/v3/kit.
import * as THREE from 'three';
import { resolveTheme } from '../../kit/src/palettes.js';
import { createRiderRig, createStudioScene, positionMapCamera } from '../../kit/src/rider-model.js';
import { computeSpriteAnchorY, getSpriteSpec } from '../../kit/src/map-controller.js';
import { CATEGORY_BUILDERS, createStandaloneDeliveryBox } from './category-objects.js';

function lerpAngleDeg(a, b, t) {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return (a + d * t + 360) % 360;
}

function easeOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutBack(t, overshoot = 1.35) {
  const x = Math.max(0, Math.min(1, t));
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

function createRequestSlipTexture(paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 176;
  const ctx = c.getContext('2d');
  ctx.fillStyle = th.tokens.surface;
  ctx.fillRect(0, 0, 256, 176);

  // Subtle top brand stripe
  ctx.fillStyle = th.tokens.brand;
  ctx.fillRect(0, 0, 256, 26);

  // Crisp RTL Arabic-style text lines representing the written request
  ctx.fillStyle = th.tokens.deep;
  ctx.font = '700 22px Alexandria, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('فلتر زيت + بوجيهين', 236, 68);
  ctx.fillStyle = th.ui.textMuted;
  ctx.font = '500 16px Alexandria, sans-serif';
  ctx.fillText('محل قطع غيار الترعة', 236, 108);
  ctx.fillStyle = th.tokens.support;
  ctx.font = '700 18px Alexandria, sans-serif';
  ctx.fillText('120 ج.م', 236, 144);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------- Offscreen DPR-2 Asset Baker (5 3D Category Objects + Hero Riders) ----------

export function createAssetBaker() {
  const cache = new Map();
  let gl = null;

  function ensureGl() {
    if (gl) return gl;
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

    const studio = createStudioScene('day', renderer);
    const rig = createRiderRig('nile', 'day');
    studio.scene.add(rig.root);

    const objSlot = new THREE.Group();
    studio.scene.add(objSlot);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
    gl = { renderer, studio, rig, objSlot, camera };
    return gl;
  }

  function snapshotToUrl(renderer, w, h) {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').drawImage(renderer.domElement, 0, 0, w, h);
    return out.toDataURL('image/png');
  }

  function getCategoryImage(catKey, paletteId, mode, size = 240) {
    const key = `cat-${catKey}-${paletteId}-${mode}-${size}`;
    if (cache.has(key)) return cache.get(key);

    const b = ensureGl();
    b.renderer.setSize(size, size, false);
    b.camera.aspect = 1;
    b.camera.fov = 28;
    b.camera.updateProjectionMatrix();

    b.studio.setLightingMode(mode);
    b.studio.shadowPlane.visible = true;
    b.studio.shadowMat.opacity = mode === 'night' ? 0.30 : 0.22;
    b.rig.root.visible = false;

    while (b.objSlot.children.length) b.objSlot.remove(b.objSlot.children[0]);
    const builder = CATEGORY_BUILDERS[catKey]?.build || CATEGORY_BUILDERS.other.build;
    const meshGroup = builder(paletteId, mode);
    b.objSlot.add(meshGroup);

    // Same 3/4 studio camera geometry & lighting direction as the rider renders
    b.camera.position.set(1.18, 1.05, 1.62);
    b.camera.lookAt(0.0, 0.28, 0.0);
    b.renderer.render(b.studio.scene, b.camera);

    const url = snapshotToUrl(b.renderer, size, size);
    b.objSlot.remove(meshGroup);
    cache.set(key, url);
    return url;
  }

  function getRiderRender(variant, paletteId, mode) {
    const key = `rider-${variant}-${paletteId}-${mode}`;
    if (cache.has(key)) return cache.get(key);

    const b = ensureGl();
    const specs = {
      // Facing left-forward (RTL friendly) for Home hero field
      'home-hero': { w: 540, h: 420, fov: 29, yawDeg: 222, pitchDeg: 70, dist: 3.35, targetY: 0.72, leanDeg: 5, steerDeg: -10, lidOpen: 0 },
      // Side profile facing left (-X) for M6 RTL swipe-to-accept road track!
      'swipe-bike': { w: 220, h: 170, fov: 29, yawDeg: 270, pitchDeg: 78, dist: 3.55, targetY: 0.72, leanDeg: 0, steerDeg: 0, lidOpen: 0 },
      // Rear 3/4 open box still (for reduced motion M5)
      'arrived-open': { w: 520, h: 420, fov: 30, yawDeg: 34, pitchDeg: 66, dist: 4.45, targetY: 0.80, leanDeg: 0, steerDeg: -8, lidOpen: 0.92 },
    };
    const sp = specs[variant] || specs['home-hero'];

    b.renderer.setSize(sp.w, sp.h, false);
    b.camera.aspect = sp.w / sp.h;
    b.camera.fov = sp.fov;
    b.camera.updateProjectionMatrix();

    b.studio.setLightingMode(mode);
    b.studio.shadowPlane.visible = true;
    b.studio.shadowMat.opacity = mode === 'night' ? 0.28 : 0.24;
    b.rig.root.visible = true;
    b.rig.aoPlane.visible = true;
    b.rig.setPose({
      paletteId,
      mode,
      leanDeg: sp.leanDeg,
      steerDeg: sp.steerDeg,
      lidOpen: sp.lidOpen,
      suspension: 0,
      headlightOn: mode === 'night' || variant === 'home-hero',
      signalLost: false,
    });
    b.rig.root.rotation.y = (-sp.yawDeg * Math.PI) / 180;
    positionMapCamera(b.camera, { pitchDeg: sp.pitchDeg, distance: sp.dist, targetY: sp.targetY });
    b.renderer.render(b.studio.scene, b.camera);

    const url = snapshotToUrl(b.renderer, sp.w, sp.h);
    cache.set(key, url);
    return url;
  }

  return { getCategoryImage, getRiderRender };
}

// ---------- Live Continuous 3D Motion Stage (M1, Waiting Box, M2, M5) ----------

export function createMotionStage3D(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.setClearColor(0x000000, 0);

  const studio = createStudioScene('day', renderer);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);

  // Persistent rider rig (for M2 and M5)
  const rig = createRiderRig('nile', 'day');
  rig.root.visible = false;
  studio.scene.add(rig.root);

  // Dynamic M1 / Waiting group (delivery box + chosen category object + written request slip)
  const m1Group = new THREE.Group();
  m1Group.visible = false;
  studio.scene.add(m1Group);

  let state = {
    paletteId: 'nile',
    mode: 'day',
    category: 'parts',
    sceneMode: 'none', // 'm1' | 'waiting' | 'm2' | 'm5' | 'none'
    boxObj: null,
    itemObj: null,
    slipMesh: null,
    lastW: 0,
    lastH: 0,
  };

  function rebuildM1Props() {
    while (m1Group.children.length) m1Group.remove(m1Group.children[0]);

    const box = createStandaloneDeliveryBox(state.paletteId, state.mode);
    m1Group.add(box.root);

    const builder = CATEGORY_BUILDERS[state.category]?.build || CATEGORY_BUILDERS.parts.build;
    const item = builder(state.paletteId, state.mode);
    m1Group.add(item);

    const slipTex = createRequestSlipTexture(state.paletteId, state.mode);
    const slipMat = new THREE.MeshPhysicalMaterial({
      map: slipTex,
      roughness: 0.55,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const slipGeo = new THREE.PlaneGeometry(0.62, 0.42);
    const slip = new THREE.Mesh(slipGeo, slipMat);
    slip.castShadow = true;
    m1Group.add(slip);

    state.boxObj = box;
    state.itemObj = item;
    state.slipMesh = slip;
  }

  function syncSize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.round(rect.width));
    const h = Math.max(10, Math.round(rect.height));
    if (w !== state.lastW || h !== state.lastH) {
      state.lastW = w;
      state.lastH = h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  function setConfig({ paletteId, mode, category }) {
    const needRebuild =
      (paletteId && paletteId !== state.paletteId) ||
      (mode && mode !== state.mode) ||
      (category && category !== state.category);
    if (paletteId) state.paletteId = paletteId;
    if (mode) state.mode = mode;
    if (category) state.category = category;
    studio.setLightingMode(state.mode);
    if (needRebuild || !state.boxObj) rebuildM1Props();
  }

  // M1 Sending (u in [0, 1] over 1.4 s) — A1 continuous shot from pressed button:
  // 0.00..0.14: old controls exit & yellow header grows into stage (box below frame, not pre-open)
  // 0.14..0.34: closed delivery box rises smoothly up into stage
  // 0.26..0.42: lid swings open
  // 0.36..0.66: chosen 3D object + written request slip fly in and shrink INTO the open box
  // 0.66..0.84: lid closes with weighted settle & tactile squash bounce
  // 0.84..1.00: closed box lifts cleanly into resting hero spot for "بنراجع طلبك" (NO rider!)
  function renderM1(u) {
    syncSize();
    state.sceneMode = 'm1';
    rig.root.visible = false;
    m1Group.visible = true;
    studio.shadowPlane.visible = true;

    const { boxObj, itemObj, slipMesh } = state;
    const t = Math.max(0, Math.min(1, u));

    camera.clearViewOffset();
    const aspect = state.lastW > 0 && state.lastH > 0 ? state.lastW / state.lastH : 1;
    camera.aspect = aspect;
    // Keep horizontal framing constant as M1 yellow stage expands to full screen and shrinks to 46%
    const baseTanHalf = Math.tan((31 * 0.5 * Math.PI) / 180);
    camera.fov = (2 * Math.atan(baseTanHalf / Math.min(1, aspect)) * 180) / Math.PI;
    camera.updateProjectionMatrix();

    const flyP = t > 0.84 ? easeInOutCubic((t - 0.84) / 0.16) : 0;
    camera.position.set(1.56, 1.48 - flyP * 0.24, 2.74 - flyP * 0.18);
    camera.lookAt(0, 0.44 + flyP * 0.04, 0);

    if (t < 0.14) {
      // Stage is expanding from the yellow step header; nothing popped in yet
      boxObj.root.visible = false;
      itemObj.visible = false;
      slipMesh.visible = false;
      studio.shadowMat.opacity = 0;
    } else if (t < 0.36) {
      // Closed box rises up into the grown yellow stage, then lid begins swinging open
      const riseP = easeOutBack(Math.min(1, (t - 0.14) / 0.18), 0.72);
      const openP = t > 0.26 ? easeOutBack(Math.min(1, (t - 0.26) / 0.14), 0.9) : 0;
      boxObj.root.visible = true;
      itemObj.visible = false;
      slipMesh.visible = false;
      boxObj.setLidOpen(Math.min(0.95, openP * 0.95));
      boxObj.root.position.set(0, -1.25 * (1 - riseP), 0);
      boxObj.root.rotation.set(0, -0.34, 0);
      const sc = 0.72 + 0.28 * Math.min(1, riseP);
      boxObj.root.scale.set(sc, sc, sc);
      studio.shadowMat.opacity = 0.26 * Math.min(1, riseP);
    } else if (t < 0.66) {
      // Lid finishes opening; chosen 3D object & request slip enter cleanly and arc into the open cavity
      const openP = Math.min(1, (t - 0.26) / 0.14);
      boxObj.root.visible = true;
      boxObj.setLidOpen(Math.min(0.95, easeOutBack(openP, 0.9) * 0.95));
      boxObj.root.position.set(0, 0, 0);
      boxObj.root.rotation.set(0, -0.34, 0);
      boxObj.root.scale.set(1, 1, 1);
      studio.shadowMat.opacity = 0.26;

      const rawP = (t - 0.36) / 0.30;
      const enterP = easeOutCubic(Math.min(1, rawP / 0.24));
      const dropP = rawP > 0.18 ? easeInOutCubic((rawP - 0.18) / 0.82) : 0;
      const arc = Math.sin(dropP * Math.PI) * 0.24;

      itemObj.visible = true;
      slipMesh.visible = true;

      // 3D category object flies in from upper-left and arcs right into box cavity
      const itemStartX = -0.95 * (1 - enterP) - 0.38 * enterP;
      const itemStartY = 0.92 * (1 - enterP) + 0.64 * enterP;
      itemObj.position.set(
        itemStartX * (1 - dropP),
        itemStartY * (1 - dropP) + boxObj.cavityY * dropP + arc,
        0.14 * (1 - dropP)
      );
      const scItem = Math.max(0.06, (0.35 + 0.33 * enterP) * (1 - dropP * 0.88));
      itemObj.scale.setScalar(scItem);
      itemObj.rotation.y = 0.25 + dropP * 0.95;

      // Written request note flies in from upper-right and folds/shrinks into box cavity
      const slipStartX = 0.98 * (1 - enterP) + 0.38 * enterP;
      const slipStartY = 0.96 * (1 - enterP) + 0.70 * enterP;
      slipMesh.position.set(
        slipStartX * (1 - dropP),
        slipStartY * (1 - dropP) + boxObj.cavityY * dropP + arc * 0.72,
        0.20 * (1 - dropP)
      );
      const scSlip = Math.max(0.05, (0.45 + 0.43 * enterP) * (1 - dropP * 0.90));
      slipMesh.scale.setScalar(scSlip);
      slipMesh.rotation.set(-0.18 - dropP * 0.82, -0.25 + dropP * 0.42, -0.04 + dropP * 0.22);
    } else if (t < 0.84) {
      // Lid closes firmly with weighted spring settle & tactile squash
      boxObj.root.visible = true;
      itemObj.visible = false;
      slipMesh.visible = false;
      const p = (t - 0.66) / 0.18;
      const lidClose = easeInOutCubic(Math.min(1, p / 0.68));
      boxObj.setLidOpen(Math.max(0, 0.95 * (1 - lidClose)));

      const hit = p > 0.58 ? (p - 0.58) / 0.42 : 0;
      const squash = hit > 0 ? Math.sin(hit * Math.PI * 1.5) * Math.exp(-hit * 3.2) * 0.085 : 0;
      boxObj.root.position.set(0, -squash * 0.18, 0);
      boxObj.root.scale.set(1 + squash * 0.55, 1 - squash, 1 + squash * 0.55);
      boxObj.root.rotation.set(0, -0.34, 0);
      studio.shadowMat.opacity = 0.28;
    } else {
      // Closed box lifts with slight forward arc and settles in waiting hero spot
      boxObj.root.visible = true;
      itemObj.visible = false;
      slipMesh.visible = false;
      boxObj.setLidOpen(0);

      const rawP = (t - 0.84) / 0.16;
      const p = easeOutBack(rawP, 0.9);
      const arcZ = Math.sin(Math.min(1, rawP) * Math.PI) * 0.16;
      const settleY = 0.16 * p + arcZ * 0.65;
      boxObj.root.position.set(0, settleY, 0);
      boxObj.root.scale.setScalar(1 - 0.08 * Math.min(1, p));
      boxObj.root.rotation.set(arcZ * 0.35, -0.34 + 0.14 * Math.min(1, p), 0);
      studio.shadowMat.opacity = 0.26 - 0.10 * Math.min(1, p);
    }

    renderer.render(studio.scene, camera);
  }

  // Waiting Screen resting pose (exact final frame of M1 — seamless continuity!)
  function renderWaitingBox() {
    renderM1(1.0);
  }

  // M2 Courier Accepted (u in [0, 1] over 2.0 s) — A2 pixel-exact 3D-to-sprite single-frame swap:
  // Uses PerspectiveCamera.setViewOffset so the 3D bike shrinks, turns, and pitches until it matches
  // the map marker's EXACT pixel position, heading, pitch (0 deg), distance (3.85), anchorY, and size (58px)
  // at u = 0.90, then swaps in ONE frame with ZERO transparency and ZERO ghosted double image!
  function renderM2(u, targetInfo = { px: 195, py: 420, headingDeg: 0, w: 390, h: 844, safeTop: 84, safeBottom: 600 }) {
    syncSize();
    state.sceneMode = 'm2';
    m1Group.visible = false;
    rig.root.visible = true;
    rig.aoPlane.visible = true;
    studio.shadowPlane.visible = true;

    const t = Math.max(0, Math.min(1, u));
    const W = targetInfo.w || state.lastW || 390;
    const H = targetInfo.h || state.lastH || 844;
    const safeTop = targetInfo.safeTop ?? 84;
    const safeBottom = targetInfo.safeBottom ?? (H - 240);
    const heroCx = W * 0.50;
    const heroCy = safeTop + (safeBottom - safeTop) * 0.56;
    const heroSize = Math.min(340, W * 0.86);

    const spec0 = getSpriteSpec(0);
    const targetSize = spec0.riderPx; // 58px exact map overview marker size
    const targetHeading = ((targetInfo.headingDeg || 0) % 360 + 360) % 360;
    // Quantize final heading to 5-deg atlas step so the 1-frame swap at u=0.90 is 100% pixel-identical!
    const snappedTargetHeading = (Math.round(targetHeading / 5) % 72) * 5;
    const uSwap = 0.90;

    let cx, cy, drawSize, pitchDeg, yawDeg, leanDeg, steerDeg, suspension, wheelSpin;

    if (t < 0.42) {
      // Phase 1: Bike rides smoothly into the uncovered map center from the right road edge
      const p = easeOutCubic(t / 0.42);
      cx = W + heroSize * 0.32 + (heroCx - (W + heroSize * 0.32)) * p;
      cy = heroCy + Math.sin(p * Math.PI) * 18;
      drawSize = heroSize;
      pitchDeg = 60;
      yawDeg = lerpAngleDeg(264, 218, p);
      leanDeg = -8 * Math.sin(p * Math.PI);
      steerDeg = leanDeg * 0.45;
      suspension = 0.06 * Math.sin(p * Math.PI);
      wheelSpin = t * 24;
    } else {
      // Phase 2: Bike turns smoothly onto exact road heading, tilts from pitch 60 -> 0,
      // and shrinks exponentially down onto the EXACT projected purchase pin pixel (px, py)
      const p = easeInOutCubic(Math.min(1, (t - 0.42) / (uSwap - 0.42)));
      cx = heroCx + (targetInfo.px - heroCx) * p;
      cy = heroCy + (targetInfo.py - heroCy) * p;
      // Exponential scale curve feels visually uniform alongside MapLibre's linear zoom pullback
      drawSize = heroSize * Math.pow(targetSize / heroSize, p);
      pitchDeg = 60 * (1 - p);
      yawDeg = lerpAngleDeg(218, snappedTargetHeading, p);
      leanDeg = 8 * Math.sin(p * Math.PI) * (1 - p);
      steerDeg = leanDeg * 0.35;
      suspension = 0.10 * Math.sin(p * Math.PI) * (1 - p);
      wheelSpin = 0.42 * 24 + (t - 0.42) * 10 * (1 - p);
    }

    const pitchFrac = Math.max(0, Math.min(60, pitchDeg)) / 60;
    const distance = 3.85 + (4.45 - 3.85) * pitchFrac;
    const targetY = 0.52;
    const targetZ = -0.02;
    const anchorY = computeSpriteAnchorY(pitchDeg, distance, targetY, targetZ, 30);

    // Exact square rect on screen where the virtual 1:1 sprite camera projects
    const sqLeft = cx - drawSize * 0.5;
    const sqTop = cy - drawSize * anchorY;

    camera.fov = 30;
    camera.aspect = 1;
    camera.setViewOffset(drawSize, drawSize, -sqLeft, -sqTop, W, H);
    camera.updateProjectionMatrix();

    rig.root.position.set(0, 0, 0);
    rig.root.scale.setScalar(1.0);
    rig.root.rotation.set(0, (-yawDeg * Math.PI) / 180, 0);
    rig.setPose({
      paletteId: state.paletteId,
      mode: state.mode,
      leanDeg,
      steerDeg,
      lidOpen: 0,
      suspension,
      wheelSpin,
      headlightOn: state.mode === 'night' || t < 0.72,
      signalLost: false,
    });
    positionMapCamera(camera, { pitchDeg, distance, targetY, targetZ });
    studio.shadowMat.opacity = state.mode === 'night' ? 0.30 : 0.25;

    renderer.render(studio.scene, camera);
  }

  // M5 Arrival (u in [0, 1] over 1.8 s) — A5 real braking arrival:
  // 0.00..0.34: bike enters moving briskly from left (+X toward -X along forward heading), brakes sharply
  // 0.14..0.46: front suspension dips + nose pitches forward under braking, brake tail light flares, rebounds & settles
  // 0.36..0.72: camera smoothly orbits around to rear three-quarter view
  // 0.68..0.90: delivery box lid swings open smoothly (overshoot settle)
  // 0.74..1.00: holds open rear 3/4 as giant 190 ج.م rises above box
  function renderM5(u) {
    syncSize();
    state.sceneMode = 'm5';
    m1Group.visible = false;
    rig.root.visible = true;
    rig.aoPlane.visible = true;
    studio.shadowPlane.visible = true;

    const t = Math.max(0, Math.min(1, u));
    camera.clearViewOffset();
    const aspect = state.lastW > 0 && state.lastH > 0 ? state.lastW / state.lastH : 1;
    camera.aspect = aspect;
    camera.fov = 30;
    camera.updateProjectionMatrix();

    // 1. Enter moving forward & brake hard to a dead stop at u = 0.34
    const moveU = Math.min(1, t / 0.34);
    const rollP = 1 - Math.pow(1 - moveU, 2.35);
    const travelBehind = 2.45 * (1 - rollP); // starts 2.45 m behind stop line, enters from left moving forward!
    const wheelSpin = rollP * 16.5;

    // Sharp front suspension compression + forward nose dive during braking, then elastic rebound & settle
    let suspension = 0;
    let noseDiveRad = 0;
    if (t > 0.12 && t < 0.50) {
      const bp = (t - 0.12) / 0.38;
      // Peaks around bp = 0.42 (t = 0.28) then rebounds slightly negative around bp = 0.78 and settles to 0
      const env = Math.sin(bp * Math.PI) * Math.exp(-bp * 1.45);
      const rebound = bp > 0.55 ? -0.26 * Math.sin(((bp - 0.55) / 0.45) * Math.PI) : 0;
      suspension = Math.max(0, Math.min(1, env * 1.85));
      noseDiveRad = (env * 0.115 + rebound * 0.055); // ~+6 deg forward pitch on brake dive!
    }

    // 2. Camera orbit to rear 3/4 view (0.36..0.72), keeping whole bike + open box inside frame with >=16px margin (P5)
    const orbitP = t > 0.36 ? easeInOutCubic(Math.min(1, (t - 0.36) / 0.36)) : 0;
    const yawDeg = 112 + (34 - 112) * orbitP;
    const pitchDeg = 75 + (66 - 75) * orbitP;
    const distance = 4.55 + (5.35 - 4.55) * orbitP;
    const targetY = 0.88 + (1.02 - 0.88) * orbitP;

    // 3. Hinged delivery box lid opens smoothly (0.68..0.90)
    let lidOpen = 0;
    if (t > 0.68) {
      const lp = Math.min(1, (t - 0.68) / 0.22);
      lidOpen = Math.min(1.0, easeOutBack(lp, 1.1) * 0.94);
    }

    // Move along bike's actual forward heading (nose = +Z rotated by -yawDeg around Y)
    // Slight +X centering shift as camera orbits to rear 3/4 so open box & rear wheel stay well clear of left edge
    const yawRad = (-yawDeg * Math.PI) / 180;
    const fwdX = Math.sin(yawRad);
    const fwdZ = Math.cos(yawRad);
    rig.root.position.set(-fwdX * travelBehind + 0.14 * orbitP, 0, -fwdZ * travelBehind);
    rig.root.scale.setScalar(1.0);
    // Apply yaw first, then pitch nose forward around bike's local X axis during braking!
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(noseDiveRad, yawRad, 0);

    rig.setPose({
      paletteId: state.paletteId,
      mode: state.mode,
      leanDeg: 2.5 * (1 - rollP),
      steerDeg: -8 * orbitP,
      lidOpen,
      suspension,
      wheelSpin,
      headlightOn: state.mode === 'night' || t < 0.42,
      signalLost: false,
    });
    // Flare red brake tail light during braking phase
    if (rig.mats?.tailLight) {
      const brakeGlow = t > 0.12 && t < 0.46 ? 3.2 : state.mode === 'night' ? 1.9 : 0.48;
      rig.mats.tailLight.emissiveIntensity = brakeGlow;
    }

    positionMapCamera(camera, { pitchDeg, distance, targetY });
    studio.shadowMat.opacity = state.mode === 'night' ? 0.30 : 0.25;
    renderer.render(studio.scene, camera);
  }

  function clear() {
    state.sceneMode = 'none';
    renderer.clear();
  }

  return { setConfig, renderM1, renderWaitingBox, renderM2, renderM5, clear, syncSize };
}
