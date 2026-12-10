// Sculpted 3D category objects ("أكل", "بقالة", "قطع غيار", "أوراق", "حاجة تانية")
// plus standalone hinged 3D delivery box for M1 (Sending) and Waiting screen.
// Uses the EXACT lighting (createStudioScene), NeutralToneMapping, physical materials,
// and PALETTE.md tokens from design/v3/kit so every object belongs to the same 3D world as the rider.
import * as THREE from 'three';
import { resolveTheme, mixHex } from '../../kit/src/palettes.js';

function createRoundedBoxGeo(w, h, d, radius, smoothness = 4) {
  const shape = new THREE.Shape();
  const eps = 0.0001;
  const r = Math.min(radius, w * 0.45, h * 0.45, d * 0.45) - eps;
  const hw = w / 2;
  const hh = h / 2;
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  shape.absarc(hw - r, -hh + r, r, Math.PI * 1.5, Math.PI * 2, false);
  shape.absarc(hw - r, hh - r, r, 0, Math.PI * 0.5, false);
  shape.absarc(-hw + r, hh - r, r, Math.PI * 0.5, Math.PI, false);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, d - r * 2),
    bevelEnabled: true,
    bevelSegments: smoothness,
    steps: 1,
    bevelSize: r,
    bevelThickness: r,
    curveSegments: smoothness * 2,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

function makeMat(hex, opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(hex),
    roughness: 0.52,
    metalness: 0.04,
    envMapIntensity: 0.6,
    ...opts,
  });
}

function getPaletteMats(paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const p = th.tokens;
  const n = th.neutrals;
  const warmKraft = mixHex(n.warmSand, p.brand, 0.44);
  const darkKraft = mixHex(warmKraft, p.deep, 0.28);
  const warmBread = mixHex(p.brand, n.warmSand, 0.35);
  const freshLeaf = mixHex(p.support, n.parkDayBase, 0.28);

  return {
    brand: makeMat(p.brand, { roughness: 0.48, metalness: 0.0, specularIntensity: 0.24, envMapIntensity: 0.2 }),
    deep: makeMat(p.deep, { roughness: 0.34, metalness: 0.16, clearcoat: 0.35, envMapIntensity: 0.75 }),
    support: makeMat(p.support, { roughness: 0.56, metalness: 0.02, envMapIntensity: 0.4 }),
    pop: makeMat(p.pop, { roughness: 0.44, metalness: 0.02, envMapIntensity: 0.35 }),
    surface: makeMat(p.surface, { roughness: 0.32, metalness: 0.02, clearcoat: 0.3, envMapIntensity: 0.5 }),
    ground: makeMat(p.ground, { roughness: 0.55, metalness: 0.0, envMapIntensity: 0.3 }),
    tint: makeMat(p.tint, { roughness: 0.58, metalness: 0.0, envMapIntensity: 0.3 }),
    error: makeMat(p.error, { roughness: 0.30, metalness: 0.05, clearcoat: 0.4 }),
    kraft: makeMat(warmKraft, { roughness: 0.84, metalness: 0.0, envMapIntensity: 0.2 }),
    kraftDark: makeMat(darkKraft, { roughness: 0.86, metalness: 0.0, envMapIntensity: 0.2 }),
    bread: makeMat(warmBread, { roughness: 0.78, metalness: 0.0, envMapIntensity: 0.2 }),
    leaf: makeMat(freshLeaf, { roughness: 0.62, metalness: 0.0, envMapIntensity: 0.3 }),
    chrome: makeMat(n.chrome, { roughness: 0.16, metalness: 0.92, envMapIntensity: 1.2 }),
    alloy: makeMat(n.alloy, { roughness: 0.32, metalness: 0.78, envMapIntensity: 1.0 }),
    gunmetal: makeMat(n.gunmetal, { roughness: 0.42, metalness: 0.62, envMapIntensity: 0.8 }),
    rubber: makeMat(n.rubber, { roughness: 0.85, metalness: 0.02, envMapIntensity: 0.2 }),
  };
}

function addShadowFlag(group) {
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return group;
}

// 1. أكل — Takeaway meal box + warm stacked Egyptian baladi wrap + drink cup
export function buildFoodObject(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const g = new THREE.Group();

  // Tall folded kraft takeaway bag behind-right
  const bag = new THREE.Mesh(createRoundedBoxGeo(0.46, 0.56, 0.28, 0.045, 4), m.kraft);
  bag.position.set(0.14, 0.29, -0.10);
  bag.rotation.y = -0.18;
  g.add(bag);

  // Folded top cuff on bag
  const cuff = new THREE.Mesh(createRoundedBoxGeo(0.48, 0.11, 0.30, 0.026, 3), m.kraftDark);
  cuff.position.set(0.14, 0.54, -0.10);
  cuff.rotation.y = -0.18;
  g.add(cuff);

  // Brand seal band across takeaway bag
  const seal = new THREE.Mesh(createRoundedBoxGeo(0.475, 0.09, 0.295, 0.014, 3), m.brand);
  seal.position.set(0.14, 0.31, -0.10);
  seal.rotation.y = -0.18;
  g.add(seal);

  // Clamshell warm meal container in front-left
  const boxBot = new THREE.Mesh(createRoundedBoxGeo(0.44, 0.13, 0.38, 0.042, 4), m.surface);
  boxBot.position.set(-0.18, 0.075, 0.16);
  boxBot.rotation.y = 0.22;
  g.add(boxBot);

  const boxMid = new THREE.Mesh(createRoundedBoxGeo(0.45, 0.026, 0.39, 0.01, 3), m.pop);
  boxMid.position.set(-0.18, 0.145, 0.16);
  boxMid.rotation.y = 0.22;
  g.add(boxMid);

  const boxTop = new THREE.Mesh(createRoundedBoxGeo(0.42, 0.095, 0.36, 0.04, 4), m.surface);
  boxTop.position.set(-0.18, 0.195, 0.16);
  boxTop.rotation.y = 0.22;
  g.add(boxTop);

  // Drink cup beside meal box with domed lid & straw
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.084, 0.34, 24), m.support);
  cup.position.set(-0.30, 0.17, -0.14);
  g.add(cup);

  const cupBand = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.098, 0.10, 24), m.brand);
  cupBand.position.set(-0.30, 0.19, -0.14);
  g.add(cupBand);

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.122, 0.036, 24), m.surface);
  lid.position.set(-0.30, 0.352, -0.14);
  g.add(lid);

  const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.17, 12), m.deep);
  straw.position.set(-0.29, 0.43, -0.14);
  straw.rotation.z = -0.14;
  g.add(straw);

  return addShadowFlag(g);
}

// 2. بقالة — Grocery tote with milk bottle, produce & pantry tin
export function buildGroceryObject(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const g = new THREE.Group();

  // Main sturdy grocery bag
  const bag = new THREE.Mesh(createRoundedBoxGeo(0.56, 0.44, 0.36, 0.048, 4), m.kraft);
  bag.position.set(0, 0.225, 0.02);
  g.add(bag);

  // Subtle front label patch
  const patch = new THREE.Mesh(createRoundedBoxGeo(0.28, 0.12, 0.018, 0.016, 3), m.surface);
  patch.position.set(0, 0.22, 0.202);
  g.add(patch);

  // Twisted handles
  for (const zOff of [-0.12, 0.12]) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 12, 24, Math.PI), m.deep);
    handle.position.set(0, 0.43, zOff + 0.02);
    g.add(handle);
  }

  // Tall dairy/milk bottle sticking out right side
  const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.095, 0.34, 22), m.surface);
  bottle.position.set(0.14, 0.48, -0.02);
  g.add(bottle);

  const bottleNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.082, 0.09, 20), m.surface);
  bottleNeck.position.set(0.14, 0.68, -0.02);
  g.add(bottleNeck);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.045, 20), m.brand);
  cap.position.set(0.14, 0.735, -0.02);
  g.add(cap);

  // Fresh leafy produce + round citrus/tomato peeking left side
  for (let i = 0; i < 3; i++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 14), m.leaf);
    leaf.scale.set(0.7, 1.35, 0.45);
    leaf.position.set(-0.14 + i * 0.06, 0.51 + (i === 1 ? 0.05 : 0), -0.04 + (i - 1) * 0.05);
    leaf.rotation.z = 0.32 - i * 0.24;
    g.add(leaf);
  }

  const fruit1 = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 16), m.pop);
  fruit1.position.set(-0.18, 0.46, 0.09);
  g.add(fruit1);

  // Small grocery tin beside the bag
  const tin = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.20, 22), m.support);
  tin.position.set(0.32, 0.10, 0.16);
  g.add(tin);
  const tinTop = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.016, 22), m.alloy);
  tinTop.position.set(0.32, 0.202, 0.16);
  g.add(tinTop);

  return addShadowFlag(g);
}

// 3. قطع غيار — Oil canister, chrome wrench & ceramic spark plug
export function buildSparePartsObject(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const g = new THREE.Group();

  // Motor oil canister (deep body + brand label band + spout cap)
  const canBody = new THREE.Mesh(createRoundedBoxGeo(0.36, 0.50, 0.22, 0.05, 4), m.deep);
  canBody.position.set(-0.12, 0.255, -0.04);
  canBody.rotation.y = 0.22;
  g.add(canBody);

  const label = new THREE.Mesh(createRoundedBoxGeo(0.37, 0.17, 0.23, 0.02, 3), m.brand);
  label.position.set(-0.12, 0.27, -0.04);
  label.rotation.y = 0.22;
  g.add(label);

  const oilSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.08, 18), m.pop);
  oilSpout.position.set(-0.20, 0.535, -0.02);
  g.add(oilSpout);

  // Sculpted chrome spark plug standing in front-right
  const plugGroup = new THREE.Group();
  plugGroup.position.set(0.24, 0.0, 0.12);
  plugGroup.rotation.z = -0.14;
  g.add(plugGroup);

  const threads = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.12, 16), m.gunmetal);
  threads.position.y = 0.06;
  plugGroup.add(threads);

  const hexNut = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.09, 6), m.chrome);
  hexNut.position.y = 0.16;
  plugGroup.add(hexNut);

  const insulator = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.21, 18), m.surface);
  insulator.position.y = 0.30;
  plugGroup.add(insulator);

  for (let r = 0; r < 3; r++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.010, 10, 20), m.surface);
    rib.rotation.x = Math.PI / 2;
    rib.position.y = 0.26 + r * 0.036;
    plugGroup.add(rib);
  }
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.06, 14), m.alloy);
  tip.position.y = 0.43;
  plugGroup.add(tip);

  // Angled chrome wrench resting cleanly across base
  const wrench = new THREE.Group();
  wrench.position.set(0.08, 0.055, 0.24);
  wrench.rotation.set(0.08, -0.45, 0.18);
  g.add(wrench);

  const shaft = new THREE.Mesh(createRoundedBoxGeo(0.52, 0.036, 0.068, 0.014, 3), m.chrome);
  wrench.add(shaft);

  const jawRing = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.022, 12, 24, Math.PI * 1.48), m.chrome);
  jawRing.rotation.x = Math.PI / 2;
  jawRing.rotation.z = 0.78;
  jawRing.position.x = 0.28;
  wrench.add(jawRing);

  const boxEnd = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.020, 12, 24), m.chrome);
  boxEnd.rotation.x = Math.PI / 2;
  boxEnd.position.x = -0.27;
  wrench.add(boxEnd);

  return addShadowFlag(g);
}

// 4. أوراق — Structured document folder, stacked white pages & pen
export function buildPapersObject(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const g = new THREE.Group();

  // Back folder sleeve
  const back = new THREE.Mesh(createRoundedBoxGeo(0.54, 0.56, 0.08, 0.028, 4), m.support);
  back.position.set(0, 0.29, -0.08);
  back.rotation.x = -0.12;
  g.add(back);

  // Crisp stacked white pages rising above folder lip
  const pages = new THREE.Mesh(createRoundedBoxGeo(0.46, 0.52, 0.07, 0.012, 3), m.surface);
  pages.position.set(0.01, 0.35, -0.01);
  pages.rotation.x = -0.10;
  g.add(pages);

  // Subtle printed header lines on top page
  const line1 = new THREE.Mesh(createRoundedBoxGeo(0.26, 0.026, 0.01, 0.004, 2), m.deep);
  line1.position.set(0.05, 0.50, 0.028);
  line1.rotation.x = -0.10;
  g.add(line1);
  const line2 = new THREE.Mesh(createRoundedBoxGeo(0.32, 0.020, 0.01, 0.004, 2), m.tint);
  line2.position.set(0.02, 0.44, 0.032);
  line2.rotation.x = -0.10;
  g.add(line2);

  // Front folder pocket
  const front = new THREE.Mesh(createRoundedBoxGeo(0.55, 0.34, 0.05, 0.024, 4), m.deep);
  front.position.set(0, 0.18, 0.06);
  front.rotation.x = -0.08;
  g.add(front);

  // Brand elastic/tab accent on front pocket
  const tab = new THREE.Mesh(createRoundedBoxGeo(0.18, 0.065, 0.022, 0.012, 3), m.brand);
  tab.position.set(-0.12, 0.34, 0.082);
  g.add(tab);

  // Sleek angled pen leaning across the front
  const pen = new THREE.Group();
  pen.position.set(0.16, 0.22, 0.16);
  pen.rotation.set(0.12, 0.18, -0.52);
  g.add(pen);

  const penBody = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.44, 18), m.deep);
  pen.add(penBody);
  const penBand = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.045, 18), m.brand);
  penBand.position.y = 0.06;
  pen.add(penBand);
  const penTip = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.08, 16), m.chrome);
  penTip.rotation.x = Math.PI;
  penTip.position.y = -0.26;
  pen.add(penTip);

  return addShadowFlag(g);
}

// 5. حاجة تانية — Sculpted delivery parcel with brand tape & ribbon bow
export function buildOtherObject(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const g = new THREE.Group();

  // Main parcel box
  const parcel = new THREE.Mesh(createRoundedBoxGeo(0.54, 0.44, 0.46, 0.042, 4), m.kraft);
  parcel.position.set(0, 0.225, 0);
  parcel.rotation.y = 0.28;
  g.add(parcel);

  // Brand sealing tape wrapping across top & front/back
  const tapeX = new THREE.Mesh(createRoundedBoxGeo(0.12, 0.455, 0.475, 0.012, 3), m.brand);
  tapeX.position.set(0, 0.225, 0);
  tapeX.rotation.y = 0.28;
  g.add(tapeX);

  const tapeZ = new THREE.Mesh(createRoundedBoxGeo(0.555, 0.03, 0.11, 0.008, 3), m.brand);
  tapeZ.position.set(0, 0.445, 0);
  tapeZ.rotation.y = 0.28;
  g.add(tapeZ);

  // Crisp shipping label on front face
  const sticker = new THREE.Mesh(createRoundedBoxGeo(0.16, 0.11, 0.012, 0.01, 2), m.surface);
  sticker.position.set(0.14, 0.24, 0.215);
  sticker.rotation.y = 0.28;
  g.add(sticker);

  // Twin neat bow loops on top
  for (const s of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.018, 12, 22), m.deep);
    loop.position.set(s * 0.058, 0.50, 0);
    loop.rotation.y = 0.28 + s * 0.35;
    loop.rotation.z = s * -0.45;
    g.add(loop);
  }

  return addShadowFlag(g);
}

export const CATEGORY_BUILDERS = {
  food: { labelAr: 'أكل', build: buildFoodObject },
  grocery: { labelAr: 'بقالة', build: buildGroceryObject },
  parts: { labelAr: 'قطع غيار', build: buildSparePartsObject },
  papers: { labelAr: 'أوراق', build: buildPapersObject },
  other: { labelAr: 'حاجة تانية', build: buildOtherObject },
};

// Standalone 3D Delivery Box (exact geometry & materials as the kit's motorcycle box)
// Used for M1 (Sending: item shrinks into open box, lid closes with settle, box flies to waiting place)
// and Screen 3 (Waiting for review — box WITHOUT rider assigned!).
export function createStandaloneDeliveryBox(paletteId = 'nile', mode = 'day') {
  const m = getPaletteMats(paletteId, mode);
  const root = new THREE.Group();

  const W = 0.72;
  const H = 0.48;
  const LID_H = 0.125;
  const D = 0.68;

  // Lower box body
  const body = new THREE.Mesh(createRoundedBoxGeo(W, H - 0.05, D, 0.062, 5), m.brand);
  body.position.y = (H - 0.05) * 0.5;
  root.add(body);

  // Dark rubber gasket perimeter walls creating real recessed top cavity
  const wallT = 0.042;
  const wallH = 0.062;
  const wallY = H - 0.014;
  const wFront = new THREE.Mesh(createRoundedBoxGeo(W - 0.02, wallH, wallT, 0.012), m.rubber);
  wFront.position.set(0, wallY, D * 0.5 - wallT * 0.5 - 0.006);
  const wBack = new THREE.Mesh(createRoundedBoxGeo(W - 0.02, wallH, wallT, 0.012), m.rubber);
  wBack.position.set(0, wallY, -(D * 0.5 - wallT * 0.5 - 0.006));
  const wLeft = new THREE.Mesh(createRoundedBoxGeo(wallT, wallH, D - 0.02, 0.012), m.rubber);
  wLeft.position.set(W * 0.5 - wallT * 0.5 - 0.006, wallY, 0);
  const wRight = new THREE.Mesh(createRoundedBoxGeo(wallT, wallH, D - 0.02, 0.012), m.rubber);
  wRight.position.set(-(W * 0.5 - wallT * 0.5 - 0.006), wallY, 0);
  root.add(wFront, wBack, wLeft, wRight);

  // Dark insulated recessed interior floor
  const interior = new THREE.Mesh(createRoundedBoxGeo(W - 0.09, 0.026, D - 0.09, 0.014), m.deep);
  interior.position.y = H - 0.028;
  root.add(interior);

  // Twin metal hinges on rear edge (-Z) so lid opens toward back nicely facing front 3/4 camera!
  for (const s of [-1, 1]) {
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.08, 12), m.gunmetal);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(s * 0.19, H + 0.016, -D * 0.5 - 0.004);
    root.add(hinge);
  }

  // Hinged lid pivoting at rear top edge (-Z)
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, H + 0.016, -D * 0.5 + 0.018);
  root.add(lidPivot);

  const lidMesh = new THREE.Mesh(createRoundedBoxGeo(W + 0.018, LID_H, D + 0.018, 0.056, 5), m.brand);
  lidMesh.position.set(0, LID_H * 0.54, D * 0.5 - 0.018);
  lidPivot.add(lidMesh);

  const lidUnder = new THREE.Mesh(createRoundedBoxGeo(W - 0.06, 0.024, D - 0.06, 0.02), m.deep);
  lidUnder.position.set(0, -0.002, D * 0.5 - 0.018);
  lidPivot.add(lidUnder);

  const lidLatch = new THREE.Mesh(createRoundedBoxGeo(0.105, 0.058, 0.036, 0.01), m.gunmetal);
  lidLatch.position.set(0, 0.032, D - 0.006);
  lidPivot.add(lidLatch);

  // Body latch clasp on front face (+Z)
  const bodyLatch = new THREE.Mesh(createRoundedBoxGeo(0.115, 0.092, 0.038, 0.012), m.gunmetal);
  bodyLatch.position.set(0, H - 0.06, D * 0.5 + 0.012);
  root.add(bodyLatch);

  // Reflective strips matching rider box
  for (const s of [-1, 1]) {
    const sideRef = new THREE.Mesh(createRoundedBoxGeo(0.012, 0.044, D * 0.66, 0.006), m.surface);
    sideRef.position.set(s * (W * 0.5 + 0.002), H * 0.46, 0);
    root.add(sideRef);
  }
  const frontRef = new THREE.Mesh(createRoundedBoxGeo(W * 0.68, 0.040, 0.012, 0.006), m.surface);
  frontRef.position.set(0, H * 0.46, D * 0.5 + 0.002);
  root.add(frontRef);
  for (const s of [-1, 1]) {
    const redRef = new THREE.Mesh(createRoundedBoxGeo(0.14, 0.036, 0.014, 0.006), m.error);
    redRef.position.set(s * 0.20, H * 0.24, D * 0.5 + 0.003);
    root.add(redRef);
  }

  addShadowFlag(root);

  function setLidOpen(amount) {
    const clamped = Math.max(0, Math.min(1, amount));
    lidPivot.rotation.x = -clamped * (72 * Math.PI / 180);
  }

  return { root, lidPivot, setLidOpen, cavityY: H + 0.02 };
}
