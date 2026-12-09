import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(__dirname, 'data', 'minya-osm.json');
const USER_AGENT = 'MeshwarDesignMockup/1.0 (local-build-tool)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

function round5(n) {
  return Math.round(n * 100000) / 100000;
}

function perpDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  const cx = a[0] + Math.max(0, Math.min(1, t)) * dx;
  const cy = a[1] + Math.max(0, Math.min(1, t)) * dy;
  return Math.hypot(p[0] - cx, p[1] - cy);
}

function simplifyDP(pts, eps) {
  if (pts.length <= 2) return pts;
  let maxD = 0;
  let idx = 0;
  const end = pts.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDist(pts[i], pts[0], pts[end]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > eps) {
    const left = simplifyDP(pts.slice(0, idx + 1), eps);
    const right = simplifyDP(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[end]];
}

function mapRoadType(hw) {
  if (['motorway', 'trunk', 'primary', 'primary_link'].includes(hw)) return 'primary';
  if (['secondary', 'secondary_link'].includes(hw)) return 'secondary';
  if (['tertiary', 'tertiary_link'].includes(hw)) return 'tertiary';
  if (['residential', 'living_street', 'unclassified', 'road'].includes(hw)) return 'residential';
  if (['service', 'track'].includes(hw)) return 'service';
  return null;
}

function mapLanduse(tags) {
  const lu = tags.landuse;
  const nat = tags.natural;
  const lei = tags.leisure;
  if (lei === 'park' || lei === 'garden' || lei === 'pitch' || lu === 'grass' || lu === 'recreation_ground') return 'park';
  if (lu === 'farmland' || lu === 'orchard' || lu === 'meadow' || lu === 'farmyard') return 'farmland';
  if (lu === 'cemetery') return 'cemetery';
  if (lu === 'residential') return 'residential';
  if (lu === 'commercial' || lu === 'industrial' || lu === 'retail') return 'commercial';
  if (nat === 'water') return 'water';
  return null;
}

async function queryOverpass(query) {
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
  let lastErr;
  for (const ep of endpoints) {
    try {
      console.log(`Querying Overpass: ${ep}`);
      return await fetchJson(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      });
    } catch (err) {
      console.warn(`Overpass endpoint failed (${ep}): ${err.message}`);
      lastErr = err;
      await sleep(1500);
    }
  }
  throw lastErr;
}

async function main() {
  console.log('1. Locating Minya al-Qamh via Nominatim...');
  const nomUrl = 'https://nominatim.openstreetmap.org/search?q=Minya+al-Qamh,+Sharqia,+Egypt&format=json&limit=1&accept-language=ar';
  const nom = await fetchJson(nomUrl);
  if (!nom || !nom.length) throw new Error('Nominatim returned no results for Minya al-Qamh');

  const centerLat = parseFloat(nom[0].lat);
  const centerLon = parseFloat(nom[0].lon);
  console.log(`Found: ${nom[0].display_name} @ ${centerLat}, ${centerLon}`);

  // Urban core bbox (~2.9km x 3.2km) centered on Minya al-Qamh
  const dLat = 0.0135;
  const dLon = 0.0165;
  const s = round5(centerLat - dLat);
  const n = round5(centerLat + dLat);
  const w = round5(centerLon - dLon);
  const e = round5(centerLon + dLon);
  const bbox = `${s},${w},${n},${e}`;
  console.log(`Bounding box: ${bbox}`);

  await sleep(1100);

  const query = `
[out:json][timeout:60];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service|primary_link|secondary_link|tertiary_link)$"](${bbox});
  way["waterway"](${bbox});
  way["natural"="water"](${bbox});
  way["railway"~"^(rail|light_rail|narrow_gauge)$"](${bbox});
  way["building"](${bbox});
  way["landuse"](${bbox});
  way["leisure"~"^(park|garden|pitch)$"](${bbox});
  node["railway"="station"](${bbox});
  node["place"~"^(town|suburb|neighbourhood|quarter)$"](${bbox});
);
out body;
>;
out skel qt;
`.trim();

  console.log('2. Fetching OSM features from Overpass...');
  const data = await queryOverpass(query);

  const nodes = new Map();
  const ways = [];
  const poiNodes = [];

  for (const el of data.elements) {
    if (el.type === 'node') {
      nodes.set(el.id, [round5(el.lon), round5(el.lat)]);
      if (el.tags && (el.tags.railway === 'station' || el.tags.place)) {
        const label = el.tags['name:ar'] || el.tags.name;
        if (label) {
          poiNodes.push({
            t: el.tags.railway === 'station' ? 'station' : el.tags.place,
            n: label,
            pt: [round5(el.lon), round5(el.lat)],
          });
        }
      }
    } else if (el.type === 'way') {
      ways.push(el);
    }
  }

  // Count how many roads share each node ID to preserve exact road intersections during simplification
  const roadNodeDegree = new Map();
  for (const way of ways) {
    if (way.tags?.highway && mapRoadType(way.tags.highway)) {
      for (const nid of way.nodes) {
        roadNodeDegree.set(nid, (roadNodeDegree.get(nid) || 0) + 1);
      }
    }
  }

  const roads = [];
  const waterways = [];
  const railways = [];
  const buildings = [];
  const landuse = [];

  for (const way of ways) {
    const tags = way.tags || {};
    const coords = [];
    for (const nid of way.nodes) {
      const c = nodes.get(nid);
      if (c) coords.push(c);
    }
    if (coords.length < 2) continue;

    if (tags.highway) {
      const rt = mapRoadType(tags.highway);
      if (rt) {
        // Keep intersection nodes intact; simplify only intermediate degree-1 points lightly
        const kept = [];
        let seg = [];
        for (let i = 0; i < way.nodes.length; i++) {
          const nid = way.nodes[i];
          const pt = nodes.get(nid);
          if (!pt) continue;
          seg.push(pt);
          const isJunction = i === 0 || i === way.nodes.length - 1 || (roadNodeDegree.get(nid) || 0) > 1;
          if (isJunction && seg.length >= 2) {
            const simp = simplifyDP(seg, 0.00003);
            if (kept.length > 0) kept.push(...simp.slice(1));
            else kept.push(...simp);
            seg = [pt];
          }
        }
        if (kept.length >= 2) {
          const entry = { t: rt, pts: kept };
          const label = tags['name:ar'] || tags.name;
          if (label && rt !== 'service') entry.n = label;
          roads.push(entry);
        }
      }
      continue;
    }

    if (tags.waterway) {
      const simp = simplifyDP(coords, 0.00004);
      const entry = { t: tags.waterway, pts: simp };
      const label = tags['name:ar'] || tags.name;
      if (label) entry.n = label;
      waterways.push(entry);
      continue;
    }

    if (tags.natural === 'water') {
      const simp = simplifyDP(coords, 0.00004);
      waterways.push({ t: 'water', closed: true, pts: simp });
      continue;
    }

    if (tags.railway) {
      const simp = simplifyDP(coords, 0.00004);
      railways.push({ pts: simp });
      continue;
    }

    if (tags.building) {
      const simp = simplifyDP(coords, 0.000025);
      if (simp.length >= 3) buildings.push(simp);
      continue;
    }

    if (tags.landuse || tags.leisure) {
      const lt = mapLanduse(tags);
      if (lt && lt !== 'water') {
        const simp = simplifyDP(coords, 0.00006);
        if (simp.length >= 3) landuse.push({ t: lt, pts: simp });
      }
    }
  }

  const out = {
    source: 'OpenStreetMap (Nominatim + Overpass)',
    attribution: '© OpenStreetMap contributors',
    center: [round5(centerLon), round5(centerLat)],
    bounds: [w, s, e, n],
    stats: {
      roads: roads.length,
      waterways: waterways.length,
      railways: railways.length,
      buildings: buildings.length,
      landuse: landuse.length,
      places: poiNodes.length,
    },
    roads,
    waterways,
    railways,
    buildings,
    landuse,
    places: poiNodes,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out));
  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`Saved ${OUT_FILE} (${kb} KB)`);
  console.log('Feature counts:', out.stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
