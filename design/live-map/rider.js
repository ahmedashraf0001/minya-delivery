// A small toy-like courier made for a flat map: few solid shapes, matte colours, no thin wires.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
export function makeRider(size = 384) {
  const r = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); r.setSize(size, size, false); r.setClearColor(0, 0);
  const scene = new T.Scene(), lean = new T.Group(), turn = new T.Group(); scene.add(turn); turn.add(lean);
  scene.add(new T.HemisphereLight(0xffffff, 0xd6c9ae, 2.05)); const sun = new T.DirectionalLight(0xfff6e6, 1.35); sun.position.set(-2.2, 4, 1.6); scene.add(sun);
  const m = (c, e = 0) => new T.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: e });
  const ink = m('#262C33'), teal = m('#0F6B69'), jacket = m('#17908A'), yellow = m('#FFC629', .12), lid = m('#FFD15A', .12), white = m('#FFFFFF', .1), cream = m('#FFF3C9', .5), grey = m('#C9CEC9'), red = m('#D8402F', .4), skin = m('#3A4149');
  const add = (g, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, p = lean) => { const o = new T.Mesh(g, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); p.add(o); return o };
  const limb = (a, b, rad, mat) => { const A = new T.Vector3(...a), B = new T.Vector3(...b), d = B.clone().sub(A), o = new T.Mesh(new T.CapsuleGeometry(rad, d.length(), 6, 14), mat); o.position.copy(A).add(B).multiplyScalar(.5); o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()); lean.add(o); return o };
  for (const z of [-.66, .62]) { add(new T.TorusGeometry(.235, .105, 14, 32), ink, 0, .34, z, 0, Math.PI / 2); add(new T.CylinderGeometry(.17, .17, .1, 24), grey, 0, .34, z, 0, 0, Math.PI / 2) }
  add(new RoundedBoxGeometry(.2, .12, .5, 4, .06), teal, 0, .66, -.68, .12); add(new RoundedBoxGeometry(.24, .12, .52, 4, .06), teal, 0, .68, .64, -.1);
  add(new RoundedBoxGeometry(.3, .34, .74, 5, .12), ink, 0, .5, 0); add(new RoundedBoxGeometry(.36, .27, .52, 5, .13), jacket, 0, .8, -.24, .12); add(new RoundedBoxGeometry(.32, .14, .7, 4, .07), ink, 0, .84, .3);
  limb([-.11, .36, -.66], [-.11, .98, -.5], .04, grey); limb([.11, .36, -.66], [.11, .98, -.5], .04, grey); limb([-.36, 1.06, -.42], [.36, 1.06, -.42], .04, ink);
  add(new T.SphereGeometry(.135, 20, 16), cream, 0, .92, -.66); limb([.2, .34, .05], [.2, .42, .72], .06, grey); add(new RoundedBoxGeometry(.2, .08, .06, 3, .03), red, 0, .72, .93);
  add(new RoundedBoxGeometry(.66, .5, .56, 5, .07), yellow, 0, 1.14, .68); add(new RoundedBoxGeometry(.7, .12, .6, 4, .05), lid, 0, 1.42, .68); add(new RoundedBoxGeometry(.14, .14, .04, 3, .02), ink, 0, 1.3, .98);
  const body = new T.Mesh(new T.CapsuleGeometry(.22, .34, 8, 20), jacket); body.position.set(0, 1.2, .1); body.rotation.x = -.22; body.scale.set(1.12, 1, .86); lean.add(body);
  for (const s of [-1, 1]) { limb([.25 * s, 1.42, .0], [.37 * s, 1.17, -.16], .085, jacket); limb([.37 * s, 1.17, -.16], [.31 * s, 1.09, -.4], .075, jacket); add(new T.SphereGeometry(.09, 14, 12), ink, .31 * s, 1.09, -.42); limb([.15 * s, .94, .16], [.25 * s, .78, -.18], .1, skin); limb([.25 * s, .78, -.18], [.22 * s, .42, -.02], .085, skin); add(new RoundedBoxGeometry(.14, .1, .28, 3, .05), ink, .23 * s, .36, -.08) }
  const head = add(new T.SphereGeometry(.245, 28, 22), white, 0, 1.75, -.07); head.scale.set(1, 1, 1.08); const v = add(new T.SphereGeometry(.2, 24, 16, 0, Math.PI * 2, 0, 1.05), ink, 0, 1.745, -.135, -Math.PI / 2 + .12); v.scale.set(1.05, 1, .72);
  add(new RoundedBoxGeometry(.07, .03, .42, 3, .015), m('#FFC629', .15), 0, 1.985, -.04);
  const el = 50 * Math.PI / 180, cam = new T.OrthographicCamera(-1.32, 1.32, 1.32, -1.32, .1, 20), at = new T.Vector3(0, .82, 0); cam.position.set(0, at.y + 8 * Math.sin(el), 8 * Math.cos(el)); cam.lookAt(at); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const g0 = new T.Vector3(0, 0, 0).project(cam);
  return { canvas: r.domElement, anchor: [.5, .5 - g0.y / 2], scene, cam, render(heading, tilt = 0, bob = 0) { turn.rotation.y = -heading * Math.PI / 180; lean.rotation.z = -tilt * Math.PI / 180; lean.position.y = bob; r.render(scene, cam) } };
}
