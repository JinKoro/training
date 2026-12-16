import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS worker module
import { fixLabelNumbers } from '../../worker/src/api.js';

describe('fixLabelNumbers (label photo sanity checks)', () => {
  it('turns a kJ figure read as kcal into kcal (Heinz ketchup: 450 kJ / 110 kcal)', () => {
    expect(fixLabelNumbers({ kcal: 450, protein: 1, fat: 0, carbs: 25 }).kcal).toBe(107.6);
  });
  it('keeps a kcal value that agrees with the macros', () => {
    expect(fixLabelNumbers({ kcal: 110, protein: 1, fat: 0.1, carbs: 25 })).toEqual({ kcal: 110, protein: 1, fat: 0.1, carbs: 25 });
    expect(fixLabelNumbers({ kcal: 620, protein: 0.3, fat: 67, carbs: 3 }).kcal).toBe(620);
  });
  it('fills empty nutrients with 0 when kcal is already explained (oil: only fat printed)', () => {
    expect(fixLabelNumbers({ kcal: 899, protein: null, fat: 99.9, carbs: null })).toEqual({ kcal: 899, protein: 0, fat: 99.9, carbs: 0 });
  });
  it('works out the one nutrient not printed from the energy left (jerky: protein 51.1, fat 8.8, 316 kcal)', () => {
    expect(fixLabelNumbers({ kcal: 316, protein: 51.1, fat: 8.8, carbs: null })).toEqual({ kcal: 316, protein: 51.1, fat: 8.8, carbs: 8.1 });
    expect(fixLabelNumbers({ kcal: 330, protein: 8, fat: null, carbs: 60 })).toEqual({ kcal: 330, protein: 8, fat: 6.4, carbs: 60 });
  });
  it('leaves empty nutrients empty when the energy left cannot be them', () => {
    // two missing: which one is unknown
    expect(fixLabelNumbers({ kcal: 330, protein: 8, fat: null, carbs: null })).toEqual({ kcal: 330, protein: 8, fat: null, carbs: null });
    // macros already over the kcal
    expect(fixLabelNumbers({ kcal: 200, protein: 30, fat: 20, carbs: null }).carbs).toBeNull();
    // the rest would go past 100 g
    expect(fixLabelNumbers({ kcal: 800, protein: 40, fat: 40, carbs: null }).carbs).toBeNull();
  });
  it('drops an impossible kcal that is not a kJ figure', () => {
    expect(fixLabelNumbers({ kcal: 2130, protein: null, fat: null, carbs: null }).kcal).toBeNull();
  });
});
