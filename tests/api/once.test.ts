import { describe, expect, it } from 'vitest';
import { newUser } from './helpers';

const day = new Date().toISOString().slice(0, 10);
const entry = { date: day, meal: 'lunch', itemType: 'product', itemId: 1, grams: 100, portions: null };
const key = () => `test-${Math.random().toString(36).slice(2)}-${Date.now()}`;

describe('a write with a key (?rk=) runs once', () => {
  it('a repeat gets the first answer and adds nothing', async () => {
    const u = await newUser(), k = key();
    const one = await u.post(`/diary?rk=${k}`, entry), two = await u.post(`/diary?rk=${k}`, entry);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(two.body).toEqual(one.body);
    expect((await u.get(`/diary?from=${day}&to=${day}`)).body.entries).toHaveLength(1);
  });
  it('two at the same moment add one', async () => {
    const u = await newUser(), k = key();
    const r = await Promise.all([1, 2, 3].map(() => u.post(`/products?rk=${k}`, { name: 'Двойник', protein: 1, fat: 1, carbs: 1 })));
    expect(new Set(r.map((x) => x.body.product.id)).size).toBe(1);
    expect((await u.get('/products?mine=1')).body.products).toHaveLength(1);
  });
  it('different keys are different writes, and a key belongs to its user', async () => {
    const u = await newUser(), v = await newUser(), k = key();
    await u.post(`/diary?rk=${k}`, entry); await u.post(`/diary?rk=${key()}`, entry); await v.post(`/diary?rk=${k}`, entry);
    expect((await u.get(`/diary?from=${day}&to=${day}`)).body.entries).toHaveLength(2);
    expect((await v.get(`/diary?from=${day}&to=${day}`)).body.entries).toHaveLength(1);
  });
  it('a failed write is forgotten: the same key may try again', async () => {
    const u = await newUser(), k = key();
    expect((await u.post(`/diary?rk=${k}`, { ...entry, grams: 0 })).status).toBe(400);
    expect((await u.post(`/diary?rk=${k}`, entry)).status).toBe(201);
  });
});
