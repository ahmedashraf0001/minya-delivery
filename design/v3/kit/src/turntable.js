// Interactive 3D Turntable controller for tab "المندوب"
// Live Three.js studio rendering of the procedural 150cc motorcycle + rider + delivery box.
import * as THREE from 'three';
import { createRiderRig, createStudioScene, positionMapCamera } from './rider-model.js';
import { resolveTheme } from './palettes.js';

export function createTurntable({ container, paletteId = 'nile', mode = 'day', onStateChange = null }) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'none';
  container.appendChild(renderer.domElement);

  const studio = createStudioScene(mode, renderer);
  studio.shadowPlane.visible = false; // silky ContactAOPlane handles ground contact shadow cleanly
  const rig = createRiderRig(paletteId, mode);
  studio.scene.add(rig.root);

  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 30);

  const state = {
    paletteId,
    mode,
    angleDeg: 142,     // front 3/4 default showcase
    tiltDeg: 68,       // 0 = top-down, 76 = eye-level side
    leanDeg: 0,        // -22..+22
    lidOpen: 0,        // 0..1
    steerDeg: 0,       // -28..+28
    suspension: 0,     // 0..1
    headlightOn: true,
    signalLost: false,
    autoSpin: false,
    wheelSpin: 0,
    active: true,
    destroyed: false,
  };

  function resize() {
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function applyBackground() {
    const th = resolveTheme(state.paletteId, state.mode);
    container.style.background = th.isNight
      ? `radial-gradient(circle at 50% 42%, ${th.ui.surface2} 0%, ${th.ui.ground} 78%)`
      : `radial-gradient(circle at 50% 42%, ${th.ui.surface} 0%, ${th.ui.tint} 85%)`;
  }

  function syncRig() {
    studio.setLightingMode(state.mode);
    rig.setPose({
      paletteId: state.paletteId,
      mode: state.mode,
      leanDeg: state.leanDeg,
      steerDeg: state.steerDeg,
      lidOpen: state.lidOpen,
      suspension: state.suspension,
      wheelSpin: state.wheelSpin,
      headlightOn: state.headlightOn,
      signalLost: state.signalLost,
    });
    rig.root.rotation.y = (-state.angleDeg * Math.PI) / 180;
    const dist = state.tiltDeg < 25 ? 3.55 : 3.65;
    positionMapCamera(camera, { pitchDeg: state.tiltDeg, distance: dist, targetY: 0.72, targetZ: -0.02 });
    applyBackground();
  }

  // Pointer drag to orbit horizontally & tilt vertically
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    state.autoSpin = false;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    state.angleDeg = ((state.angleDeg + dx * 0.65) % 360 + 360) % 360;
    state.tiltDeg = Math.max(0, Math.min(82, state.tiltDeg + dy * 0.35));
    syncRig();
    if (onStateChange) onStateChange(state);
  });
  const endDrag = () => {
    dragging = false;
  };
  renderer.domElement.addEventListener('pointerup', endDrag);
  renderer.domElement.addEventListener('pointercancel', endDrag);

  resize();
  syncRig();

  let lastMs = performance.now();
  let rafId = 0;
  function animate(now) {
    if (state.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
    lastMs = now;

    if (state.active) {
      let dirty = false;
      if (state.autoSpin) {
        state.angleDeg = (state.angleDeg + dt * 28) % 360;
        state.wheelSpin = (state.wheelSpin + dt * 4.2) % (Math.PI * 2);
        dirty = true;
        if (onStateChange) onStateChange(state);
      }
      if (dirty) syncRig();
      renderer.render(studio.scene, camera);
    }
    rafId = requestAnimationFrame(animate);
  }
  rafId = requestAnimationFrame(animate);

  return {
    state,
    update(patch) {
      Object.assign(state, patch);
      syncRig();
      if (state.active) renderer.render(studio.scene, camera);
    },
    setActive(v) {
      state.active = !!v;
      if (state.active) {
        resize();
        syncRig();
        renderer.render(studio.scene, camera);
      }
    },
    resize() {
      resize();
      if (state.active) renderer.render(studio.scene, camera);
    },
    destroy() {
      state.destroyed = true;
      cancelAnimationFrame(rafId);
      renderer.dispose();
    },
  };
}
