import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { formatLastSeen } from '../../shared/ui/format';
import {
  createCameraMotion,
  FOLLOW_ZOOM_DESKTOP,
  type CameraMode,
  type CameraPose,
} from './cameraMotion';
import { createFrameGovernor } from './frameGovernor';
import type { SampledCourier, MapStore } from './mapStore';
import {
  drawConnectors,
  drawCourierPill,
  drawCustomerPin,
  drawDestination,
  drawDrop,
  drawInkTag,
  drawRider,
  drawRing,
  drawShopPin,
  drawTapRipple,
  drawTrail,
  drawTrees,
  drawTripAhead,
  easeInOutCubic,
  measureInkTag,
  mix,
  readPalette,
  smoothstep,
  type OverlayPalette,
  type ScreenPoint,
  type TreeField,
} from './overlayDraw';
import { createRiderSprites, pickRiderFrame, type RiderSprites } from './riderSprites';
import { smoothRouteCorners } from './routeSmooth';
import { placePinTag, type ScreenBox } from './tagPlacement';
import type { CourierTrip } from './tripPlanner';
import { etaMinutes } from './tripPlanner';
import { locateOnLine, sliceLine, type LngLat } from './tripGeometry';
import './LiveMap.css';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

export interface MapPin {
  readonly lngLat: readonly [number, number];
  readonly label: string;
  readonly kind: 'shop' | 'customer';
}

export interface MapPadding {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface CameraSnapshot {
  readonly lng: number;
  readonly lat: number;
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
}

export interface PlacedPinTag {
  readonly kind: 'shop' | 'customer';
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The courier the admin chose; `seq` grows with every choice so choosing again flies again. */
export interface MapFocus {
  readonly courierId: string;
  readonly seq: number;
  readonly trip: CourierTrip | null;
}

export interface FollowSnapshot {
  readonly mode: CameraMode;
  readonly courierId: string | null;
  readonly detached: boolean;
}

export interface LiveMapHandle {
  readonly project: (lngLat: readonly [number, number]) => { readonly x: number; readonly y: number };
  readonly getCamera: () => CameraSnapshot;
  readonly getPinTagRects: () => readonly PlacedPinTag[];
  readonly getFollow: () => FollowSnapshot;
  readonly getFitPoints: () => readonly LngLat[];
  readonly getPins: () => readonly MapPin[];
  /** Time spent drawing one frame, in ms, since the last call. */
  readonly takeDrawTimes: () => readonly number[];
}

interface LiveMapProps {
  readonly store: MapStore;
  readonly courierNames: ReadonlyMap<string, string>;
  readonly selectedCourierId: string | null;
  readonly numberedCourierIds?: readonly string[];
  readonly onSelectCourier?: (courierId: string) => void;
  readonly fitPoints?: readonly (readonly [number, number])[];
  readonly safePadding?: MapPadding;
  readonly routeAhead?: readonly (readonly [number, number])[];
  readonly routeConnectors?: readonly (readonly [LngLat, LngLat])[];
  readonly pins?: readonly MapPin[];
  readonly focus?: MapFocus | null;
  readonly showCard?: boolean;
  readonly onReturn?: () => void;
  readonly onTripStale?: () => void;
  readonly onFrame?: (dtMs: number) => void;
  readonly onReady?: (handle: LiveMapHandle) => void;
}

interface ScreenCourierHit {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly hitR: number;
}

interface MarkTransition {
  readonly from: number;
  readonly to: number;
  readonly startMs: number;
}

interface FocusState {
  readonly courierId: string;
  readonly seq: number;
  readonly trip: CourierTrip | null;
  readonly sinceMs: number;
  readonly revealMs: number;
}

interface Engine {
  applyFocus(focus: MapFocus | null): void;
  fit(): void;
  resumeFollowing(): void;
  redraw(): void;
}

const DEFAULT_CENTER: [number, number] = [31.34654, 30.51193];
const DEFAULT_ZOOM = 14.9;
const DEFAULT_STYLE_URL = '/map/style.json';
const MARK_TRANSITION_MS = 200;
/** Rider size at the zoom of following. It grows with the streets, so it fits a side street at every zoom. */
const RIDER_PX = 54;
const RIDER_FOLLOWED_PX = 66;
const RIDER_MIN_PX = 40;
const RIDER_MAX_PX = 110;
const RIDER_GROWTH_PER_ZOOM = 1.5;
const TAP_RIPPLE_MS = 500;
const TRIP_REVEAL_DELAY_S = 0.45;
const TRIP_REVEAL_S = 1.1;
/** How far the courier may be from the planned street line before the plan is stale. */
const TRIP_STALE_OFF_M = 150;
const TRIP_STALE_MIN_GAP_MS = 4_000;
/** Camera keeps following for a while after the last movement so the look-ahead settles. */
const FOLLOW_SETTLE_MS = 2_500;
const CARD_BOTTOM_GAP_PX = 20;
const DRAG_START_PX = 4;
const MAX_DRAW_TIMES = 2_000;

function riderSizePx(zoom: number, followed: boolean): number {
  const base = followed ? RIDER_FOLLOWED_PX : RIDER_PX;
  const grown = base * Math.pow(RIDER_GROWTH_PER_ZOOM, zoom - FOLLOW_ZOOM_DESKTOP);
  return Math.max(RIDER_MIN_PX, Math.min(RIDER_MAX_PX, grown));
}

/**
 * Standard easing curve cubic-bezier(0.2, 0, 0, 1) matching VISUAL_RULES.
 */
function easeStandard(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  // Newton solve for x(t) = u on cubic Bezier (0, 0) -> (0.2, 0) -> (0, 1) -> (1, 1)
  let t = u;
  for (let i = 0; i < 5; i++) {
    const inv = 1 - t;
    const x = 3 * inv * inv * t * 0.2 + t * t * t;
    const dx = 3 * inv * inv * 0.2 - 6 * inv * t * 0.2 + 3 * t * t;
    if (Math.abs(dx) < 1e-6) break;
    t = Math.max(0, Math.min(1, t - (x - u) / dx));
  }
  const inv = 1 - t;
  return 3 * inv * t * t + t * t * t;
}

function resolveRelativeUrl(url: string, baseHref: string): string {
  if (url.startsWith('./') || url.startsWith('../')) {
    return new URL(url, baseHref).href;
  }
  return url;
}

function resolveStyleRelativeUrls(
  style: maplibregl.StyleSpecification,
  baseHref: string
): maplibregl.StyleSpecification {
  const next: maplibregl.StyleSpecification = { ...style };
  if (typeof next.sprite === 'string') {
    next.sprite = resolveRelativeUrl(next.sprite, baseHref);
  } else if (Array.isArray(next.sprite)) {
    next.sprite = next.sprite.map((entry) => ({
      ...entry,
      url: resolveRelativeUrl(entry.url, baseHref),
    }));
  }
  if (typeof next.glyphs === 'string') {
    next.glyphs = resolveRelativeUrl(next.glyphs, baseHref).replace(/%7B/g, '{').replace(/%7D/g, '}');
  }
  if (next.sources) {
    const resolvedSources: Record<string, maplibregl.SourceSpecification> = {};
    for (const [key, src] of Object.entries(next.sources)) {
      if (src.type === 'geojson' && typeof src.data === 'string') {
        resolvedSources[key] = { ...src, data: resolveRelativeUrl(src.data, baseHref) };
      } else {
        resolvedSources[key] = src;
      }
    }
    next.sources = resolvedSources;
  }
  return next;
}

function makeLineFeatureCollection(coords?: readonly (readonly [number, number])[]) {
  if (!coords || coords.length < 2) {
    return { type: 'FeatureCollection' as const, features: [] };
  }
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: coords.map((pt) => [pt[0], pt[1]]),
        },
        properties: {},
      },
    ],
  };
}

function toPose(camera: maplibregl.CameraOptions | undefined, zoom: number): CameraPose | null {
  if (!camera?.center) return null;
  const c = maplibregl.LngLat.convert(camera.center);
  return { center: [c.lng, c.lat], zoom };
}

function sameStop(a: CourierTrip | null, b: CourierTrip | null): boolean {
  return (
    a !== null &&
    b !== null &&
    a.stop.lngLat[0] === b.stop.lngLat[0] &&
    a.stop.lngLat[1] === b.stop.lngLat[1]
  );
}

/** Metres per CSS pixel of the 512 px MapLibre tile pyramid at a latitude and zoom. */
function metresPerPixel(lat: number, zoom: number): number {
  return (78_271.517 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export function LiveMap({
  store,
  courierNames,
  selectedCourierId,
  numberedCourierIds,
  onSelectCourier,
  fitPoints,
  safePadding,
  routeAhead,
  routeConnectors,
  pins,
  focus = null,
  showCard = false,
  onReturn,
  onTripStale,
  onFrame,
  onReady,
}: LiveMapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardTitleRef = useRef<HTMLHeadingElement | null>(null);
  const cardSubRef = useRef<HTMLParagraphElement | null>(null);
  const cardMinRef = useRef<HTMLDivElement | null>(null);
  const cardMinValueRef = useRef<HTMLElement | null>(null);
  const cardBarRef = useRef<HTMLElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const [detached, setDetached] = useState(false);

  const live = useRef({
    selectedId: selectedCourierId as string | null,
    numbered: new Map<string, number>(),
    names: courierNames,
    onSelect: onSelectCourier,
    onFrame,
    onReady,
    onTripStale,
    route: [] as [number, number][],
    routeConnectors: routeConnectors ?? ([] as readonly (readonly [LngLat, LngLat])[]),
    pins,
    safePadding,
    fitPoints,
    showCard,
    focus,
    matters: new Set<string>(),
  });
  const markAnimRef = useRef<Map<string, MarkTransition>>(new Map());
  const hasInitMatterRef = useRef(false);

  // Latest props for the engine, which runs outside React.
  useEffect(() => {
    const L = live.current;
    L.selectedId = selectedCourierId;
    L.names = courierNames;
    L.onSelect = onSelectCourier;
    L.onFrame = onFrame;
    L.onReady = onReady;
    L.onTripStale = onTripStale;
    L.route = routeAhead && routeAhead.length >= 2 ? smoothRouteCorners(routeAhead) : [];
    L.routeConnectors = routeConnectors ?? [];
    L.pins = pins;
    L.safePadding = safePadding;
    L.fitPoints = fitPoints;
    L.showCard = showCard;

    const nextNum = new Map<string, number>();
    const nextMatter = new Set<string>();
    if (numberedCourierIds) {
      for (let i = 0; i < numberedCourierIds.length && i < 3; i++) {
        const id = numberedCourierIds[i]!;
        nextNum.set(id, i + 1);
        nextMatter.add(id);
      }
    }
    if (selectedCourierId) nextMatter.add(selectedCourierId);
    if (focus) nextMatter.add(focus.courierId);
    L.numbered = nextNum;

    const now = performance.now();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const anims = markAnimRef.current;
    if (!hasInitMatterRef.current) {
      hasInitMatterRef.current = true;
      for (const id of nextMatter) {
        anims.set(id, { from: 1, to: 1, startMs: now - MARK_TRANSITION_MS });
      }
    } else {
      const prevMatter = L.matters;
      for (const id of new Set<string>([...prevMatter, ...nextMatter])) {
        const was = prevMatter.has(id);
        const nowMatters = nextMatter.has(id);
        if (was === nowMatters) continue;
        const existing = anims.get(id);
        let curVal = was ? 1 : 0;
        if (existing) {
          const u = Math.max(0, Math.min(1, (now - existing.startMs) / MARK_TRANSITION_MS));
          curVal = existing.from + (existing.to - existing.from) * easeStandard(u);
        }
        const toVal = nowMatters ? 1 : 0;
        anims.set(id, {
          from: reduced ? toVal : curVal,
          to: toVal,
          startMs: reduced ? now - MARK_TRANSITION_MS : now,
        });
      }
    }
    L.matters = nextMatter;
    L.focus = focus;
    engineRef.current?.redraw();
  }, [
    selectedCourierId,
    numberedCourierIds,
    courierNames,
    onSelectCourier,
    onFrame,
    onReady,
    onTripStale,
    routeAhead,
    routeConnectors,
    pins,
    safePadding,
    fitPoints,
    showCard,
    focus,
  ]);

  useEffect(() => {
    const container = mapContainerRef.current;
    const overlay = overlayRef.current;
    const wrap = wrapRef.current;
    if (!container || !overlay || !wrap) return;

    const absStyleUrl = new URL(DEFAULT_STYLE_URL, window.location.origin).href;
    const styleBaseUrl = new URL('./', absStyleUrl).href;

    const map = new maplibregl.Map({
      container,
      style: absStyleUrl,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      pitch: 0,
      minPitch: 0,
      maxPitch: 0,
      bearing: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
      renderWorldCopies: false,
      fadeDuration: 0,
      transformStyle: (_prev, next) => resolveStyleRelativeUrls(next, styleBaseUrl),
      transformRequest: (url) => ({
        url: resolveRelativeUrl(url, styleBaseUrl),
      }),
    });
    map.keyboard.disableRotation();
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    const ctx = overlay.getContext('2d');
    const pal: OverlayPalette = readPalette(wrap);
    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const cam = createCameraMotion({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
    const governor = createFrameGovernor();

    let dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    let cssW = 0;
    let cssH = 0;
    let destroyed = false;
    let styleReady = false;
    let fitPending = false;
    let lastFrameTs = 0;
    let lastMotionMs = -Infinity;
    let rafId: number | null = null;
    let sprites: RiderSprites | null = null;
    let trees: TreeField | null = null;
    let focusState: FocusState | null = null;
    let tap: { x: number; y: number; t: number } | null = null;
    let hits: ScreenCourierHit[] = [];
    let hoveredId: string | null = null;
    let pinTagRects: PlacedPinTag[] = [];
    let lastStaleMs = -Infinity;
    let cardBarPct = '';
    let cardMinText = '';
    let cardSubText = '';
    let cardTitleText = '';
    let focusOnline = true;
    let ownRender = false;
    let pressed: { x: number; y: number } | null = null;
    const drawTimes: number[] = [];

    function currentPose(): CameraPose {
      const c = map.getCenter();
      return { center: [c.lng, c.lat], zoom: map.getZoom() };
    }

    function syncOverlaySize(): void {
      const rect = wrap!.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      cssW = rect.width;
      cssH = rect.height;
      const pw = Math.round(cssW * dpr);
      const ph = Math.round(cssH * dpr);
      if (overlay!.width !== pw || overlay!.height !== ph) {
        overlay!.width = pw;
        overlay!.height = ph;
      }
    }

    function evalMarkProgress(id: string, nowMs: number): number {
      const anim = markAnimRef.current.get(id);
      if (!anim) return 0;
      const u = Math.max(0, Math.min(1, (nowMs - anim.startMs) / MARK_TRANSITION_MS));
      const val = anim.from + (anim.to - anim.from) * easeStandard(u);
      if (u >= 1 && anim.to === 0) {
        markAnimRef.current.delete(id);
        return 0;
      }
      return val;
    }

    function hasActiveMarkAnim(nowMs: number): boolean {
      for (const anim of markAnimRef.current.values()) {
        if (nowMs < anim.startMs + MARK_TRANSITION_MS) return true;
      }
      return false;
    }

    // ---- camera -------------------------------------------------------------------------------

    /** Poses are plain centre + zoom; the free area above the tray or card is a metre shift. */
    function clearanceBottomPx(): number {
      const L = live.current;
      if (L.showCard && cardRef.current) return cardRef.current.offsetHeight + CARD_BOTTOM_GAP_PX;
      return L.safePadding?.bottom ?? 0;
    }

    function followShiftM(): number {
      const topPx = live.current.safePadding?.top ?? 0;
      const shiftPx = (clearanceBottomPx() - topPx) / 2;
      return shiftPx * metresPerPixel(DEFAULT_CENTER[1], FOLLOW_ZOOM_DESKTOP);
    }

    function fitPose(): CameraPose | null {
      const L = live.current;
      const points = L.fitPoints;
      if (!points || points.length === 0) return null;
      const w = wrap!.clientWidth || 800;
      const h = wrap!.clientHeight || 600;
      const sp = L.safePadding;
      const rawTop = (sp?.top ?? 0) + 56;
      const rawBottom = (sp?.bottom ?? 0) + 56;
      const rawLeft = (sp?.left ?? 0) + 88;
      const rawRight = (sp?.right ?? 0) + 88;
      const maxVert = Math.max(0, h - 140);
      const vertScale = rawTop + rawBottom > maxVert && rawTop + rawBottom > 0 ? maxVert / (rawTop + rawBottom) : 1;
      const maxHoriz = Math.max(0, w - 140);
      const horizScale = rawLeft + rawRight > maxHoriz && rawLeft + rawRight > 0 ? maxHoriz / (rawLeft + rawRight) : 1;
      const padding = {
        top: Math.round(rawTop * vertScale),
        bottom: Math.round(rawBottom * vertScale),
        left: Math.round(rawLeft * horizScale),
        right: Math.round(rawRight * horizScale),
      };
      if (points.length === 1) {
        const pt = points[0]!;
        const cam1 = map.cameraForBounds(new maplibregl.LngLatBounds([pt[0], pt[1]], [pt[0], pt[1]]), {
          padding,
          maxZoom: 15.2,
        });
        return toPose(cam1, 15.2);
      }
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of points) bounds.extend([pt[0], pt[1]]);
      const target = map.cameraForBounds(bounds, { padding, maxZoom: 15.6 });
      return toPose(target, target?.zoom ?? DEFAULT_ZOOM);
    }

    function advanceCamera(nowMs: number, couriers: readonly SampledCourier[]): void {
      const mode = cam.getMode();
      // A pressed map belongs to the admin: moving it under the pointer would cancel the drag.
      if (mode === 'idle' || mode === 'detached' || pressed) return;
      let sample: { lng: number; lat: number; bearing: number } | null = null;
      const id = cam.getTargetCourierId();
      if (id) {
        for (const c of couriers) {
          if (c.id === id) {
            sample = { lng: c.lng, lat: c.lat, bearing: c.bearing };
            break;
          }
        }
      }
      const pose = cam.step(nowMs, sample, followShiftM());
      const now = currentPose();
      const still =
        Math.abs(now.center[0] - pose.center[0]) < 1e-8 &&
        Math.abs(now.center[1] - pose.center[1]) < 1e-8 &&
        Math.abs(now.zoom - pose.zoom) < 1e-5;
      if (still) return;
      ownRender = true;
      map.jumpTo({ center: [pose.center[0], pose.center[1]], zoom: pose.zoom });
      map.redraw();
      ownRender = false;
    }

    // ---- drawing ------------------------------------------------------------------------------

    function setCardText(): void {
      // The card is written only when a value changed.
      const title = cardTitleRef.current;
      const sub = cardSubRef.current;
      const minWrap = cardMinRef.current;
      const minValue = cardMinValueRef.current;
      const bar = cardBarRef.current;
      if (!title || !sub || !minWrap || !minValue || !bar) return;
      const fs = focusState;
      if (!fs) return;
      const name = live.current.names.get(fs.courierId) ?? fs.courierId;
      const sample = store.sampleAll(performance.now()).find((c) => c.id === fs.courierId);
      let nextTitle: string;
      let nextSub = '';
      let nextMin = '';
      let nextBar = '0%';
      if (sample && sample.status === 'busy' && fs.trip) {
        const loc = locateOnLine(fs.trip.line, [sample.lng, sample.lat]);
        const left = Math.max(0, fs.trip.line.lengthM - loc.alongM);
        nextTitle = `${name} رايح ل${fs.trip.stop.label}`;
        nextSub = `باقي ${Math.round(left / 10) * 10} م`;
        nextMin = String(etaMinutes(left));
        nextBar = `${Math.min(100, (100 * loc.alongM) / Math.max(1, fs.trip.line.lengthM)).toFixed(1)}%`;
      } else if (sample && sample.status === 'busy') {
        nextTitle = `${name} مشغول`;
      } else {
        nextTitle = `${name} فاضي`;
        nextSub = 'مفيش طلب معاه دلوقتي';
      }
      if (nextTitle !== cardTitleText) {
        cardTitleText = nextTitle;
        title.textContent = nextTitle;
      }
      if (nextSub !== cardSubText) {
        cardSubText = nextSub;
        sub.textContent = nextSub;
      }
      if (nextMin !== cardMinText) {
        cardMinText = nextMin;
        minWrap.hidden = nextMin === '';
        minValue.textContent = nextMin;
      }
      if (nextBar !== cardBarPct) {
        cardBarPct = nextBar;
        bar.style.width = nextBar;
      }
    }

    function drawOverlay(nowMs: number, couriers: readonly SampledCourier[]): void {
      if (!ctx || destroyed) return;
      if (cssW === 0 || cssH === 0) syncOverlaySize();
      if (cssW === 0 || cssH === 0) return;

      const L = live.current;
      const reduced = reducedQuery.matches;
      const detail = governor.level();
      const tSec = nowMs / 1000;
      const zoom = map.getZoom();
      const near = smoothstep(15.5, 16.5, zoom);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const project = (lng: number, lat: number): ScreenPoint => {
        const p = map.project([lng, lat]);
        return { x: p.x, y: p.y };
      };

      // 1. Trees on green ground, below everything else
      const treeAlpha = smoothstep(15.3, 16, zoom);
      if (trees && treeAlpha > 0 && detail < 2) {
        const b = map.getBounds();
        drawTrees(
          ctx,
          trees,
          project,
          b.getWest(),
          b.getEast(),
          b.getSouth(),
          b.getNorth(),
          zoom,
          tSec,
          treeAlpha,
          !reduced && detail === 0,
          pal,
          cssW,
          cssH
        );
      }

      const nextHits: ScreenCourierHit[] = [];
      const occupied: ScreenBox[] = [{ x: 6, y: 6, w: 185, h: 24 }];
      const selId = L.selectedId;
      const fs = focusState;
      const followedId = fs?.courierId ?? null;
      const hovId = hoveredId;

      // 2. Followed courier: fading trail behind, trip ahead that draws itself, destination pulse
      let destination: { x: number; y: number; label: string } | null = null;
      if (fs) {
        const c = couriers.find((s) => s.id === fs.courierId);
        focusOnline = c?.online ?? false;
        const since = (nowMs - fs.sinceMs) / 1000;
        const fade = reduced ? 1 : smoothstep(0.25, 1, since);
        const lineWidth = mix(5.5, 11, near);
        if (c) {
          const trail = store.getTrail(c.id, nowMs).map((p) => project(p[0], p[1]));
          drawTrail(ctx, trail, lineWidth, fade, pal);
        }
        const trip = fs.trip;
        if (trip && c) {
          const loc = locateOnLine(trip.line, [c.lng, c.lat]);
          if (loc.offM > TRIP_STALE_OFF_M && nowMs - lastStaleMs > TRIP_STALE_MIN_GAP_MS) {
            lastStaleMs = nowMs;
            L.onTripStale?.();
          }
          const reveal = reduced
            ? 1
            : easeInOutCubic(((nowMs - fs.revealMs) / 1000 - TRIP_REVEAL_DELAY_S) / TRIP_REVEAL_S);
          const endM = loc.alongM + (trip.line.lengthM - loc.alongM) * reveal;
          const ahead = sliceLine(trip.line, loc.alongM, endM).map((p) => project(p[0], p[1]));
          const dashOffset = !reduced && detail === 0 && c.online ? -tSec * 34 : null;
          drawTripAhead(ctx, ahead, lineWidth, dashOffset, fade, pal);
          drawConnectors(
            ctx,
            trip.connectors.map(([a, b]) => [project(a[0], a[1]), project(b[0], b[1])] as const),
            fade * (reveal > 0.95 ? 1 : 0),
            pal
          );
          for (const p of ahead) {
            if (p.x >= -12 && p.x <= cssW + 12 && p.y >= -12 && p.y <= cssH + 12) {
              occupied.push({ x: p.x - 7, y: p.y - 7, w: 14, h: 14 });
            }
          }
          if (reveal > 0.95) {
            const dest = project(trip.stop.lngLat[0], trip.stop.lngLat[1]);
            const hasPin = L.pins?.some((pin) => {
              const pp = project(pin.lngLat[0], pin.lngLat[1]);
              return Math.hypot(pp.x - dest.x, pp.y - dest.y) < 14;
            });
            const pulse = reduced || !c.online ? null : (tSec % 1.8) / 1.8;
            if (hasPin) {
              drawDestination(ctx, dest.x, dest.y, pulse, 0, pal);
              if (pulse !== null) drawPulseOnly(ctx, dest, pulse, fade);
            } else {
              drawDestination(ctx, dest.x, dest.y, pulse, fade, pal);
              destination = { x: dest.x, y: dest.y, label: trip.stop.label };
            }
          }
        }
      }

      // 3. Order trip (street line in the style) obstacles and dotted last metres
      const routePts = L.route;
      if (routePts.length >= 2) {
        let prevPt = map.project(routePts[0]!);
        for (let i = 1; i < routePts.length; i++) {
          const curPt = map.project(routePts[i]!);
          const segLen = Math.hypot(curPt.x - prevPt.x, curPt.y - prevPt.y);
          const steps = Math.max(1, Math.ceil(segLen / 16));
          for (let s = 0; s <= steps; s++) {
            const f = s / steps;
            const rx = prevPt.x + (curPt.x - prevPt.x) * f;
            const ry = prevPt.y + (curPt.y - prevPt.y) * f;
            if (rx >= -12 && rx <= cssW + 12 && ry >= -12 && ry <= cssH + 12) {
              occupied.push({ x: rx - 7, y: ry - 7, w: 14, h: 14 });
            }
          }
          prevPt = curPt;
        }
      }
      drawConnectors(
        ctx,
        L.routeConnectors.map(([a, b]) => [project(a[0], a[1]), project(b[0], b[1])] as const),
        1,
        pal
      );

      // 4. Shop diamond and customer dot
      const projectedPins: Array<{ pin: MapPin; x: number; y: number }> = [];
      if (L.pins) {
        for (const pin of L.pins) {
          const p = map.project([pin.lngLat[0], pin.lngLat[1]]);
          if (p.x < -60 || p.x > cssW + 60 || p.y < -60 || p.y > cssH + 60) continue;
          projectedPins.push({ pin, x: p.x, y: p.y });
          occupied.push({ x: p.x - 14, y: p.y - 14, w: 28, h: 28 });
          if (pin.kind === 'shop') drawShopPin(ctx, p.x, p.y, pal);
          else drawCustomerPin(ctx, p.x, p.y, pal);
        }
      }

      // 5. Couriers: small drops far away, riders for those who matter and for everyone close up
      interface Mark {
        courier: SampledCourier;
        x: number;
        y: number;
        mix: number;
      }
      const marks: Mark[] = [];
      for (let i = 0; i < couriers.length; i++) {
        const courier = couriers[i]!;
        const pt = map.project([courier.lng, courier.lat]);
        if (pt.x < -90 || pt.x > cssW + 90 || pt.y < -90 || pt.y > cssH + 90) continue;
        const progress = evalMarkProgress(courier.id, nowMs);
        const riderMix = sprites ? Math.max(progress, near) : 0;
        marks.push({ courier, x: pt.x, y: pt.y, mix: riderMix });
      }

      for (const m of marks) {
        if (m.mix < 0.999) {
          drawDrop(ctx, m.x, m.y, m.courier.bearing, m.courier.visualState, 1 - m.mix, 1 + 0.35 * m.mix, pal);
        }
        if (m.mix < 0.5) {
          nextHits.push({ id: m.courier.id, x: m.x, y: m.y, hitR: 20 });
          occupied.push({ x: m.x - 16, y: m.y - 16, w: 32, h: 32 });
        }
      }

      marks.sort((a, b) => a.y - b.y);
      const pills: Array<{ x: number; y: number; name: string; rank: number | undefined; selected: boolean; alpha: number }> = [];
      const pulse01 = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(tSec * 3);
      for (const m of marks) {
        if (m.mix <= 0.001 || !sprites) continue;
        const c = m.courier;
        const isMe = c.id === selId || c.id === followedId;
        const size = riderSizePx(zoom, isMe);
        if (isMe) drawRing(ctx, m.x, m.y, size, pulse01, !c.online, m.mix, pal);
        const frame = pickRiderFrame(sprites.manifest, c.bearing, c.leanDeg);
        const sheet = sprites.sheet(c.visualState, frame.lean) ?? sprites.sheet(c.visualState, 0);
        if (sheet) drawRider(ctx, sprites, frame, sheet, m.x, m.y, size, c.bearing, m.mix);
        const hitY = m.y - size * 0.3;
        nextHits.push({ id: c.id, x: m.x, y: hitY, hitR: Math.max(20, size * 0.38) });
        occupied.push({ x: m.x - size * 0.3, y: m.y - size * 0.7, w: size * 0.6, h: size * 0.75 });
        if (m.mix > 0.6) {
          pills.push({
            x: m.x,
            y: m.y - size * 0.66 + (1 - m.mix) * 6,
            name: L.names.get(c.id) ?? c.id,
            rank: L.numbered.get(c.id),
            selected: c.id === selId || c.id === followedId,
            alpha: m.mix,
          });
        }
      }
      for (const pill of pills) {
        occupied.push(drawCourierPill(ctx, pill.x, pill.y, pill.name, pill.rank, pill.selected, pill.alpha, pal));
      }

      // 6. Name tags of the shop, the customer and the followed courier's destination
      const tagBounds = {
        left: 8,
        top: 32,
        right: cssW - 8,
        bottom: Math.max(80, cssH - clearanceBottomPx() - 8),
      };
      const nextPinTags: PlacedPinTag[] = [];
      for (const item of projectedPins) {
        if (!item.pin.label) continue;
        const { bw, bh } = measureInkTag(ctx, item.pin.label, null, pal);
        const box = placePinTag(item.x, item.y, bw, bh, item.pin.kind, occupied, tagBounds);
        occupied.push(box);
        drawInkTag(ctx, box, item.pin.label, null, pal);
        nextPinTags.push({ kind: item.pin.kind, label: item.pin.label, x: box.x, y: box.y, w: box.w, h: box.h });
      }
      if (destination) {
        const { bw, bh } = measureInkTag(ctx, destination.label, null, pal);
        const box = placePinTag(destination.x, destination.y, bw, bh, 'customer', occupied, tagBounds);
        occupied.push(box);
        drawInkTag(ctx, box, destination.label, null, pal);
      }
      pinTagRects = nextPinTags;

      // 7. Hover tag for a quiet drop
      if (hovId) {
        const m = marks.find((s) => s.courier.id === hovId && s.mix < 0.5);
        if (m) {
          const displayName = L.names.get(m.courier.id) ?? m.courier.id;
          let subLine: string | null = null;
          if (!m.courier.online) subLine = `مفيش إشارة · ${formatLastSeen(m.courier.lastSeenTs)}`;
          else if (m.courier.status === 'busy') subLine = 'مشغول';
          const { bw, bh } = measureInkTag(ctx, displayName, subLine, pal);
          const box = placePinTag(m.x, m.y, bw, bh, 'customer', occupied, tagBounds);
          drawInkTag(ctx, box, displayName, subLine, pal);
        }
      }

      if (tap && nowMs - tap.t < TAP_RIPPLE_MS) {
        drawTapRipple(ctx, tap.x, tap.y, (nowMs - tap.t) / TAP_RIPPLE_MS, pal);
      }

      hits = nextHits;
      ctx.restore();
    }

    function needsFrames(nowMs: number): boolean {
      if (document.hidden) return false;
      if (store.hasActiveMotion(nowMs)) {
        lastMotionMs = nowMs;
        return true;
      }
      if (hasActiveMarkAnim(nowMs)) return true;
      const mode = cam.getMode();
      if (mode === 'flying' || mode === 'returning') return true;
      if (focusState && focusOnline && !reducedQuery.matches) return true;
      if (focusState && nowMs < focusState.revealMs + (TRIP_REVEAL_DELAY_S + TRIP_REVEAL_S) * 1000 + 50) return true;
      if (mode === 'following' && nowMs - lastMotionMs < FOLLOW_SETTLE_MS) return true;
      if (tap && nowMs - tap.t < TAP_RIPPLE_MS) return true;
      return false;
    }

    function scheduleDraw(): void {
      if (destroyed || rafId !== null) return;
      rafId = requestAnimationFrame(tick);
    }

    function tick(now: number): void {
      rafId = null;
      if (destroyed) return;
      if (lastFrameTs > 0) {
        const dt = now - lastFrameTs;
        live.current.onFrame?.(dt);
        governor.record(dt);
      }
      lastFrameTs = now;
      const couriers = store.sampleAll(now);
      const drawStart = performance.now();
      advanceCamera(now, couriers);
      drawOverlay(now, couriers);
      if (drawTimes.length < MAX_DRAW_TIMES) drawTimes.push(performance.now() - drawStart);
      if (focusState && live.current.showCard) setCardText();
      if (needsFrames(now)) scheduleDraw();
      else lastFrameTs = 0;
    }

    function findCourierAt(x: number, y: number): ScreenCourierHit | null {
      let best: ScreenCourierHit | null = null;
      let bestDistSq = Infinity;
      for (let i = hits.length - 1; i >= 0; i--) {
        const h = hits[i]!;
        const d2 = (h.x - x) * (h.x - x) + (h.y - y) * (h.y - y);
        if (d2 <= h.hitR * h.hitR && d2 < bestDistSq) {
          bestDistSq = d2;
          best = h;
        }
      }
      return best;
    }

    // ---- engine API used by the React effects -------------------------------------------------

    const engine: Engine = {
      applyFocus(next) {
        const now = performance.now();
        if (next) {
          const prev = focusState;
          const choice = !prev || prev.courierId !== next.courierId || prev.seq !== next.seq;
          map.stop();
          focusState = {
            courierId: next.courierId,
            seq: next.seq,
            trip: next.trip,
            sinceMs: choice ? now : prev!.sinceMs,
            // A new plan to the same stop continues the line; it does not draw itself again.
            revealMs: choice || !sameStop(prev!.trip, next.trip) ? now : prev!.revealMs,
          };
          if (choice) {
            cam.syncPose(currentPose());
            cam.flyToCourier(next.courierId, now, reducedQuery.matches);
            setDetached(false);
          }
        } else if (focusState) {
          focusState = null;
          map.stop();
          cam.syncPose(currentPose());
          cam.flyToPose(fitPose() ?? { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM }, now, reducedQuery.matches);
          setDetached(false);
          cardTitleText = '';
          cardSubText = '';
          cardMinText = '';
          cardBarPct = '';
        }
        scheduleDraw();
      },
      fit() {
        if (!styleReady) {
          fitPending = true;
          return;
        }
        if (focusState) return;
        const target = fitPose();
        if (!target) return;
        if (cam.getMode() === 'returning') {
          cam.flyToPose(target, performance.now(), reducedQuery.matches);
          scheduleDraw();
          return;
        }
        map.easeTo({
          center: [target.center[0], target.center[1]],
          zoom: target.zoom,
          pitch: 0,
          bearing: 0,
          duration: reducedQuery.matches ? 0 : 280,
        });
      },
      resumeFollowing() {
        map.stop();
        cam.syncPose(currentPose());
        cam.resumeFollowing(performance.now(), reducedQuery.matches);
        setDetached(false);
        scheduleDraw();
      },
      redraw: scheduleDraw,
    };
    engineRef.current = engine;

    // ---- assets -------------------------------------------------------------------------------

    void createRiderSprites(new URL('./sprites/couriers.json', styleBaseUrl).href, scheduleDraw)
      .then((loaded) => {
        if (destroyed) return;
        sprites = loaded;
        scheduleDraw();
      })
      .catch((err: unknown) => {
        console.error('Rider sprites failed to load', err);
      });
    void fetch(new URL('./data/trees.json', styleBaseUrl).href)
      .then(async (res) => {
        if (!res.ok) throw new Error(`trees.json ${res.status}`);
        const body = (await res.json()) as { trees: ReadonlyArray<readonly [number, number, number, number]> };
        const data = new Float32Array(body.trees.length * 4);
        body.trees.forEach((t, i) => data.set(t, i * 4));
        if (destroyed) return;
        trees = { data };
        scheduleDraw();
      })
      .catch((err: unknown) => {
        console.error('Trees failed to load', err);
      });

    // ---- map events ---------------------------------------------------------------------------

    const handleLoad = () => {
      styleReady = true;
      syncOverlaySize();
      (map.getSource('route-ahead') as maplibregl.GeoJSONSource | undefined)?.setData(
        makeLineFeatureCollection(live.current.route)
      );
      if (fitPending) {
        fitPending = false;
        engine.fit();
      }
      scheduleDraw();
      live.current.onReady?.({
        project: (lngLat) => {
          const p = map.project([lngLat[0], lngLat[1]]);
          return { x: p.x, y: p.y };
        },
        getCamera: () => {
          const c = map.getCenter();
          return { lng: c.lng, lat: c.lat, zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
        },
        getPinTagRects: () => pinTagRects,
        getFollow: () => ({
          mode: cam.getMode(),
          courierId: cam.getTargetCourierId(),
          detached: cam.getMode() === 'detached',
        }),
        getFitPoints: () => live.current.fitPoints ?? [],
        getPins: () => live.current.pins ?? [],
        takeDrawTimes: () => drawTimes.splice(0),
      });
    };
    map.on('load', handleLoad);

    // The frame that moved the camera draws the overlay itself; only other renders ask for a frame.
    map.on('render', () => {
      if (!ownRender) scheduleDraw();
    });

    // Dragging or zooming by the admin stops following; a plain click does not.
    const stopFollowing = () => {
      const mode = cam.getMode();
      if (mode === 'idle' || mode === 'detached') return;
      cam.stopFollowing(currentPose());
      setDetached(cam.getMode() === 'detached');
    };
    const onPointerDown = (e: PointerEvent) => {
      pressed = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_START_PX) stopFollowing();
    };
    const onPointerUp = () => {
      pressed = null;
      scheduleDraw();
    };
    container.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    container.addEventListener('wheel', stopFollowing, { capture: true, passive: true });
    container.addEventListener('dblclick', stopFollowing, true);
    map.on('movestart', (e) => {
      if ('originalEvent' in e && e.originalEvent) stopFollowing();
    });

    map.on('mousemove', (e) => {
      const hit = findCourierAt(e.point.x, e.point.y);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== hoveredId) {
        hoveredId = nextHover;
        map.getCanvas().style.cursor = nextHover ? 'pointer' : '';
        scheduleDraw();
      }
    });

    map.on('mouseout', () => {
      if (hoveredId !== null) {
        hoveredId = null;
        map.getCanvas().style.cursor = '';
        scheduleDraw();
      }
    });

    map.on('click', (e) => {
      const hit = findCourierAt(e.point.x, e.point.y);
      if (hit) {
        tap = { x: hit.x, y: hit.y, t: performance.now() };
        live.current.onSelect?.(hit.id);
        scheduleDraw();
      }
    });

    const unsubStore = store.subscribe(scheduleDraw);

    const onVisibility = () => {
      if (!document.hidden) {
        lastFrameTs = 0;
        scheduleDraw();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const ro = new ResizeObserver(() => {
      syncOverlaySize();
      map.resize();
      scheduleDraw();
    });
    ro.observe(wrap);

    return () => {
      destroyed = true;
      unsubStore();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      container.removeEventListener('pointerdown', onPointerDown, true);
      container.removeEventListener('wheel', stopFollowing, true);
      container.removeEventListener('dblclick', stopFollowing, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      map.off('load', handleLoad);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      engineRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [store]);

  // Style source of the order trip
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    (map.getSource('route-ahead') as maplibregl.GeoJSONSource | undefined)?.setData(
      makeLineFeatureCollection(live.current.route)
    );
    engineRef.current?.redraw();
  }, [routeAhead]);

  useEffect(() => {
    engineRef.current?.applyFocus(focus);
  }, [focus]);

  const padTop = safePadding?.top ?? 0;
  const padRight = safePadding?.right ?? 0;
  const padBottom = safePadding?.bottom ?? 0;
  const padLeft = safePadding?.left ?? 0;

  // Fit the trip and the three couriers above the tray (north up, flat, 280 ms)
  useEffect(() => {
    engineRef.current?.fit();
  }, [fitPoints, padTop, padRight, padBottom, padLeft]);

  const resume = useCallback(() => {
    engineRef.current?.resumeFollowing();
  }, []);

  const followedName = focus ? (courierNames.get(focus.courierId) ?? focus.courierId) : '';

  return (
    <div ref={wrapRef} className="live-map" data-testid="live-map">
      <div ref={mapContainerRef} className="live-map__gl" role="region" aria-label="خريطة المناديب والطلبات" />
      <canvas ref={overlayRef} className="live-map__overlay" aria-hidden="true" />
      <div className="live-map__attribution" dir="ltr" data-testid="osm-attribution">
        © OpenStreetMap contributors
      </div>
      {focus && (detached || !showCard) ? (
        <div className="live-map__actions">
          {detached ? (
            <button type="button" className="live-map__action" onClick={resume} data-testid="follow-btn">
              ارجع ل{followedName}
            </button>
          ) : null}
          {showCard ? null : (
            <button type="button" className="live-map__action" onClick={onReturn} data-testid="whole-map-btn">
              الخريطة كلها
            </button>
          )}
        </div>
      ) : null}
      {focus && showCard ? (
        <div ref={cardRef} className="focus-card" data-testid="courier-card">
          <div className="focus-card__row">
            <div className="focus-card__who">
              <h2 ref={cardTitleRef} className="focus-card__title" />
              <p ref={cardSubRef} className="focus-card__sub tabular-nums" />
            </div>
            <div ref={cardMinRef} className="focus-card__min tabular-nums" hidden>
              <small>حوالي</small> <b ref={cardMinValueRef} /> <small>د</small>
            </div>
          </div>
          <div className="focus-card__bar" aria-hidden="true">
            <i ref={cardBarRef} />
          </div>
          <button type="button" className="focus-card__all" onClick={onReturn} data-testid="card-all-map">
            الخريطة كلها
          </button>
        </div>
      ) : null}
    </div>
  );
}

function drawPulseOnly(ctx: CanvasRenderingContext2D, p: ScreenPoint, pulse01: number, alpha: number): void {
  // The shop pin already marks the stop; only its slow pulse is added.
  ctx.save();
  ctx.globalAlpha *= alpha * 0.35 * (1 - pulse01);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 9 + pulse01 * 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

