# Minya Delivery v3 Hero Kit (Rider + Map)

Self-contained prototype (`index.html`) and Android-ready sprite exports for the two hero assets:
1. **3D Delivery Rider (`المندوب`)**: Procedural 150cc Egyptian utility motorcycle + rider + hinged delivery box in Three.js, strictly coloured by `design/v3/PALETTE.md`.
2. **Real OSM Map (`الخريطة`)**: MapLibre GL JS (web sibling of MapLibre Native for Android) rendering real OpenStreetMap geometry for Minya al-Qamh with offline Alexandria SDF glyphs and a 60-second delivery playback loop.

## Rebuild

Keep npm cache and temp directories on `E:` if `C:` is low on space:

```powershell
$env:TEMP = 'E:\minya-delivery\.agents\runs\tmp\temp'
$env:TMP = 'E:\minya-delivery\.agents\runs\tmp\temp'
$env:npm_config_cache = 'E:\minya-delivery\.agents\runs\tmp\npm-cache'
cd E:\minya-delivery\design\v3\kit
npm install
npm run fetch-osm       # Reuses design/explore/src/data/minya-osm.json + Overpass delta -> data/minya-geojson.json
npm run build-glyphs    # Generates offline Alexandria Regular/Bold SDF PBFs -> data/glyphs-pbf.json
npm run render-rider    # Or: node src/render-rider.mjs --round 7 --export
node src/optimize-atlases.mjs
npm run build           # Produces self-contained design/v3/kit/index.html (<4 MB, zero network requests; renders lossless DPR-2 rider frames while export/ retains full 192px Android atlases)
npm run verify          # Captures all map screenshots, labels-zoom.png, follow-strip.png & 20s follow frame-time metrics (RTX GPU + SwiftShader)
```

## Using the Rider Atlas on Android (MapLibre Native)

The `export/` folder contains:
- `rider-atlas.json`: Metadata (`frameSize: 192`, `cols: 12`, `rows: 18`, `headingStepDeg: 5`, `anchor: [0.5, 0.54]`).
- `rider-shadow-p0.webp`, `rider-shadow-p50.webp`: Shared ground contact shadow layer (`2304 × 3456`, 12 cols × 18 rows).
- `rider-<palette>-<day|night>-p<0|50>.webp`: Per-palette transparent sprite sheets (`nile`, `orange`, `field`).
- `render-front-3q.png`, `render-side.png`, `render-rear-3q-open.png`: 1200×1200 transparent hero renders.

### Frame lookup formula (Kotlin / MapLibre Native)

```kotlin
// 1. Relative heading on screen (0° = North/Up, clockwise)
val relDeg = ((riderHeadingDeg - mapBearingDeg) % 360f + 360f) % 360f
val headingIdx = ((relDeg / 5f).roundToInt()) % 72

// 2. Lean bucket from road curvature: 0 = left, 1 = none, 2 = right
val leanIdx = when {
    curvatureDeg < -11f -> 0
    curvatureDeg > 11f -> 2
    else -> 1
}

// 3. Row-major frame index inside the 12x18 sheet (192x192 px per cell)
val frameIndex = leanIdx * 72 + headingIdx
val col = frameIndex % 12
val row = frameIndex / 12
val srcRect = Rect(col * 192, row * 192, (col + 1) * 192, (row + 1) * 192)

// 4. Pitch selection: pitch < 16° -> p0, pitch > 36° -> p50, crossfade in between
//    Draw shadow sheet first at the same (col, row), then rider sheet on top.
//    Scale to constant screen dp: 48 dp in overview -> 112 dp in follow mode.
//    For "signal lost": use day sheet (headlight off) with ColorMatrix saturation = 0 + dashed ring.
```
