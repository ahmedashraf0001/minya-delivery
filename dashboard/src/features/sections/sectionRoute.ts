import { useSyncExternalStore } from 'react';

export const SECTIONS = ['live', 'orders', 'couriers', 'shops', 'numbers', 'count'] as const;
export type Section = (typeof SECTIONS)[number];

export const DEFAULT_SECTION: Section = 'live';

/** `#orders` -> orders; anything unknown or empty is the live page. */
export function sectionFromHash(hash: string): Section {
  const id = hash.replace(/^#\/?/, '').split(/[/?&]/)[0] ?? '';
  return (SECTIONS as readonly string[]).includes(id) ? (id as Section) : DEFAULT_SECTION;
}

export function hashOf(section: Section): string {
  return `#${section}`;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The shown section follows the address bar, so back and forward just work. */
export function useSection(): Section {
  return useSyncExternalStore(subscribe, () => sectionFromHash(window.location.hash));
}
