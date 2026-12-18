import { describe, expect, it } from 'vitest';
import { barLayout, changeOf, heatLevel, labelIndexes, markSlowest, percentText } from '../src/features/sections/chartScale';

describe('bar layout', () => {
  it('makes the tallest bar fill the height and scales the rest', () => {
    const bars = barLayout([50, 100, 25], 300, 100);
    expect(bars).toHaveLength(3);
    expect(bars[1]?.height).toBe(100);
    expect(bars[0]?.height).toBe(50);
    expect(bars[2]?.height).toBe(25);
    expect(bars[1]?.y).toBe(0);
  });

  it('keeps bars inside their slot and in order', () => {
    const bars = barLayout([1, 2, 3, 4], 400, 80);
    for (const [i, b] of bars.entries()) {
      expect(b.x).toBeGreaterThanOrEqual(i * 100);
      expect(b.x + b.width).toBeLessThanOrEqual((i + 1) * 100);
    }
  });

  it('draws nothing for zero and a visible stub for a small value', () => {
    expect(barLayout([0, 0], 100, 50).every((b) => b.height === 0)).toBe(true);
    expect(barLayout([1, 1000], 100, 50)[0]?.height).toBe(3);
    expect(barLayout([], 100, 50)).toEqual([]);
  });
});

describe('labels', () => {
  it('labels every bar when they fit and thins them out when not', () => {
    expect(labelIndexes(7, 14)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const thinned = labelIndexes(90, 14);
    expect(thinned.length).toBeLessThanOrEqual(14);
    expect(thinned.at(-1)).toBe(89);
    expect(labelIndexes(0, 14)).toEqual([]);
  });
});

describe('heat and stages', () => {
  it('scales heat from 0 to 1', () => {
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(10, 10)).toBe(1);
    expect(heatLevel(5, 10)).toBe(0.5);
    expect(heatLevel(5, 0)).toBe(0);
  });

  it('marks the slowest stage and no stage when nothing is known', () => {
    const marked = markSlowest([
      { stage: 'review', minutes: 3 },
      { stage: 'buying', minutes: 9 },
      { stage: 'to_customer', minutes: 9 },
      { stage: 'to_shop', minutes: null },
    ]);
    expect(marked.map((s) => s.slowest)).toEqual([false, true, false, false]);
    expect(markSlowest([{ stage: 'review', minutes: null }]).some((s) => s.slowest)).toBe(false);
  });
});

describe('change against the period before', () => {
  it('computes whole percent and direction', () => {
    expect(changeOf(118, 100)).toEqual({ percent: 18, direction: 'up' });
    expect(changeOf(97, 100)).toEqual({ percent: -3, direction: 'down' });
    expect(changeOf(100, 100)).toEqual({ percent: 0, direction: 'same' });
  });

  it('says nothing when there is nothing to compare', () => {
    expect(changeOf(5, 0).percent).toBeNull();
    expect(changeOf(null, 5).percent).toBeNull();
    expect(changeOf(5, null).percent).toBeNull();
  });

  it('writes a sign you can read without colour', () => {
    expect(percentText(18)).toBe('+18%');
    expect(percentText(-3)).toBe('−3%');
    expect(percentText(0)).toBe('0%');
  });
});
