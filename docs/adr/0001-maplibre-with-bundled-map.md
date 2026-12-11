# 0001: MapLibre with a bundled town map

Date: 2026-12-11. Replaces the plan's choice of the Google Maps SDK for drawing maps.

## Decision

The dashboard uses MapLibre GL JS and the Android apps use MapLibre Native. Both read one shared style, one GeoJSON of Minya al-Qamh built from OpenStreetMap, and one set of Alexandria glyphs from `map/`.

Buildings were tried (Microsoft footprints, tilted view) and dropped by the owner on 2026-12-11. The map is flat.

## Why

- The approved look is our own drawing of the map. Google's styling cannot reproduce it.
- Coverage is one town. Its geometry is under 1 MB compressed, so it ships with the app: no tile server, no usage fee, and the map works offline.
- One style keeps the three apps identical.

## Cost

- OpenStreetMap has fewer named shops than Google. Finding a shop by name is not solved by this decision. The customer types the place, and can drop a pin.
- The map data needs a rebuild when OpenStreetMap changes, and real tiles once a second city opens.
- "© OpenStreetMap contributors" must be visible on every map.

## Still to check

Address quality with the owner's 20 real addresses. If place search turns out to be needed, it is added behind `RouteProvider` or a separate search port, without changing how maps are drawn.
