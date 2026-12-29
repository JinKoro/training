import { describe, it, expect, beforeAll } from 'vitest';
import { Client, addDays, newUser, ownProduct, todayUtc } from './helpers';

const TODAY = todayUtc();
let a: Client; let b: Client; let prod: any;
beforeAll(async () => {
  a = await newUser({}, TODAY); b = await newUser({}, TODAY);
  // With a barcode: other users log it too (one without a barcode only its author sees).
  prod = await ownProduct(a, { name: 'Курица тест', protein: 20, fat: 10, carbs: 0, kcal: 200, barcode: `0${String(Date.now()).slice(-12)}` });
});
const close = (x: number, y: number) => expect(Math.abs(x - y)).toBeLessThan(1e-6);

describe('dishes', () => {
  it('computes macros per 100 g of the cooked weight; kcal from label or macros', async () => {
    const rice = await ownProduct(a, { name: 'Рис тест', protein: 7, fat: 1, carbs: 75 }); // kcal null → 4·7+9+4·75 = 337
    const r = await a.post('/dishes', { name: ' Плов ', cookedWeight: '250,0', ingredients: [{ productId: prod.id, grams: 100 }, { productId: rice.id, grams: '100' }] });
    expect(r.status).toBe(201);
    const d = r.body.dish;
    expect(d).toMatchObject({ type: 'dish', name: 'Плов', cookedWeight: 250, icon: 'dish', meals: ['breakfast', 'lunch', 'dinner', 'snack'] });
    close(d.protein, (20 + 7) / 2.5); close(d.fat, (10 + 1) / 2.5); close(d.carbs, 75 / 2.5); close(d.kcal, (200 + 337) / 2.5);
    expect((await a.get(`/dishes/${d.id}`)).body.dish.id).toBe(d.id);
    expect((await a.get('/dishes')).body.dishes[0].id).toBe(d.id);
  });

  it('a new batch: PUT cooked spreads the same totals over its weight; logged entries keep theirs', async () => {
    const d = (await a.post('/dishes', { name: 'Макароны партия', cookedWeight: 200, ingredients: [{ productId: prod.id, grams: 100 }] })).body.dish;
    close(d.protein, 10); close(d.kcal, 100);
    const e1 = (await a.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'dish', itemId: d.id, grams: 100 })).body.entry;
    const r = await a.put(`/dishes/${d.id}/cooked`, { cookedWeight: '250' });
    expect(r.status).toBe(200);
    expect(r.body.dish.cookedWeight).toBe(250);
    close(r.body.dish.protein, 8); close(r.body.dish.fat, 4); close(r.body.dish.kcal, 80);
    const e2 = (await a.post('/diary', { date: TODAY, meal: 'dinner', itemType: 'dish', itemId: d.id, grams: 100 })).body.entry;
    close(e2.protein, 8);
    const day = (await a.get(`/diary?from=${TODAY}&to=${TODAY}`)).body.entries;
    close(day.find((x: any) => x.id === e1.id).protein, 10);
    expect((await a.put(`/dishes/${d.id}/cooked`, { cookedWeight: 0 })).status).toBe(400);
    expect((await b.put(`/dishes/${d.id}/cooked`, { cookedWeight: 300 })).status).toBe(404);
  });

  it('a dish as an ingredient is expanded into its products, scaled to the grams used', async () => {
    const inner = (await a.post('/dishes', { name: 'Основа', cookedWeight: 50, ingredients: [{ productId: prod.id, grams: 100 }] })).body.dish;
    const r = await a.post('/dishes', { name: 'Сборное', cookedWeight: 100, ingredients: [{ dishId: inner.id, grams: 25 }] });
    expect(r.status).toBe(201);
    close(r.body.dish.protein, 10); // 25 g of a 50 g dish = 50 g of chicken = 10 g protein in 100 g
  });

  it.each([
    [{ name: 'X' }, 'name'], [{ cookedWeight: 0 }, 'cookedWeight'], [{ cookedWeight: 20001 }, 'cookedWeight'], [{ ingredients: [] }, 'ingredients'],
    [{ ingredients: 'x' }, 'ingredients'], [{ ingredients: [{ productId: 99999999, grams: 10 }] }, 'ingredients'],
    [{ ingredients: [{ productId: 1, grams: 0 }] }, 'ingredients'], [{ ingredients: [{ productId: 1, grams: 5001 }] }, 'ingredients'],
    [{ ingredients: [{ productId: 'abc', grams: 10 }] }, 'ingredients'], [{ meals: [] }, 'meals'],
  ])('rejects %o', async (over, field) => {
    const r = await a.post('/dishes', { name: 'Блюдо', cookedWeight: 100, ingredients: [{ productId: 1, grams: 100 }], ...over });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe(field);
  });

  it("another user's dish: not listed, 404, not usable as ingredient or in the diary; meals PUT 404", async () => {
    const d = (await a.post('/dishes', { name: 'Личное', cookedWeight: 100, ingredients: [{ productId: 1, grams: 100 }] })).body.dish;
    expect((await b.get(`/dishes/${d.id}`)).status).toBe(404);
    expect((await b.get('/dishes')).body.dishes.some((x: any) => x.id === d.id)).toBe(false);
    expect((await b.post('/dishes', { name: 'Кража', cookedWeight: 100, ingredients: [{ dishId: d.id, grams: 10 }] })).status).toBe(400);
    expect((await b.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'dish', itemId: d.id, grams: 100 })).status).toBe(404);
    expect((await b.put(`/dishes/${d.id}/meals`, { meals: ['lunch'] })).status).toBe(404);
    const ok = await a.put(`/dishes/${d.id}/meals`, { meals: ['lunch', 'dinner'] });
    expect(ok.body.dish.meals).toEqual(['lunch', 'dinner']);
  });

  it('an ingredient with own kcal/macros counts them in this dish only; the product stays', async () => {
    const own = { protein: 30, fat: 2, carbs: 1, kcal: 150 };
    const r = await a.post('/dishes', { name: 'Своё', cookedWeight: 200, ingredients: [{ productId: prod.id, grams: 100, custom: own }, { productId: prod.id, grams: 100 }] });
    expect(r.status).toBe(201);
    const d = r.body.dish;
    close(d.protein, (30 + 20) / 2); close(d.fat, (2 + 10) / 2); close(d.carbs, 0.5); close(d.kcal, (150 + 200) / 2);
    expect((await a.get(`/products/${prod.id}`)).body.product).toMatchObject({ protein: 20, fat: 10, carbs: 0, kcal: 200 });
    // Used as an ingredient of another dish, its own values come along.
    const outer = (await a.post('/dishes', { name: 'Сверху', cookedWeight: 100, ingredients: [{ dishId: d.id, grams: 200 }] })).body.dish;
    close(outer.protein, 50); close(outer.kcal, 350);
    // custom: null = the product's values
    close((await a.post('/dishes', { name: 'Без', cookedWeight: 100, ingredients: [{ productId: prod.id, grams: 100, custom: null }] })).body.dish.protein, 20);
  });

  it.each([
    [{ protein: 101, fat: 0, carbs: 0, kcal: 100 }, 'protein'], [{ protein: 60, fat: 30, carbs: 20, kcal: 100 }, 'carbs'],
    [{ protein: 10, fat: 10, carbs: 10, kcal: 901 }, 'kcal'], [{ protein: 10, fat: 10, carbs: 10 }, 'kcal'], ['x', 'custom'], [[1], 'custom'],
  ])('rejects ingredient custom %o', async (custom, field) => {
    const r = await a.post('/dishes', { name: 'Блюдо', cookedWeight: 100, ingredients: [{ productId: prod.id, grams: 100, custom }] });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe(field);
  });

  it('a dish goes into a meal as its products: shares, own values, remembered amounts, replaced, removed', async () => {
    const u = await newUser({}, TODAY);
    const own = { protein: 30, fat: 5, carbs: 2, kcal: 180 };
    const d = (await u.post('/dishes', { name: 'Борщ', cookedWeight: 1000, ingredients: [{ productId: prod.id, grams: 400, custom: own }, { productId: 1, grams: 2 }] })).body.dish;
    expect(d.part).toBeNull();
    const all = async () => (await u.get(`/diary?from=${TODAY}&to=${TODAY}`)).body.entries;
    const send = (over: Record<string, unknown> = {}) => u.post('/diary/dish', { date: TODAY, meal: 'lunch', dishId: d.id, ingredients: [{ productId: prod.id, grams: 800 }, { productId: 1, grams: 2 }], cookedWeight: 2000, portion: 500, ...over });
    const r = await send();
    expect(r.status).toBe(201);
    expect(r.body.entries.map((e: any) => [e.productId, e.dishId, e.grams, e.custom])).toEqual([[prod.id, null, 200, true], [1, null, 0.5, false]]);
    expect(r.body.entries[0]).toMatchObject({ ...own, name: 'Курица тест', meal: 'lunch' });
    const after = (await u.get(`/dishes/${d.id}/ingredients`)).body;
    expect(after.dish).toMatchObject({ cookedWeight: 2000, part: true });
    close(after.dish.protein, (240 + (await u.get('/products/1')).body.product.protein * 0.02) / 20);
    expect(after.ingredients.map((x: any) => x.grams)).toEqual([800, 2]);
    // all of it, one product left out this time, in place of the earlier entries
    const r2 = await send({ ingredients: [{ productId: prod.id, grams: 300 }, { productId: 1, grams: 0 }], cookedWeight: null, portion: null, replaceIds: r.body.entries.map((e: any) => e.id) });
    expect((await all()).map((e: any) => [e.id, e.grams])).toEqual([[r2.body.entries[0].id, 300]]);
    expect((await u.get(`/dishes/${d.id}`)).body.dish).toMatchObject({ cookedWeight: 300, part: false });
    // as cooked last (one tap in «Вчера»): nothing about the dish changes
    const r3 = await u.post('/diary/dish', { date: TODAY, meal: 'dinner', dishId: d.id, portion: 150 });
    expect(r3.body.entries.map((e: any) => e.grams)).toEqual([150]);
    // several at once, only one's own
    const ids = (await all()).map((e: any) => e.id);
    expect((await b.del(`/diary?ids=${ids.join(',')}`)).status).toBe(200);
    expect(await all()).toHaveLength(2);
    expect((await u.del(`/diary?ids=${ids.join(',')}`)).status).toBe(200);
    expect(await all()).toEqual([]);
    expect((await u.del('/diary?ids=')).status).toBe(400);
    // refused, and nothing is written
    expect((await send({ portion: 2001 })).status).toBe(400);
    expect((await send({ portion: 0 })).status).toBe(400);
    expect((await send({ ingredients: [{ productId: 1, grams: 5 }] })).body.error).toBe('dish_changed');
    expect((await send({ ingredients: [{ productId: prod.id, grams: 0 }, { productId: 1, grams: 0 }] })).status).toBe(400);
    expect((await b.post('/diary/dish', { date: TODAY, meal: 'lunch', dishId: d.id })).status).toBe(404);
    expect(await all()).toEqual([]);
    expect((await u.get(`/dishes/${d.id}`)).body.dish.cookedWeight).toBe(300);
  });

  it('a batch: products and a dish at once, in order; one bad item and nothing is written', async () => {
    const u = await newUser({}, TODAY);
    const d = (await u.post('/dishes', { name: 'Суп', cookedWeight: 200, ingredients: [{ productId: prod.id, grams: 100 }, { productId: 1, grams: 50 }] })).body.dish;
    const own = { protein: 1, fat: 2, carbs: 3, kcal: 40 };
    const items = [
      { type: 'product', itemId: 1, grams: 62.25, portions: null },
      { type: 'dish', dishId: d.id, portion: 100, cookedWeight: 400, ingredients: [{ productId: prod.id, grams: 200 }, { productId: 1, grams: 50 }] },
      { type: 'product', itemId: prod.id, grams: 10, portions: null, custom: own },
    ];
    const all = async () => (await u.get(`/diary?from=${TODAY}&to=${TODAY}`)).body.entries;
    const send = (list: unknown[], meal = 'lunch') => u.post('/diary/batch', { date: TODAY, meal, items: list });
    expect((await send([...items, { type: 'product', itemId: 99999999, grams: 5 }])).status).toBe(404);
    expect((await send([...items, { type: 'product', itemId: 1, grams: 0 }])).status).toBe(400);
    expect((await send([])).status).toBe(400);
    expect((await send([{ type: 'soup' }])).status).toBe(400);
    expect(await all()).toEqual([]);
    expect((await u.get(`/dishes/${d.id}`)).body.dish.cookedWeight).toBe(200);
    const r = await send(items);
    expect(r.status).toBe(201);
    expect(r.body.entries).toHaveLength(4);
    expect((await all()).map((e: any) => [e.productId, e.grams, e.position, e.custom])).toEqual([[1, 62.25, 0, false], [prod.id, 50, 1, false], [1, 13, 2, false], [prod.id, 10, 3, true]]);
    expect((await all())[3]).toMatchObject(own);
    expect((await u.get(`/dishes/${d.id}`)).body.dish.cookedWeight).toBe(400);
  });

  it('custom on a dish ingredient (a dish, not a product) is rejected', async () => {
    const inner = (await a.post('/dishes', { name: 'Внутри', cookedWeight: 100, ingredients: [{ productId: prod.id, grams: 100 }] })).body.dish;
    const r = await a.post('/dishes', { name: 'Снаружи', cookedWeight: 100, ingredients: [{ dishId: inner.id, grams: 100, custom: { protein: 1, fat: 1, carbs: 1, kcal: 10 } }] });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe('custom');
  });

  it('a rejected dish (bad 2nd ingredient) creates nothing', async () => {
    const c = await newUser({}, TODAY);
    expect((await c.post('/dishes', { name: 'Плохое', cookedWeight: 100, ingredients: [{ productId: 1, grams: 10 }, { productId: 99999999, grams: 10 }] })).status).toBe(400);
    expect((await c.get('/dishes')).body.dishes).toEqual([]);
  });

  it('ingredients for the edit form; PUT changes everything; only the owner; a dish cannot hold itself', async () => {
    const own = { protein: 30, fat: 5, carbs: 0, kcal: 165 };
    const d = (await a.post('/dishes', { name: 'Правка', cookedWeight: 300, meals: ['lunch'], ingredients: [{ productId: prod.id, grams: 200, custom: own }, { productId: 1, grams: 100 }] })).body.dish;
    const ing = (await a.get(`/dishes/${d.id}/ingredients`)).body;
    expect(ing.dish).toMatchObject({ id: d.id, name: 'Правка', meals: ['lunch'] });
    expect(ing.ingredients.map((x: any) => [x.product.id, x.grams, x.custom])).toEqual([[prod.id, 200, own], [1, 100, null]]);
    expect((await b.get(`/dishes/${d.id}/ingredients`)).status).toBe(404);

    const r = await a.put(`/dishes/${d.id}`, { name: 'Правка 2', cookedWeight: 100, meals: ['dinner', 'snack'], ingredients: [{ productId: prod.id, grams: 100 }] });
    expect(r.status).toBe(200);
    expect(r.body.dish).toMatchObject({ id: d.id, name: 'Правка 2', cookedWeight: 100, meals: ['dinner', 'snack'], protein: 20, kcal: 200 });
    expect((await a.get(`/dishes/${d.id}/ingredients`)).body.ingredients.map((x: any) => [x.product.id, x.grams, x.custom])).toEqual([[prod.id, 100, null]]);
    expect((await b.put(`/dishes/${d.id}`, { name: 'Чужое', cookedWeight: 100, ingredients: [{ productId: 1, grams: 100 }] })).status).toBe(404);
    expect((await a.put(`/dishes/${d.id}`, { name: 'Сама в себе', cookedWeight: 100, ingredients: [{ dishId: d.id, grams: 100 }] })).status).toBe(400);
    expect((await a.put(`/dishes/${d.id}`, { name: 'Пусто', cookedWeight: 100, ingredients: [] })).status).toBe(400);
    expect((await a.get(`/dishes/${d.id}`)).body.dish.name).toBe('Правка 2'); // a rejected change changes nothing
  });

  it('delete: only the owner; diary entries keep their copy; gone from the list', async () => {
    const d = (await a.post('/dishes', { name: 'Удаляемое', cookedWeight: 100, ingredients: [{ productId: prod.id, grams: 100 }] })).body.dish;
    const e = (await a.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'dish', itemId: d.id, grams: 150 })).body.entry;
    expect((await b.del(`/dishes/${d.id}`)).status).toBe(404);
    expect((await a.del(`/dishes/${d.id}`)).status).toBe(200);
    expect((await a.get(`/dishes/${d.id}`)).status).toBe(404);
    expect((await a.del(`/dishes/${d.id}`)).status).toBe(404);
    expect((await a.get('/dishes')).body.dishes.some((x: any) => x.id === d.id)).toBe(false);
    const entries = (await a.get(`/diary?from=${TODAY}&to=${TODAY}`)).body.entries;
    expect(entries.find((x: any) => x.id === e.id)).toMatchObject({ dishId: null, name: 'Удаляемое', protein: 20, grams: 150 });
  });
});

describe('diary entries', () => {
  it('adds entries with a snapshot of the item; positions grow per meal', async () => {
    const c = await newUser({}, TODAY);
    const e1 = await c.post('/diary', { date: '2026-04-01', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: '150,5' });
    expect(e1.status).toBe(201);
    expect(e1.body.entry).toMatchObject({ date: '2026-04-01', meal: 'lunch', position: 0, productId: prod.id, dishId: null, grams: 150.5, name: 'Курица тест', protein: 20, kcal: 200 });
    const e2 = await c.post('/diary', { date: '2026-04-01', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 10 });
    const e3 = await c.post('/diary', { date: '2026-04-01', meal: 'dinner', itemType: 'product', itemId: prod.id, grams: 10 });
    expect(e2.body.entry.position).toBe(1);
    expect(e3.body.entry.position).toBe(0);
    const list = (await c.get('/diary?from=2026-04-01&to=2026-04-01')).body.entries;
    expect(list).toHaveLength(3);
    expect((await c.get('/diary?from=2026-04-02&to=2026-04-30')).body.entries).toEqual([]);
  });

  it('a dish entry', async () => {
    const d = (await a.post('/dishes', { name: 'Суп', cookedWeight: 1000, ingredients: [{ productId: prod.id, grams: 500 }] })).body.dish;
    const r = await a.post('/diary', { date: '2026-04-03', meal: 'dinner', itemType: 'dish', itemId: d.id, grams: 300 });
    expect(r.status).toBe(201);
    expect(r.body.entry).toMatchObject({ dishId: d.id, productId: null, name: 'Суп', icon: 'dish' });
    close(r.body.entry.protein, 10);
  });

  it.each([
    [{ date: '2026-02-29' }, 'date'], [{ meal: 'brunch' }, 'meal'], [{ itemType: 'drink' }, 'itemType'], [{ itemId: 0 }, 'itemId'],
    [{ grams: 0 }, 'grams'], [{ grams: 5001 }, 'grams'], [{ grams: 'много' }, 'grams'], [{ grams: undefined }, 'grams'], [{ portions: 101 }, 'portions'],
  ])('rejects %o', async (over, field) => {
    const r = await a.post('/diary', { date: '2026-04-04', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100, ...over });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe(field);
  });

  it('an unknown product → 404', async () => {
    expect((await a.post('/diary', { date: '2026-04-04', meal: 'lunch', itemType: 'product', itemId: 99999999, grams: 100 })).status).toBe(404);
  });

  it('GET needs valid from and to', async () => {
    expect((await a.get('/diary')).status).toBe(400);
    expect((await a.get('/diary?from=2026-04-01')).status).toBe(400);
    expect((await a.get('/diary?from=2026-04-01&to=x')).status).toBe(400);
  });

  it('PATCH grams and meal; validation; DELETE', async () => {
    const e = (await a.post('/diary', { date: '2026-04-05', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100 })).body.entry;
    let r = await a.patch(`/diary/${e.id}`, { grams: '120,5' });
    expect(r.body.entry).toMatchObject({ grams: 120.5, meal: 'lunch' });
    r = await a.patch(`/diary/${e.id}`, { meal: 'snack' });
    expect(r.body.entry).toMatchObject({ grams: 120.5, meal: 'snack' });
    expect((await a.patch(`/diary/${e.id}`, { grams: 0 })).status).toBe(400);
    expect((await a.patch(`/diary/${e.id}`, { meal: 'x' })).status).toBe(400);
    expect((await a.put(`/diary/${e.id}`, {})).status).toBe(405);
    expect((await a.del(`/diary/${e.id}`)).status).toBe(200);
    expect((await a.del(`/diary/${e.id}`)).status).toBe(404);
    expect((await a.patch(`/diary/${e.id}`, { grams: 1 })).status).toBe(404);
  });

  it("another user's entry: invisible, cannot be edited or deleted", async () => {
    const e = (await a.post('/diary', { date: '2026-04-06', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100 })).body.entry;
    expect((await b.get('/diary?from=2026-04-06&to=2026-04-06')).body.entries).toEqual([]);
    expect((await b.patch(`/diary/${e.id}`, { grams: 1 })).status).toBe(404);
    expect((await b.del(`/diary/${e.id}`)).status).toBe(404);
    expect((await a.get('/diary?from=2026-04-06&to=2026-04-06')).body.entries[0].grams).toBe(100);
  });

  it('editing a product later keeps the entry numbers and name, only the picture follows', async () => {
    const p = await ownProduct(a, { name: 'Меняемый', protein: 10 });
    const e = (await a.post('/diary', { date: '2026-04-07', meal: 'lunch', itemType: 'product', itemId: p.id, grams: 100 })).body.entry;
    await a.put(`/products/${p.id}`, { name: 'Изменённый', protein: 30, icon: 'nuts' });
    const now = (await a.get('/diary?from=2026-04-07&to=2026-04-07')).body.entries.find((x: any) => x.id === e.id);
    expect(now).toMatchObject({ name: 'Меняемый', protein: 10, icon: 'nuts' });
  });

  // Questionable: moving an entry to another meal keeps its position, so two entries of the target meal share it.
  it('moving an entry to another meal keeps its old position (may collide)', async () => {
    const c = await newUser({}, TODAY);
    const d = '2026-04-08';
    await c.post('/diary', { date: d, meal: 'dinner', itemType: 'product', itemId: prod.id, grams: 1 });
    const e = (await c.post('/diary', { date: d, meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 1 })).body.entry;
    const r = await c.patch(`/diary/${e.id}`, { meal: 'dinner' });
    expect(r.body.entry.position).toBe(0);
  });
});

describe('diary copy', () => {
  it('appends to future days, replace mode replaces; past / same day → 422; empty source → 400', async () => {
    const c = await newUser({}, TODAY);
    const t1 = addDays(TODAY, 1); const t2 = addDays(TODAY, 2);
    await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 100 });
    await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 50 });
    await c.post('/diary', { date: t2, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 7 });
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', toDates: [t1, t1, t2] })).status).toBe(200);
    let day2 = (await c.get(`/diary?from=${t2}&to=${t2}`)).body.entries;
    expect(day2.map((e: any) => e.grams)).toEqual([7, 100, 50]);
    expect(day2.map((e: any) => e.position)).toEqual([0, 1, 2]);
    expect((await c.get(`/diary?from=${t1}&to=${t1}`)).body.entries).toHaveLength(2);
    await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', toDates: [t2], mode: 'replace' });
    day2 = (await c.get(`/diary?from=${t2}&to=${t2}`)).body.entries;
    expect(day2.map((e: any) => e.grams)).toEqual([100, 50]);
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', toDates: [addDays(TODAY, -1)] })).status).toBe(422);
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', toDates: [TODAY] })).status).toBe(422);
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'lunch', toDates: [t1] })).body.error).toBe('empty_meal');
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', toDates: [] })).status).toBe(400);
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', mode: 'merge', toDates: [t1] })).status).toBe(400);
  });

  it('targets: into any meal of any day from today on, the same day too; replace per target; the source itself or a past day → 422', async () => {
    const c = await newUser({}, TODAY);
    const t1 = addDays(TODAY, 1);
    await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 100 });
    await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 50 });
    await c.post('/diary', { date: t1, meal: 'snack', itemType: 'product', itemId: prod.id, grams: 7 });
    const targets = [{ date: TODAY, meal: 'lunch' }, { date: t1, meal: 'breakfast' }, { date: t1, meal: 'breakfast' }, { date: t1, meal: 'snack' }];
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', targets })).status).toBe(200);
    const meals = async (d: string) => {
      const es = (await c.get(`/diary?from=${d}&to=${d}`)).body.entries;
      const out: Record<string, number[]> = {};
      for (const e of es) (out[e.meal] ??= []).push(e.grams);
      return out;
    };
    expect(await meals(TODAY)).toEqual({ breakfast: [100, 50], lunch: [100, 50] });
    expect(await meals(t1)).toEqual({ breakfast: [100, 50], snack: [7, 100, 50] });
    await c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', targets: [{ date: t1, meal: 'snack' }], mode: 'replace' });
    expect((await meals(t1)).snack).toEqual([100, 50]);
    expect(await meals(TODAY)).toEqual({ breakfast: [100, 50], lunch: [100, 50] });

    const bad = (targets: unknown) => c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', targets });
    expect((await bad([{ date: TODAY, meal: 'breakfast' }])).body).toMatchObject({ error: 'invalid_target', field: 'targets' });
    expect((await bad([{ date: addDays(TODAY, -1), meal: 'lunch' }])).status).toBe(422);
    expect((await bad([{ date: t1, meal: 'brunch' }])).status).toBe(400);
    expect((await bad([{ date: 'soon', meal: 'lunch' }])).status).toBe(400);
    expect((await bad([])).status).toBe(400);
    expect((await bad(Array.from({ length: 29 }, (_, i) => ({ date: addDays(TODAY, i + 1), meal: 'lunch' })))).status).toBe(400);
  });

  it('entryIds: only the chosen entries of the meal; an entry of another meal or user, or none → error', async () => {
    const c = await newUser({}, TODAY);
    const t1 = addDays(TODAY, 1);
    const e1 = (await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 100 })).body.entry;
    await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 50 });
    const e3 = (await c.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 30 })).body.entry;
    const other = (await c.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 7 })).body.entry;
    const copy = (entryIds: unknown) => c.post('/diary/copy', { fromDate: TODAY, meal: 'breakfast', targets: [{ date: t1, meal: 'dinner' }], entryIds });
    expect((await copy([e3.id, e1.id])).status).toBe(200);
    const got = (await c.get(`/diary?from=${t1}&to=${t1}`)).body.entries;
    expect(got.map((e: any) => [e.meal, e.grams])).toEqual([['dinner', 100], ['dinner', 30]]);
    expect((await copy([other.id])).body).toMatchObject({ error: 'invalid_entry', field: 'entryIds' });
    const theirs = (await a.post('/diary', { date: TODAY, meal: 'breakfast', itemType: 'product', itemId: prod.id, grams: 5 })).body.entry;
    expect((await copy([e1.id, theirs.id])).status).toBe(422);
    expect((await copy([])).status).toBe(400);
    expect((await copy(['x'])).status).toBe(400);
  });

  it("copy only takes the caller's own entries", async () => {
    const c = await newUser({}, TODAY);
    await a.post('/diary', { date: TODAY, meal: 'snack', itemType: 'product', itemId: prod.id, grams: 100 });
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'snack', toDates: [addDays(TODAY, 1)] })).body.error).toBe('empty_meal');
  });
});

describe('recent foods and last grams', () => {
  it('recent: last 30 distinct items; by meal over the last 3 days; last-grams', async () => {
    const c = await newUser({}, TODAY);
    const p2 = await ownProduct(c);
    await c.post('/diary', { date: addDays(TODAY, -5), meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 111 });
    await c.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: p2.id, grams: 222 });
    await c.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: p2.id, grams: 333 });
    const all = (await c.get('/food/recent')).body.items;
    expect(all.map((x: any) => x.id).sort()).toEqual([prod.id, p2.id].sort());
    const lunch = (await c.get('/food/recent?meal=lunch')).body.items;
    expect(lunch.map((x: any) => x.id)).toEqual([p2.id]);
    expect(lunch[0]).toMatchObject({ lastGrams: 333, lastDate: TODAY });
    expect((await c.get('/food/recent?meal=brunch')).status).toBe(400);
    expect((await c.get(`/food/last-grams?type=product&id=${p2.id}`)).body.grams).toBe(333);
    expect((await c.get(`/food/last-grams?type=product&id=${prod.id}`)).body.grams).toBe(111);
    expect((await b.get(`/food/last-grams?type=product&id=${p2.id}`)).body.grams).toBeNull();
    expect((await c.get('/food/last-grams?type=x&id=1')).status).toBe(400);
    expect((await c.get('/food/unknown')).status).toBe(404);
  });
});

describe('own kcal / macros for one entry', () => {
  it('a product entry can carry its own values per 100 g; the product itself stays as it is', async () => {
    const r = await a.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 150, custom: { protein: 22.5, fat: 8, carbs: 1, kcal: 274.5 } });
    expect(r.status).toBe(201);
    expect(r.body.entry).toMatchObject({ protein: 22.5, fat: 8, carbs: 1, kcal: 274.5, grams: 150, productId: prod.id });
    const p = (await a.get(`/products/${prod.id}`)).body.product;
    expect(p).toMatchObject({ protein: 20, fat: 10, carbs: 0, kcal: 200 });
    const plain = (await a.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100 })).body.entry;
    expect(plain).toMatchObject({ protein: 20, fat: 10, carbs: 0, kcal: 200 });
  });

  it('GET tells which entries carry own values', async () => {
    const c = await newUser({}, TODAY);
    await c.post('/diary', { date: '2026-04-20', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100, custom: { protein: 1, fat: 1, carbs: 1, kcal: 17 } });
    await c.post('/diary', { date: '2026-04-20', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100 });
    const list = (await c.get('/diary?from=2026-04-20&to=2026-04-20')).body.entries;
    expect(list.map((e: any) => e.custom)).toEqual([true, false]);
  });

  it('PATCH custom sets own values on a logged entry, null goes back to the product; the product stays', async () => {
    const e = (await a.post('/diary', { date: '2026-04-21', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 200 })).body.entry;
    expect(e.custom).toBe(false);
    let r = await a.patch(`/diary/${e.id}`, { grams: 150, custom: { protein: '30,5', fat: 5, carbs: 2, kcal: 175 } });
    expect(r.status).toBe(200);
    expect(r.body.entry).toMatchObject({ grams: 150, protein: 30.5, fat: 5, carbs: 2, kcal: 175, custom: true, productId: prod.id });
    // grams only: the own values stay
    r = await a.patch(`/diary/${e.id}`, { grams: 100 });
    expect(r.body.entry).toMatchObject({ grams: 100, protein: 30.5, kcal: 175, custom: true });
    expect((await a.get(`/products/${prod.id}`)).body.product).toMatchObject({ protein: 20, fat: 10, carbs: 0, kcal: 200 });
    r = await a.patch(`/diary/${e.id}`, { custom: null });
    expect(r.body.entry).toMatchObject({ grams: 100, protein: 20, fat: 10, carbs: 0, kcal: 200, custom: false });
  });

  it('copying a meal keeps the own values and the flag', async () => {
    const c = await newUser({}, TODAY);
    await c.post('/diary', { date: TODAY, meal: 'snack', itemType: 'product', itemId: prod.id, grams: 100, custom: { protein: 2, fat: 2, carbs: 2, kcal: 34 } });
    const to = addDays(TODAY, 1);
    expect((await c.post('/diary/copy', { fromDate: TODAY, meal: 'snack', toDates: [to] })).status).toBe(200);
    expect((await c.get(`/diary?from=${to}&to=${to}`)).body.entries[0]).toMatchObject({ protein: 2, kcal: 34, custom: true });
  });

  it.each([
    [{ protein: 101, fat: 0, carbs: 0, kcal: 100 }, 'protein'], [{ protein: 60, fat: 30, carbs: 20, kcal: 100 }, 'carbs'],
    [{ protein: 10, fat: 10, carbs: 10, kcal: 901 }, 'kcal'], [{ protein: 10, fat: 10, carbs: 10 }, 'kcal'], ['x', 'custom'], [[1, 2], 'custom'],
  ])('PATCH rejects custom %o and changes nothing', async (custom, field) => {
    const e = (await a.post('/diary', { date: '2026-04-22', meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100 })).body.entry;
    const r = await a.patch(`/diary/${e.id}`, { grams: 300, custom });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe(field);
    const now = (await a.get('/diary?from=2026-04-22&to=2026-04-22')).body.entries.find((x: any) => x.id === e.id);
    expect(now).toMatchObject({ grams: 100, protein: 20, custom: false });
  });

  it('PATCH custom: not for a dish entry; null needs the product (deleted → 400)', async () => {
    const dish = (await a.post('/dishes', { name: 'Без своих', cookedWeight: 100, ingredients: [{ productId: prod.id, grams: 100 }] })).body.dish;
    const de = (await a.post('/diary', { date: '2026-04-23', meal: 'lunch', itemType: 'dish', itemId: dish.id, grams: 100 })).body.entry;
    expect((await a.patch(`/diary/${de.id}`, { custom: { protein: 1, fat: 1, carbs: 1, kcal: 17 } })).body.field).toBe('custom');
    expect((await a.patch(`/diary/${de.id}`, { custom: null })).status).toBe(400);
    const gone = await ownProduct(a, { name: 'Удаляемый тест', protein: 5 });
    const ge = (await a.post('/diary', { date: '2026-04-23', meal: 'lunch', itemType: 'product', itemId: gone.id, grams: 100, custom: { protein: 6, fat: 0, carbs: 0, kcal: 24 } })).body.entry;
    expect((await a.del(`/products/${gone.id}`)).status).toBe(200);
    const r = await a.patch(`/diary/${ge.id}`, { custom: null });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe('custom');
  });

  it.each([
    [{ protein: 101, fat: 0, carbs: 0, kcal: 100 }, 'protein'], [{ protein: 60, fat: 30, carbs: 20, kcal: 100 }, 'carbs'],
    [{ protein: 10, fat: 10, carbs: 10, kcal: 901 }, 'kcal'], [{ protein: 10, fat: 10, carbs: 10 }, 'kcal'], ['x', 'custom'],
  ])('rejects custom %o', async (custom, field) => {
    const r = await a.post('/diary', { date: TODAY, meal: 'lunch', itemType: 'product', itemId: prod.id, grams: 100, custom });
    expect(r.status).toBe(400);
    expect(r.body.field).toBe(field);
  });
});
