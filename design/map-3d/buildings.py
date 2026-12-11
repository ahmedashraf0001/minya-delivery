"""Town buildings for the map: Microsoft footprints cut along OpenStreetMap streets. Heights are estimates, the source has none."""
import gzip, json, sys, zlib
from shapely import STRtree, unary_union
from shapely.geometry import LineString, Polygon
src, town, out = sys.argv[1:4]
KX, KY = 95900, 111200
T = json.load(open(town, encoding='utf-8'))['features']
m = lambda c: [(x*KX, y*KY) for x, y in c]
foot = next(f for f in T if f['properties']['layer'] == 'town_footprint')['geometry']['coordinates'][0]
x0, y0, x1, y1 = Polygon(foot).bounds
HALF = {'primary': 9, 'secondary': 7.5, 'tertiary': 6, 'residential': 3.6, 'service': 2.5}
OTHER = {'waterway_line': 15, 'rail': 5}
ways = [LineString(m(f['geometry']['coordinates'])).buffer(OTHER.get(f['properties']['layer']) or HALF.get(f['properties'].get('cls'), 3), quad_segs=2)
        for f in T if f['properties']['layer'] in ('road', 'bridge', *OTHER)]
tree = STRtree(ways)
def height(a, c):
    r = zlib.crc32(f'{c.x:.0f},{c.y:.0f}'.encode()) % 1000 / 1000
    n = 1 if a < 40 else 2 + int(r*3) if a < 130 else 2 + int(r*4) if a < 450 else 2 + int(r*2)
    return round(n*3.1 + .6, 1)
feats = []
with gzip.open(src, 'rt', encoding='utf-8') as f:
    for line in f:
        g = json.loads(line)['geometry']
        if g['type'] != 'Polygon': continue
        x, y = g['coordinates'][0][0]
        if not (x0 <= x <= x1 and y0 <= y <= y1): continue
        p = Polygon(m(g['coordinates'][0])).buffer(0)
        near = tree.query(p, 'intersects')
        if len(near): p = p.difference(unary_union([ways[i] for i in near]))
        for q in getattr(p, 'geoms', [p]):
            q = q.simplify(.6)
            if q.geom_type != 'Polygon' or q.area < 25 or q.buffer(-1.5).is_empty: continue
            ring = [[round(a/KX, 6), round(b/KY, 6)] for a, b in q.exterior.coords]
            feats.append({'type': 'Feature', 'properties': {'h': height(q.area, q.centroid)}, 'geometry': {'type': 'Polygon', 'coordinates': [ring]}})
json.dump({'type': 'FeatureCollection', 'features': feats}, open(out, 'w'), separators=(',', ':'))
print(len(feats), 'buildings')
