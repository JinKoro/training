import { describe, expect, it } from 'vitest';
import { GRAINS, isSnowSeason, makeFlakes } from '../../src/snow';

describe('snow', () => {
  it('falls from 20 December to 14 January only', () => {
    expect(isSnowSeason(new Date(2026, 11, 19))).toBe(false);
    expect(isSnowSeason(new Date(2026, 11, 20))).toBe(true);
    expect(isSnowSeason(new Date(2026, 11, 31))).toBe(true);
    expect(isSnowSeason(new Date(2027, 0, 14))).toBe(true);
    expect(isSnowSeason(new Date(2027, 0, 15))).toBe(false);
    expect(isSnowSeason(new Date(2027, 6, 1))).toBe(false);
  });
  it('makes the same small, slow grains of every shape every time', () => {
    const a = makeFlakes(36);
    expect(a).toEqual(makeFlakes(36));
    expect(new Set(a.map((f) => f.shape)).size).toBe(GRAINS.length);
    for (const f of a) {
      expect(f.size).toBeGreaterThanOrEqual(5); expect(f.size).toBeLessThanOrEqual(9);
      expect(f.fall).toBeGreaterThanOrEqual(8); expect(f.x).toBeLessThanOrEqual(100);
      expect(f.delay).toBeLessThanOrEqual(0);
    }
  });
});
