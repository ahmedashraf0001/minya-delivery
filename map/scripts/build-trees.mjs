// Deterministically generates decorative tree points (map/data/trees.json) on green ground only:
// parks and fields outside the town footprint, strictly excluding roads, bridges, waterways,
// railway lines, and every building footprint (both town.geojson and buildings.geojson).
// Output format:
//   {
//     "version": 1,
//     "fields": ["lng", "lat", "size", "shade"],
//     "trees": [[lng, lat, size, shade], ...]
//   }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const IN_TOWN = path.join(MAP_DIR, 'data/town.geojson');
const IN_BUILDINGS = path.join(MAP_DIR, 'data/buildings.geojson');
const OUT_TREES = path.join(MAP_DIR, 'data/trees.json');

const M_LON = 95900;
const M_LAT = 111200;

function distApproxM(a, b) {
  return Math.hypot((a[0] - b[0]) * M_LON, (a[1] - b[1]) * M_LAT);
}

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function extractPolygons(feature) {
  if (!feature?.geometry) return [];
  if (feature.geometry.type === 'Polygon') return [feature.geometry.coordinates];
  if (feature.geometry.type === 'MultiPolygon') return feature.geometry.coordinates;
  return [];
}

function ringBBox(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return [minX, minY, maxX, maxY];
}

function pointInRing(pt, ring) {
  let inside = false;
  const px = pt[0];
  const py = pt[1];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygon(pt, poly) {
  if (!pointInRing(pt, poly.outer)) return false;
  for (let i = 0; i < poly.holes.length; i++) {
    if (pointInRing(pt, poly.holes[i])) return false;
  }
  return true;
}

function toIndexedPolys(features) {
  const out = [];
  for (const f of features) {
    for (const rings of extractPolygons(f)) {
      if (!rings || rings.length === 0 || rings[0].length < 4) continue;
      out.push({
        outer: rings[0],
        holes: rings.slice(1),
        bbox: ringBBox(rings[0]),
      });
    }
  }
  return out;
}

function buildPolyGrid(polys, cellDeg, padDeg = 0) {
  const grid = new Map();
  for (let idx = 0; idx < polys.length; idx++) {
    const [minX, minY, maxX, maxY] = polys[idx].bbox;
    const x0 = Math.floor((minX - padDeg) / cellDeg);
    const x1 = Math.floor((maxX + padDeg) / cellDeg);
    const y0 = Math.floor((minY - padDeg) / cellDeg);
    const y1 = Math.floor((maxY + padDeg) / cellDeg);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const k = `${gx},${gy}`;
        let list = grid.get(k);
        if (!list) {
          list = [];
          grid.set(k, list);
        }
        list.push(polys[idx]);
      }
    }
  }
  return { grid, cellDeg };
}

function hitsPolyGrid(pt, indexed, padDeg = 0) {
  const gx = Math.floor(pt[0] / indexed.cellDeg);
  const gy = Math.floor(pt[1] / indexed.cellDeg);
  const list = indexed.grid.get(`${gx},${gy}`);
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const poly = list[i];
    const [minX, minY, maxX, maxY] = poly.bbox;
    if (
      pt[0] < minX - padDeg ||
      pt[0] > maxX + padDeg ||
      pt[1] < minY - padDeg ||
      pt[1] > maxY + padDeg
    ) {
      continue;
    }
    if (pointInPolygon(pt, poly)) return true;
    if (padDeg > 0) {
      // Check slightly expanded offsets so a tree canopy never overlaps a building or canal edge
      if (
        pointInPolygon([pt[0] + padDeg, pt[1]], poly) ||
        pointInPolygon([pt[0] - padDeg, pt[1]], poly) ||
        pointInPolygon([pt[0], pt[1] + padDeg], poly) ||
        pointInPolygon([pt[0], pt[1] - padDeg], poly)
      ) {
        return true;
      }
    }
  }
  return false;
}

function main() {
  const town = JSON.parse(fs.readFileSync(IN_TOWN, 'utf8'));
  const townFeats = town.features || [];

  const footprintPolys = toIndexedPolys(
    townFeats.filter((f) => f.properties?.layer === 'town_footprint')
  );
  const parkPolys = toIndexedPolys(townFeats.filter((f) => f.properties?.layer === 'park'));
  const waterPolys = toIndexedPolys(
    townFeats.filter((f) => f.properties?.layer === 'waterway_area')
  );

  // Exclude all buildings from both town.geojson and buildings.geojson
  const buildingFeats = townFeats.filter((f) => f.properties?.layer === 'building');
  if (fs.existsSync(IN_BUILDINGS)) {
    const bldFc = JSON.parse(fs.readFileSync(IN_BUILDINGS, 'utf8'));
    if (Array.isArray(bldFc.features)) {
      buildingFeats.push(...bldFc.features);
    }
  }
  const buildingPolys = toIndexedPolys(buildingFeats);

  const footprintGrid = buildPolyGrid(footprintPolys, 0.002);
  const parkGrid = buildPolyGrid(parkPolys, 0.002);
  const waterGrid = buildPolyGrid(waterPolys, 0.001, 0.00012);
  const buildingGrid = buildPolyGrid(buildingPolys, 0.0008, 0.00008);

  // Spatial exclusion grid for roads, bridges, waterways, and railway (~30 m cells)
  const blockedCells = new Set();
  const cellKey = (lng, lat) => `${Math.floor((lng * M_LON) / 30)},${Math.floor((lat * M_LAT) / 30)}`;
  for (const f of townFeats) {
    const layer = f.properties?.layer || '';
    if (!/road|bridge|waterway|rail/.test(layer) || f.geometry?.type !== 'LineString') continue;
    const coords = f.geometry.coordinates;
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1];
      const b = coords[i];
      const steps = Math.max(1, Math.ceil(distApproxM(a, b) / 12));
      for (let k = 0; k <= steps; k++) {
        const lng = a[0] + ((b[0] - a[0]) * k) / steps;
        const lat = a[1] + ((b[1] - a[1]) * k) / steps;
        blockedCells.add(cellKey(lng, lat));
      }
    }
  }

  // Deterministic PRNG matching design/live-map/index.html
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const bounds = [31.325, 31.369, 30.494, 30.530];
  const trees = [];

  for (let x = bounds[0]; x < bounds[1]; x += 0.00033) {
    for (let y = bounds[2]; y < bounds[3]; y += 0.00029) {
      const pt = [x + rand() * 0.0003, y + rand() * 0.00026];
      const keepRoll = rand();
      const sizeRoll = rand();
      const shadeRoll = rand();

      if (keepRoll >= 0.55) continue;

      let nearInfra = false;
      for (const dx of [-0.00022, 0, 0.00022]) {
        for (const dy of [-0.0002, 0, 0.0002]) {
          if (blockedCells.has(cellKey(pt[0] + dx, pt[1] + dy))) {
            nearInfra = true;
            break;
          }
        }
        if (nearInfra) break;
      }
      if (nearInfra) continue;

      // Never on water or buildings
      if (hitsPolyGrid(pt, waterGrid, 0.00012)) continue;
      if (hitsPolyGrid(pt, buildingGrid, 0.00008)) continue;

      // Only on parks or countryside green fields outside town footprint
      const isGreen = hitsPolyGrid(pt, parkGrid) || !hitsPolyGrid(pt, footprintGrid);
      if (!isGreen) continue;

      trees.push([round5(pt[0]), round5(pt[1]), round2(0.75 + sizeRoll * 0.6), round2(shadeRoll)]);
    }
  }

  const out = {
    version: 1,
    fields: ['lng', 'lat', 'size', 'shade'],
    trees,
  };

  fs.mkdirSync(path.dirname(OUT_TREES), { recursive: true });
  fs.writeFileSync(OUT_TREES, JSON.stringify(out) + '\n', 'utf8');
  const sizeKb = (fs.statSync(OUT_TREES).size / 1024).toFixed(1);
  console.log(`Built ${OUT_TREES}: ${trees.length} trees (${sizeKb} KB)`);
}

main();
