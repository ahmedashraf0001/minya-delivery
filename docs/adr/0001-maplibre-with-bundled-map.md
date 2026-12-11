# 0001: MapLibre with a bundled town map

Date: 2026-12-11. Replaces the plan's choice of the Google Maps SDK for drawing maps.

## Decision

The dashboard uses MapLibre GL JS and the Android apps use MapLibre Native. Both read one shared style, one GeoJSON of Minya al-Qamh built from OpenStreetMap, and one set of Alexandria glyphs from `map/`.

Buildings come from Microsoft's Global ML Building Footprints (release 2026-02-03, ODbL, quadkey 122121120), because OpenStreetMap has about 30 buildings in the town. `design/map-3d/buildings.py` cuts them along the streets: 15,689 shapes, 3.8 MB, 0.65 MB compressed. The source has no heights for Egypt, so heights are estimated from the footprint's size.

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
