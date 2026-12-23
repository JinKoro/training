import { describe, expect, it } from 'vitest';
import { cookedNote, cookedOf, isPer100, macrosFit } from '../../src/lib/calc';

describe('raw ⇄ cooked', () => {
  it('350 g raw → 250 g cooked: 110 g raw is 78,57 g cooked, and back', () => {
    expect(cookedOf(350, 250, 110, 'raw')).toBeCloseTo(78.571, 3);
    expect(cookedOf(350, 250, 250, 'cooked')).toBeCloseTo(350, 6);
  });
  it('nothing until every weight is typed', () => {
    expect(cookedOf(0, 250, 110, 'raw')).toBeNull();
    expect(cookedOf(350, 0, 110, 'cooked')).toBeNull();
    expect(cookedOf(350, 250, 0, 'raw')).toBeNull();
    expect(cookedNote(350, 0)).toBeNull();
  });
  it('says what cooking did', () => {
    expect(cookedNote(350, 250)).toBe('Ужарилось на 28,6%');
    expect(cookedNote(100, 250)).toBe('Стало тяжелее в 2,5 раза');
    expect(cookedNote(100, 120)).toBe('Стало тяжелее на 20%');
    expect(cookedNote(100, 100)).toBe('Вес не изменился');
  });
});

describe('values per 100 g', () => {
  it('take hundredths with a comma or a dot', () => {
    for (const s of ['3', '3,2', '3,25', '3.25', '100']) expect(isPer100(s, 100), s).toBe(true);
    for (const s of ['', '3,255', '100,01', '-1', 'a']) expect(isPer100(s, 100), s).toBe(false);
  });
  it('three thirds of 100 g fit', () => {
    expect(macrosFit(33.33, 33.33, 33.34)).toBe(true);
    expect(macrosFit(33.33, 33.33, 33.35)).toBe(false);
  });
});
