// Builds standalone MapLibre Style Spec v8 flat day style JSON (map/style.json).
// Colours, widths, and label spacing match docs/VISUAL_RULES.md (Map section)
// and design/dashboard-v2/{pick,review,none}.png.
// Loadable directly by MapLibre GL JS (web) and MapLibre Native (Android).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const OUT_STYLE = path.join(MAP_DIR, 'style.json');

const MAP_TOKENS = {
  // Ground & fields
  outsideFields: '#E6EBDB',
  farmlandFill: '#E6EBDB',
  townGround: '#F5F2EA',
  parkFill: '#D3E3C4',

  // Canal & waterways (no edges)
  water: '#A5D0CE',

  // Railway (one thin grey line)
  railLine: '#B9B5AB',

  // Roads (small streets plain white without edges; larger white with #E4DDCE; main #FFF0C9 with #EBD6A2)
  serviceFill: '#ECE7DC',
  residentialFill: '#FFFFFF',
  tertiaryCasing: '#E4DDCE',
  tertiaryFill: '#FFFFFF',
  secondaryCasing: '#E4DDCE',
  secondaryFill: '#FFFFFF',
  primaryCasing: '#EBD6A2',
  primaryFill: '#FFF0C9',

  // Routes (VISUAL_RULES: yellow 5.5 wide with thin ink edge; done = soft teal dashes)
  routeDone: 'rgba(15, 92, 92, 0.36)',
  routeCasing: '#14171C',
  routeActive: '#FFC629',

  // Labels
  labelText: '#7A7F7E',
  labelHalo: '#FFFFFF',
  placeTeal: '#0F5C5C',
  placeHalo: '#F5F2EA',
};

const emptyCollection = { type: 'FeatureCollection', features: [] };

const expWidth = (...stops) => ['interpolate', ['exponential', 1.65], ['zoom'], ...stops];

const buildStyle = (MAP_TOKENS, name) => ({
  version: 8,
  name,
  sprite: './sprites/sprite',
  glyphs: './glyphs/{fontstack}/{range}.pbf',
  sources: {
    town: {
      type: 'geojson',
      data: './data/town.geojson',
    },
    'route-done': {
      type: 'geojson',
      data: emptyCollection,
    },
    'route-ahead': {
      type: 'geojson',
      data: emptyCollection,
    },
    pins: {
      type: 'geojson',
      data: emptyCollection,
    },
  },
  layers: [
    // 1. Quiet green countryside fields outside town
    {
      id: 'bg-fields',
      type: 'background',
      paint: {
        'background-color': MAP_TOKENS.outsideFields,
      },
    },
    {
      id: 'land-farmland',
      type: 'fill',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'farmland'],
      paint: {
        'fill-color': MAP_TOKENS.farmlandFill,
      },
    },
    // 2. Organic road-buffered town ground polygon
    {
      id: 'town-footprint-fill',
      type: 'fill',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'town_footprint'],
      paint: {
        'fill-color': MAP_TOKENS.townGround,
        'fill-antialias': true,
      },
    },
    // 3. Real OSM parks (no outline)
    {
      id: 'parks-fill',
      type: 'fill',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'park'],
      paint: {
        'fill-color': MAP_TOKENS.parkFill,
      },
    },
    // 4. Waterways / Bahr Mouis canal (without edges)
    {
      id: 'waterway-areas-fill',
      type: 'fill',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'waterway_area'],
      paint: {
        'fill-color': MAP_TOKENS.water,
      },
    },
    {
      id: 'canal-core',
      type: 'line',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'waterway_line'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.water,
        'line-width': expWidth(12, 5.2, 14, 10.8, 16, 20.5, 18, 36),
      },
    },
    // 5. Roads (small streets plain white without edges; larger white with #E4DDCE; main #FFF0C9 with #EBD6A2)
    {
      id: 'road-service-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'service']],
      minzoom: 13.5,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.serviceFill,
        'line-width': expWidth(13.5, 1.0, 16, 3.6, 18, 8.0),
      },
    },
    {
      id: 'road-residential-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'residential']],
      minzoom: 12.6,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.residentialFill,
        'line-width': expWidth(12.6, 1.0, 14, 2.5, 16, 6.2, 18, 13.0),
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.6, 0.35, 13.8, 0.9, 15.2, 1.0],
      },
    },
    {
      id: 'road-tertiary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'tertiary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.tertiaryCasing,
        'line-width': expWidth(12, 2.2, 14, 5.4, 16, 11.4, 18, 21),
      },
    },
    {
      id: 'road-tertiary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'tertiary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.tertiaryFill,
        'line-width': expWidth(12, 1.4, 14, 4.2, 16, 9.6, 18, 18.8),
      },
    },
    {
      id: 'road-secondary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'secondary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.secondaryCasing,
        'line-width': expWidth(12, 2.8, 14, 6.8, 16, 13.6, 18, 25),
      },
    },
    {
      id: 'road-secondary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'secondary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.secondaryFill,
        'line-width': expWidth(12, 1.8, 14, 5.4, 16, 11.6, 18, 22.6),
      },
    },
    {
      id: 'road-primary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'primary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.primaryCasing,
        'line-width': expWidth(12, 3.2, 14, 8, 16, 16, 18, 30),
      },
    },
    {
      id: 'road-primary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'road'], ['==', ['get', 'cls'], 'primary']],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.primaryFill,
        'line-width': expWidth(12, 2.2, 14, 6.4, 16, 13.6, 18, 27),
      },
    },
    // 6. Railway: one thin grey line
    {
      id: 'rail-line',
      type: 'line',
      source: 'town',
      filter: ['==', ['get', 'layer'], 'rail'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.railLine,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.0, 15, 1.4, 17, 1.8],
        'line-offset': ['interpolate', ['linear'], ['zoom'], 12, -3.4, 14, -5.6, 15.5, -4.0, 17, 0],
        'line-opacity': 0.85,
      },
    },
    // 7. Bridges (above canal & rail, matching road class colours and widths)
    {
      id: 'bridge-residential-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'residential']],
      minzoom: 12.6,
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.residentialFill,
        'line-width': expWidth(12.6, 1.0, 14, 2.5, 16, 6.2, 18, 13.0),
      },
    },
    {
      id: 'bridge-tertiary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'tertiary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.tertiaryCasing,
        'line-width': expWidth(12, 2.2, 14, 5.4, 16, 11.4, 18, 21),
      },
    },
    {
      id: 'bridge-tertiary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'tertiary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.tertiaryFill,
        'line-width': expWidth(12, 1.4, 14, 4.2, 16, 9.6, 18, 18.8),
      },
    },
    {
      id: 'bridge-secondary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'secondary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.secondaryCasing,
        'line-width': expWidth(12, 2.8, 14, 6.8, 16, 13.6, 18, 25),
      },
    },
    {
      id: 'bridge-secondary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'secondary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.secondaryFill,
        'line-width': expWidth(12, 1.8, 14, 5.4, 16, 11.6, 18, 22.6),
      },
    },
    {
      id: 'bridge-primary-casing',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'primary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.primaryCasing,
        'line-width': expWidth(12, 3.2, 14, 8, 16, 16, 18, 30),
      },
    },
    {
      id: 'bridge-primary-fill',
      type: 'line',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'bridge'], ['==', ['get', 'cls'], 'primary']],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': MAP_TOKENS.primaryFill,
        'line-width': expWidth(12, 2.2, 14, 6.4, 16, 13.6, 18, 27),
      },
    },
    // 8. Route layers (VISUAL_RULES: yellow 5.5 wide with thin ink edge; done = soft teal dashes)
    {
      id: 'route-done',
      type: 'line',
      source: 'route-done',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.routeDone,
        'line-width': 4.5,
        'line-dasharray': [1.8, 1.8],
      },
    },
    {
      id: 'route-ahead-casing',
      type: 'line',
      source: 'route-ahead',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.routeCasing,
        'line-width': 9,
      },
    },
    {
      id: 'route-ahead-fill',
      type: 'line',
      source: 'route-ahead',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.routeActive,
        'line-width': 5.5,
      },
    },
    // 9. Arabic street labels (each main road named once or twice on screen; smaller streets close up)
    {
      id: 'road-labels-major',
      type: 'symbol',
      source: 'town',
      filter: [
        'all',
        ['==', ['get', 'layer'], 'road'],
        ['!=', ['get', 'name'], ''],
        ['in', ['get', 'cls'], ['literal', ['primary', 'secondary', 'tertiary']]],
      ],
      minzoom: 12.8,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 900,
        'text-field': ['get', 'name'],
        'text-font': ['Alexandria Bold'],
        'text-size': 12.5,
        'text-max-angle': 14,
        'text-padding': 12,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': MAP_TOKENS.labelText,
        'text-halo-color': MAP_TOKENS.labelHalo,
        'text-halo-width': 2.0,
        'text-halo-blur': 0.35,
      },
    },
    {
      id: 'road-labels-local',
      type: 'symbol',
      source: 'town',
      filter: [
        'all',
        ['==', ['get', 'layer'], 'road'],
        ['!=', ['get', 'name'], ''],
        ['==', ['get', 'cls'], 'residential'],
      ],
      minzoom: 15.8,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 500,
        'text-field': ['get', 'name'],
        'text-font': ['Alexandria Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15.8, 10.5, 17.5, 12],
        'text-max-angle': 16,
        'text-padding': 14,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': MAP_TOKENS.labelText,
        'text-halo-color': MAP_TOKENS.labelHalo,
        'text-halo-width': 1.8,
        'text-halo-blur': 0.3,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 15.8, 0.0, 16.3, 0.92],
      },
    },
    // 10. Station (plain teal text, no box)
    {
      id: 'place-station',
      type: 'symbol',
      source: 'town',
      filter: ['all', ['==', ['get', 'layer'], 'place'], ['==', ['get', 'kind'], 'station']],
      minzoom: 12.2,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Alexandria Bold'],
        'text-size': 12.5,
        'text-padding': 8,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': MAP_TOKENS.placeTeal,
        'text-halo-color': MAP_TOKENS.placeHalo,
        'text-halo-width': 1.5,
      },
    },
    // 11. Place pins (white diamond for shop, ink dot for customer)
    {
      id: 'pins-icon',
      type: 'symbol',
      source: 'pins',
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-padding': 4,
        'icon-allow-overlap': true,
      },
    },
  ],
});

// Night: neutral greys, no colour cast (owner's rule). Roads lighter than the ground, main roads a touch warm,
// water and parks only just told apart. The route keeps the day's yellow; the done part uses the night teal.
const NIGHT_TOKENS = {
  ...MAP_TOKENS,
  outsideFields: '#141414',
  farmlandFill: '#151515',
  townGround: '#1C1C1C',
  parkFill: '#202420',
  water: '#22302F',
  railLine: '#3A3A3A',
  serviceFill: '#262626',
  residentialFill: '#2E2E2E',
  tertiaryCasing: '#383838',
  tertiaryFill: '#333333',
  secondaryCasing: '#383838',
  secondaryFill: '#333333',
  primaryCasing: '#4A443A',
  primaryFill: '#3D3A34',
  routeDone: 'rgba(92, 194, 184, 0.40)',
  routeCasing: '#050505',
  labelText: '#9E9E9E',
  labelHalo: '#1C1C1C',
  placeTeal: '#5CC2B8',
  placeHalo: '#1C1C1C',
};

const OUT_NIGHT = path.join(MAP_DIR, 'style-night.json');
for (const [out, tokens, name] of [[OUT_STYLE, MAP_TOKENS, 'minya-day'], [OUT_NIGHT, NIGHT_TOKENS, 'minya-night']]) {
  const style = buildStyle(tokens, name);
  fs.writeFileSync(out, JSON.stringify(style, null, 2) + '\n', 'utf8');
  console.log(`Built ${out} (${style.layers.length} layers)`);
}
