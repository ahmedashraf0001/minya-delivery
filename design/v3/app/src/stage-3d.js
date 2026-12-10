// Shared Three.js Asset Baker & Live 3D Motion Stage (M1 Sending, M2 Bike Ride-in, M5 Arrival).
// Strictly reuses createRiderRig, createStudioScene, positionMapCamera & resolveTheme from design/v3/kit.
import * as THREE from 'three';
import { resolveTheme } from '../../kit/src/palettes.js';
import { createRiderRig, createStudioScene, positionMapCamera } from '../../kit/src/rider-model.js';
import { CATEGORY_BUILDERS, createStandaloneDeliveryBox } from './category-objects.js';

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
      'arrived-open': { w: 520, h: 420, fov: 30, yawDeg: 34, pitchDeg: 66, dist: 3.45, targetY: 0.76, leanDeg: 0, steerDeg: -8, lidOpen: 0.92 },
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

  // M1 Sending (u in [0, 1] over 1.4 s):
  // 0.00..0.46: chosen 3D object + written request slip arc & shrink INTO the open delivery box
  // 0.46..0.74: lid closes with weighted settle & tiny box squash bounce
  // 0.74..1.00: closed box rises & flies smoothly into its resting hero spot for "بنراجع طلبك" (NO rider!)
  function renderM1(u) {
    syncSize();
    state.sceneMode = 'm1';
    rig.root.visible = false;
    m1Group.visible = true;
    studio.shadowPlane.visible = true;

    const { boxObj, itemObj, slipMesh } = state;
    const t = Math.max(0, Math.min(1, u));

    // Camera holds steady 3/4 view with generous headroom so both 3D object & request slip stay 100% in frame
    const flyP = t > 0.74 ? easeInOutCubic((t - 0.74) / 0.26) : 0;
    camera.fov = 31;
    camera.updateProjectionMatrix();
    camera.position.set(1.56, 1.48 - flyP * 0.24, 2.74 - flyP * 0.18);
    camera.lookAt(0, 0.44 + flyP * 0.04, 0);

    // Phase 1: Object + written slip drop & shrink into open box
    if (t < 0.48) {
      const p = easeInOutCubic(t / 0.48);
      const arc = Math.sin(p * Math.PI) * 0.24;
      itemObj.visible = true;
      slipMesh.visible = true;

      // 3D category object starts clearly inside upper-left and arcs right into box cavity
      itemObj.position.set(-0.36 * (1 - p), 0.64 * (1 - p) + boxObj.cavityY * p + arc, 0.12 * (1 - p));
      const scItem = Math.max(0.06, 0.66 * (1 - p * 0.88));
      itemObj.scale.setScalar(scItem);
      itemObj.rotation.y = 0.25 + p * 0.9;

      // Written request slip starts clearly inside upper-right and folds/shrinks into box cavity
      slipMesh.position.set(0.38 * (1 - p), 0.72 * (1 - p) + boxObj.cavityY * p + arc * 0.75, 0.18 * (1 - p));
      const scSlip = Math.max(0.05, 0.86 * (1 - p * 0.90));
      slipMesh.scale.setScalar(scSlip);
      slipMesh.rotation.set(-0.18 - p * 0.8, -0.25 + p * 0.4, -0.04 + p * 0.2);

      boxObj.setLidOpen(0.95);
      boxObj.root.position.set(0, 0, 0);
      boxObj.root.rotation.set(0, -0.34, 0);
      boxObj.root.scale.set(1, 1, 1);
      studio.shadowMat.opacity = 0.26;
    } else if (t < 0.74) {
      // Phase 2: Items inside, lid closes firmly with weighted spring settle
      itemObj.visible = false;
      slipMesh.visible = false;
      const p = (t - 0.48) / 0.26;
      const lidClose = easeInOutCubic(Math.min(1, p / 0.72));
      boxObj.setLidOpen(Math.max(0, 0.95 * (1 - lidClose)));

      // Subtle tactile settle/squash right as lid latches (p in 0.65..1.0)
      const hit = p > 0.62 ? (p - 0.62) / 0.38 : 0;
      const squash = hit > 0 ? Math.sin(hit * Math.PI * 1.5) * Math.exp(-hit * 3.2) * 0.08 : 0;
      boxObj.root.position.set(0, -squash * 0.18, 0);
      boxObj.root.scale.set(1 + squash * 0.55, 1 - squash, 1 + squash * 0.55);
      boxObj.root.rotation.set(0, -0.34, 0);
      studio.shadowMat.opacity = 0.28;
    } else {
      // Phase 3: Closed box lifts cleanly with slight forward-tilt arc and settles in resting hero place
      itemObj.visible = false;
      slipMesh.visible = false;
      boxObj.setLidOpen(0);

      const p = easeOutBack((t - 0.74) / 0.26, 0.9);
      const arcZ = Math.sin(Math.min(1, (t - 0.74) / 0.26) * Math.PI) * 0.16;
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

  // M2 Courier Accepted (u in [0, 1] over 2.0 s):
  // 0.00..0.52: 3D bike with box rides in smoothly along an arc, leaning & wheels spinning
  // 0.52..0.82: bike turns onto the road heading and drops into its place on the map
  // 0.82..1.00: crisp settle/blend into the map's own 3D rider as the route draws itself!
  function renderM2(u, targetScreenNorm = { x: 0.5, y: 0.62 }) {
    syncSize();
    state.sceneMode = 'm2';
    m1Group.visible = false;
    rig.root.visible = true;
    rig.aoPlane.visible = true;
    studio.shadowPlane.visible = true;

    const t = Math.max(0, Math.min(1, u));
    camera.fov = 31;
    camera.updateProjectionMatrix();

    if (t < 0.52) {
      // Riding in smoothly from right-side curve toward center — full bike cleanly framed!
      const p = easeOutCubic(t / 0.52);
      const xPos = -1.65 * (1 - p); // in camera looking toward +Z, -X is right side of screen
      const zPos = -0.25 * (1 - p);
      const yawDeg = 258 - p * 46;
      const leanDeg = -14 * Math.sin(p * Math.PI);
      const steerDeg = -10 * (1 - p);
      const wheelSpin = t * 22;

      rig.root.position.set(xPos, 0, zPos);
      rig.root.scale.setScalar(1.0);
      rig.root.rotation.y = (-yawDeg * Math.PI) / 180;
      rig.setPose({
        paletteId: state.paletteId,
        mode: state.mode,
        leanDeg,
        steerDeg,
        lidOpen: 0,
        suspension: 0.08 * Math.sin(p * Math.PI),
        wheelSpin,
        headlightOn: true,
        signalLost: false,
      });
      positionMapCamera(camera, { pitchDeg: 58, distance: 5.35, targetY: 0.55 });
      studio.shadowMat.opacity = 0.25;
    } else {
      // Turning onto road heading & dropping smoothly down into the map purchase pin
      const p = easeInOutCubic((t - 0.52) / 0.48);
      const yawDeg = 212 - p * 192; // smoothly turns to road heading
      const pitchDeg = 58 * (1 - p * 0.92); // tilts cleanly to top-down map perspective
      const dist = 5.35 + p * 8.2; // zooms cleanly down to exact map rider scale!
      const leanDeg = 12 * Math.sin(p * Math.PI);
      const wheelSpin = 0.52 * 22 + (t - 0.52) * 10 * (1 - p);

      // Steer world offset toward the exact purchase pin on the lower map viewport
      const shiftX = -(targetScreenNorm.x - 0.5) * 3.2 * p;
      const shiftZ = -(targetScreenNorm.y - 0.5) * 3.8 * p;
      rig.root.position.set(shiftX, 0, shiftZ);
      rig.root.scale.setScalar(1.0);
      rig.root.rotation.y = (-yawDeg * Math.PI) / 180;
      rig.setPose({
        paletteId: state.paletteId,
        mode: state.mode,
        leanDeg,
        steerDeg: leanDeg * 0.45,
        lidOpen: 0,
        suspension: 0.14 * Math.sin(p * Math.PI),
        wheelSpin,
        headlightOn: state.mode === 'night',
        signalLost: false,
      });
      positionMapCamera(camera, { pitchDeg, distance: dist, targetY: 0.55 * (1 - p * 0.3) });
      studio.shadowMat.opacity = 0.25 * (1 - p * 0.5);
    }

    renderer.render(studio.scene, camera);
  }

  // M5 Arrival (u in [0, 1] over 1.8 s):
  // 0.00..0.34: bike rolls into stop, brakes hard -> suspension dips & rebounds
  // 0.26..0.72: camera smoothly orbits around to rear three-quarter view
  // 0.64..0.88: delivery box lid swings open smoothly (overshoot settle)
  // 0.76..1.00: holds open rear 3/4 as giant amount rises above box
  function renderM5(u) {
    syncSize();
    state.sceneMode = 'm5';
    m1Group.visible = false;
    rig.root.visible = true;
    rig.aoPlane.visible = true;
    studio.shadowPlane.visible = true;

    const t = Math.max(0, Math.min(1, u));
    camera.fov = 30;
    camera.updateProjectionMatrix();

    // 1. Braking deceleration & suspension dip (0..0.36) — entire bike stays cleanly in frame!
    const rollP = easeOutCubic(Math.min(1, t / 0.30));
    const xSlide = -0.34 * (1 - rollP);
    const wheelSpin = rollP * 4.5;

    let suspension = 0;
    if (t > 0.08 && t < 0.48) {
      const bp = (t - 0.08) / 0.40;
      // Sharp brake dive peaking at bp=0.35 then spring rebound!
      suspension = Math.max(0, Math.sin(bp * Math.PI) * Math.exp(-bp * 1.1) * 1.4);
    }

    // 2. Camera orbit to rear 3/4 view (0.20..0.70), framed with generous top brand sky for rising 145 ج.م!
    const orbitP = t > 0.20 ? easeInOutCubic(Math.min(1, (t - 0.20) / 0.50)) : 0;
    const yawDeg = 122 + (34 - 122) * orbitP;
    const pitchDeg = 74 + (67 - 74) * orbitP;
    const distance = 4.25 + (4.05 - 4.25) * orbitP;
    const targetY = 0.96 + (1.06 - 0.96) * orbitP; // positions bike cleanly in lower 65%, clear sky above for amount!

    // 3. Hinged delivery box lid opens smoothly (0.64..0.90)
    let lidOpen = 0;
    if (t > 0.64) {
      const lp = Math.min(1, (t - 0.64) / 0.26);
      lidOpen = Math.min(1.0, easeOutBack(lp, 1.1) * 0.92);
    }

    rig.root.position.set(xSlide * (1 - orbitP), 0, 0);
    rig.root.scale.setScalar(1.0);
    rig.root.rotation.y = (-yawDeg * Math.PI) / 180;
    rig.setPose({
      paletteId: state.paletteId,
      mode: state.mode,
      leanDeg: 3 * (1 - rollP),
      steerDeg: -8 * orbitP,
      lidOpen,
      suspension,
      wheelSpin,
      headlightOn: state.mode === 'night' || t < 0.35,
      signalLost: false,
    });
    // Flare red brake tail light during braking phase
    if (rig.mats?.tailLight) {
      const brakeGlow = t > 0.08 && t < 0.42 ? 2.4 : state.mode === 'night' ? 1.9 : 0.48;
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
