// MapLibre GL JS style builder strictly driven by PALETTE.md tokens via resolveTheme().
// Renders real Minya al-Qamh OSM GeoJSON: road-buffered town footprint, outside countryside tone,
// canal with lighter edge + shimmer, railway with ties, 3-tier road hierarchy with casings & bridges over canal,
// custom raised landmark icons at close zoom, and offline Alexandria Arabic labels along streets.
import { resolveTheme } from './palettes.js';

export function buildMapStyle(paletteId, mode, osmData) {
  const th = resolveTheme(paletteId, mode);
  const m = th.map;

  // Normalize POI icons (reclassify pharmacy if name mentions pharmacy) & keep only clean Arabic labels
  const hasArabic = (s) => /[\u0600-\u06FF]/.test(s);
  const cleanPoiLabel = (raw) => {
    const s = String(raw || '').trim();
    if (!s || !hasArabic(s)) return '';
    // Keep concise Arabic landmark names (avoid overly long clinic subtitles cluttering the map)
    const words = s.split(/\s+/);
    return words.length > 4 ? words.slice(0, 4).join(' ') : s;
  };
  const poisFc = {
    type: 'FeatureCollection',
    features: (osmData.layers.pois?.features || []).map((f) => {
      const name = String(f.properties?.name || '');
      let cat = f.properties?.cat || 'market';
      if (/pharmacy|صيدلي/i.test(name)) cat = 'pharmacy';
      return {
        ...f,
        properties: {
          ...f.properties,
          cat,
          label: cleanPoiLabel(name),
          icon: `poi-${cat}-${paletteId}-${mode}`,
        },
      };
    }),
  };

  // Deduplicate & prioritize named road labels cleanly while letting MapLibre handle collision avoidance
  const emptyLine = { type: 'FeatureCollection', features: [] };

  return {
    version: 8,
    name: `minya-${paletteId}-${mode}`,
    glyphs: 'localglyphs://{fontstack}/{range}.pbf',
    sources: {
      'town-footprint': { type: 'geojson', data: osmData.layers.townFootprint },
      parks: { type: 'geojson', data: osmData.layers.parks },
      buildings: { type: 'geojson', data: osmData.layers.buildings },
      'waterway-areas': { type: 'geojson', data: osmData.layers.waterwayAreas },
      'waterway-lines': { type: 'geojson', data: osmData.layers.waterwayLines },
      railways: { type: 'geojson', data: osmData.layers.railways },
      roads: { type: 'geojson', data: osmData.layers.roads },
      bridges: { type: 'geojson', data: osmData.layers.bridges },
      pois: { type: 'geojson', data: poisFc },
      places: { type: 'geojson', data: osmData.layers.places },
      'route-done': { type: 'geojson', data: emptyLine },
      'route-ahead': { type: 'geojson', data: emptyLine },
      'route-pulse': { type: 'geojson', data: emptyLine },
    },
    layers: [
      // 1. Outside town countryside background (honest soft green toward tint — zero invented field grid!)
      {
        id: 'bg-outside',
        type: 'background',
        paint: { 'background-color': m.outside },
      },

      // 2. Honest road-buffered town footprint (ground a step warmer and lighter than outside)
      {
        id: 'town-footprint-fill',
        type: 'fill',
        source: 'town-footprint',
        paint: {
          'fill-color': m.townFootprint,
          'fill-antialias': true,
        },
      },
      {
        id: 'town-footprint-edge',
        type: 'line',
        source: 'town-footprint',
        paint: {
          'line-color': m.townEdge,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 4],
          'line-blur': 3,
          'line-opacity': 0.55,
        },
      },

      // 3. Real OSM parks & green areas
      {
        id: 'parks-fill',
        type: 'fill',
        source: 'parks',
        paint: {
          'fill-color': m.park,
          'fill-opacity': 0.9,
        },
      },
      {
        id: 'parks-outline',
        type: 'line',
        source: 'parks',
        paint: {
          'line-color': m.parkStroke,
          'line-width': 1,
          'line-opacity': 0.65,
        },
      },

      // 4. Real OSM buildings (subtle footprint)
      {
        id: 'buildings-fill',
        type: 'fill',
        source: 'buildings',
        minzoom: 14,
        paint: {
          'fill-color': m.building,
          'fill-outline-color': m.buildingStroke,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.25, 16, 0.85],
        },
      },

      // 5. Canal & waterways (clear blue-green, lighter edge, slow animated shimmer)
      {
        id: 'waterway-areas-fill',
        type: 'fill',
        source: 'waterway-areas',
        paint: { 'fill-color': m.canal },
      },
      {
        id: 'canal-edge',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canalEdge,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 7.5,
            14, 14,
            16, 26,
            18, 44,
          ],
        },
      },
      {
        id: 'canal-core',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canal,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 5.2,
            14, 10.2,
            16, 20.5,
            18, 36,
          ],
        },
      },
      {
        id: 'canal-shimmer',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canalShimmer,
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 13, 1.0, 17, 2.5],
          'line-dasharray': [3.5, 6.5],
          'line-opacity': 0.38,
        },
      },

      // 6. Railway (thin dark line with quiet ties)
      {
        id: 'rail-ties',
        type: 'line',
        source: 'railways',
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.railTies,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.2, 16, 5.5],
          'line-dasharray': [0.45, 1.35],
          'line-opacity': 0.72,
        },
      },
      {
        id: 'rail-line',
        type: 'line',
        source: 'railways',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.railLine,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.1, 16, 2.0],
          'line-opacity': 0.85,
        },
      },

      // 7. ROADS: 3 clear tiers (lanes, streets, main roads) with round joins, soft casings, zoom fade & smooth scaling
      // Tier 1: Small lanes (service + residential) — quiet, narrow, fade in smoothly by zoom!
      {
        id: 'road-lane-casing',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['service', 'residential']]],
        minzoom: 12.8,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.laneCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            13.0, 1.5,
            14.2, 3.4,
            16, 7.6,
            18, 15.5,
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.9, 0.0, 14.2, 0.55, 15.6, 0.92],
        },
      },
      {
        id: 'road-lane-fill',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['service', 'residential']]],
        minzoom: 12.8,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.laneFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            13.0, 0.9,
            14.2, 2.2,
            16, 5.8,
            18, 12.8,
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.9, 0.0, 14.2, 0.68, 15.6, 1.0],
        },
      },

      // Tier 2: Streets (tertiary + secondary) — white with soft casing
      {
        id: 'road-street-casing',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['tertiary', 'secondary']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.streetCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 3.2,
            14, 7.8,
            16, 14.8,
            18, 27,
          ],
        },
      },
      {
        id: 'road-street-fill',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['tertiary', 'secondary']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.streetFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 2.0,
            14, 5.6,
            16, 11.8,
            18, 22.8,
          ],
        },
      },

      // Tier 3: Main roads (primary) — pale tint of brand + strong clean casing
      {
        id: 'road-main-casing',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.mainCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 5.8,
            14, 12.2,
            16, 21.5,
            18, 38,
          ],
        },
      },
      {
        id: 'road-main-fill',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.mainFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 3.8,
            14, 9.0,
            16, 17.2,
            18, 32,
          ],
        },
      },

      // 8. BRIDGES (drawn ABOVE canal & railway, split per road tier so tiny rural culverts never float as blobs!)
      {
        id: 'bridges-street-casing',
        type: 'line',
        source: 'bridges',
        filter: ['in', ['get', 'cls'], ['literal', ['secondary', 'tertiary']]],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.bridgeCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 3.6, 14, 8.4, 16, 15.8, 18, 28],
        },
      },
      {
        id: 'bridges-street-fill',
        type: 'line',
        source: 'bridges',
        filter: ['in', ['get', 'cls'], ['literal', ['secondary', 'tertiary']]],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.streetFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 2.0, 14, 5.6, 16, 11.8, 18, 22.8],
        },
      },
      {
        id: 'bridges-main-casing',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.bridgeCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 6.2, 14, 12.8, 16, 22.5, 18, 39],
        },
      },
      {
        id: 'bridges-main-fill',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.mainFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 3.8, 14, 9.0, 16, 17.2, 18, 32],
        },
      },
      {
        id: 'bridges-lane-casing',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'residential'],
        minzoom: 14.5,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.laneCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 14.5, 3.8, 16, 8.0, 18, 16],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.0, 15.5, 0.92],
        },
      },
      {
        id: 'bridges-lane-fill',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'residential'],
        minzoom: 14.5,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.laneFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 14.5, 2.4, 16, 5.8, 18, 12.8],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.0, 15.5, 1.0],
        },
      },

      // 9. ROUTE LAYERS (Passed part faded/dashed, Active part brand with deep casing + traveling light pulse)
      {
        id: 'route-done',
        type: 'line',
        source: 'route-done',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeDone,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 4.5, 17, 7.5],
          'line-dasharray': [1.6, 1.8],
        },
      },
      {
        id: 'route-ahead-casing',
        type: 'line',
        source: 'route-ahead',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 8.5, 17, 13.5],
        },
      },
      {
        id: 'route-ahead',
        type: 'line',
        source: 'route-ahead',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeAhead,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 5.2, 17, 8.6],
        },
      },
      {
        id: 'route-pulse',
        type: 'line',
        source: 'route-pulse',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routePulse,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.4, 17, 5.8],
          'line-blur': 2.2,
          'line-opacity': 0.85,
        },
      },

      // 10. ARABIC STREET LABELS (Alexandria SDF offline, along street, native engine collision handling)
      {
        id: 'road-labels-major',
        type: 'symbol',
        source: 'roads',
        filter: ['all', ['!=', ['get', 'name'], ''], ['in', ['get', 'cls'], ['literal', ['primary', 'secondary', 'tertiary']]]],
        minzoom: 12.8,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 300,
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11.5, 16, 13.5, 18, 15],
          'text-max-angle': 12,
          'text-padding': 10,
          'text-pitch-alignment': 'viewport',
        },
        paint: {
          'text-color': m.labelMajor,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 2.2,
          'text-halo-blur': 0.4,
        },
      },
      {
        id: 'road-labels-local',
        type: 'symbol',
        source: 'roads',
        filter: ['all', ['!=', ['get', 'name'], ''], ['==', ['get', 'cls'], 'residential']],
        minzoom: 15.4,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 290,
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15.4, 10.5, 17.5, 12],
          'text-max-angle': 18,
          'text-padding': 14,
          'text-pitch-alignment': 'viewport',
        },
        paint: {
          'text-color': m.labelText,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 2.0,
          'text-halo-blur': 0.35,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 15.4, 0.0, 16.0, 0.92],
        },
      },

      // 11. LANDMARKS (small custom raised icons, few, only at close zoom)
      {
        id: 'poi-landmarks',
        type: 'symbol',
        source: 'pois',
        minzoom: 15.5,
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': 0.44, // crisp small raised badge
          'icon-allow-overlap': false,
          'icon-padding': 12,
          'text-field': ['get', 'label'],
          'text-font': ['Alexandria Regular'],
          'text-size': 10.5,
          'text-offset': [0, 1.4],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'icon-opacity': ['interpolate', ['linear'], ['zoom'], 15.5, 0.0, 16.1, 1.0],
          'text-color': m.labelText,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 1.8,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 15.8, 0.0, 16.3, 0.9],
        },
      },

      // 12. TOWN / PLACE LABEL
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'places',
        filter: ['==', ['get', 'kind'], 'town'],
        maxzoom: 15.6,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 16, 15, 14],
          'text-padding': 10,
        },
        paint: {
          'text-color': m.labelMajor,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 2.4,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0.95, 15.5, 0.0],
        },
      },
    ],
  };
}

// Draws crisp 2x custom raised landmark badge icons for MapLibre (`map.addImage`)
export function createPoiIconImageData(cat, paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const m = th.map;
  const size = 56; // displayed at 28px via icon-size 0.5
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Soft raised contact shadow
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2 + 3, 18, 0, Math.PI * 2);
  ctx.fillStyle = mode === 'night' ? 'rgba(0,0,0,0.48)' : 'rgba(6,24,28,0.18)';
  ctx.fill();
  ctx.restore();

  // Raised disc
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 17, 0, Math.PI * 2);
  ctx.fillStyle = m.poiBg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = m.poiStroke;
  ctx.stroke();

  // Minimal crisp geometric pictogram in poiGlyph colour
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = m.poiGlyph;
  ctx.strokeStyle = m.poiGlyph;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (cat === 'station') {
    // Minimal train front
    ctx.strokeRect(-6, -8, 12, 13);
    ctx.fillRect(-3.5, -5.5, 7, 4.5);
    ctx.beginPath();
    ctx.moveTo(-4, 7.5);
    ctx.lineTo(-6, 10);
    ctx.moveTo(4, 7.5);
    ctx.lineTo(6, 10);
    ctx.stroke();
  } else if (cat === 'hospital' || cat === 'pharmacy') {
    // Cross mark
    ctx.fillRect(-2.4, -7.5, 4.8, 15);
    ctx.fillRect(-7.5, -2.4, 15, 4.8);
  } else if (cat === 'worship') {
    // Simple dome + crescent silhouette
    ctx.beginPath();
    ctx.arc(0, 1, 7, Math.PI, 0);
    ctx.lineTo(7, 7);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-1.2, -9, 2.4, 3.5);
  } else if (cat === 'school') {
    // Book / roof icon
    ctx.beginPath();
    ctx.moveTo(-8, -2);
    ctx.lineTo(0, -7);
    ctx.lineTo(8, -2);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-5, 1.5);
    ctx.lineTo(-5, 6);
    ctx.lineTo(5, 6);
    ctx.lineTo(5, 1.5);
    ctx.stroke();
  } else {
    // Market awning/bag
    ctx.strokeRect(-6.5, -3.5, 13, 10);
    ctx.beginPath();
    ctx.arc(0, -3.5, 4, Math.PI, 0);
    ctx.stroke();
  }
  ctx.restore();

  return ctx.getImageData(0, 0, size, size);
}
