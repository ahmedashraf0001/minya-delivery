// Fetches missing OSM features for Minya al-Qamh once from Overpass, merges with
// design/explore/src/data/minya-osm.json, and computes the honest road-buffered town footprint.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import buffer from '@turf/buffer';
import union from '@turf/union';
import simplify from '@turf/simplify';
import { featureCollection, lineString, polygon, point } from '@turf/helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const EXPLORE_OSM = path.resolve(KIT_DIR, '../../explore/src/data/minya-osm.json');
const OUT_GEOJSON = path.join(KIT_DIR, 'data/minya-geojson.json');

// Bounding box around Minya al-Qamh (slightly wider than explore bounds for clean overview)
const BBOX = { south: 30.493, west: 31.324, north: 30.531, east: 31.370 };

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

const OVERPASS_QUERY = `
[out:json][timeout:45];
(
  way["waterway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  relation["waterway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["natural"="water"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  relation["natural"="water"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["railway"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  node["railway"~"station|halt|level_crossing"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["railway"~"station|halt"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["leisure"~"park|garden|pitch|playground"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["landuse"~"park|grass|recreation_ground|cemetery|meadow"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  nwr["amenity"~"place_of_worship|school|college|hospital|clinic|pharmacy|marketplace|bank|post_office"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  nwr["shop"~"supermarket|bakery|marketplace"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["highway"]["bridge"~"yes|viaduct"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["building"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
);
out body geom;
`;

async function fetchOverpass() {
  let lastErr = null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying Overpass: ${url}`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'OSMDataFetcher/1.0 (+https://www.openstreetmap.org)',
        },
        body: 'data=' + encodeURIComponent(OVERPASS_QUERY),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const data = await res.json();
      if (!data.elements) throw new Error('Missing elements array');
      console.log(`Fetched ${data.elements.length} OSM elements from ${url}`);
      return data;
    } catch (err) {
      console.warn(`Overpass endpoint failed (${url}): ${err.message}`);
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
  const first = coords[0];
  const last = coords[coords.length - 1];
  const ring = coords.map(roundCoord);
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push(roundCoord(first));
  if (ring.length < 4) return null;
  return ring;
}

function centroidOfGeom(geom) {
  let sx = 0;
  let sy = 0;
  for (const pt of geom) {
    sx += pt.lon;
    sy += pt.lat;
  }
  return roundCoord([sx / geom.length, sy / geom.length]);
}

function pickName(tags = {}) {
  return tags['name:ar'] || tags.name || tags['official_name:ar'] || tags['alt_name:ar'] || '';
}

function classifyPoi(tags = {}) {
  if (tags.railway === 'station' || tags.railway === 'halt') return 'station';
  if (tags.amenity === 'place_of_worship') return 'worship';
  if (tags.amenity === 'school' || tags.amenity === 'college') return 'school';
  if (tags.amenity === 'hospital' || tags.amenity === 'clinic') return 'hospital';
  if (tags.amenity === 'pharmacy') return 'pharmacy';
  if (tags.amenity === 'marketplace' || tags.shop === 'supermarket' || tags.shop === 'marketplace') return 'market';
  return null;
}

function computeTownFootprint(roadFeatures) {
  // Buffer real dense town roads (residential, tertiary, secondary, service) and union into honest footprint.
  // Excludes lone intercity highway legs outside the urban street mesh.
  const townRoads = roadFeatures.filter((f) => {
    const cls = f.properties.cls;
    if (cls === 'primary') return false;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) return false;
    // Keep segments within town bounding envelope
    let inEnv = false;
    for (const [lon, lat] of coords) {
      if (lon >= 31.331 && lon <= 31.364 && lat >= 30.499 && lat <= 30.527) {
        inEnv = true;
        break;
      }
    }
    return inEnv;
  });

  // Batch buffer & union in chunks for fast exact topological union
  const buffered = [];
  for (const f of townRoads) {
    const b = buffer(f, 0.055, { units: 'kilometers', steps: 6 });
    if (b && b.geometry) buffered.push(b);
  }

  // Pairwise tree union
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

  // Slight morphological closing (+30m then -25m) closes tiny courtyard gaps between real residential streets
  // without inventing any geography outside the real street network.
  const cleaned = [];
  for (const feat of layer) {
    try {
      const expanded = buffer(feat, 0.032, { units: 'kilometers', steps: 6 });
      const contracted = expanded ? buffer(expanded, -0.026, { units: 'kilometers', steps: 6 }) : feat;
      const target = contracted || feat;
      const simp = simplify(target, { tolerance: 0.00008, highQuality: true });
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
  const explore = JSON.parse(fs.readFileSync(EXPLORE_OSM, 'utf8'));
  const overpass = await fetchOverpass();

  // 1. Roads from explore/src/data/minya-osm.json
  const roads = [];
  for (let i = 0; i < explore.roads.length; i++) {
    const r = explore.roads[i];
    if (!r.pts || r.pts.length < 2) continue;
    const coords = r.pts.map(roundCoord);
    roads.push(
      lineString(coords, {
        cls: r.t || 'residential',
        name: r.n || '',
        bridge: 0,
      })
    );
  }

  // 2. Parse Overpass elements
  const bridges = [];
  const waterwayLines = [];
  const waterwayAreas = [];
  const railwayLines = [];
  const parks = [];
  const buildings = [];
  const pois = [];
  const seenPoiKeys = new Set();

  // Seed waterways from explore first (dedupe by rough length/midpoint)
  const seenWaterKeys = new Set();
  for (const w of explore.waterways || []) {
    if (!w.pts || w.pts.length < 2) continue;
    const coords = w.pts.map(roundCoord);
    const key = `${coords[0][0]},${coords[0][1]}-${coords[coords.length - 1][0]},${coords[coords.length - 1][1]}`;
    seenWaterKeys.add(key);
    if (w.closed && coords.length >= 4) {
      const ring = closeRing(coords);
      if (ring) waterwayAreas.push(polygon([ring], { kind: w.t || 'water', name: w.n || '' }));
    } else {
      waterwayLines.push(lineString(coords, { kind: w.t || 'canal', name: w.n || '' }));
    }
  }

  // Seed railways from explore
  const seenRailKeys = new Set();
  for (const r of explore.railways || []) {
    if (!r.pts || r.pts.length < 2) continue;
    const coords = r.pts.map(roundCoord);
    const key = `${coords[0][0]},${coords[0][1]}-${coords[coords.length - 1][0]},${coords[coords.length - 1][1]}`;
    seenRailKeys.add(key);
    railwayLines.push(lineString(coords, { kind: 'rail' }));
  }

  // Seed parks from explore landuse
  for (const lu of explore.landuse || []) {
    if (!lu.pts || lu.pts.length < 3) continue;
    if (lu.t === 'park' || lu.t === 'grass' || lu.t === 'garden') {
      const ring = closeRing(lu.pts);
      if (ring) parks.push(polygon([ring], { kind: lu.t, name: '' }));
    }
  }

  // Places from explore
  const places = (explore.places || []).map((pl) =>
    point(roundCoord(pl.pt), { kind: pl.t || 'town', name: pl.n || '' })
  );

  for (const el of overpass.elements) {
    const tags = el.tags || {};
    const name = pickName(tags);

    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const coords = el.geometry.map((g) => roundCoord([g.lon, g.lat]));
      const isClosed =
        coords.length >= 4 &&
        coords[0][0] === coords[coords.length - 1][0] &&
        coords[0][1] === coords[coords.length - 1][1];

      // Bridges
      if (tags.highway && (tags.bridge === 'yes' || tags.bridge === 'viaduct')) {
        const cls =
          tags.highway === 'primary' || tags.highway === 'trunk'
            ? 'primary'
            : tags.highway === 'secondary'
              ? 'secondary'
              : tags.highway === 'tertiary'
                ? 'tertiary'
                : 'residential';
        bridges.push(lineString(coords, { cls, name, bridge: 1 }));
      }

      // Waterways & water areas
      if (tags.natural === 'water' || tags.waterway === 'riverbank' || (tags.waterway && isClosed)) {
        const ring = closeRing(coords);
        if (ring) {
          waterwayAreas.push(polygon([ring], { kind: tags.water || tags.waterway || 'water', name }));
        }
      } else if (tags.waterway) {
        const key = `${coords[0][0]},${coords[0][1]}-${coords[coords.length - 1][0]},${coords[coords.length - 1][1]}`;
        if (!seenWaterKeys.has(key)) {
          seenWaterKeys.add(key);
          waterwayLines.push(lineString(coords, { kind: tags.waterway, name }));
        }
      }

      // Railways
      if (tags.railway === 'rail' || tags.railway === 'narrow_gauge' || tags.railway === 'light_rail') {
        const key = `${coords[0][0]},${coords[0][1]}-${coords[coords.length - 1][0]},${coords[coords.length - 1][1]}`;
        if (!seenRailKeys.has(key)) {
          seenRailKeys.add(key);
          railwayLines.push(lineString(coords, { kind: tags.railway, name }));
        }
      }

      // Parks / green leisure areas
      if (
        isClosed &&
        (tags.leisure === 'park' ||
          tags.leisure === 'garden' ||
          tags.leisure === 'pitch' ||
          tags.leisure === 'playground' ||
          tags.landuse === 'park' ||
          tags.landuse === 'grass' ||
          tags.landuse === 'recreation_ground')
      ) {
        const ring = closeRing(coords);
        if (ring) parks.push(polygon([ring], { kind: tags.leisure || tags.landuse, name }));
      }

      // Buildings
      if (tags.building && isClosed) {
        const ring = closeRing(coords);
        if (ring) buildings.push(polygon([ring], { kind: tags.building === 'yes' ? 'building' : tags.building, name }));
      }

      // Way-based POIs (schools, hospitals, mosques, station buildings)
      const poiCat = classifyPoi(tags);
      if (poiCat) {
        const c = centroidOfGeom(el.geometry);
        const k = `${poiCat}:${c[0].toFixed(4)},${c[1].toFixed(4)}`;
        if (!seenPoiKeys.has(k)) {
          seenPoiKeys.add(k);
          pois.push(point(c, { cat: poiCat, name }));
        }
      }
    } else if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
      const poiCat = classifyPoi(tags);
      if (poiCat) {
        const c = roundCoord([el.lon, el.lat]);
        const k = `${poiCat}:${c[0].toFixed(4)},${c[1].toFixed(4)}`;
        if (!seenPoiKeys.has(k)) {
          seenPoiKeys.add(k);
          pois.push(point(c, { cat: poiCat, name }));
        }
      }
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      // Water relations (e.g. multi-polygon canal / riverbank)
      if (tags.natural === 'water' || tags.waterway === 'riverbank' || tags.waterway === 'canal') {
        for (const m of el.members) {
          if (m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 4) {
            const coords = m.geometry.map((g) => roundCoord([g.lon, g.lat]));
            const ring = closeRing(coords);
            if (ring) waterwayAreas.push(polygon([ring], { kind: tags.water || tags.waterway || 'water', name }));
          }
        }
      }
    }
  }

  // Synthesize canal water polygons ONLY from actual waterway=canal centerlines if Overpass has few water polygons?
  // Wait: brief says "Never draw invented geography." So we NEVER invent polygons; we render real waterwayAreas as fill
  // and real waterwayLines (canal/river/drain) with crisp width + lighter edge strokes!

  console.log('Computing road-buffered town footprint...');
  const townFootprint = computeTownFootprint(roads);

  const output = {
    source: 'OpenStreetMap (design/explore/src/data/minya-osm.json + Overpass API)',
    attribution: '© OpenStreetMap contributors',
    center: explore.center,
    bounds: [BBOX.west, BBOX.south, BBOX.east, BBOX.north],
    counts: {
      townFootprint: townFootprint.length,
      roads: roads.length,
      bridges: bridges.length,
      waterwayLines: waterwayLines.length,
      waterwayAreas: waterwayAreas.length,
      railways: railwayLines.length,
      parks: parks.length,
      buildings: buildings.length,
      pois: pois.length,
      places: places.length,
    },
    poiBreakdown: pois.reduce((acc, f) => {
      acc[f.properties.cat] = (acc[f.properties.cat] || 0) + 1;
      return acc;
    }, {}),
    layers: {
      townFootprint: featureCollection(townFootprint),
      roads: featureCollection(roads),
      bridges: featureCollection(bridges),
      waterwayLines: featureCollection(waterwayLines),
      waterwayAreas: featureCollection(waterwayAreas),
      railways: featureCollection(railwayLines),
      parks: featureCollection(parks),
      buildings: featureCollection(buildings),
      pois: featureCollection(pois),
      places: featureCollection(places),
    },
  };

  fs.mkdirSync(path.dirname(OUT_GEOJSON), { recursive: true });
  fs.writeFileSync(OUT_GEOJSON, JSON.stringify(output), 'utf8');
  console.log('Saved:', OUT_GEOJSON);
  console.log('Counts:', JSON.stringify(output.counts));
  console.log('POIs:', JSON.stringify(output.poiBreakdown));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
