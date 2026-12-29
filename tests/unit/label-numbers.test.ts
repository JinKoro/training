import { describe, expect, it } from 'vitest';
import { parseLabel } from '../../src/lib/label';
// @ts-expect-error plain JS worker module
import { fixLabelNumbers } from '../../worker/src/api.js';

describe('parseLabel (on-phone reading): kcal and kJ', () => {
  it.each([
    ['Энергетическая ценность 1046 кДж / 250 ккал', 250], ['250 ккал/1046 кДж', 250], ['кДж/ккал: 1046/250', 250], ['Energy 450 kJ (108 kcal)', 108],
    ['Энергетическая ценность 1046 кДж', 250], ['Энергия, кДж: 450', 107.6], ['ккал: 250', 250], ['белки 5', null],
  ])('%s → %s', (text, kcal) => { expect(parseLabel(text).kcal).toBe(kcal); });
});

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
  it('drops an impossible kcal that the macros do not explain as kJ either', () => {
    expect(fixLabelNumbers({ kcal: 2130, protein: 1, fat: 1, carbs: 1 }).kcal).toBeNull();
  });
  it('an impossible kcal with no macros to check against is kJ', () => {
    expect(fixLabelNumbers({ kcal: 2130, protein: null, fat: null, carbs: null }).kcal).toBe(509.1);
  });
  it('only kJ on the label → converted', () => {
    expect(fixLabelNumbers({ kcal: null, kj: 1046, protein: 10, fat: 10, carbs: 30 }).kcal).toBe(250);
    expect(fixLabelNumbers({ kcal: null, kj: 450, protein: null, fat: null, carbs: null }).kcal).toBe(107.6);
  });
  it('both printed: kcal stays; the same number twice or the two swapped → put right', () => {
    const m = { protein: null, fat: null, carbs: null };
    expect(fixLabelNumbers({ kcal: 250, kj: 1046, ...m }).kcal).toBe(250);
    expect(fixLabelNumbers({ kcal: 450, kj: 450, ...m }).kcal).toBe(107.6);
    expect(fixLabelNumbers({ kcal: 1046, kj: 250, ...m }).kcal).toBe(250);
    expect(fixLabelNumbers({ kcal: 250, kj: 250, protein: 10, fat: 10, carbs: 30 }).kcal).toBe(250); // the macros say it is kcal
  });
});
