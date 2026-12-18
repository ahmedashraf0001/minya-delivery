import { describe, expect, it } from 'vitest';
import type { Shop } from '../src/features/sections/sectionsApi';
import { learnedRecently, mergeCandidates, normalizeName, shopKind, topPurchased } from '../src/features/sections/shopTools';

function shop(over: Partial<Shop>): Shop {
  return {
    id: crypto.randomUUID(), name: 'محل', category: 'grocery', lat: 30.5, lng: 31.3, source: 'person',
    confirmed: true, active: true, purchases: 0, also_sells: [], added_by_name: null,
    created_at: '2026-12-18T00:00:00+00:00', last_purchase_at: null, ...over,
  };
}

describe('shop lists', () => {
  it('draws confirmed white, learned yellow and unconfirmed dashed', () => {
    expect(shopKind({ source: 'person', confirmed: true })).toBe('confirmed');
    expect(shopKind({ source: 'purchase', confirmed: true })).toBe('learned');
    expect(shopKind({ source: 'open_data', confirmed: false })).toBe('open');
    expect(shopKind({ source: 'purchase', confirmed: false })).toBe('learned-open');
  });

  it('lists only this week\'s learned shops, newest first', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    const a = shop({ name: 'a', source: 'purchase', created_at: '2026-12-17T00:00:00Z' });
    const b = shop({ name: 'b', source: 'purchase', created_at: '2026-12-18T00:00:00Z' });
    const old = shop({ name: 'old', source: 'purchase', created_at: '2026-11-01T00:00:00Z' });
    const open = shop({ name: 'open', source: 'open_data', created_at: '2026-12-18T00:00:00Z' });
    expect(learnedRecently([a, old, open, b], now).map((s) => s.name)).toEqual(['b', 'a']);
  });

  it('ranks by purchases and leaves out shops nobody bought from', () => {
    const list = [shop({ name: 'x', purchases: 2 }), shop({ name: 'y', purchases: 9 }), shop({ name: 'z' })];
    expect(topPurchased(list).map((s) => s.name)).toEqual(['y', 'x']);
  });
});

describe('merge picker', () => {
  it('matches names without diacritics or alef and ya differences', () => {
    expect(normalizeName('صيدليّة  أبو علي')).toBe(normalizeName('صيدليه ابو على'));
  });

  it('offers the nearest other shops matching the text', () => {
    const from = shop({ name: 'فرن الأمل', lat: 30.5, lng: 31.3 });
    const near = shop({ name: 'فرن الامل', lat: 30.5001, lng: 31.3 });
    const far = shop({ name: 'فرن الأمل ٢', lat: 30.52, lng: 31.3 });
    const other = shop({ name: 'صيدلية', lat: 30.5002, lng: 31.3 });
    expect(mergeCandidates(from, [from, far, near, other], 'فرن').map((s) => s.id)).toEqual([near.id, far.id]);
    expect(mergeCandidates(from, [from, far, near, other], '').map((s) => s.id)).toEqual([near.id, other.id, far.id]);
  });
});
