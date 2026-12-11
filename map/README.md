# Shared Map Package (`map/`)

Plain, runtime-free MapLibre Style Spec v8 flat day assets for Minya al-Qamh, loadable directly by both **MapLibre GL JS** (admin dashboard) and **MapLibre Native** (Android apps). No JavaScript is required at runtime.

## Contents

- `style.json` — Flat north-up day MapLibre style matching `docs/VISUAL_RULES.md` (Map section), with warm paper town ground (`#F5F2EA`), countryside fields (`#E6EBDB`), parks (`#D3E3C4`), edgeless canal (`#A5D0CE`), plain white small streets, warm-edged larger and main roads, single thin grey railway, spaced Arabic road labels, and plain teal station label. No buildings or light.
- `data/town.geojson` — Pre-smoothed OpenStreetMap GeoJSON for Minya al-Qamh (road-buffered town footprint, parks/farmland, canal waterways, single thin railway centerline, smoothed roads with `oneway` flag, class-matched bridges, places).
- `data/street-graph.json` — Compact street routing graph shared by the dashboard and Android apps (`version`, `classes`, `nodes: [[lng, lat], ...]`, `edges: [[fromIdx, toIdx, lengthM, classIdx, oneway], ...]`). `oneway` is `0` for two-way edges and `1` for directed `fromIdx -> toIdx` edges.
- `data/trees.json` — Deterministic decorative tree points (`trees: [[lng, lat, size, shade], ...]`) placed strictly on parks and countryside green ground, never on streets, buildings, railway, or water.
- `glyphs/{fontstack}/{range}.pbf` — Pre-built SDF PBF glyphs for `Alexandria Regular` and `Alexandria Bold` covering Latin, digits, punctuation, Arabic (`U+0600–06FF`), and Arabic Presentation Forms A & B (`U+FB00–FEFF`).
- `sprites/sprite{,@2x,@3x}.{png,json}` — Place pins (`pin-shop` white diamond with ink stroke, `pin-customer` ink dot with white ring) and `tag-pill` at 1x, 2x, and 3x.
- `sprites/couriers.json`, `sprites/rider-{free,busy,lost}-l{-16,-8,0,8,16}.webp`, and `sprites/rider-shadow.webp` — Toy-like 3D delivery rider sprite sheets rendered from the flat-map rider model at native 384 px resolution (sharp at 124 px on a 3x phone screen), with crisp white outline included and ground shadow kept separate.
- `fonts/` — Self-hosted Alexandria WOFF2 source files used to build the SDF glyphs.
- `scripts/` — Deterministic Node.js scripts that rebuild every asset.

## How a Client Picks a Rider Frame

Load `sprites/couriers.json`. It exposes:
- `sourceSize` (`384`), `frameWidth`, `frameHeight`
- `cols` (`12`), `rows` (`6`), `headings` (`72`), `headingStepDeg` (`5`)
- `leans`: `[-16, -8, 0, 8, 16]`
- `anchor`: `[anchorX, anchorY]` — normalized ground-contact point inside each `(frameWidth × frameHeight)` frame
- `shadow`: `{ file, width, height, offset: [ox, oy] }` — separate pre-blurred ground shadow
- `sheets[state][lean]` — relative WebP sheet path for `state ∈ { "free", "busy", "lost" }` and `lean ∈ { "-16", "-8", "0", "8", "16" }`

Given a courier's screen ground position `(x, y)`, nominal display size `S` (e.g., `124` CSS/dp px close up), visual `state`, `headingDeg` (0° = North, clockwise), and `leanDeg` (`[-16, 16]`):

1. **Pick lean bucket**: find the entry `L` in `manifest.leans` minimizing `|L - leanDeg|`.
2. **Pick sheet**: `sheet = images[state][String(L)]`.
3. **Pick heading cell**:
   - `normDeg = ((headingDeg % 360) + 360) % 360`
   - `idx = Math.round(normDeg / manifest.headingStepDeg) % manifest.headings`
   - `col = idx % manifest.cols`, `row = Math.floor(idx / manifest.cols)`
   - Source rect: `(col * frameWidth, row * frameHeight, frameWidth, frameHeight)`.
4. **Draw shadow first** (separate layer, beneath the rider and above any ground ring):
   - Translate to `(x + S * shadow.offset[0], y + S * shadow.offset[1])`, rotate by `headingDeg * π / 180`.
   - Draw `rider-shadow.webp` centred at `(0, 0)` with size `(S * shadow.width / sourceSize, S * shadow.height / sourceSize)`.
5. **Draw rider anchored at the ground point**:
   - `drawW = S * (frameWidth / sourceSize)`
   - `drawH = S * (frameHeight / sourceSize)`
   - Draw the source rect at `(x - drawW * anchor[0], y - drawH * anchor[1], drawW, drawH)`.

## How to Rebuild

```bash
cd map
npm install
npm run build
```

Running `npm run build` twice produces byte-for-byte identical outputs.

## Licence & Attribution

- Map data: `© OpenStreetMap contributors`, available under ODbL 1.0. Every map view must display `© OpenStreetMap contributors`.
- Typeface: Alexandria, licensed under the SIL Open Font License (OFL 1.1).
