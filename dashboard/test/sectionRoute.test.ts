import { describe, expect, it } from 'vitest';
import { hashOf, sectionFromHash, SECTIONS } from '../src/features/sections/sectionRoute';

describe('section routing by hash', () => {
  it('opens the live page by default', () => {
    expect(sectionFromHash('')).toBe('live');
    expect(sectionFromHash('#')).toBe('live');
    expect(sectionFromHash('#live')).toBe('live');
  });

  it('knows the five sections', () => {
    for (const s of SECTIONS) expect(sectionFromHash(`#${s}`)).toBe(s);
    expect(sectionFromHash('#orders')).toBe('orders');
    expect(sectionFromHash('#numbers')).toBe('numbers');
  });

  it('falls back to live for anything unknown', () => {
    expect(sectionFromHash('#nope')).toBe('live');
    expect(sectionFromHash('#__proto__')).toBe('live');
    expect(sectionFromHash('#Orders')).toBe('live');
  });

  it('ignores a slash or a query after the name', () => {
    expect(sectionFromHash('#/shops')).toBe('shops');
    expect(sectionFromHash('#couriers?x=1')).toBe('couriers');
  });

  it('writes the hash it reads', () => {
    for (const s of SECTIONS) expect(sectionFromHash(hashOf(s))).toBe(s);
  });
});
