// Fetches fresh OpenStreetMap features for Minya al-Qamh from Overpass API
// and computes the honest road-buffered town footprint into map/data/osm-raw.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import buffer from '@turf/buffer';
import union from '@turf/union';
import simplify from '@turf/simplify';
import { featureCollection, lineString, polygon, point } from '@turf/helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const OUT_RAW = path.join(MAP_DIR, 'data/osm-raw.json');

const BBOX = { south: 30.493, west: 31.324, north: 30.531, east: 31.370 };
const CENTER = [31.34654, 30.51193];

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

const OVERPASS_QUERY = `
[out:json][timeout:60];
(
  way["highway"~"primary|trunk|secondary|tertiary|unclassified|residential|living_street|service"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["waterway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  relation["waterway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["natural"="water"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  relation["natural"="water"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["railway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  node["railway"~"station|halt"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["leisure"~"park|garden|pitch|playground"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["landuse"~"park|grass|recreation_ground|meadow|farmland|orchard|farmyard"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  node["place"~"town|city|suburb|village"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["building"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
);
out body geom;
`;

async function fetchOverpass() {
  let lastErr = null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'MinyaDeliveryMapBuilder/1.0 (+https://www.openstreetmap.org)',
        },
        body: 'data=' + encodeURIComponent(OVERPASS_QUERY),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const data = await res.json();
      if (!Array.isArray(data.elements)) throw new Error('Missing elements array');
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Overpass endpoints failed');
}

function roundCoord(c) {
  return [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5];
}

function closeRing(coords) {
  if (coords.length < 3) return null;
  const ring = coords.map(roundCoord);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring.length >= 4 ? ring : null;
}

function pickName(tags = {}) {
  return tags['name:ar'] || tags.name || tags['official_name:ar'] || tags['alt_name:ar'] || '';
}

function parseOneway(tags = {}) {
  const ow = String(tags.oneway || '').trim().toLowerCase();
  if (ow === '-1' || ow === 'reverse') return -1;
  if (ow === 'yes' || ow === '1' || ow === 'true') return 1;
  if (tags.junction === 'roundabout' && ow !== 'no') return 1;
  return 0;
}

function mapRoadClass(highway) {
  if (highway === 'primary' || highway === 'trunk') return 'primary';
  if (highway === 'secondary') return 'secondary';
  if (highway === 'tertiary') return 'tertiary';
  if (highway === 'service') return 'service';
  return 'residential';
}

function computeTownFootprint(roadFeatures) {
  const townRoads = roadFeatures.filter((f) => {
    if (f.properties.cls === 'primary') return false;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) return false;
    return coords.some(([lon, lat]) => lon >= 31.331 && lon <= 31.364 && lat >= 30.499 && lat <= 30.527);
  });

  const buffered = [];
  for (const f of townRoads) {
    const b = buffer(f, 0.055, { units: 'kilometers', steps: 6 });
    if (b && b.geometry) buffered.push(b);
  }

  let layer = buffered;
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += 2) {
      if (i + 1 < layer.length) {
        try {
          const u = union(featureCollection([layer[i], layer[i + 1]]));
          if (u) next.push(u);
          else next.push(layer[i], layer[i + 1]);
        } catch {
          next.push(layer[i], layer[i + 1]);
        }
      } else {
        next.push(layer[i]);
      }
    }
    if (next.length === layer.length) break;
    layer = next;
  }

  const cleaned = [];
  for (const feat of layer) {
    try {
      const expanded = buffer(feat, 0.032, { units: 'kilometers', steps: 6 });
      const contracted = expanded ? buffer(expanded, -0.026, { units: 'kilometers', steps: 6 }) : feat;
      const simp = simplify(contracted || feat, { tolerance: 0.00008, highQuality: true });
      if (simp && simp.geometry) {
        simp.properties = { kind: 'town_footprint' };
        cleaned.push(simp);
      }
    } catch {
      feat.properties = { kind: 'town_footprint' };
      cleaned.push(feat);
    }
  }
  return cleaned;
}

async function main() {
  const overpass = await fetchOverpass();
  const roads = [];
  const bridges = [];
  const waterwayLines = [];
  const waterwayAreas = [];
  const railways = [];
  const parks = [];
  const farmland = [];
  const buildings = [];
  const places = [];

  for (const el of overpass.elements) {
    const tags = el.tags || {};
    const name = pickName(tags);

    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const coords = el.geometry.map((g) => roundCoord([g.lon, g.lat]));
      const isClosed =
        coords.length >= 4 &&
        coords[0][0] === coords[coords.length - 1][0] &&
        coords[0][1] === coords[coords.length - 1][1];

      if (tags.highway) {
        const cls = mapRoadClass(tags.highway);
        const oneway = parseOneway(tags);
        if (tags.bridge === 'yes' || tags.bridge === 'viaduct') {
          bridges.push(lineString(coords, { cls, name, bridge: 1, oneway }));
        } else {
          roads.push(lineString(coords, { cls, name, bridge: 0, oneway }));
        }
      }

      if (tags.natural === 'water' || tags.waterway === 'riverbank' || (tags.waterway && isClosed)) {
        const ring = closeRing(coords);
        if (ring) waterwayAreas.push(polygon([ring], { kind: tags.water || tags.waterway || 'water', name }));
      } else if (tags.waterway) {
        waterwayLines.push(lineString(coords, { kind: tags.waterway, name }));
      }

      if (tags.railway === 'rail' || tags.railway === 'narrow_gauge' || tags.railway === 'light_rail') {
        railways.push(lineString(coords, { kind: tags.railway, name }));
      }

      if (isClosed && (tags.leisure === 'park' || tags.leisure === 'garden' || tags.leisure === 'pitch' || tags.landuse === 'park' || tags.landuse === 'grass' || tags.landuse === 'recreation_ground')) {
        const ring = closeRing(coords);
        if (ring) parks.push(polygon([ring], { kind: tags.leisure || tags.landuse, name }));
      }

      if (isClosed && (tags.landuse === 'farmland' || tags.landuse === 'meadow' || tags.landuse === 'orchard' || tags.landuse === 'farmyard')) {
        const ring = closeRing(coords);
        if (ring) farmland.push(polygon([ring], { kind: tags.landuse, name }));
      }

      if (tags.building && isClosed) {
        const ring = closeRing(coords);
        if (ring) buildings.push(polygon([ring], { kind: tags.building === 'yes' ? 'building' : tags.building, name }));
      }
    } else if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
      if (tags.railway === 'station' || tags.railway === 'halt') {
        places.push(point(roundCoord([el.lon, el.lat]), { kind: 'station', name: name || 'محطة منيا القمح' }));
      } else if (tags.place === 'town' || tags.place === 'city') {
        places.push(point(roundCoord([el.lon, el.lat]), { kind: 'town', name }));
      }
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      if (tags.natural === 'water' || tags.waterway === 'riverbank' || tags.waterway === 'canal') {
        for (const m of el.members) {
          if (m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 4) {
            const ring = closeRing(m.geometry.map((g) => roundCoord([g.lon, g.lat])));
            if (ring) waterwayAreas.push(polygon([ring], { kind: tags.water || tags.waterway || 'water', name }));
          }
        }
      }
    }
  }

  const townFootprint = computeTownFootprint(roads);
  const output = {
    source: 'OpenStreetMap Overpass API',
    attribution: '© OpenStreetMap contributors',
    center: CENTER,
    bounds: [BBOX.west, BBOX.south, BBOX.east, BBOX.north],
    layers: {
      townFootprint: featureCollection(townFootprint),
      roads: featureCollection(roads),
      bridges: featureCollection(bridges),
      waterwayLines: featureCollection(waterwayLines),
      waterwayAreas: featureCollection(waterwayAreas),
      railways: featureCollection(railways),
      parks: featureCollection(parks),
      farmland: featureCollection(farmland),
      buildings: featureCollection(buildings),
      places: featureCollection(places),
    },
  };

  fs.mkdirSync(path.dirname(OUT_RAW), { recursive: true });
  fs.writeFileSync(OUT_RAW, JSON.stringify(output), 'utf8');
  console.log(`Saved ${OUT_RAW}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
