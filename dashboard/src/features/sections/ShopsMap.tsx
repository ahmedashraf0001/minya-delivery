import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { resolveRelativeUrl, resolveStyleRelativeUrls } from '../map/styleUrls';
import type { Shop } from './sectionsApi';
import {
  drawShopIcon,
  iconName,
  ICON_PIXEL_RATIO,
  readShopPalette,
  SHOP_KINDS,
} from './shopIcons';
import { shopKind } from './shopTools';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const STYLE_URL = '/map/style.json';
const DEFAULT_CENTER: [number, number] = [31.34654, 30.51193];
const DEFAULT_ZOOM = 14.2;
const SHOPS = 'sec-shops';
const DRAFT = 'sec-draft';

interface ShopsMapProps {
  readonly shops: readonly Shop[];
  /** Changes when the list is a different one (another filter), so the map frames it again. Null while the new list is still coming. */
  readonly fitKey: string | null;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  /** While true, a click on the map is a place, not a choice. */
  readonly placing: boolean;
  readonly draft: readonly [number, number] | null;
  readonly onPlace: (lng: number, lat: number) => void;
}

function shopCollection(shops: readonly Shop[], selectedId: string | null) {
  return {
    type: 'FeatureCollection' as const,
    features: shops.map((s) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
      properties: { id: s.id, icon: iconName(shopKind(s), s.id === selectedId) },
    })),
  };
}

function draftCollection(draft: readonly [number, number] | null) {
  return {
    type: 'FeatureCollection' as const,
    features: draft
      ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [...draft] }, properties: {} }]
      : [],
  };
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ShopsMap({ shops, fitKey, selectedId, onSelect, placing, draft, onPlace }: ShopsMapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const live = useRef({ onSelect, onPlace, placing });
  useEffect(() => {
    live.current = { onSelect, onPlace, placing };
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const absStyle = new URL(STYLE_URL, window.location.origin).href;
    const base = new URL('./', absStyle).href;
    const map = new maplibregl.Map({
      container: wrap,
      style: absStyle,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      pitch: 0,
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: false,
      renderWorldCopies: false,
      fadeDuration: 0,
      transformStyle: (_prev, next) => resolveStyleRelativeUrls(next, base),
      transformRequest: (url) => ({ url: resolveRelativeUrl(url, base) }),
    });
    map.keyboard.disableRotation();
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    map.on('load', () => {
      const pal = readShopPalette(document.documentElement);
      for (const kind of SHOP_KINDS) {
        for (const selected of [false, true]) {
          map.addImage(iconName(kind, selected), drawShopIcon(kind, selected, pal), { pixelRatio: ICON_PIXEL_RATIO });
        }
      }
      map.addSource(SHOPS, { type: 'geojson', data: shopCollection([], null) });
      map.addSource(DRAFT, { type: 'geojson', data: draftCollection(null) });
      map.addLayer({
        id: SHOPS,
        type: 'symbol',
        source: SHOPS,
        layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      });
      map.addLayer({
        id: DRAFT,
        type: 'symbol',
        source: DRAFT,
        layout: { 'icon-image': iconName('confirmed', true), 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      });
      map.on('click', SHOPS, (e) => {
        if (live.current.placing) return;
        const id = e.features?.[0]?.properties?.['id'];
        if (typeof id === 'string') live.current.onSelect(id);
      });
      map.on('click', (e) => {
        if (live.current.placing) live.current.onPlace(e.lngLat.lng, e.lngLat.lat);
      });
      map.on('mouseenter', SHOPS, () => {
        if (!live.current.placing) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', SHOPS, () => {
        if (!live.current.placing) map.getCanvas().style.cursor = '';
      });
      setReady(true);
    });

    return () => {
      setReady(false);
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource(SHOPS) as maplibregl.GeoJSONSource | undefined)?.setData(shopCollection(shops, selectedId));
  }, [ready, shops, selectedId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource(DRAFT) as maplibregl.GeoJSONSource | undefined)?.setData(draftCollection(draft));
  }, [ready, draft]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getCanvas().style.cursor = placing ? 'crosshair' : '';
  }, [ready, placing]);

  // Frame the list once per list, not on every refresh.
  const framedFor = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || fitKey === null || shops.length === 0 || framedFor.current === fitKey) return;
    framedFor.current = fitKey;
    const bounds = new maplibregl.LngLatBounds();
    for (const s of shops) bounds.extend([s.lng, s.lat]);
    map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: reducedMotion() ? 0 : 500 });
  }, [ready, shops, fitKey]);

  useEffect(() => {
    const map = mapRef.current;
    const shop = selectedId ? shops.find((s) => s.id === selectedId) : undefined;
    if (!ready || !map || !shop) return;
    if (!map.getBounds().contains([shop.lng, shop.lat])) {
      map.easeTo({ center: [shop.lng, shop.lat], duration: reducedMotion() ? 0 : 400 });
    }
    // Only a new choice moves the camera, not a refreshed list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, selectedId]);

  return (
    <div className="sec-map" data-testid="shops-map">
      <div ref={wrapRef} className="sec-map__gl" role="region" aria-label="خريطة المحلات" />
      <div className="sec-map__attr" dir="ltr" data-testid="osm-attribution">
        © OpenStreetMap contributors
      </div>
    </div>
  );
}
