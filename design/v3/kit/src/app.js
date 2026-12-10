// Main self-contained v3 Kit UI:
// Tab "المندوب" (3D interactive turntable) + Tab "الخريطة" (MapLibre GL JS 60s demo loop)
// Palette switcher (1 شمس ونيل / 2 برتقان / 3 غيط) + Day / Night toggle.
// Zero network requests: offline MapLibre worker blob + offline Alexandria SDF PBF protocol.
import * as maplibregl from 'maplibre-gl';
import { BASE_PALETTES, PALETTE_ORDER, resolveTheme } from './palettes.js';
import { createTurntable } from './turntable.js';
import { createAtlasStore, createMapController } from './map-controller.js';

function decodeBase64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function setupOfflineMapLibre(glyphsJson) {
  // 1. Register inline WebWorker blob so MapLibre works 100% offline (zero network requests!)
  const workerEl = document.getElementById('maplibre-worker-src');
  if (workerEl && workerEl.textContent) {
    const blob = new Blob([workerEl.textContent], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    maplibregl.setWorkerUrl(url);
  }

  // 2. Register localglyphs:// protocol serving pre-built Alexandria Regular/Bold SDF PBFs
  const emptyPbf = new Uint8Array(0);
  maplibregl.addProtocol('localglyphs', async (params) => {
    // URL shape: localglyphs://Alexandria%20Regular/0-255.pbf
    const raw = params.url.replace(/^localglyphs:\/\//, '');
    const slash = raw.lastIndexOf('/');
    const stackName = decodeURIComponent(raw.slice(0, slash));
    const rangeName = raw.slice(slash + 1).replace(/\.pbf$/, '');
    const stack = glyphsJson[stackName] || glyphsJson['Alexandria Regular'];
    const b64 = stack && stack[rangeName];
    if (!b64) return { data: emptyPbf.buffer };
    const u8 = decodeBase64ToUint8Array(b64);
    return { data: u8.buffer };
  });
}

function applyCssTokens(paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const root = document.documentElement;
  root.dataset.palette = paletteId;
  root.dataset.mode = mode;

  const vars = {
    '--bg': th.ui.ground,
    '--surface': th.ui.surface,
    '--surface-2': th.ui.surface2,
    '--tint': th.ui.tint,
    '--border': th.ui.border,
    '--text': th.ui.text,
    '--text-muted': th.ui.textMuted,
    '--brand': th.ui.brand,
    '--on-brand': th.ui.onBrand,
    '--primary-bg': th.ui.primaryBg,
    '--primary-text': th.ui.primaryText,
    '--support': th.ui.support,
    '--pop': th.ui.pop,
    '--error': th.ui.error,
    '--attr-bg': th.map.attrBg,
    '--attr-text': th.map.attrText,
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

function boot() {
  const osmData = window.__KIT_OSM__;
  const glyphsJson = window.__KIT_GLYPHS__;
  const atlasIndex = window.__KIT_ATLAS_INDEX__;
  const atlasUrls = window.__KIT_ATLAS_URLS__;

  setupOfflineMapLibre(glyphsJson);

  const appState = {
    tab: 'rider', // 'rider' | 'map'
    paletteId: 'nile',
    mode: 'day',
  };

  applyCssTokens(appState.paletteId, appState.mode);

  // DOM refs
  const tabBtns = document.querySelectorAll('[data-tab]');
  const panelRider = document.getElementById('panel-rider');
  const panelMap = document.getElementById('panel-map');
  const palBtns = document.querySelectorAll('[data-palette-btn]');
  const modeBtns = document.querySelectorAll('[data-mode-btn]');

  // Rider controls
  const slAngle = document.getElementById('sl-angle');
  const slTilt = document.getElementById('sl-tilt');
  const slLean = document.getElementById('sl-lean');
  const slLid = document.getElementById('sl-lid');
  const slSteer = document.getElementById('sl-steer');
  const slSusp = document.getElementById('sl-susp');
  const valAngle = document.getElementById('val-angle');
  const valTilt = document.getElementById('val-tilt');
  const valLean = document.getElementById('val-lean');
  const valLid = document.getElementById('val-lid');
  const valSteer = document.getElementById('val-steer');
  const valSusp = document.getElementById('val-susp');
  const chkHeadlight = document.getElementById('chk-headlight');
  const chkSignalLost = document.getElementById('chk-lost');
  const chkSpin = document.getElementById('chk-spin');

  // Map controls
  const mapStage = document.getElementById('map-gl');
  const mapOverlay = document.getElementById('map-overlay');
  const mapPhaseLabel = document.getElementById('map-phase-label');
  const mapTimeLabel = document.getElementById('map-time-label');
  const btnPlayPause = document.getElementById('btn-play-pause');
  const slMapTime = document.getElementById('sl-map-time');
  const phaseJumpBtns = document.querySelectorAll('[data-jump-sec]');

  // Init turntable
  const turntable = createTurntable({
    container: document.getElementById('rider-stage'),
    paletteId: appState.paletteId,
    mode: appState.mode,
    onStateChange(st) {
      slAngle.value = String(Math.round(st.angleDeg));
      slTilt.value = String(Math.round(st.tiltDeg));
      valAngle.textContent = `${Math.round(st.angleDeg)}°`;
      valTilt.textContent = `${Math.round(st.tiltDeg)}°`;
      chkSpin.checked = st.autoSpin;
    },
  });

  // Preload WebP atlases & init MapLibre lazily or immediately
  const atlasStore = createAtlasStore(atlasIndex, atlasUrls);
  let mapCtrl = null;
  let mapReadyPromise = null;

  function ensureMap() {
    if (mapCtrl) return mapReadyPromise;
    mapCtrl = createMapController({
      container: mapStage,
      overlayCanvas: mapOverlay,
      maplibregl,
      osmData,
      atlasStore,
      paletteId: appState.paletteId,
      mode: appState.mode,
      onPhaseChange(info) {
        mapPhaseLabel.textContent = info.labelAr;
      },
    });
    mapReadyPromise = Promise.all([
      atlasStore.preloadAll(),
      new Promise((resolve) => {
        if (mapCtrl.state.styleReady) return resolve();
        mapCtrl.map.once('style.load', resolve);
      }),
    ]).then(() => {
      mapCtrl.seekTo(mapCtrl.state.simTime, true);
    });
    return mapReadyPromise;
  }

  // Sync timeline scrubber smoothly
  setInterval(() => {
    if (mapCtrl && appState.tab === 'map') {
      const t = mapCtrl.state.simTime;
      slMapTime.value = t.toFixed(1);
      mapTimeLabel.textContent = `${Math.floor(t)} / 60 ث`;
    }
  }, 160);

  function setTab(tab) {
    appState.tab = tab;
    tabBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    panelRider.hidden = tab !== 'rider';
    panelMap.hidden = tab !== 'map';
    turntable.setActive(tab === 'rider');
    if (tab === 'map') {
      ensureMap().then(() => {
        mapCtrl.resize();
      });
    }
  }

  function setPalette(palId) {
    if (!BASE_PALETTES[palId]) return;
    appState.paletteId = palId;
    applyCssTokens(appState.paletteId, appState.mode);
    palBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.paletteBtn === palId));
    turntable.update({ paletteId: palId });
    if (mapCtrl) mapCtrl.setTheme(palId, appState.mode);
  }

  function setMode(mode) {
    appState.mode = mode === 'night' ? 'night' : 'day';
    applyCssTokens(appState.paletteId, appState.mode);
    modeBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.modeBtn === appState.mode));
    const autoHl = appState.mode === 'night' ? true : chkHeadlight.checked;
    chkHeadlight.checked = autoHl;
    turntable.update({ mode: appState.mode, headlightOn: autoHl });
    if (mapCtrl) mapCtrl.setTheme(appState.paletteId, appState.mode);
  }

  // Bind UI events
  tabBtns.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  palBtns.forEach((b) => b.addEventListener('click', () => setPalette(b.dataset.paletteBtn)));
  modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.modeBtn)));

  slAngle.addEventListener('input', () => {
    const v = Number(slAngle.value);
    valAngle.textContent = `${v}°`;
    turntable.update({ angleDeg: v, autoSpin: false });
    chkSpin.checked = false;
  });
  slTilt.addEventListener('input', () => {
    const v = Number(slTilt.value);
    valTilt.textContent = `${v}°`;
    turntable.update({ tiltDeg: v });
  });
  slLean.addEventListener('input', () => {
    const v = Number(slLean.value);
    valLean.textContent = `${v}°`;
    turntable.update({ leanDeg: v });
  });
  slLid.addEventListener('input', () => {
    const v = Number(slLid.value);
    valLid.textContent = `${v}%`;
    turntable.update({ lidOpen: v / 100 });
  });
  slSteer.addEventListener('input', () => {
    const v = Number(slSteer.value);
    valSteer.textContent = `${v}°`;
    turntable.update({ steerDeg: v });
  });
  slSusp.addEventListener('input', () => {
    const v = Number(slSusp.value);
    valSusp.textContent = `${v}%`;
    turntable.update({ suspension: v / 100 });
  });
  chkHeadlight.addEventListener('change', () => {
    turntable.update({ headlightOn: chkHeadlight.checked });
  });
  chkSignalLost.addEventListener('change', () => {
    turntable.update({ signalLost: chkSignalLost.checked });
  });
  chkSpin.addEventListener('change', () => {
    turntable.update({ autoSpin: chkSpin.checked });
  });

  btnPlayPause.addEventListener('click', () => {
    if (!mapCtrl) return;
    const next = !mapCtrl.state.playing;
    mapCtrl.setPlaying(next);
    btnPlayPause.textContent = next ? 'إيقاف' : 'تشغيل';
  });

  slMapTime.addEventListener('input', () => {
    if (!mapCtrl) return;
    mapCtrl.seekTo(Number(slMapTime.value), true);
  });

  phaseJumpBtns.forEach((b) => {
    b.addEventListener('click', () => {
      if (!mapCtrl) return;
      mapCtrl.seekTo(Number(b.dataset.jumpSec), true);
    });
  });

  window.addEventListener('resize', () => {
    turntable.resize();
    if (mapCtrl) mapCtrl.resize();
  });

  // Expose clean deterministic API for verification script (screenshots + 20s follow frame-time measurement)
  window.__KIT_API__ = {
    setTab,
    setPalette,
    setMode,
    async waitMapReady() {
      await ensureMap();
      await new Promise((resolve) => {
        const deadline = Date.now() + 4000;
        const check = () => {
          if ((mapCtrl.state.styleReady && mapCtrl.map.areTilesLoaded()) || Date.now() > deadline) {
            return resolve();
          }
          setTimeout(check, 60);
        };
        check();
      });
    },
    seekMap(sec, playing = false) {
      if (!mapCtrl) return;
      mapCtrl.setPlaying(playing);
      mapCtrl.seekTo(sec, true);
    },
    setTurntable(patch) {
      turntable.update(patch);
    },
    getMapController() {
      return mapCtrl;
    },
    getPaletteOrder: () => PALETTE_ORDER,
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
