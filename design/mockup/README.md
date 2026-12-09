# مشوار — Design Mockup (Minya al-Qamh)

Self-contained interactive design prototype in `design/mockup/index.html` (zero network requests at runtime).

## Build

From `design/mockup/src`:

```bash
pnpm install
pnpm run build
```

This assembles `design/mockup/index.html` from `src/template.html`, `src/styles.css`, `src/map-engine.js`, `src/app.js`, `src/data/minya-osm.json`, and `src/data/fonts.json`.

## Refresh Cached Assets (optional, build-time only)

```bash
pnpm run fetch:osm     # Queries Nominatim + Overpass for Minya al-Qamh and writes src/data/minya-osm.json
pnpm run fetch:fonts   # Downloads Alexandria (OFL) woff2 subsets and writes src/data/fonts.json
```

## Verify & Capture Screenshots

```bash
pnpm run verify
```

Runs `src/shots.mjs` via Playwright against `design/mockup/index.html`, captures every screen and state into `design/mockup/shots/`, verifies 3 tracking frames 2 s apart, measures 10 s average frame time, and fails on any console error, network request, or horizontal overflow.
