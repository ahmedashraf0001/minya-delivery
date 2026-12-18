import type * as maplibregl from 'maplibre-gl';

/** The town style names its sprites, glyphs and data relative to itself; MapLibre needs them absolute. */
export function resolveRelativeUrl(url: string, baseHref: string): string {
  if (url.startsWith('./') || url.startsWith('../')) {
    return new URL(url, baseHref).href;
  }
  return url;
}

export function resolveStyleRelativeUrls(
  style: maplibregl.StyleSpecification,
  baseHref: string
): maplibregl.StyleSpecification {
  const next: maplibregl.StyleSpecification = { ...style };
  if (typeof next.sprite === 'string') {
    next.sprite = resolveRelativeUrl(next.sprite, baseHref);
  } else if (Array.isArray(next.sprite)) {
    next.sprite = next.sprite.map((entry) => ({
      ...entry,
      url: resolveRelativeUrl(entry.url, baseHref),
    }));
  }
  if (typeof next.glyphs === 'string') {
    next.glyphs = resolveRelativeUrl(next.glyphs, baseHref).replace(/%7B/g, '{').replace(/%7D/g, '}');
  }
  if (next.sources) {
    const resolvedSources: Record<string, maplibregl.SourceSpecification> = {};
    for (const [key, src] of Object.entries(next.sources)) {
      if (src.type === 'geojson' && typeof src.data === 'string') {
        resolvedSources[key] = { ...src, data: resolveRelativeUrl(src.data, baseHref) };
      } else {
        resolvedSources[key] = src;
      }
    }
    next.sources = resolvedSources;
  }
  return next;
}
