// Procedural 3D 150cc Egyptian Utility Motorcycle + Rider + Delivery Box (Three.js)
// Round 2 sculpted refinement: fixed outward normals on torso & fuel tank, full-face aerodynamic helmet
// with chin bar & recessed visor, relaxed forward-leaning posture with bent elbows & unified jacket hem,
// procedural studio softbox environment reflections, and soft studio AO contact shadow.
import * as THREE from 'three';
import { resolveTheme } from './palettes.js';

// ---------- Geometry Helpers ----------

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

function createTube(points, radius, tubularSegments = 20, radialSegments = 10, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, closed);
}

function createTaperedLimbGeo(length, rStart, rEnd, radialSegments = 18) {
  // Smooth continuous tapered cylinder nesting cleanly inside spherical joints (zero pinch seams!)
  const pts = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bulge = 1 + Math.sin(t * Math.PI) * 0.08;
    const r = (rStart + (rEnd - rStart) * t) * bulge;
    pts.push(new THREE.Vector2(r, t * length));
  }
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted slim fuel tank with realistic concave knee dents — verified OUTWARD normals!
function createFuelTankGeo() {
  const length = 0.44;
  const slices = 26;
  const rings = 28;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= slices; i++) {
    const u = i / slices; // 0 = rear (meets seat), 1 = front (near steering head)
    const z = (u - 0.5) * length;

    // Classic CG150 teardrop profile: slim waist at rear, fuller rounded shoulders up front
    const env = Math.sin(Math.pow(u, 0.76) * Math.PI);
    const halfW = 0.022 + 0.112 * Math.pow(Math.max(0.0001, env), 0.62) * (0.72 + 0.40 * u);
    const topY = 0.015 + 0.102 * Math.pow(Math.max(0.0001, Math.sin(Math.pow(u, 0.70) * Math.PI)), 0.65) + u * 0.022;
    const botY = -0.048 * Math.pow(Math.max(0.0001, env), 0.45);

    // Concave knee dents along lower-rear flanks (u in 0.12..0.58)
    const dentU = u >= 0.12 && u <= 0.58 ? Math.sin(((u - 0.12) / 0.46) * Math.PI) : 0;
    const dentStrength = dentU * 0.032;

    for (let j = 0; j <= rings; j++) {
      const v = j / rings;
      const theta = v * Math.PI * 2; // 0 = top (+Y), PI/2 = +X, PI = bottom (-Y), 3PI/2 = -X
      const sx = Math.sin(theta);
      const cy = Math.cos(theta);

      const sideFactor = Math.sign(sx) * Math.pow(Math.abs(sx), 0.84);
      let x = sideFactor * halfW;
      let y = cy >= 0 ? Math.pow(cy, 0.82) * topY : -Math.pow(-cy, 0.76) * Math.abs(botY);

      // Smooth concave knee indent on mid-lower side flanks
      const sideMask = Math.pow(Math.abs(sx), 2.0) * Math.exp(-Math.pow((cy + 0.10) / 0.46, 2));
      x -= Math.sign(sx) * dentStrength * sideMask;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  // Winding check at theta=0 (top, normal should be +Y):
  // a=(i,j), b=(i+1,j) (+Z), d=(i,j+1) (+X). (+Z) x (+X) = +Y (OUTWARD!) -> (a, b, d) and (b, c, d)
  for (let i = 0; i < slices; i++) {
    for (let j = 0; j < rings; j++) {
      const a = i * (rings + 1) + j;
      const b = a + rings + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted curved mudguard with double-sided shell thickness
function createFenderGeo(radius, width, thickness, startAngle, endAngle, segs = 22) {
  const positions = [];
  const indices = [];
  const crossSteps = 10;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = startAngle + (endAngle - startAngle) * t;
    const cy = Math.cos(ang);
    const sz = Math.sin(ang);
    const endTaper = 0.76 + 0.24 * Math.sin(t * Math.PI);
    const hw = width * 0.5 * endTaper;

    for (let j = 0; j <= crossSteps; j++) {
      const u = j / crossSteps;
      const a = (u - 0.5) * Math.PI;
      const x = Math.sin(a) * hw;
      const archR = radius + Math.cos(a) * thickness - thickness * 0.3;
      positions.push(x, cy * archR, sz * archR);
    }
  }

  const stride = crossSteps + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < crossSteps; j++) {
      const a = i * stride + j;
      const b = a + stride;
      indices.push(a, b, a + 1);
      indices.push(b, b + 1, a + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createCoilSpringGeo(radius, height, turns = 7, wireRadius = 0.0052) {
  const pts = [];
  const steps = turns * 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius, t * height, Math.sin(ang) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, steps, wireRadius, 6, false);
}

// Sculpted rider jacket torso — CLOSED top/bottom caps & verified OUTWARD normals!
function createTorsoGeo() {
  const slices = 20;
  const rings = 28;
  const positions = [];
  const indices = [];

  // Profile runs from lower jacket hem (y = -0.04) smoothly through waist, chest, broad shoulders, to collar (y = 0.46)
  for (let i = 0; i <= slices; i++) {
    const u = i / slices;
    const y = -0.04 + u * 0.50;

    let rx, rz, zShift;
    if (u === 0) {
      rx = 0.002;
      rz = 0.002;
      zShift = 0.0;
    } else if (u === 1) {
      rx = 0.002;
      rz = 0.002;
      zShift = 0.092;
    } else if (u < 0.14) {
      // Rounded lower jacket hem wrapping hips cleanly
      const k = u / 0.14;
      rx = 0.146 * Math.sin(k * Math.PI * 0.5);
      rz = 0.114 * Math.sin(k * Math.PI * 0.5);
      zShift = k * 0.012;
    } else if (u < 0.78) {
      // Natural slightly curved back & broad upper chest
      const k = (u - 0.14) / 0.64;
      rx = 0.140 + Math.sin(k * Math.PI * 0.78) * 0.056;
      rz = 0.110 + Math.sin(k * Math.PI * 0.70) * 0.028;
      // Natural spine curve: slight hunch forward at upper back
      zShift = 0.012 + k * 0.072 + Math.sin(k * Math.PI) * 0.012;
    } else {
      // Smooth trapezius/shoulder slope into collar
      const k = (u - 0.78) / 0.22;
      const s = Math.cos(k * Math.PI * 0.5);
      rx = 0.068 + (0.184 - 0.068) * s;
      rz = 0.064 + (0.128 - 0.064) * s;
      zShift = 0.084 + k * 0.012;
    }

    for (let j = 0; j <= rings; j++) {
      const theta = (j / rings) * Math.PI * 2; // 0 = front (+Z), PI/2 = left (+X), PI = back (-Z)
      const sx = Math.sin(theta);
      const cz = Math.cos(theta);
      const x = Math.sign(sx) * Math.pow(Math.abs(sx), 0.86) * rx;
      // Slightly fuller back contour, tailored chest front
      const zScale = cz < 0 ? 1.04 : 0.96;
      const z = cz * rz * zScale + zShift;
      positions.push(x, y, z);
    }
  }

  // Winding check at theta=0 (front, normal must be +Z):
  // a=(i,j), b=(i+1,j) (+Y), d=(i,j+1) (+X). (+X) x (+Y) = +Z (OUTWARD!) -> (a, d, b) and (b, d, c)
  const stride = rings + 1;
  for (let i = 0; i < slices; i++) {
    for (let j = 0; j < rings; j++) {
      const a = i * stride + j;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted aerodynamic full-face commuter motorcycle helmet (+15% exaggerated for 44px readability)
function createHelmetShellGeo(scale = 1.15) {
  const geo = new THREE.SphereGeometry(0.118 * scale, 32, 26);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / (0.118 * scale);
    const ny = v.y / (0.118 * scale);
    const nz = v.z / (0.118 * scale);

    // Classic streamlined street helmet proportions
    v.x *= 0.90;
    v.y *= 0.98;
    v.z *= 1.14;

    // Distinct sculpted chin-bar extending forward below eye level
    if (nz > 0.15 && ny < 0.05) {
      const chinMask = Math.pow(Math.max(0, nz - 0.15) / 0.85, 1.2) * Math.max(0, (0.05 - ny) / 0.95);
      v.z += chinMask * 0.044 * scale;
      v.y -= chinMask * 0.014 * scale;
      // Taper chin slightly narrower toward nose
      v.x *= 1 - chinMask * 0.16;
    }

    // Subtle recessed eyeport brow above visor
    if (nz > 0.45 && ny > 0.04 && ny < 0.42) {
      const eyeMask = Math.sin(((ny - 0.04) / 0.38) * Math.PI) * Math.max(0, (nz - 0.45) / 0.55);
      v.z -= eyeMask * 0.012 * scale;
    }

    // Subtle aerodynamic rear spoiler ridge
    if (nz < -0.25 && ny > -0.25 && ny < 0.35) {
      const rearMask = Math.exp(-Math.pow((ny - 0.04) / 0.28, 2)) * Math.max(0, (-nz - 0.25) / 0.75);
      v.z -= rearMask * 0.016 * scale;
    }

    // Tuck base rim cleanly around neck
    if (ny < -0.68) {
      const bot = (-ny - 0.68) / 0.32;
      v.y += bot * 0.022 * scale;
      v.x *= 1 - bot * 0.12;
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Analytical 2-bone IK solver
function solveTwoBoneIK(root, target, len1, len2, poleDir) {
  const toTarget = new THREE.Vector3().subVectors(target, root);
  let dist = toTarget.length();
  const minD = Math.abs(len1 - len2) + 0.008;
  const maxD = len1 + len2 - 0.006;
  dist = Math.max(minD, Math.min(maxD, dist));

  const dir = toTarget.clone().normalize();
  const bendAxis = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir));
  if (bendAxis.lengthSq() < 1e-6) bendAxis.set(0, 0, 1);
  bendAxis.normalize();

  const cosAngle = (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist);
  const clampedCos = Math.max(-1, Math.min(1, cosAngle));
  const sinAngle = Math.sqrt(Math.max(0, 1 - clampedCos * clampedCos));

  return root
    .clone()
    .addScaledVector(dir, len1 * clampedCos)
    .addScaledVector(bendAxis, len1 * sinAngle);
}

function orientMeshBetween(mesh, a, b) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  mesh.position.copy(a);
  if (len > 1e-5) {
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }
  mesh.scale.set(1, len, 1);
}

// ---------- Soft Procedural Studio Contact Shadow Texture ----------

function createContactShadowTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  // PlaneGeometry(1.05, 2.00) rotated -PI/2 around X at (0, 0.002, 0):
  //   worldZ = (cy / size - 0.5) * 2.00  =>  cy / size = 0.5 + worldZ / 2.00
  //   Rear axle z = -0.65 -> cy = 0.175 * size
  //   Engine    z = -0.02 -> cy = 0.490 * size
  //   Front axle z = +0.65 -> cy = 0.825 * size
  const drawSoftOval = (cx, cy, rx, ry, alpha, midStop = 0.48) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0.0, 0, 0, 1);
    g.addColorStop(0, `rgba(6, 14, 18, ${alpha})`);
    g.addColorStop(midStop, `rgba(6, 14, 18, ${alpha * 0.42})`);
    g.addColorStop(1, 'rgba(6, 14, 18, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Grounded outer ambient occlusion hugging wheelbase + tire contact patches (clearly visible on road)
  drawSoftOval(size * 0.5, size * 0.49, size * 0.27, size * 0.43, 0.34, 0.54);
  // Soft engine & crankcase contact shadow directly underneath center chassis
  drawSoftOval(size * 0.5, size * 0.49, size * 0.18, size * 0.29, 0.56, 0.48);
  // Crisp-soft contact shadow directly under rear tire patch (z = -0.65)
  drawSoftOval(size * 0.5, size * 0.175, size * 0.15, size * 0.18, 0.44, 0.52);
  drawSoftOval(size * 0.5, size * 0.175, size * 0.088, size * 0.125, 0.78, 0.44);
  // Crisp-soft contact shadow directly under front tire patch (z = +0.65)
  drawSoftOval(size * 0.5, size * 0.825, size * 0.14, size * 0.17, 0.42, 0.52);
  drawSoftOval(size * 0.5, size * 0.825, size * 0.082, size * 0.12, 0.74, 0.44);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// ---------- Procedural Studio Softbox Environment Map (for realistic helmet/tank/chrome gloss) ----------

function createStudioEnvMap(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  // Clean neutral studio cyclorama so glossy/clearcoat surfaces never pick up dark blue-grey muddiness
  envScene.background = new THREE.Color(0xaeb5ba);

  // Overhead studio softbox
  const topBox = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  );
  topBox.position.set(0, 5, 0);
  topBox.rotation.x = Math.PI / 2;
  envScene.add(topBox);

  // Neutral-warm key softbox (front-right)
  const keyBox = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 3.5),
    new THREE.MeshBasicMaterial({ color: 0xfffaf0, side: THREE.DoubleSide })
  );
  keyBox.position.set(4.5, 2.8, 3.8);
  keyBox.lookAt(0, 0, 0);
  envScene.add(keyBox);

  // Clean soft fill strip (left)
  const fillBox = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 3),
    new THREE.MeshBasicMaterial({ color: 0xe6f0fa, side: THREE.DoubleSide })
  );
  fillBox.position.set(-5, 2.2, 1.2);
  fillBox.lookAt(0, 0, 0);
  envScene.add(fillBox);

  // Crisp rim light strip (rear)
  const rimBox = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 2),
    new THREE.MeshBasicMaterial({ color: 0xfff7e8, side: THREE.DoubleSide })
  );
  rimBox.position.set(0, 3, -5);
  rimBox.lookAt(0, 0, 0);
  envScene.add(rimBox);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

// ---------- Spoked Wheel Builder ----------

function buildSpokedWheel(mats, { outerRadius = 0.30, tireTube = 0.056, isRear = false } = {}) {
  const wheel = new THREE.Group();
  const rimRadius = outerRadius - tireTube;

  // Tire (outer radius = rimRadius + tireTube = 0.300m -> touches y = 0.000 exactly)
  const tireGeo = new THREE.TorusGeometry(rimRadius, tireTube, 20, 44);
  tireGeo.rotateY(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheel.add(tire);

  // Chrome outer rim hoop
  const rimInner = rimRadius - tireTube * 0.72;
  const rimRingGeo = new THREE.TorusGeometry(rimInner, 0.016, 12, 36);
  rimRingGeo.rotateY(Math.PI / 2);
  const rim = new THREE.Mesh(rimRingGeo, mats.chrome);
  rim.castShadow = true;
  wheel.add(rim);

  // Brake drum hub (lathe)
  const hubW = isRear ? 0.056 : 0.048;
  const hubR = isRear ? 0.068 : 0.058;
  const hubPts = [
    new THREE.Vector2(0.014, -hubW),
    new THREE.Vector2(hubR * 0.85, -hubW),
    new THREE.Vector2(hubR, -hubW * 0.7),
    new THREE.Vector2(hubR * 0.72, -hubW * 0.3),
    new THREE.Vector2(hubR * 0.72, hubW * 0.3),
    new THREE.Vector2(hubR, hubW * 0.7),
    new THREE.Vector2(hubR * 0.85, hubW),
    new THREE.Vector2(0.014, hubW),
  ];
  const hubGeo = new THREE.LatheGeometry(hubPts, 20);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, mats.alloy);
  hub.castShadow = true;
  wheel.add(hub);

  // Axle bolt
  const axleGeo = new THREE.CylinderGeometry(0.014, 0.014, hubW * 2.45, 12);
  axleGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(axleGeo, mats.gunmetal));

  // 18 crossed wire spokes
  const spokeCount = 18;
  const spokeGeo = new THREE.CylinderGeometry(0.0024, 0.0024, 1, 6);
  spokeGeo.translate(0, 0.5, 0);
  for (let i = 0; i < spokeCount; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const a1 = (i / spokeCount) * Math.PI * 2;
    const a2 = a1 + side * 0.34;
    const p1 = new THREE.Vector3(side * hubW * 0.78, Math.cos(a1) * (hubR * 0.85), Math.sin(a1) * (hubR * 0.85));
    const p2 = new THREE.Vector3(side * 0.008, Math.cos(a2) * rimInner, Math.sin(a2) * rimInner);
    const sp = new THREE.Mesh(spokeGeo, mats.chrome);
    orientMeshBetween(sp, p1, p2);
    wheel.add(sp);
  }

  if (isRear) {
    const sprocketGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.007, 24);
    sprocketGeo.rotateZ(Math.PI / 2);
    const sprocket = new THREE.Mesh(sprocketGeo, mats.gunmetal);
    sprocket.position.x = hubW + 0.01;
    wheel.add(sprocket);
  } else {
    const discGeo = new THREE.CylinderGeometry(0.105, 0.105, 0.005, 24);
    discGeo.rotateZ(Math.PI / 2);
    const disc = new THREE.Mesh(discGeo, mats.alloy);
    disc.position.x = -hubW - 0.006;
    wheel.add(disc);
  }

  return wheel;
}

// ---------- Material Factory ----------

function createMaterials(theme) {
  const r = theme.rider;
  const mat = (hex, opts = {}) =>
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(hex),
      roughness: 0.5,
      metalness: 0.04,
      envMapIntensity: 0.75,
      ...opts,
    });

  return {
    box: mat(r.box, { roughness: 0.54, metalness: 0.0, specularIntensity: 0.22, clearcoat: 0.0, envMapIntensity: 0.16 }),
    boxLid: mat(r.boxLid, { roughness: 0.50, metalness: 0.0, specularIntensity: 0.24, clearcoat: 0.0, envMapIntensity: 0.16 }),
    boxInterior: mat(r.frame, { roughness: 0.85, metalness: 0.02, envMapIntensity: 0.2 }),
    boxSeam: mat(r.tire, { roughness: 0.82, metalness: 0.02, envMapIntensity: 0.25 }),
    boxLatch: mat(r.boxLatch, { roughness: 0.32, metalness: 0.72, envMapIntensity: 1.0 }),
    boxReflector: mat(r.boxReflector, { roughness: 0.20, metalness: 0.15, emissive: new THREE.Color(r.boxReflector), emissiveIntensity: 0.08 }),
    boxReflectorRear: mat(r.boxReflectorRear, { roughness: 0.22, metalness: 0.1, emissive: new THREE.Color(r.boxReflectorRear), emissiveIntensity: 0.14 }),

    jacket: mat(r.jacket, { roughness: 0.88, metalness: 0.0, sheen: 0.32, sheenRoughness: 0.75, envMapIntensity: 0.35 }),
    jacketTrim: mat(r.jacketTrim, { roughness: 0.82, metalness: 0.0, envMapIntensity: 0.3 }),
    trousers: mat(r.trousers, { roughness: 0.88, metalness: 0.0, envMapIntensity: 0.25 }),
    gloves: mat(r.gloves, { roughness: 0.72, metalness: 0.04, envMapIntensity: 0.4 }),
    shoes: mat(r.shoes, { roughness: 0.70, metalness: 0.04, envMapIntensity: 0.4 }),
    sole: mat(r.helmetShell, { roughness: 0.82, metalness: 0.0, envMapIntensity: 0.3 }),

    helmetShell: mat(r.helmetShell, { roughness: 0.14, metalness: 0.04, clearcoat: 0.95, clearcoatRoughness: 0.08, envMapIntensity: 1.05 }),
    helmetStripe: mat(r.helmetStripe, { roughness: 0.20, metalness: 0.05, clearcoat: 0.85, clearcoatRoughness: 0.12, envMapIntensity: 0.95 }),
    helmetVisor: mat(r.helmetVisor, { roughness: 0.06, metalness: 0.20, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.25 }),

    frame: mat(r.frame, { roughness: 0.34, metalness: 0.35, envMapIntensity: 0.85 }),
    tank: mat(r.tank, { roughness: 0.15, metalness: 0.18, clearcoat: 0.92, clearcoatRoughness: 0.09, envMapIntensity: 1.15 }),
    tankAccent: mat(r.tankAccent, { roughness: 0.22, metalness: 0.10, clearcoat: 0.65 }),
    fender: mat(r.fender, { roughness: 0.24, metalness: 0.22, clearcoat: 0.65, side: THREE.DoubleSide }),
    seat: mat(r.seat, { roughness: 0.82, metalness: 0.02, envMapIntensity: 0.35 }),
    tire: mat(r.tire, { roughness: 0.88, metalness: 0.02, envMapIntensity: 0.25 }),
    alloy: mat(r.rim, { roughness: 0.30, metalness: 0.82, envMapIntensity: 1.1 }),
    chrome: mat(r.chrome, { roughness: 0.14, metalness: 0.94, envMapIntensity: 1.25 }),
    gunmetal: mat(r.engineBlock, { roughness: 0.42, metalness: 0.68, envMapIntensity: 0.85 }),
    engineFins: mat(r.engineFins, { roughness: 0.34, metalness: 0.78, envMapIntensity: 1.0 }),
    rack: mat(r.rack, { roughness: 0.40, metalness: 0.62, envMapIntensity: 0.85 }),
    headlightHousing: mat(r.headlightHousing, { roughness: 0.20, metalness: 0.25, clearcoat: 0.75 }),
    headlightReflector: mat(r.chrome, { roughness: 0.12, metalness: 0.95, envMapIntensity: 1.2 }),
    headlightLens: mat(r.headlightLens, {
      roughness: 0.10,
      metalness: 0.05,
      clearcoat: 1.0,
      emissive: new THREE.Color(r.headlightLens),
      emissiveIntensity: 0.22,
    }),
    tailLight: mat(r.tailLight, {
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.8,
      emissive: new THREE.Color(r.tailLight),
      emissiveIntensity: 0.48,
    }),
    turnSignal: mat(r.turnSignal, {
      roughness: 0.20,
      metalness: 0.05,
      clearcoat: 0.7,
      emissive: new THREE.Color(r.turnSignal),
      emissiveIntensity: 0.18,
    }),
  };
}

// ---------- Main Motorcycle + Rider Assembly ----------

export function createRiderRig(paletteId = 'nile', mode = 'day') {
  const theme = resolveTheme(paletteId, mode);
  const mats = createMaterials(theme);

  const root = new THREE.Group();
  root.name = 'RiderRoot';

  // Tight soft contact shadow under wheels and engine (rotates with bike heading, stays flat on y = 0.002)
  const aoTex = createContactShadowTexture();
  const aoMat = new THREE.MeshBasicMaterial({
    map: aoTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.90,
  });
  const aoPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.00), aoMat);
  aoPlane.rotation.x = -Math.PI / 2;
  aoPlane.position.set(0, 0.002, 0.0);
  aoPlane.name = 'ContactAOPlane';
  aoPlane.layers.enable(1);
  root.add(aoPlane);

  // Whole bike leans around ground contact line (y = 0, axis = Z)
  const leanGroup = new THREE.Group();
  leanGroup.name = 'LeanGroup';
  root.add(leanGroup);

  const chassis = new THREE.Group();
  chassis.name = 'ChassisGroup';
  leanGroup.add(chassis);

  const REAR_AXLE_Z = -0.65;
  const FRONT_AXLE_Z = 0.65;
  const AXLE_Y = 0.30;
  const SWINGARM_PIVOT = new THREE.Vector3(0, 0.32, -0.22);

  // --- 1. REAR WHEEL & SWINGARM ---
  const rearWheelHolder = new THREE.Group();
  rearWheelHolder.position.set(0, AXLE_Y, REAR_AXLE_Z);
  leanGroup.add(rearWheelHolder);

  const rearWheel = buildSpokedWheel(mats, { outerRadius: 0.30, tireTube: 0.058, isRear: true });
  rearWheelHolder.add(rearWheel);

  const swingarmGroup = new THREE.Group();
  swingarmGroup.position.copy(SWINGARM_PIVOT);
  leanGroup.add(swingarmGroup);

  const swingLen = SWINGARM_PIVOT.z - REAR_AXLE_Z;
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(
      createTube(
        [
          [side * 0.088, 0, 0],
          [side * 0.108, -0.008, -swingLen * 0.48],
          [side * 0.112, -0.02, -swingLen],
        ],
        0.017,
        14,
        8
      ),
      mats.frame
    );
    arm.castShadow = true;
    swingarmGroup.add(arm);
  }
  const chainGuard = new THREE.Mesh(createRoundedBoxGeo(0.026, 0.068, 0.42, 0.01), mats.frame);
  chainGuard.position.set(0.118, 0.016, -swingLen * 0.52);
  swingarmGroup.add(chainGuard);

  // --- 2. MAIN TUBULAR FRAME ---
  const frameGroup = new THREE.Group();
  chassis.add(frameGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.13, 14), mats.frame);
  neck.position.set(0, 0.805, 0.378);
  neck.rotation.x = 26 * (Math.PI / 180);
  frameGroup.add(neck);

  const backbone = new THREE.Mesh(
    createTube(
      [
        [0, 0.81, 0.36],
        [0, 0.76, 0.14],
        [0, 0.67, -0.14],
        [0, 0.34, -0.22],
      ],
      0.021,
      18,
      10
    ),
    mats.frame
  );
  backbone.castShadow = true;
  frameGroup.add(backbone);

  for (const side of [-1, 1]) {
    const cradle = new THREE.Mesh(
      createTube(
        [
          [side * 0.028, 0.77, 0.36],
          [side * 0.068, 0.52, 0.25],
          [side * 0.075, 0.25, 0.12],
          [side * 0.075, 0.24, -0.14],
          [side * 0.082, 0.34, -0.22],
          [side * 0.088, 0.66, -0.16],
        ],
        0.015,
        22,
        8
      ),
      mats.frame
    );
    cradle.castShadow = true;
    frameGroup.add(cradle);

    const subRail = new THREE.Mesh(
      createTube(
        [
          [side * 0.088, 0.67, -0.14],
          [side * 0.098, 0.69, -0.40],
          [side * 0.098, 0.70, -0.66],
        ],
        0.014,
        14,
        8
      ),
      mats.frame
    );
    subRail.castShadow = true;
    frameGroup.add(subRail);

    const brace = new THREE.Mesh(
      createTube(
        [
          [side * 0.088, 0.35, -0.23],
          [side * 0.096, 0.68, -0.56],
        ],
        0.012,
        10,
        8
      ),
      mats.frame
    );
    frameGroup.add(brace);

    // Classic CG150 sculpted side cover panel
    const sideCover = new THREE.Mesh(createRoundedBoxGeo(0.036, 0.165, 0.23, 0.016), mats.frame);
    sideCover.position.set(side * 0.096, 0.56, -0.21);
    sideCover.rotation.x = -0.16;
    sideCover.castShadow = true;
    frameGroup.add(sideCover);

    // Twin rear coil-over shocks
    const shockTop = new THREE.Vector3(side * 0.118, 0.68, -0.56);
    const shockBot = new THREE.Vector3(side * 0.118, 0.32, -0.62);
    const shockLen = shockTop.distanceTo(shockBot);
    const shockGroup = new THREE.Group();
    const shockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, shockLen, 8), mats.gunmetal);
    shockRod.position.y = shockLen * 0.5;
    shockGroup.add(shockRod);
    const spring = new THREE.Mesh(createCoilSpringGeo(0.021, shockLen * 0.72, 7, 0.0052), mats.chrome);
    spring.position.y = shockLen * 0.14;
    shockGroup.add(spring);
    shockGroup.position.copy(shockBot);
    shockGroup.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3().subVectors(shockTop, shockBot).normalize()
    );
    frameGroup.add(shockGroup);

    // Footpeg bar & rubber peg (slightly rearset for natural CG150 riding triangle & exhaust clearance)
    const pegBar = new THREE.Mesh(
      createTube(
        [
          [side * 0.075, 0.255, -0.045],
          [side * 0.165, 0.282, -0.045],
          [side * 0.228, 0.290, -0.045],
        ],
        0.011,
        8,
        8
      ),
      mats.gunmetal
    );
    frameGroup.add(pegBar);
    const pegRubber = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.082, 10), mats.tire);
    pegRubber.rotation.z = Math.PI / 2;
    pegRubber.position.set(side * 0.218, 0.290, -0.045);
    frameGroup.add(pegRubber);
  }

  // --- 3. EXPOSED 150CC AIR-COOLED ENGINE WITH COOLING FINS ---
  const engineGroup = new THREE.Group();
  chassis.add(engineGroup);

  const crankCase = new THREE.Mesh(createRoundedBoxGeo(0.195, 0.17, 0.24, 0.045), mats.gunmetal);
  crankCase.position.set(0, 0.34, 0.02);
  crankCase.castShadow = true;
  engineGroup.add(crankCase);

  for (const side of [-1, 1]) {
    const coverGeo = new THREE.CylinderGeometry(0.068, 0.074, 0.036, 20);
    coverGeo.rotateZ(Math.PI / 2);
    const cover = new THREE.Mesh(coverGeo, mats.alloy);
    cover.position.set(side * 0.105, 0.33, 0.01);
    cover.castShadow = true;
    engineGroup.add(cover);
  }

  const cylGroup = new THREE.Group();
  cylGroup.position.set(0, 0.42, 0.08);
  cylGroup.rotation.x = 0.14;
  engineGroup.add(cylGroup);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.056, 0.19, 18), mats.gunmetal);
  barrel.position.y = 0.095;
  barrel.castShadow = true;
  cylGroup.add(barrel);

  for (let i = 0; i < 9; i++) {
    const finW = i >= 6 ? 0.155 : 0.136 + i * 0.0025;
    const finD = i >= 6 ? 0.165 : 0.142 + i * 0.003;
    const fin = new THREE.Mesh(createRoundedBoxGeo(finW, 0.007, finD, 0.003), mats.engineFins);
    fin.position.y = 0.022 + i * 0.021;
    fin.castShadow = true;
    cylGroup.add(fin);
  }

  const rocker = new THREE.Mesh(createRoundedBoxGeo(0.118, 0.038, 0.13, 0.016), mats.alloy);
  rocker.position.y = 0.21;
  cylGroup.add(rocker);

  const carb = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.075, 12), mats.alloy);
  carb.position.set(0, 0.51, -0.05);
  engineGroup.add(carb);

  // --- 4. EXHAUST ON RIGHT SIDE (-X) ---
  const exhaustPipe = new THREE.Mesh(
    createTube(
      [
        [-0.02, 0.56, 0.16],
        [-0.09, 0.44, 0.22],
        [-0.135, 0.26, 0.14],
        [-0.148, 0.24, -0.14],
        [-0.162, 0.29, -0.34],
      ],
      0.019,
      26,
      10
    ),
    mats.chrome
  );
  exhaustPipe.castShadow = true;
  chassis.add(exhaustPipe);

  const mufPts = [
    new THREE.Vector2(0.020, 0.0),
    new THREE.Vector2(0.044, 0.08),
    new THREE.Vector2(0.049, 0.36),
    new THREE.Vector2(0.046, 0.46),
    new THREE.Vector2(0.036, 0.49),
    new THREE.Vector2(0.022, 0.49),
  ];
  const mufGeo = new THREE.LatheGeometry(mufPts, 20);
  mufGeo.rotateX(-Math.PI / 2);
  const muffler = new THREE.Mesh(mufGeo, mats.chrome);
  muffler.position.set(-0.165, 0.295, -0.32);
  muffler.rotation.x = 0.15;
  muffler.castShadow = true;
  chassis.add(muffler);

  const endCap = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.025, 12), mats.tire);
  endCap.rotation.x = Math.PI / 2 + 0.15;
  endCap.position.set(-0.165, 0.368, -0.805);
  chassis.add(endCap);

  // --- 5. SLIM FUEL TANK WITH KNEE DENTS (verified outward normals!) ---
  const tank = new THREE.Mesh(createFuelTankGeo(), mats.tank);
  tank.position.set(0, 0.745, 0.175);
  tank.castShadow = true;
  tank.receiveShadow = true;
  chassis.add(tank);

  for (const side of [-1, 1]) {
    const badge = new THREE.Mesh(createRoundedBoxGeo(0.008, 0.022, 0.16, 0.004), mats.tankAccent);
    badge.position.set(side * 0.118, 0.795, 0.21);
    badge.rotation.y = side * -0.18;
    chassis.add(badge);
  }

  const fuelCap = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.033, 0.016, 18), mats.chrome);
  fuelCap.position.set(0, 0.872, 0.22);
  fuelCap.rotation.x = -0.14;
  chassis.add(fuelCap);

  // --- 6. LONG FLAT UTILITY BENCH SEAT ---
  const seatBase = new THREE.Mesh(createRoundedBoxGeo(0.24, 0.088, 0.56, 0.036), mats.seat);
  seatBase.position.set(0, 0.742, -0.245);
  seatBase.rotation.x = 0.025;
  seatBase.castShadow = true;
  seatBase.receiveShadow = true;
  chassis.add(seatBase);

  const seatNose = new THREE.Mesh(createRoundedBoxGeo(0.19, 0.068, 0.11, 0.03), mats.seat);
  seatNose.position.set(0, 0.748, 0.02);
  seatNose.rotation.x = -0.22;
  chassis.add(seatNose);

  // --- 7. REAR MUDGUARD, TAIL LIGHT & STEEL RACK ---
  const rearFender = new THREE.Mesh(
    createFenderGeo(0.326, 0.145, 0.026, -Math.PI * 0.44, Math.PI * 0.18, 22),
    mats.fender
  );
  rearFender.position.set(0, AXLE_Y, REAR_AXLE_Z);
  rearFender.castShadow = true;
  chassis.add(rearFender);

  const flap = new THREE.Mesh(createRoundedBoxGeo(0.11, 0.11, 0.012, 0.005), mats.tire);
  flap.position.set(0, 0.47, -0.96);
  flap.rotation.x = 0.32;
  chassis.add(flap);

  const tailHousing = new THREE.Mesh(createRoundedBoxGeo(0.105, 0.056, 0.044, 0.012), mats.frame);
  tailHousing.position.set(0, 0.655, -0.925);
  chassis.add(tailHousing);

  const tailLens = new THREE.Mesh(createRoundedBoxGeo(0.092, 0.046, 0.024, 0.009), mats.tailLight);
  tailLens.position.set(0, 0.655, -0.946);
  chassis.add(tailLens);

  for (const side of [-1, 1]) {
    const rSignal = new THREE.Mesh(createRoundedBoxGeo(0.032, 0.028, 0.028, 0.008), mats.turnSignal);
    rSignal.position.set(side * 0.105, 0.655, -0.925);
    chassis.add(rSignal);
  }

  // Rear steel carrier rack
  const rackGroup = new THREE.Group();
  chassis.add(rackGroup);
  const rackLoop = new THREE.Mesh(
    createTube(
      [
        [-0.16, 0.772, -0.45],
        [-0.16, 0.772, -0.86],
        [0.16, 0.772, -0.86],
        [0.16, 0.772, -0.45],
        [-0.16, 0.772, -0.45],
      ],
      0.012,
      20,
      8
    ),
    mats.rack
  );
  rackGroup.add(rackLoop);

  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(
      createTube(
        [
          [side * 0.118, 0.67, -0.58],
          [side * 0.155, 0.77, -0.81],
        ],
        0.011,
        8,
        8
      ),
      mats.rack
    );
    rackGroup.add(strut);
    const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.32, 8), mats.rack);
    crossBar.rotation.z = Math.PI / 2;
    crossBar.position.set(0, 0.772, -0.57 - (side > 0 ? 0.15 : 0));
    rackGroup.add(crossBar);
  }

  // --- 8. DELIVERY BOX (+15% readable, balanced proportions, rounded edges, lid seam, latch, reflectors) ---
  const BOX_W = 0.45;
  const BOX_H = 0.31;
  const LID_H = 0.078;
  const BOX_D = 0.43;
  const BOX_Z = -0.64;
  const BOX_BASE_Y = 0.784;

  const boxGroup = new THREE.Group();
  boxGroup.position.set(0, BOX_BASE_Y, BOX_Z);
  chassis.add(boxGroup);

  // Lower box body (recessed top cavity with 4-wall dark rubber perimeter lip)
  const boxBody = new THREE.Mesh(createRoundedBoxGeo(BOX_W, BOX_H - 0.032, BOX_D, 0.040, 5), mats.box);
  boxBody.position.y = (BOX_H - 0.032) * 0.5;
  boxBody.castShadow = true;
  boxBody.receiveShadow = true;
  boxGroup.add(boxBody);

  // Dark rubber perimeter gasket walls creating a real recessed cavity at top of box
  const wallT = 0.026;
  const wallH = 0.040;
  const wallY = BOX_H - 0.008;
  const wFront = new THREE.Mesh(createRoundedBoxGeo(BOX_W - 0.014, wallH, wallT, 0.008), mats.boxSeam);
  wFront.position.set(0, wallY, BOX_D * 0.5 - wallT * 0.5 - 0.004);
  const wBack = new THREE.Mesh(createRoundedBoxGeo(BOX_W - 0.014, wallH, wallT, 0.008), mats.boxSeam);
  wBack.position.set(0, wallY, -(BOX_D * 0.5 - wallT * 0.5 - 0.004));
  const wLeft = new THREE.Mesh(createRoundedBoxGeo(wallT, wallH, BOX_D - 0.014, 0.008), mats.boxSeam);
  wLeft.position.set(BOX_W * 0.5 - wallT * 0.5 - 0.004, wallY, 0);
  const wRight = new THREE.Mesh(createRoundedBoxGeo(wallT, wallH, BOX_D - 0.014, 0.008), mats.boxSeam);
  wRight.position.set(-(BOX_W * 0.5 - wallT * 0.5 - 0.004), wallY, 0);
  boxGroup.add(wFront, wBack, wLeft, wRight);

  // Dark recessed insulated interior compartment (sits cleanly ABOVE boxBody top inside the 4 walls!)
  const interiorFloor = new THREE.Mesh(createRoundedBoxGeo(BOX_W - 0.056, 0.016, BOX_D - 0.056, 0.010), mats.boxInterior);
  interiorFloor.position.y = BOX_H - 0.018;
  boxGroup.add(interiorFloor);

  const linerInset = new THREE.Mesh(createRoundedBoxGeo(BOX_W - 0.11, 0.010, BOX_D - 0.11, 0.008), mats.gunmetal);
  linerInset.position.y = BOX_H - 0.010;
  boxGroup.add(linerInset);

  // Twin metal hinge barrels on the front edge of the box
  for (const side of [-1, 1]) {
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.052, 10), mats.boxLatch);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(side * 0.12, BOX_H + 0.010, BOX_D * 0.5 + 0.002);
    boxGroup.add(hinge);
  }

  // Hinged lid (pivots cleanly at front top edge)
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, BOX_H + 0.010, BOX_D * 0.5 - 0.012);
  boxGroup.add(lidPivot);

  const lidMesh = new THREE.Mesh(createRoundedBoxGeo(BOX_W + 0.012, LID_H, BOX_D + 0.012, 0.036, 5), mats.boxLid);
  lidMesh.position.set(0, LID_H * 0.54, -(BOX_D * 0.5 - 0.012));
  lidMesh.castShadow = true;
  lidMesh.receiveShadow = true;
  lidPivot.add(lidMesh);

  // Dark insulated underside lining clearly visible beneath the open lid!
  const lidUnderside = new THREE.Mesh(createRoundedBoxGeo(BOX_W - 0.036, 0.016, BOX_D - 0.036, 0.014), mats.boxInterior);
  lidUnderside.position.set(0, -0.002, -(BOX_D * 0.5 - 0.012));
  lidPivot.add(lidUnderside);

  const lidTopCap = new THREE.Mesh(createRoundedBoxGeo(BOX_W * 0.70, 0.014, BOX_D * 0.70, 0.022, 3), mats.box);
  lidTopCap.position.set(0, LID_H * 0.98, -(BOX_D * 0.5 - 0.012));
  lidPivot.add(lidTopCap);

  const lidLatch = new THREE.Mesh(createRoundedBoxGeo(0.064, 0.036, 0.022, 0.006), mats.boxLatch);
  lidLatch.position.set(0, 0.022, -BOX_D + 0.004);
  lidPivot.add(lidLatch);

  // Lower latch clasp on rear face
  const bodyLatch = new THREE.Mesh(createRoundedBoxGeo(0.072, 0.060, 0.024, 0.008), mats.boxLatch);
  bodyLatch.position.set(0, BOX_H - 0.038, -BOX_D * 0.5 - 0.008);
  boxGroup.add(bodyLatch);

  // Reflective strips (sides + rear) & subtle bottom rubber bumpers
  for (const side of [-1, 1]) {
    const sideStrip = new THREE.Mesh(createRoundedBoxGeo(0.008, 0.028, BOX_D * 0.66, 0.004), mats.boxReflector);
    sideStrip.position.set(side * (BOX_W * 0.5 + 0.001), BOX_H * 0.46, 0);
    boxGroup.add(sideStrip);

    const sideAccent = new THREE.Mesh(createRoundedBoxGeo(0.006, 0.012, BOX_D * 0.54, 0.003), mats.boxSeam);
    sideAccent.position.set(side * (BOX_W * 0.5 + 0.0005), BOX_H * 0.32, 0);
    boxGroup.add(sideAccent);
  }
  const rearStripWhite = new THREE.Mesh(createRoundedBoxGeo(BOX_W * 0.68, 0.026, 0.008, 0.004), mats.boxReflector);
  rearStripWhite.position.set(0, BOX_H * 0.46, -BOX_D * 0.5 - 0.001);
  boxGroup.add(rearStripWhite);

  for (const side of [-1, 1]) {
    const rearRed = new THREE.Mesh(createRoundedBoxGeo(0.088, 0.024, 0.010, 0.004), mats.boxReflectorRear);
    rearRed.position.set(side * 0.128, BOX_H * 0.25, -BOX_D * 0.5 - 0.002);
    boxGroup.add(rearRed);
  }

  // --- 9. STEERING ASSEMBLY (FORKS, FRONT WHEEL, HEADLIGHT, HANDLEBARS) ---
  const RAKE = 26 * (Math.PI / 180);
  const steerPivot = new THREE.Group();
  steerPivot.position.set(0, 0.81, 0.378);
  steerPivot.rotation.x = RAKE;
  chassis.add(steerPivot);

  const steerGroup = new THREE.Group();
  steerPivot.add(steerGroup);

  const dyA = AXLE_Y - 0.81;
  const dzA = FRONT_AXLE_Z - 0.378;
  const localAxleY = dyA * Math.cos(RAKE) - dzA * Math.sin(RAKE);
  const localAxleZ = dyA * Math.sin(RAKE) + dzA * Math.cos(RAKE);

  for (const clampY of [0.06, -0.11]) {
    const clamp = new THREE.Mesh(createRoundedBoxGeo(0.185, 0.024, 0.065, 0.009), mats.gunmetal);
    clamp.position.set(0, clampY, localAxleZ * 0.6);
    steerGroup.add(clamp);
  }

  const forkLowerGroup = new THREE.Group();
  steerGroup.add(forkLowerGroup);

  for (const side of [-1, 1]) {
    const fx = side * 0.076;
    const upperTube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.38, 12), mats.chrome);
    upperTube.position.set(fx, -0.11, localAxleZ);
    steerGroup.add(upperTube);

    const gaiterPts = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const r = 0.020 + (k % 2 === 0 ? 0.0045 : -0.002);
      gaiterPts.push(new THREE.Vector2(r, t * 0.13));
    }
    const gaiter = new THREE.Mesh(new THREE.LatheGeometry(gaiterPts, 12), mats.tire);
    gaiter.position.set(fx, -0.32, localAxleZ);
    steerGroup.add(gaiter);

    const lowerTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.020, 0.28, 12), mats.alloy);
    lowerTube.position.set(fx, localAxleY + 0.13, localAxleZ);
    lowerTube.castShadow = true;
    forkLowerGroup.add(lowerTube);
  }

  const frontFender = new THREE.Mesh(
    createFenderGeo(0.324, 0.132, 0.024, -Math.PI * 0.24, Math.PI * 0.28, 20),
    mats.fender
  );
  frontFender.position.set(0, localAxleY, localAxleZ);
  frontFender.rotation.x = -RAKE;
  frontFender.castShadow = true;
  forkLowerGroup.add(frontFender);

  const frontWheelHolder = new THREE.Group();
  frontWheelHolder.position.set(0, localAxleY, localAxleZ);
  frontWheelHolder.rotation.x = -RAKE;
  forkLowerGroup.add(frontWheelHolder);

  const frontWheel = buildSpokedWheel(mats, { outerRadius: 0.30, tireTube: 0.052, isRear: false });
  frontWheelHolder.add(frontWheel);

  // --- ROUND HEADLIGHT (+15% exaggerated, deep bucket + chrome bezel + clear glass dome) ---
  const headlightGroup = new THREE.Group();
  headlightGroup.position.set(0, -0.025, localAxleZ + 0.095);
  headlightGroup.rotation.x = -RAKE;
  steerGroup.add(headlightGroup);

  const hlScale = 1.15;
  const bucketPts = [
    new THREE.Vector2(0.001, -0.105 * hlScale),
    new THREE.Vector2(0.048 * hlScale, -0.096 * hlScale),
    new THREE.Vector2(0.082 * hlScale, -0.055 * hlScale),
    new THREE.Vector2(0.092 * hlScale, 0.0),
    new THREE.Vector2(0.088 * hlScale, 0.012 * hlScale),
  ];
  const bucketGeo = new THREE.LatheGeometry(bucketPts, 28);
  bucketGeo.rotateX(Math.PI / 2);
  const bucket = new THREE.Mesh(bucketGeo, mats.headlightHousing);
  bucket.castShadow = true;
  headlightGroup.add(bucket);

  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.091 * hlScale, 0.012 * hlScale, 14, 32), mats.chrome);
  bezel.position.z = 0.012 * hlScale;
  headlightGroup.add(bezel);

  // Subtle metallic reflector dish + warm center bulb inside glass lens
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.082 * hlScale, 0.036 * hlScale, 0.012, 24), mats.headlightReflector);
  dish.rotation.x = Math.PI / 2;
  dish.position.z = 0.002;
  headlightGroup.add(dish);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.024 * hlScale, 14, 12), mats.headlightLens);
  bulb.position.z = 0.012;
  headlightGroup.add(bulb);

  const lensGeo = new THREE.SphereGeometry(0.087 * hlScale, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.36);
  lensGeo.rotateX(Math.PI / 2);
  const headlightLens = new THREE.Mesh(lensGeo, mats.headlightLens);
  headlightLens.position.z = -0.008 * hlScale;
  headlightGroup.add(headlightLens);

  for (const side of [-1, 1]) {
    const hlStalk = new THREE.Mesh(createRoundedBoxGeo(0.055, 0.018, 0.018, 0.005), mats.gunmetal);
    hlStalk.position.set(side * 0.11, -0.01, -0.02);
    headlightGroup.add(hlStalk);

    const fSignal = new THREE.Mesh(new THREE.SphereGeometry(0.021, 14, 12), mats.turnSignal);
    fSignal.scale.set(0.85, 0.85, 1.15);
    fSignal.position.set(side * 0.145, -0.01, -0.01);
    headlightGroup.add(fSignal);
  }

  // Twin-pod instrument cluster sitting cleanly above headlight brow & clear of triple clamp
  for (const side of [-1, 1]) {
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.025, 0.036, 16), mats.gunmetal);
    dial.position.set(side * 0.038, 0.135, -0.022);
    dial.rotation.x = 0.50;
    headlightGroup.add(dial);
    const dialRim = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0038, 8, 18), mats.chrome);
    dialRim.position.set(side * 0.038, 0.150, -0.014);
    dialRim.rotation.x = -Math.PI / 2 + 0.50;
    headlightGroup.add(dialRim);
  }

  // --- HANDLEBARS & GRIPS ---
  const barGroup = new THREE.Group();
  barGroup.position.set(0, 0.08, localAxleZ * 0.4);
  barGroup.rotation.x = -RAKE;
  steerGroup.add(barGroup);

  const handlebar = new THREE.Mesh(
    createTube(
      [
        [-0.355, 0.088, -0.125],
        [-0.22, 0.104, -0.052],
        [-0.08, 0.045, -0.015],
        [0.0, 0.032, -0.01],
        [0.08, 0.045, -0.015],
        [0.22, 0.104, -0.052],
        [0.355, 0.088, -0.125],
      ],
      0.012,
      28,
      10
    ),
    mats.chrome
  );
  handlebar.castShadow = true;
  barGroup.add(handlebar);

  const gripAnchors = { left: new THREE.Object3D(), right: new THREE.Object3D() };

  for (const side of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0185, 0.115, 12), mats.tire);
    grip.rotation.z = Math.PI / 2;
    grip.rotation.y = side * -0.36;
    grip.position.set(side * 0.312, 0.092, -0.106);
    barGroup.add(grip);

    const lever = new THREE.Mesh(createRoundedBoxGeo(0.11, 0.012, 0.016, 0.004), mats.alloy);
    lever.position.set(side * 0.285, 0.092, -0.052);
    lever.rotation.y = side * -0.30;
    barGroup.add(lever);

    const stalk = new THREE.Mesh(
      createTube(
        [
          [side * 0.20, 0.105, -0.048],
          [side * 0.25, 0.195, -0.052],
          [side * 0.315, 0.225, -0.056],
        ],
        0.0052,
        12,
        6
      ),
      mats.chrome
    );
    barGroup.add(stalk);

    const mirrorHead = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.040, 0.018, 18), mats.frame);
    mirrorHead.rotation.x = Math.PI / 2;
    mirrorHead.position.set(side * 0.33, 0.228, -0.056);
    barGroup.add(mirrorHead);

    const anchor = side > 0 ? gripAnchors.left : gripAnchors.right;
    anchor.position.set(side * 0.312, 0.092, -0.106);
    barGroup.add(anchor);
  }

  // --- 10. THE RIDER (NATURAL FORWARD-LEANING POSTURE, UNIFIED JACKET, SCULPTED HELMET, 2-BONE IK) ---
  const riderGroup = new THREE.Group();
  riderGroup.name = 'RiderFigure';
  chassis.add(riderGroup);

  // Rider seated cleanly forward on flat bench seat (z = -0.165, tucked cleanly behind tank & ahead of box)
  const SEAT_Z = -0.165;
  const SEAT_Y = 0.79;

  // Sculpted seated hips (tucked smoothly under jacket hem — never sticks out like a grey block!)
  const pelvis = new THREE.Mesh(createRoundedBoxGeo(0.25, 0.115, 0.195, 0.052), mats.trousers);
  pelvis.position.set(0, SEAT_Y + 0.005, SEAT_Z);
  pelvis.castShadow = true;
  riderGroup.add(pelvis);

  // Forward-leaning torso (natural ~15° riding posture!)
  const torsoBase = new THREE.Group();
  torsoBase.position.set(0, SEAT_Y + 0.055, SEAT_Z + 0.012);
  torsoBase.rotation.x = 0.25;
  riderGroup.add(torsoBase);

  const torsoMesh = new THREE.Mesh(createTorsoGeo(), mats.jacket);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoBase.add(torsoMesh);

  // Tailored jacket front zipper placket, chest pocket flap & standing collar (flush on chest contour!)
  const placket = new THREE.Mesh(
    createTube(
      [
        [0, 0.05, 0.132],
        [0, 0.22, 0.184],
        [0, 0.40, 0.172],
      ],
      0.010,
      12,
      8
    ),
    mats.jacketTrim
  );
  torsoBase.add(placket);

  const jacketHem = new THREE.Mesh(new THREE.TorusGeometry(0.140, 0.018, 10, 26), mats.jacketTrim);
  jacketHem.rotation.x = Math.PI / 2;
  jacketHem.scale.set(1.06, 0.85, 1);
  jacketHem.position.set(0, 0.004, 0.010);
  torsoBase.add(jacketHem);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.073, 0.090, 0.074, 18), mats.jacketTrim);
  collar.position.set(0, 0.445, 0.094);
  collar.rotation.x = -0.14;
  torsoBase.add(collar);

  // Curved reflective safety piping hugging upper back cleanly (zero clipping!)
  const backStrip = new THREE.Mesh(
    createTube(
      [
        [-0.125, 0.295, -0.048],
        [-0.065, 0.300, -0.072],
        [0.0, 0.302, -0.080],
        [0.065, 0.300, -0.072],
        [0.125, 0.295, -0.048],
      ],
      0.0085,
      16,
      8
    ),
    mats.boxReflector
  );
  torsoBase.add(backStrip);

  // Broad natural shoulder sleeves blending seamlessly into upper arms
  const shoulderOffsets = {
    left: new THREE.Vector3(0.178, 0.348, 0.075),
    right: new THREE.Vector3(-0.178, 0.348, 0.075),
  };
  for (const side of ['left', 'right']) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.066, 16, 14), mats.jacket);
    cap.position.copy(shoulderOffsets[side]);
    cap.scale.set(0.95, 1.05, 1.08);
    cap.castShadow = true;
    torsoBase.add(cap);
  }

  // Neck + Full-Face Aerodynamic Helmet (+15% exaggerated!)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.485, 0.104);
  headGroup.rotation.x = -0.22; // rider looks naturally ahead down the road
  torsoBase.add(headGroup);

  // Thick tucked neck gaiter (eliminates lollipop stick-neck look!)
  const neckCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.068, 0.068, 16), mats.gloves);
  neckCyl.position.set(0, -0.01, -0.006);
  headGroup.add(neckCyl);

  const helmetScale = 1.15;
  const helmetShell = new THREE.Mesh(createHelmetShellGeo(helmetScale), mats.helmetShell);
  helmetShell.position.set(0, 0.082, 0.008);
  helmetShell.castShadow = true;
  helmetShell.receiveShadow = true;
  headGroup.add(helmetShell);

  // Deep center racing stripe over crown & rear
  const stripeGeo = new THREE.TorusGeometry(0.119 * helmetScale, 0.016 * helmetScale, 10, 30, Math.PI * 1.02);
  stripeGeo.rotateY(Math.PI / 2);
  stripeGeo.rotateX(-0.42);
  const helmetStripe = new THREE.Mesh(stripeGeo, mats.helmetStripe);
  helmetStripe.scale.set(1.0, 0.99, 1.14);
  helmetStripe.position.set(0, 0.082, 0.008);
  headGroup.add(helmetStripe);

  // Sculpted dark chin-bar air vent
  const chinVent = new THREE.Mesh(createRoundedBoxGeo(0.056 * helmetScale, 0.022 * helmetScale, 0.018, 0.005), mats.gunmetal);
  chinVent.position.set(0, 0.022, 0.156 * helmetScale);
  chinVent.rotation.x = 0.25;
  headGroup.add(chinVent);

  // Glossy wrap-around tinted visor tucked neatly between brow & chin bar
  const visorGeo = new THREE.SphereGeometry(
    0.120 * helmetScale,
    28,
    14,
    -Math.PI * 0.44,
    Math.PI * 0.88,
    Math.PI * 0.30,
    Math.PI * 0.26
  );
  visorGeo.rotateY(Math.PI / 2);
  const visor = new THREE.Mesh(visorGeo, mats.helmetVisor);
  visor.scale.set(0.91, 1.0, 1.16);
  visor.position.set(0, 0.086, 0.014);
  headGroup.add(visor);

  // Visor side pivot buttons (clean aerodynamic shell with zero floating brow ring)
  for (const side of [-1, 1]) {
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 12), mats.gunmetal);
    btn.rotation.z = Math.PI / 2;
    btn.position.set(side * 0.109 * helmetScale, 0.096, 0.030);
    headGroup.add(btn);
  }

  // --- RIDER LIMBS (2-BONE IK WITH NATURAL RELAXED BENDS) ---
  const unitUpperArmGeo = createTaperedLimbGeo(1.0, 0.058, 0.045, 16);
  const unitForearmGeo = createTaperedLimbGeo(1.0, 0.045, 0.035, 16);
  const unitThighGeo = createTaperedLimbGeo(1.0, 0.078, 0.058, 16);
  const unitShinGeo = createTaperedLimbGeo(1.0, 0.056, 0.041, 16);

  const limbs = {};
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? 1 : -1;

    const upperArm = new THREE.Mesh(unitUpperArmGeo, mats.jacket);
    upperArm.castShadow = true;
    const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.044, 14, 12), mats.jacket);
    const forearm = new THREE.Mesh(unitForearmGeo, mats.jacket);
    forearm.castShadow = true;

    const handGroup = new THREE.Group();
    const palm = new THREE.Mesh(createRoundedBoxGeo(0.048, 0.046, 0.064, 0.016), mats.gloves);
    palm.castShadow = true;
    handGroup.add(palm);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.044, 12), mats.gloves);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.z = -0.042;
    handGroup.add(cuff);

    riderGroup.add(upperArm, elbowJoint, forearm, handGroup);

    // Seamless hip sphere bridging pelvis & thigh
    const hipJoint = new THREE.Mesh(new THREE.SphereGeometry(0.078, 14, 12), mats.trousers);
    hipJoint.position.set(s * 0.098, SEAT_Y + 0.005, SEAT_Z + 0.015);
    hipJoint.castShadow = true;

    const thigh = new THREE.Mesh(unitThighGeo, mats.trousers);
    thigh.castShadow = true;
    const kneeJoint = new THREE.Mesh(new THREE.SphereGeometry(0.057, 14, 12), mats.trousers);
    const shin = new THREE.Mesh(unitShinGeo, mats.trousers);
    shin.castShadow = true;

    // Riding sneaker resting naturally on the rearset footpeg (clear of exhaust!)
    const shoeGroup = new THREE.Group();
    const shoeUpper = new THREE.Mesh(createRoundedBoxGeo(0.088, 0.064, 0.215, 0.025), mats.shoes);
    shoeUpper.position.set(0, 0.036, 0.038);
    shoeUpper.castShadow = true;
    shoeGroup.add(shoeUpper);

    const shoeSole = new THREE.Mesh(createRoundedBoxGeo(0.092, 0.017, 0.222, 0.008), mats.sole);
    shoeSole.position.set(0, 0.009, 0.038);
    shoeGroup.add(shoeSole);

    shoeGroup.position.set(s * 0.218, 0.303, -0.038);
    shoeGroup.rotation.x = 0.14;
    shoeGroup.rotation.y = s * 0.04;

    riderGroup.add(hipJoint, thigh, kneeJoint, shin, shoeGroup);

    limbs[side] = { upperArm, elbowJoint, forearm, handGroup, thigh, kneeJoint, shin, shoeGroup };
  }

  // --- KINEMATICS & STATE UPDATER ---
  const state = {
    paletteId,
    mode,
    wheelSpin: 0,
    steerDeg: 0,
    leanDeg: 0,
    suspension: 0,
    lidOpen: 0,
    headlightOn: mode === 'night',
    signalLost: false,
  };

  function updateLimbsIK() {
    // Update full hierarchy world matrices (root -> leanGroup -> chassis -> torso/steer/grips)
    // so shoulderLocal and gripLocal share the exact same post-lean, post-steer transform!
    root.updateWorldMatrix(true, true);
    const invChassis = chassis.matrixWorld.clone().invert();

    for (const side of ['left', 'right']) {
      const s = side === 'left' ? 1 : -1;
      const L = limbs[side];

      // 1. Arm IK: natural relaxed bend from shoulder to exact handlebar grip center
      const shoulderLocal = shoulderOffsets[side]
        .clone()
        .applyMatrix4(torsoBase.matrixWorld)
        .applyMatrix4(invChassis);

      const gripLocal = new THREE.Vector3()
        .setFromMatrixPosition(gripAnchors[side].matrixWorld)
        .applyMatrix4(invChassis);

      const elbowPole = new THREE.Vector3(s * 0.54, -0.80, -0.24).normalize();
      const elbow = solveTwoBoneIK(shoulderLocal, gripLocal, 0.315, 0.295, elbowPole);

      const wristDir = new THREE.Vector3().subVectors(gripLocal, elbow).normalize();
      const wristLocal = gripLocal.clone().addScaledVector(wristDir, -0.026);

      orientMeshBetween(L.upperArm, shoulderLocal, elbow);
      L.elbowJoint.position.copy(elbow);
      orientMeshBetween(L.forearm, elbow, wristLocal);

      L.handGroup.position.copy(gripLocal);
      L.handGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wristDir);

      // 2. Leg IK: knees tucked snugly into the sculpted fuel tank knee dents, ankles over rearset pegs!
      const hipLocal = new THREE.Vector3(s * 0.098, SEAT_Y + 0.005, SEAT_Z + 0.015);
      const ankleLocal = new THREE.Vector3(s * 0.218, 0.360, -0.068);
      const kneePole = new THREE.Vector3(s * 0.16, 0.12, 0.97).normalize();
      const knee = solveTwoBoneIK(hipLocal, ankleLocal, 0.37, 0.37, kneePole);

      orientMeshBetween(L.thigh, hipLocal, knee);
      L.kneeJoint.position.copy(knee);
      orientMeshBetween(L.shin, knee, ankleLocal);
    }
  }

  function applyPalette(newPaletteId, newMode, signalLost = state.signalLost) {
    state.paletteId = newPaletteId;
    state.mode = newMode;
    state.signalLost = signalLost;

    const th = resolveTheme(newPaletteId, newMode);
    const r = th.rider;

    const setCol = (material, hex, desatHex) => {
      material.color.set(signalLost ? desatHex : hex);
    };

    setCol(mats.box, r.box, r.signalLostTone);
    setCol(mats.boxLid, r.boxLid, r.signalLostLight);
    setCol(mats.boxReflectorRear, r.boxReflectorRear, r.signalLostDark);
    setCol(mats.jacket, r.jacket, r.signalLostDark);
    setCol(mats.jacketTrim, r.jacketTrim, r.signalLostDark);
    setCol(mats.trousers, r.trousers, r.signalLostDark);
    setCol(mats.helmetShell, r.helmetShell, r.signalLostLight);
    setCol(mats.helmetStripe, r.helmetStripe, r.signalLostDark);
    setCol(mats.frame, r.frame, r.signalLostDark);
    setCol(mats.tank, r.tank, r.signalLostDark);
    setCol(mats.tankAccent, r.tankAccent, r.signalLostTone);
    setCol(mats.fender, r.fender, r.signalLostDark);
    setCol(mats.headlightHousing, r.headlightHousing, r.signalLostDark);
    setCol(mats.tailLight, r.tailLight, r.signalLostDark);
    setCol(mats.turnSignal, r.turnSignal, r.signalLostTone);

    const hlActive = state.headlightOn && !signalLost;
    const isNight = newMode === 'night';

    mats.headlightLens.color.set(hlActive ? r.headlightLens : r.signalLostLight);
    mats.headlightLens.emissive.set(hlActive ? r.headlightLens : '#000000');
    mats.headlightLens.emissiveIntensity = hlActive ? (isNight ? 2.5 : 0.9) : 0.0;

    mats.tailLight.emissive.set(signalLost ? '#000000' : r.tailLight);
    mats.tailLight.emissiveIntensity = signalLost ? 0.0 : isNight ? 1.9 : 0.48;

    mats.boxReflector.emissiveIntensity = signalLost ? 0.0 : isNight ? 0.35 : 0.06;
    mats.boxReflectorRear.emissiveIntensity = signalLost ? 0.0 : isNight ? 0.45 : 0.14;
  }

  function setPose(patch = {}) {
    Object.assign(state, patch);

    // Positive leanDeg leans right (-X); negative leans left (+X)
    const leanRad = (state.leanDeg * Math.PI) / 180;
    leanGroup.rotation.z = leanRad;
    // Keep tire contact shadow anchored under wheels, shifting subtly for engine/chassis mass
    aoPlane.position.x = -leanRad * 0.07;

    const compMeters = Math.max(0, Math.min(1, state.suspension)) * 0.045;
    chassis.position.y = -compMeters;
    forkLowerGroup.position.y = compMeters / Math.cos(RAKE);
    swingarmGroup.rotation.x = Math.atan2(compMeters, swingLen);

    // Positive steerDeg steers right (-X); negative steers left (+X)
    const steerRad = (state.steerDeg * Math.PI) / 180;
    steerGroup.rotation.y = -steerRad;
    rearWheel.rotation.x = state.wheelSpin;
    frontWheel.rotation.x = state.wheelSpin;

    const lidRad = Math.max(0, Math.min(1, state.lidOpen)) * (68 * Math.PI / 180);
    lidPivot.rotation.x = lidRad;

    // Rider torso twists subtly and head looks into the turn
    torsoBase.rotation.y = -steerRad * 0.16;
    headGroup.rotation.y = -steerRad * 0.34;

    updateLimbsIK();
    applyPalette(state.paletteId, state.mode, state.signalLost);
  }

  setPose();

  return {
    root,
    aoPlane,
    aoMat,
    state,
    mats,
    setPose,
    applyPalette,
  };
}

// ---------- Studio Lighting & Soft Shadow Rig ----------

export function createStudioScene(mode = 'day', renderer = null) {
  const scene = new THREE.Scene();

  if (renderer) {
    scene.environment = createStudioEnvMap(renderer);
  }

  // Clean neutral studio hemisphere bounce so brand yellows/oranges/greens stay vibrant, never muddy
  const hemi = new THREE.HemisphereLight(0xffffff, 0x9ca3a8, mode === 'night' ? 0.65 : 0.82);
  scene.add(hemi);

  // Studio 3/4 key light: illuminates box top & sides cleanly + casts a soft grounded shadow onto road (layer 0 & 1)
  const key = new THREE.DirectionalLight(0xffffff, mode === 'night' ? 1.50 : 2.20);
  key.position.set(1.4, 6.2, 1.6);
  key.layers.enable(1);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 16;
  key.shadow.camera.left = -2.0;
  key.shadow.camera.right = 2.0;
  key.shadow.camera.top = 2.0;
  key.shadow.camera.bottom = -2.0;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 6.5;
  key.shadow.blurSamples = 14;
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xf5f8ff, mode === 'night' ? 0.78 : 0.80);
  fill.position.set(-3.4, 2.8, 1.8);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xfffaf0, mode === 'night' ? 1.40 : 0.90);
  rim.position.set(-1.6, 3.0, -3.6);
  scene.add(rim);

  // Soft directional cast shadow plane (paired with tight ContactAOPlane on rig!)
  const shadowMat = new THREE.ShadowMaterial({
    color: 0x061014,
    opacity: mode === 'night' ? 0.28 : 0.26,
  });
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 5.5), shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.0006;
  shadowPlane.receiveShadow = true;
  shadowPlane.layers.enable(1);
  scene.add(shadowPlane);

  function setLightingMode(newMode) {
    const isNight = newMode === 'night';
    hemi.intensity = isNight ? 0.65 : 0.82;
    hemi.color.setHex(isNight ? 0xc4daf8 : 0xffffff);
    hemi.groundColor.setHex(isNight ? 0x24313c : 0x9ca3a8);
    key.intensity = isNight ? 1.50 : 2.20;
    key.color.setHex(isNight ? 0xe4efff : 0xffffff);
    fill.intensity = isNight ? 0.78 : 0.80;
    rim.intensity = isNight ? 1.40 : 0.90;
    shadowMat.opacity = isNight ? 0.28 : 0.26;
  }

  return { scene, lights: { hemi, key, fill, rim }, shadowPlane, shadowMat, setLightingMode };
}

export function positionMapCamera(camera, { pitchDeg = 50, distance = 3.45, targetY = 0.72, targetZ = -0.02 } = {}) {
  const elevRad = ((90 - pitchDeg) * Math.PI) / 180;
  const clampedElev = Math.max(0.06, Math.min(Math.PI / 2 - 0.002, elevRad));
  const y = targetY + Math.sin(clampedElev) * distance;
  const z = targetZ - Math.cos(clampedElev) * distance;
  camera.position.set(0, y, z);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, targetY, targetZ);
}
