import { fail, json, readJson } from './http.js';
import {
  createSession, deleteOtherSessions, deleteSession, hashPassword, requireUser, verifyPassword,
} from './auth.js';
import { logLogin, markDay } from './track.js';
import { once } from './once.js';
import { confirmByGoogle, findFlow, googleCallback, spendFlow, startGoogle } from './google.js';
import { EMAIL_RE, arr, day, isDay, macros, num, oneOf, str } from './validate.js';
import { SUB_IDS, SUB_NAMES, guessSub } from './categories.js';

const MEALS = ['breakfast', 'lunch', 'snack', 'dinner'];
const FOOD_ICONS = ['oat', 'eggs', 'buckwheat', 'chicken', 'curd', 'salmon', 'dish', ...SUB_IDS];
const MUSCLES = ['chest', 'shoulders', 'biceps', 'forearms', 'abs', 'quads', 'calves', 'traps', 'reardelts', 'lats', 'triceps', 'lowerback', 'glutes', 'hamstrings'];
const GROUPS = ['legs', 'back', 'chest', 'shoulders', 'arms', 'abs', 'cardio', 'warmup'];

const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

/** Monday of the week that contains `d` (YYYY-MM-DD). */
function mondayOf(d) {
  const [y, m, dd] = d.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, dd));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// ---------- profile ----------

async function currentProfile(env, userId) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM profile_history WHERE user_id = ? ORDER BY date ASC',
  ).bind(userId).all();
  const p = { name: null, weight: null, height: null, birthDate: null, steps: null, sex: null, bodyFat: null, trainingMode: null, trainingMin: null, trainingKcal: null };
  for (const r of results) {
    for (const [col, key] of EXTRA) if (r[col] !== null && r[col] !== undefined) p[key] = r[col] === -1 ? null : r[col];
    if (r.name !== null) p.name = r.name;
    if (r.weight_kg !== null) p.weight = r.weight_kg;
    if (r.height_cm !== null) p.height = r.height_cm;
    if (r.birth_date !== null) p.birthDate = r.birth_date;
    if (r.steps_per_day !== null) p.steps = r.steps_per_day;
  }
  return p;
}

async function normsHistory(env, userId) {
  const { results } = await env.DB.prepare(
    'SELECT effective_from, day_type, protein_g, fat_g, carbs_g FROM nutrition_norms WHERE user_id = ? ORDER BY effective_from',
  ).bind(userId).all();
  return results.map((r) => ({ from: r.effective_from, type: r.day_type, macros: r.protein_g === null ? null : [r.protein_g, r.fat_g, r.carbs_g] }));
}

function profileFields(body, { partial }) {
  const out = {};
  const want = (k) => !partial || body[k] !== undefined;
  if (want('name')) out.name = str(body.name, 'name', { min: 1, max: 100 });
  if (want('weight')) out.weight_kg = num(body.weight, 'weight', { min: 30, max: 300 });
  if (want('height')) out.height_cm = num(body.height, 'height', { min: 100, max: 300 });
  if (want('birthDate')) {
    const b = day(body.birthDate, 'birthDate');
    const today = new Date().toISOString().slice(0, 10);
    if (b > today) fail(400, 'invalid_date', 'birthDate');
    out.birth_date = b;
  }
  if (want('steps')) out.steps_per_day = num(body.steps, 'steps', { min: 0, max: 150000, int: true });
  // Calorie-formula inputs are optional everywhere (older accounts have none).
  if (body.sex !== undefined) out.sex = oneOf(body.sex, 'sex', ['m', 'f']);
  if (body.bodyFat !== undefined) out.body_fat = num(body.bodyFat, 'bodyFat', { min: 3, max: 60 });
  if (body.trainingMode !== undefined) out.training_mode = oneOf(body.trainingMode, 'trainingMode', ['none', 'time', 'kcal']);
  // In the history NULL means «not changed that day», so a cleared value is stored as -1 (read back as null).
  if (body.trainingMin !== undefined) out.training_min = num(body.trainingMin, 'trainingMin', { min: 10, max: 300, int: true, optional: true }) ?? -1;
  if (body.trainingKcal !== undefined) out.training_kcal = num(body.trainingKcal, 'trainingKcal', { min: 0, max: 3000, int: true, optional: true }) ?? -1;
  return out;
}

async function writeProfile(env, userId, date, fields) {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  const existing = await env.DB.prepare('SELECT 1 FROM profile_history WHERE user_id = ? AND date = ?').bind(userId, date).first();
  if (existing) {
    await env.DB.prepare(`UPDATE profile_history SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE user_id = ? AND date = ?`)
      .bind(...cols.map((c) => fields[c]), userId, date).run();
  } else {
    await env.DB.prepare(`INSERT INTO profile_history (user_id, date, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`)
      .bind(userId, date, ...cols.map((c) => fields[c])).run();
  }
}

const EXTRA = [['sex', 'sex'], ['body_fat', 'bodyFat'], ['training_mode', 'trainingMode'], ['training_min', 'trainingMin'], ['training_kcal', 'trainingKcal']];

/** Training-day norms may be null ("not set"): those days then use the rest-day norm. */
const readNorms = (n, field) => ({ training: n?.training === null ? null : macros(n?.training, field), rest: macros(n?.rest, field) });

function normStatements(env, userId, date, norms) {
  return ['training', 'rest'].map((t) => env.DB.prepare(
    `INSERT INTO nutrition_norms (user_id, effective_from, day_type, protein_g, fat_g, carbs_g) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, effective_from, day_type) DO UPDATE SET protein_g = excluded.protein_g, fat_g = excluded.fat_g, carbs_g = excluded.carbs_g`,
  ).bind(userId, date, t, ...(norms[t] ?? [null, null, null])));
}

async function me(env, user) {
  return {
    user: { id: user.id, email: user.email, theme: user.theme, goal: user.goal, createdAt: user.created_at, role: user.role === 'admin' ? 'admin' : 'user', hasPassword: !!user.password_hash, demo: isDemo(env, user) },
    profile: await currentProfile(env, user.id),
    norms: await normsHistory(env, user.id),
  };
}

// ---------- exercises ----------

const exerciseOut = (r) => ({
  id: r.id, own: r.owner_id !== null, name: r.name, type: r.type, kind: r.kind, group: r.group_key,
  subtitle: r.subtitle, primary: parse(r.primary_muscles, []), secondary: parse(r.secondary_muscles, []),
  description: r.description, steps: parse(r.steps, []), rest: r.rest_sec_default,
});

function exerciseFields(body) {
  const primary = arr(body.primary ?? [], 'primary', { max: 14 }).map((m) => oneOf(m, 'primary', MUSCLES));
  if (!primary.length) fail(400, 'invalid_array', 'primary');
  return {
    name: str(body.name, 'name', { min: 2, max: 80 }),
    type: oneOf(body.type ?? 'weight_reps', 'type', ['weight_reps', 'time']),
    kind: body.kind == null ? null : (/^[a-z]{2,20}$/.test(body.kind) ? body.kind : fail(400, 'invalid_option', 'kind')),
    group_key: oneOf(body.group, 'group', GROUPS),
    subtitle: str(body.subtitle ?? '', 'subtitle', { max: 120, optional: true }),
    primary_muscles: JSON.stringify(primary),
    description: str(body.description ?? '', 'description', { max: 2000, optional: true }),
    rest_sec_default: num(body.rest ?? 150, 'rest', { min: 0, max: 600, int: true }),
  };
}

async function assertUniqueExercise(env, userId, name, exceptId = 0) {
  // SQLite lower() folds only ASCII: compare here, so «Жим» and «ЖИМ» are the same name.
  const { results } = await env.DB.prepare(
    'SELECT id, name FROM exercises WHERE deleted_at IS NULL AND (owner_id IS NULL OR owner_id = ?) AND id != ?',
  ).bind(userId, exceptId).all();
  const key = (s) => String(s).trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');
  if (results.some((r) => key(r.name) === key(name))) fail(409, 'exercise_exists', 'name');
}

// ---------- programs ----------

/**
 * Calibration: an exercise done in a program workout without a planned weight sets the weight for all its later
 * slots in that program that still have none (same reps → the same weight; other reps by the Epley formula).
 */
async function calibrateProgram(env, uid, w) {
  if (!w?.programId || !w.week) return;
  const prog = await env.DB.prepare('SELECT plan FROM programs WHERE id = ? AND user_id = ?').bind(w.programId, uid).first();
  if (!prog) return;
  const plan = parse(prog.plan, {});
  let changed = false;
  for (const e of w.exercises) {
    if (!e.exerciseId || e.type === 'time' || e.sets.some((x) => x.plannedWeight != null)) continue;
    const doneSets = e.sets.filter((x) => x.completedAt != null && x.weight > 0 && x.reps > 0);
    if (!doneSets.length) continue;
    const best = doneSets.reduce((a, b) => (b.weight * (1 + b.reps / 30) > a.weight * (1 + a.reps / 30) ? b : a));
    const e1 = best.weight * (1 + best.reps / 30);
    // The slot it was found in: other slots get the weight scaled by their load (pct) against this one.
    const here = (plan[w.week]?.[w.weekday] ?? []).find((r) => r.exerciseId === e.exerciseId);
    const basePct = here?.pct ?? 100;
    for (const [wk, days] of Object.entries(plan)) {
      for (const [wd, rows] of Object.entries(days)) {
        const later = Number(wk) > w.week || (Number(wk) === w.week && Number(wd) > w.weekday);
        if (!later || !Array.isArray(rows)) continue;
        for (const r of rows) {
          if (r.exerciseId !== e.exerciseId || String(r.kg ?? '').trim()) continue;
          const top = Number(String(r.reps).split(/[–-]/).pop()) || best.reps;
          const step = best.weight >= 20 ? 2.5 : 1;
          const same = top === best.reps && (r.pct ?? 100) === basePct;
          const kg = same ? best.weight : Math.max(step, Math.round((e1 / (1 + top / 30)) * ((r.pct ?? 100) / basePct) / step) * step);
          r.kg = String(kg).replace('.', ',');
          changed = true;
        }
      }
    }
  }
  if (changed) await env.DB.prepare('UPDATE programs SET plan = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(plan), Date.now(), w.programId).run();
}

function programFields(body) {
  const weekdays = [...new Set(arr(body.weekdays, 'weekdays', { max: 7 }).map((d) => num(d, 'weekdays', { min: 0, max: 6, int: true })))].sort();
  if (!weekdays.length) fail(400, 'invalid_array', 'weekdays');
  const weeks = num(body.weeks, 'weeks', { min: 1, max: 52, int: true });
  const plan = {};
  const rawPlan = body.plan && typeof body.plan === 'object' ? body.plan : {};
  for (const [w, days] of Object.entries(rawPlan)) {
    const wn = Number(w);
    if (!Number.isInteger(wn) || wn < 1 || wn > weeks || !days || typeof days !== 'object') continue;
    for (const [d, rows] of Object.entries(days)) {
      const dn = Number(d);
      if (!weekdays.includes(dn) || !Array.isArray(rows) || !rows.length) continue;
      plan[wn] ??= {};
      plan[wn][dn] = arr(rows, 'plan', { max: 30 }).map((r) => ({
        exerciseId: num(r.exerciseId, 'plan', { min: 1, int: true }),
        sets: num(r.sets, 'plan', { min: 1, max: 20, int: true }),
        reps: str(String(r.reps ?? ''), 'plan', { min: 1, max: 9 }),
        kg: str(String(r.kg ?? ''), 'plan', { max: 40, optional: true }) ?? '',
        rest: r.rest == null ? null : num(r.rest, 'plan', { min: 0, max: 900, int: true }),
        note: str(r.note ?? '', 'plan', { max: 120, optional: true }),
        pct: r.pct == null ? null : num(r.pct, 'plan', { min: 30, max: 150, int: true }),
      }));
      for (const r of plan[wn][dn]) if (!/^\d{1,3}([–-]\d{1,3})?$/.test(r.reps)) fail(400, 'invalid_reps', 'plan');
    }
  }
  return {
    name: str(body.name, 'name', { min: 1, max: 80 }),
    weekdays: JSON.stringify(weekdays),
    weeks,
    plan: JSON.stringify(plan),
  };
}

const programOut = (r) => ({
  id: r.id, name: r.name, weekdays: parse(r.weekdays, []), weeks: r.weeks, startDate: r.start_date,
  active: !!r.is_active, plan: parse(r.plan, {}), moves: parse(r.moves, {}), level: r.level ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
});

// ---------- workouts ----------

/** `SELECT … IN (#)` over any number of ids: D1 binds at most 100 parameters per query, so ask in chunks of 90. */
async function selectIn(env, sql, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(sql.replace('#', part.map(() => '?').join(','))).bind(...part).all();
    out.push(...results);
  }
  return out;
}

async function loadWorkouts(env, userId, where, binds) {
  const { results: ws } = await env.DB.prepare(
    `SELECT * FROM workouts WHERE user_id = ? AND ${where} ORDER BY date DESC, id DESC`,
  ).bind(userId, ...binds).all();
  if (!ws.length) return [];
  const exs = await selectIn(env, 'SELECT * FROM workout_exercises WHERE workout_id IN (#) ORDER BY position', ws.map((w) => w.id));
  const sets = await selectIn(env, 'SELECT * FROM workout_sets WHERE workout_exercise_id IN (#) ORDER BY set_index', exs.map((e) => e.id));
  const setsBy = new Map();
  for (const s of sets) {
    if (!setsBy.has(s.workout_exercise_id)) setsBy.set(s.workout_exercise_id, []);
    setsBy.get(s.workout_exercise_id).push({
      index: s.set_index, plannedWeight: s.planned_weight, plannedReps: s.planned_reps,
      weight: s.weight, reps: s.reps, completedAt: s.completed_at,
    });
  }
  const exBy = new Map();
  for (const e of exs) {
    if (!exBy.has(e.workout_id)) exBy.set(e.workout_id, []);
    exBy.get(e.workout_id).push({
      position: e.position, exerciseId: e.exercise_id, name: e.name, kind: e.kind, muscles: e.muscles_text,
      type: e.type, rest: e.rest_seconds, skippedAt: e.skipped_at, sets: setsBy.get(e.id) ?? [],
    });
  }
  return ws.map((w) => ({
    id: w.id, programId: w.program_id, week: w.program_week, weekday: w.weekday, title: w.title, date: w.date,
    status: w.status, startedAt: w.started_at, finishedAt: w.finished_at, exercises: exBy.get(w.id) ?? [],
    free: !!w.free, durationMin: w.duration_min ?? null, note: w.note ?? null,
  }));
}

/** «Записать тренировку»: the fields of a workout outside the program (exercises are optional there). */
function freeFields(body) {
  return {
    title: str(body.title, 'title', { min: 1, max: 120 }),
    date: day(body.date, 'date'),
    durationMin: body.durationMin == null || body.durationMin === '' ? null : num(body.durationMin, 'durationMin', { min: 1, max: 1440, int: true }),
    note: str(body.note ?? '', 'note', { max: 1000, optional: true }) || null,
  };
}

async function ownWorkout(env, userId, id) {
  const w = await env.DB.prepare('SELECT * FROM workouts WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!w) fail(404, 'not_found');
  return w;
}

function workoutExercisesInput(body) {
  return arr(body.exercises, 'exercises', { max: 30 }).map((e, i) => ({
    position: i,
    exerciseId: e.exerciseId == null ? null : num(e.exerciseId, 'exercises', { min: 1, int: true }),
    name: str(e.name, 'exercises', { min: 1, max: 120 }),
    kind: e.kind == null || !/^[a-z]{2,20}$/.test(e.kind) ? null : e.kind,
    muscles: str(e.muscles ?? '', 'exercises', { max: 200, optional: true }),
    type: oneOf(e.type ?? 'weight_reps', 'exercises', ['weight_reps', 'time']),
    rest: num(e.rest ?? 120, 'exercises', { min: 0, max: 900, int: true }),
    sets: arr(e.sets, 'exercises', { max: 20 }).map((s) => ({
      plannedWeight: num(s.plannedWeight, 'sets', { min: 0, max: 1000, optional: true }),
      plannedReps: num(s.plannedReps, 'sets', { min: 0, max: 1000, int: true }),
      weight: num(s.weight, 'sets', { min: 0, max: 1000, optional: true }),
      reps: num(s.reps, 'sets', { min: 0, max: 1000, int: true, optional: true }),
    })),
  }));
}

async function insertWorkoutExercises(env, workoutId, exercises, now) {
  for (const e of exercises) {
    const row = await env.DB.prepare(
      `INSERT INTO workout_exercises (workout_id, position, exercise_id, name, kind, muscles_text, type, rest_seconds)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(workoutId, e.position, e.exerciseId, e.name, e.kind, e.muscles, e.type, e.rest).first();
    if (e.sets.length) {
      await env.DB.batch(e.sets.map((s, i) => env.DB.prepare(
        `INSERT INTO workout_sets (workout_exercise_id, set_index, planned_weight, planned_reps, weight, reps, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(row.id, i, s.plannedWeight, s.plannedReps, s.weight, s.reps, s.reps === null ? null : now)));
    }
  }
}

// ---------- food ----------

/** A 12-digit UPC and the same code with a leading 0 (EAN-13) are one package. */
const sameCodes = (c) => [c, c.length === 12 ? `0${c}` : c.length === 13 && c.startsWith('0') ? c.slice(1) : c];

// Meal tags as a bit mask: breakfast 1, lunch 2, dinner 4, snack 8; 15 = every meal.
const MEAL_BITS = { breakfast: 1, lunch: 2, dinner: 4, snack: 8 };
const mealsOf = (mask) => Object.keys(MEAL_BITS).filter((m) => ((mask ?? 15) & MEAL_BITS[m]) !== 0);
function maskOf(list, field) {
  const a = arr(list, field, { max: 4 });
  let mask = 0;
  for (const m of a) mask |= MEAL_BITS[oneOf(m, field, MEALS)];
  if (!mask) fail(400, 'invalid_array', field);
  return mask;
}
/** Products joined with the current user's meal tags (column my_meals). */
const PRODUCT_SELECT = 'SELECT p.*, pm.meals AS my_meals FROM products p LEFT JOIN product_meals pm ON pm.product_id = p.id AND pm.user_id = ?';
/** Who sees a product: one with a barcode, and the shared library, everyone; one without a barcode only its author. Binds the user id once. */
const VISIBLE = '(p.barcode IS NOT NULL OR p.created_by IS NULL OR p.created_by = ?)';

/** Shown name = «brand · name»; `title` and `brand` are the parts (for editing). */
const fullName = (r) => (r.brand ? `${r.brand} · ${r.name}` : r.name);
const productOut = (r) => ({
  type: 'product', id: r.id, name: fullName(r), title: r.name, brand: r.brand ?? null, barcode: r.barcode, protein: r.protein, fat: r.fat, carbs: r.carbs, kcal: r.kcal ?? null,
  portionName: r.portion_name, portionG: r.portion_g, icon: r.icon, meals: mealsOf(r.my_meals), base: r.created_by === null, createdBy: r.created_by,
});
const dishOut = (r) => ({
  type: 'dish', id: r.id, name: r.name, protein: r.protein, fat: r.fat, carbs: r.carbs, kcal: r.kcal ?? null,
  cookedWeight: r.cooked_weight_g, icon: 'dish', portionName: null, portionG: null, meals: mealsOf(r.meals),
  part: r.part == null ? null : !!r.part,
});
const entryOut = (r) => ({
  id: r.id, date: r.date, meal: r.meal, position: r.position, productId: r.product_id, dishId: r.dish_id,
  grams: r.grams, portions: r.portions, name: r.name, icon: r.icon, protein: r.protein, fat: r.fat,
  carbs: r.carbs, kcal: r.kcal ?? null, portionName: r.portion_name, portionG: r.portion_g, custom: !!r.custom,
});
/** Own kcal / macros per 100 g for one diary entry (POST and PATCH /diary) or one dish ingredient (POST /dishes). */
function customIn(v) {
  if (typeof v !== 'object' || Array.isArray(v)) fail(400, 'invalid_custom', 'custom');
  const p = num(v.protein, 'protein', { min: 0, max: 100 });
  const f = num(v.fat, 'fat', { min: 0, max: 100 });
  const c = num(v.carbs, 'carbs', { min: 0, max: 100 });
  if (p + f + c > 100.0001) fail(400, 'invalid_macros', 'carbs');
  return { protein: p, fat: f, carbs: c, kcal: num(v.kcal, 'kcal', { min: 0, max: 900 }) };
}
/** Label kcal per 100 g: null/absent = computed from macros. */
const kcalIn = (v) => num(v, 'kcal', { min: 0, max: 900, optional: true });
/** Effective kcal per 100 g: the stored label value, else 4·P + 9·F + 4·C. */
const kcalOf = (r) => r.kcal ?? r.protein * 4 + r.fat * 9 + r.carbs * 4;

/** Product picture = its sub-category (guessed from the name when the client sent none). */
const brandIn = (v) => { const b = String(v ?? '').trim(); return b ? str(b, 'brand', { max: 40 }) : null; };
function iconFor(name, picked) {
  if (picked && SUB_IDS.includes(picked)) return picked;
  return guessSub(name) ?? 'other';
}
function oldIconFor(name) { // pre-category drawings, kept for reference
  const n = name.toLowerCase();
  if (/овсян|каш|мюсли/.test(n)) return 'oat';
  if (/яйц|омлет/.test(n)) return 'eggs';
  if (/греч|рис|круп/.test(n)) return 'buckwheat';
  if (/кур|индей|мяс|говя|свин/.test(n)) return 'chicken';
  if (/творог|йогурт|сыр|кефир|молок/.test(n)) return 'curd';
  if (/лосос|рыб|тунец|сёмг|семг|форел/.test(n)) return 'salmon';
  return 'dish';
}

/**
 * Name, weight, meals and ingredients of a dish from a request body (POST and PUT /dishes), with the totals per 100 g.
 * `selfId`: the dish being changed, which cannot be its own ingredient.
 */
async function dishFrom(env, uid, body, selfId = null) {
  const name = str(body.name, 'name', { min: 2, max: 80 });
  const cooked = num(body.cookedWeight, 'cookedWeight', { min: 1, max: 20000 });
  const mealMask = body.meals === undefined ? 15 : maskOf(body.meals, 'meals');
  const raw = arr(body.ingredients, 'ingredients', { max: 40 });
  if (!raw.length) fail(400, 'invalid_array', 'ingredients');
  // An ingredient is a product, or one of the user's dishes (e.g. a whole meal turned into a dish):
  // a dish is expanded into its own products, scaled to the grams used.
  // A product ingredient may carry `custom`: own kcal / macros per 100 g for this dish only (the product stays as it is).
  const ings = [];
  for (const i of raw) {
    const grams = num(i.grams, 'ingredients', { min: 0, max: 5000 }); // 0: in the recipe, but not put in the last time
    if (i.dishId !== undefined && i.dishId !== null) {
      if (i.custom !== undefined && i.custom !== null) fail(400, 'invalid_custom', 'custom');
      const d = await env.DB.prepare('SELECT * FROM dishes WHERE id = ? AND user_id = ?').bind(num(i.dishId, 'ingredients', { min: 1, int: true }), uid).first();
      if (!d || d.id === selfId) fail(400, 'invalid_product', 'ingredients');
      const { results: parts } = await env.DB.prepare('SELECT product_id, grams, protein, fat, carbs, kcal FROM dish_ingredients WHERE dish_id = ? ORDER BY position').bind(d.id).all();
      const rawTotal = parts.reduce((a, x) => a + x.grams, 0) || 1;
      for (const x of parts) {
        ings.push({
          productId: x.product_id, grams: (x.grams / rawTotal) * grams * (rawTotal / d.cooked_weight_g),
          custom: x.protein === null ? null : { protein: x.protein, fat: x.fat, carbs: x.carbs, kcal: x.kcal },
        });
      }
    } else {
      const custom = i.custom === undefined || i.custom === null ? null : customIn(i.custom);
      ings.push({ productId: num(i.productId, 'ingredients', { min: 1, int: true }), grams, custom });
    }
  }
  if (ings.length > 120) fail(400, 'invalid_array', 'ingredients');
  if (!ings.some((i) => i.grams > 0)) fail(400, 'invalid_number', 'ingredients');
  let tp = 0; let tf = 0; let tc = 0; let tk = 0;
  for (const i of ings) {
    const p = await env.DB.prepare(`SELECT * FROM products p WHERE p.id = ? AND ${VISIBLE}`).bind(i.productId, uid).first();
    if (!p) fail(400, 'invalid_product', 'ingredients');
    const v = i.custom ?? p;
    tp += (v.protein * i.grams) / 100; tf += (v.fat * i.grams) / 100; tc += (v.carbs * i.grams) / 100; tk += (kcalOf(v) * i.grams) / 100;
  }
  return {
    name, cooked, mealMask, ings,
    per100: [(tp / cooked) * 100, (tf / cooked) * 100, (tc / cooked) * 100, (tk / cooked) * 100],
  };
}
const dishIngredientRows = (env, dishId, ings) => ings.map((i, k) => env.DB.prepare(
  'INSERT INTO dish_ingredients (dish_id, position, product_id, grams, protein, fat, carbs, kcal) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
).bind(dishId, k, i.productId, i.grams, i.custom?.protein ?? null, i.custom?.fat ?? null, i.custom?.carbs ?? null, i.custom?.kcal ?? null));

/** A product's share of a dish: whole grams from 10 g up, hundredths below, so a pinch of salt is not lost. */
const fineGrams = (g) => (g >= 10 ? Math.round(g) : Math.round(g * 100) / 100);

/**
 * Adds a dish to a meal as separate products, each with its share of the portion.
 * `ingredients` (the same products in the same order, with the grams put in this time) and `cookedWeight` (null = the raw
 * sum) are remembered by the dish; without `ingredients` the dish is taken as it was cooked last. `portion` null = all of it.
 * `replaceIds`: entries of an earlier adding that this one takes the place of.
 */
async function dishStatements(env, uid, date, meal, body, now) {
  const dish = await env.DB.prepare('SELECT * FROM dishes WHERE id = ? AND user_id = ?').bind(num(body.dishId, 'dishId', { min: 1, int: true }), uid).first();
  if (!dish) fail(404, 'not_found');
  const { results: parts } = await env.DB.prepare(`SELECT di.position AS pos, di.grams AS ing_grams, di.protein AS ing_p, di.fat AS ing_f, di.carbs AS ing_c, di.kcal AS ing_k, p.*
    FROM dish_ingredients di JOIN products p ON p.id = di.product_id WHERE di.dish_id = ? ORDER BY di.position`).bind(dish.id).all();
  const typed = body.ingredients != null;
  let grams = parts.map((x) => x.ing_grams);
  if (typed) {
    const list = arr(body.ingredients, 'ingredients', { max: 120 });
    if (list.length !== parts.length || list.some((x, k) => x?.productId !== parts[k].id)) fail(409, 'dish_changed', 'ingredients');
    grams = list.map((x) => num(x.grams, 'ingredients', { min: 0, max: 5000 }));
  }
  const raw = grams.reduce((a, g) => a + g, 0);
  if (!(raw >= 1 && raw <= 20000)) fail(400, 'invalid_number', 'ingredients');
  const cooked = typed ? num(body.cookedWeight, 'cookedWeight', { min: 1, max: 20000, optional: true }) ?? raw : dish.cooked_weight_g;
  const portion = num(body.portion, 'portion', { min: 0.01, max: 20000, optional: true });
  if (typed && portion !== null && portion > cooked + 0.005) fail(400, 'invalid_number', 'portion');
  const share = portion === null ? 1 : portion / cooked;
  const values = (x) => (x.ing_p === null ? x : { protein: x.ing_p, fat: x.ing_f, carbs: x.ing_c, kcal: x.ing_k });
  const rows = parts.map((x, k) => ({ x, v: values(x), g: fineGrams(grams[k] * share) })).filter((e) => e.g > 0);
  if (!rows.length || rows.some((e) => e.g > 5000)) fail(400, 'invalid_number', 'portion');
  const old = body.replaceIds == null ? [] : arr(body.replaceIds, 'replaceIds', { max: 200 }).map((x) => num(x, 'replaceIds', { min: 1, int: true }));

  const stmts = [];
  if (typed) {
    const sum = (f) => parts.reduce((a, x, k) => a + (f(values(x)) * grams[k]) / 100, 0);
    const per100 = [(v) => v.protein, (v) => v.fat, (v) => v.carbs, kcalOf].map((f) => (sum(f) / cooked) * 100);
    stmts.push(env.DB.prepare('UPDATE dishes SET cooked_weight_g = ?, protein = ?, fat = ?, carbs = ?, kcal = ?, part = ? WHERE id = ? AND user_id = ?')
      .bind(cooked, ...per100, portion === null ? 0 : 1, dish.id, uid));
    parts.forEach((x, k) => { if (x.ing_grams !== grams[k]) stmts.push(env.DB.prepare('UPDATE dish_ingredients SET grams = ? WHERE dish_id = ? AND position = ?').bind(grams[k], dish.id, x.pos)); });
  }
  if (old.length) stmts.push(removeEntries(env, uid, old));
  rows.forEach(({ x, v, g }, k) => stmts.push(env.DB.prepare(
    `INSERT INTO diary_entries (user_id, date, meal, position, product_id, dish_id, grams, portions, name, icon, protein, fat, carbs, kcal, portion_name, portion_g, created_at, custom)
     VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), -1) + 1 FROM diary_entries WHERE user_id = ?1 AND date = ?2 AND meal = ?3), ?4, NULL, ?5, NULL, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15) RETURNING *`,
  ).bind(uid, date, meal, x.id, g, fullName(x), FOOD_ICONS.includes(x.icon) ? x.icon : 'dish', v.protein, v.fat, v.carbs, v.kcal ?? null, x.portion_name, x.portion_g, now + k, x.ing_p === null ? 0 : 1)));
  return stmts;
}
/** Runs the writes at once (all or nothing) and returns the new entries. */
async function runEntries(env, stmts) {
  const done = await env.DB.batch(stmts);
  return done.flatMap((r) => r.results ?? []).map(entryOut);
}
/** One product into a meal. `custom`: own kcal / macros per 100 g for this entry only; the product itself stays as it is. */
async function productStatement(env, uid, date, meal, body, now) {
  const item = await itemFor(env, uid, 'product', num(body.itemId, 'itemId', { min: 1, int: true }));
  const grams = num(body.grams, 'grams', { min: 0.01, max: 5000 });
  const portions = num(body.portions, 'portions', { min: 0, max: 100, optional: true });
  const m = body.custom != null ? customIn(body.custom) : item;
  return env.DB.prepare(
    `INSERT INTO diary_entries (user_id, date, meal, position, product_id, dish_id, grams, portions, name, icon, protein, fat, carbs, kcal, portion_name, portion_g, created_at, custom)
     VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), -1) + 1 FROM diary_entries WHERE user_id = ?1 AND date = ?2 AND meal = ?3), ?4, NULL, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16) RETURNING *`,
  ).bind(uid, date, meal, item.id, grams, portions, item.name, FOOD_ICONS.includes(item.icon) ? item.icon : 'dish', m.protein, m.fat, m.carbs, m.kcal ?? null, item.portionName, item.portionG, now, body.custom != null ? 1 : 0);
}
const removeEntries = (env, uid, ids) => env.DB.prepare('DELETE FROM diary_entries WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))').bind(uid, JSON.stringify(ids));

async function itemFor(env, userId, type, id) {
  if (type === 'product') {
    const r = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND ${VISIBLE}`).bind(userId, id, userId).first();
    if (!r) fail(404, 'not_found');
    return productOut(r);
  }
  const r = await env.DB.prepare('SELECT * FROM dishes WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!r) fail(404, 'not_found');
  return dishOut(r);
}

const todayOf = (request) => {
  const t = request.headers.get('X-Local-Date');
  return isDay(t) ? t : new Date().toISOString().slice(0, 10);
};

// Login rate limit (failed tries): per e-mail and per IP address within a window.
const LOGIN_WINDOW = 15 * 60_000, LOGIN_MAX_EMAIL = 10, LOGIN_MAX_IP = 30;

// Gemma 4 without its thinking pass: on 22 real Russian labels it read blurry photos better than llama-4-scout
// (13 vs 10 of 22 fully right), answers in ~2.5 s instead of ~12 s and costs ~16 neurons a photo instead of ~86.
const LABEL_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const LABEL_PROMPT = `This is a photo of a food package (front and/or the nutrition facts table), or a screenshot that shows a food with its nutrition: a food-tracking app (FatSecret, YAZIO, MyFitnessPal…), a shop or recipe site. Read everything you can find and return only JSON:
{"name": string|null, "brand": string|null, "barcode": string|null, "category": string|null, "kcal": number|null, "kj": number|null, "protein": number|null, "fat": number|null, "carbs": number|null}.
- name: a SHORT Russian name, at most 5 words: what the product is (творог, йогурт, сырок, паста творожная, молоко…) plus what tells it apart (flavour, fat %, variety). Not the brand, not the weight, no quotes, no marketing words. Rephrase a long label name, keeping its meaning. Examples: «Паста творожная "Творожок" с вкусовым наполнителем "Груша-Банан"» → "Творожок груша-банан"; «Йогурт питьевой с наполнителем клубника-земляника 1,5%» → "Йогурт питьевой клубника 1,5%"; «Творог 5%» → "Творог 5%". null if not visible.
- brand: the brand / trademark (e.g. "Простоквашино"); null if not visible.
- barcode: the EAN/UPC digits printed under the barcode (8, 12 or 13 digits, digits only); null if not readable.
- category: the id of the best matching category from this list, or null: ${Object.entries(SUB_NAMES).map(([id, n]) => `${id}=${n}`).join('; ')}.
- kcal, protein, fat, carbs: values PER 100 g (or per 100 ml). If the table has several columns (per 100 g and per portion), use the per-100 g column. If only per-portion values and the portion weight are given, convert to per 100 g (an app showing "1 упаковка (50 г)" or a diary entry of 150 г with its values: scale them to 100 g). Decimal commas are decimal points. Apps shorten the words: "Ккал"/"Калории"/"Энергия" = kcal, "Белк"/"Б" = protein, "Жир"/"Ж" = fat, "Углев"/"У" = carbs.
- Energy is often printed in two units, e.g. "1046 кДж / 250 ккал", "кДж/ккал 1046/250", "Energy 1046 kJ (250 kcal)". kcal is ONLY the number in kilocalories (ккал, kcal, Cal); kj is ONLY the number in kilojoules (кДж, kJ). The kilojoule number is always about 4.2 times bigger. Never put kilojoules into kcal. If only kilojoules are printed, give kj and leave kcal null; do not convert.
- If several foods are shown (a diary or a list), describe the first one, or the one opened or highlighted.
Use null for anything you cannot read. Never guess.`;

/** Vision model reads the label; any failure (quota, bad answer) returns nulls so the app falls back to on-phone OCR. */
async function readLabelAI(env, image) {
  const schema = {
    type: 'json_schema',
    json_schema: { type: 'object', properties: { ...Object.fromEntries(['name', 'brand', 'barcode', 'category'].map((k) => [k, { type: ['string', 'null'] }])), ...Object.fromEntries(['kcal', 'kj', 'protein', 'fat', 'carbs'].map((k) => [k, { type: ['number', 'null'] }])) }, required: ['name', 'brand', 'barcode', 'category', 'kcal', 'kj', 'protein', 'fat', 'carbs'] },
  };
  // First with the JSON schema; if that fails or reads nothing, once more in free text (forced into the schema, the model
  // sometimes gives all nulls where it would rather explain itself, e.g. a screenshot with several foods), the JSON taken
  // out of the reply.
  let out = null;
  for (const strict of [true, false]) {
    let r;
    try {
      r = await env.AI.run(LABEL_MODEL, {
        messages: [{ role: 'user', content: [{ type: 'text', text: LABEL_PROMPT }, { type: 'image_url', image_url: { url: image } }] }],
        max_tokens: strict ? 400 : 700, temperature: 0, chat_template_kwargs: { enable_thinking: false },
        ...(strict ? { response_format: schema } : {}),
      });
    } catch (e) {
      console.warn('label AI failed', String(e));
      // The free daily allocation is used up: say so, so the app doesn't pass off on-phone OCR guesses as a reading.
      if (/4006|daily free allocation/i.test(String(e))) return { quota: true };
      continue;
    }
    // Newer models answer in the OpenAI shape (choices[0].message.content), older ones in `response`.
    const reply = r?.choices?.[0]?.message?.content ?? r?.response ?? '';
    const raw = typeof reply === 'string' ? reply : JSON.stringify(reply);
    const m = raw.match(/\{[\s\S]*\}/);
    let j = null;
    try { j = m ? JSON.parse(m[0]) : null; } catch { /* not JSON */ }
    out = (j && typeof j === 'object' ? labelOf(j) : null) ?? out; // a front photo: the name from the first try stays
    if (out && [out.kcal, out.protein, out.fat, out.carbs].some((v) => v !== null)) return out;
    console.warn('label AI read nothing', strict ? 'strict' : 'free', raw.slice(0, 300));
  }
  return out;
}

/** The model's JSON → our label: numbers in range, a short name, a valid barcode and category; null if nothing in it. */
function labelOf(j) {
  const num = (v, max) => {
    const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null;
  };
  // The model is asked for ≤5 words; enforce it anyway (no quotes, at most 5 words).
  const shortName = (v) => (v ? v.replace(/[«»"“”„]/g, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 5).join(' ').replace(/(\s+(с|со|в|во|и|на|без|для|из|по|вкусовым|наполнителем))+$/i, '') || null : null);
  const text = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
  const code = typeof j.barcode === 'string' ? j.barcode.replace(/\D/g, '') : '';
  const out = {
    name: shortName(text(j.name, 120)), brand: text(j.brand, 40),
    barcode: /^(\d{8}|\d{12,14})$/.test(code) ? code : null,
    category: typeof j.category === 'string' && SUB_NAMES[j.category] ? j.category : null,
    ...fixLabelNumbers({ kcal: num(j.kcal, 4000), kj: num(j.kj, 4000), protein: num(j.protein, 100), fat: num(j.fat, 100), carbs: num(j.carbs, 100) }),
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/**
 * Sanity checks on numbers read from a label, against energy = 4·P + 9·F + 4·C:
 * - no kcal, or a kcal that contradicts the kJ next to it (the same number, or the two swapped) → worked out from the kJ;
 * - kcal far above that and kcal / 4.184 close to it → the model took the kJ figure ("450" for 110 kcal ketchup);
 * - kcal still impossible (> 900) → it is kJ, unless the macros say otherwise; then dropped;
 * - a nutrient left empty while kcal is already explained by the others → it is 0 (oil: only fat is printed).
 * Exported for tests.
 */
export function fixLabelNumbers({ kcal, kj: joules = null, protein, fat, carbs }) {
  const known = [protein, fat, carbs].filter((v) => v !== null);
  const calc = 4 * (protein ?? 0) + 9 * (fat ?? 0) + 4 * (carbs ?? 0);
  const near = (a, b) => Math.abs(a - b) <= Math.max(3, b * 0.05);
  const toKcal = (v) => Math.round((v / 4.184) * 10) / 10;
  if (joules) {
    if (kcal === null) kcal = toKcal(joules);
    else if (near(kcal, joules * 4.184)) kcal = joules; // the two swapped
    // the same number twice: it is kJ, unless the macros agree with it as kcal
    else if (near(kcal, joules) && !(known.length >= 2 && Math.abs(kcal - calc) < Math.abs(toKcal(kcal) - calc))) kcal = toKcal(joules);
  }
  if (kcal !== null && known.length >= 2 && calc > 0) {
    const kj = kcal / 4.184;
    if (kcal > calc * 1.6 + 20 && Math.abs(kj - calc) <= Math.max(15, calc * 0.2)) kcal = Math.round(kj * 10) / 10;
  }
  if (kcal !== null && kcal > 900) kcal = known.length < 2 && toKcal(kcal) <= 900 ? toKcal(kcal) : null;
  if (kcal !== null && known.length >= 1 && known.length < 3 && Math.abs(kcal - calc) <= Math.max(10, kcal * 0.05)) {
    protein ??= 0; fat ??= 0; carbs ??= 0;
  } else if (kcal !== null && known.length === 2 && kcal > calc) {
    // One nutrient not printed (jerky: protein and fat only) → the rest of the energy is it.
    const v = Math.round(((kcal - calc) / (fat === null ? 9 : 4)) * 10) / 10;
    if ((protein ?? 0) + (fat ?? 0) + (carbs ?? 0) + v <= 100) {
      if (protein === null) protein = v; else if (fat === null) fat = v; else carbs = v;
    }
  }
  return { kcal, protein, fat, carbs };
}

// ---------- body measurements ----------

const CIRCS = ['neck', 'chest', 'shoulders', 'waist', 'belly', 'hips', 'armL', 'armR', 'thighL', 'thighR', 'calfL', 'calfR'];
// weight and body fat are kept in the profile history (the profile shows the latest one)
const PROFILE_METRICS = { weight: ['weight_kg', { min: 30, max: 300 }], bodyFat: ['body_fat', { min: 3, max: 60 }] };

async function measurementsOf(env, userId) {
  const [{ results: prof }, { results: circ }] = await Promise.all([
    env.DB.prepare('SELECT date, weight_kg, body_fat FROM profile_history WHERE user_id = ? AND (weight_kg IS NOT NULL OR body_fat IS NOT NULL)').bind(userId).all(),
    env.DB.prepare('SELECT date, metric, value FROM measurements WHERE user_id = ?').bind(userId).all(),
  ]);
  const out = circ.map((r) => ({ date: r.date, metric: r.metric, value: r.value }));
  for (const r of prof) {
    if (r.weight_kg !== null) out.push({ date: r.date, metric: 'weight', value: r.weight_kg });
    if (r.body_fat !== null) out.push({ date: r.date, metric: 'bodyFat', value: r.body_fat });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.metric < b.metric ? -1 : 1));
}

const metricOf = (m) => (CIRCS.includes(m) || m in PROFILE_METRICS ? m : fail(400, 'invalid_option', 'metric'));

// ---------- sign-in ----------

/** The shared demo account: anyone gets in without a password, so nobody may delete it or change its password. */
const isDemo = (env, user) => !!env.DEMO_EMAIL && user.email === env.DEMO_EMAIL;

/** The user for an e-mail and password, or 401; limits failed tries per e-mail and per address in LOGIN_WINDOW. */
async function passwordLogin(env, request, email, password, method = 'password') {
  const now = Date.now();
  const keys = [['e:' + email, LOGIN_MAX_EMAIL], ['ip:' + (request.headers.get('CF-Connecting-IP') ?? 'local'), LOGIN_MAX_IP]];
  const { results: tries } = await env.DB.prepare('SELECT key, count, window_start FROM login_attempts WHERE key IN (?, ?)')
    .bind(keys[0][0], keys[1][0]).all();
  for (const t of tries) {
    const max = keys.find((k) => k[0] === t.key)[1];
    if (now - t.window_start < LOGIN_WINDOW && t.count >= max) {
      fail(429, 'too_many_attempts', undefined, { retryAfter: Math.ceil((t.window_start + LOGIN_WINDOW - now) / 1000) });
    }
  }
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user || !(await verifyPassword(String(password ?? ''), user))) {
    await env.DB.batch(keys.map(([k]) => env.DB.prepare(`INSERT INTO login_attempts (key, count, window_start) VALUES (?, 1, ?)
      ON CONFLICT (key) DO UPDATE SET count = CASE WHEN ? - window_start >= ? THEN 1 ELSE count + 1 END,
        window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END`).bind(k, now, now, LOGIN_WINDOW, now, LOGIN_WINDOW, now)));
    await logLogin(env, request, { userId: user?.id ?? null, method, ok: false });
    fail(401, 'bad_credentials');
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(keys[0][0]).run();
  return user;
}

// ---------- router ----------

/** A write that carries a key (?rk=) runs once, and to the end even when the app is closed before the answer. */
export async function handleApi(request, env, path, ctx) {
  const rk = request.method === 'POST' && !path.startsWith('/auth') ? new URL(request.url).searchParams.get('rk') : null;
  if (!rk || !/^[\w-]{8,64}$/.test(rk)) return route(request, env, path);
  const user = await requireUser(env, request);
  const work = once(request, env, user.id, rk, () => route(request, env, path));
  ctx?.waitUntil(work.catch(() => {}));
  return work;
}

async function route(request, env, path) {
  const method = request.method;
  const seg = path.split('/').filter(Boolean); // after /api
  const ok = (body = { ok: true }, status = 200) => json(request, body, status);
  const now = Date.now();
  const today = todayOf(request);

  // --- auth (public) ---
  if (seg[0] === 'auth') {
    if (method === 'POST' && seg[1] === 'register') {
      const body = await readJson(request);
      const email = str(body.email, 'email', { max: 200 }).toLowerCase();
      if (!EMAIL_RE.test(email)) fail(400, 'invalid_email', 'email');
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 8 || password.length > 128) fail(400, 'invalid_password', 'password');
      // The account is made right after step 1 (name, e-mail, password): body data and calories are optional,
      // filled later by the sign-up steps or in the profile.
      const profile = profileFields(body, { partial: true });
      if (profile.name === undefined) profile.name = str(body.name, 'name', { min: 1, max: 100 });
      const goal = oneOf(body.goal ?? 'keep', 'goal', ['lose', 'keep', 'gain']);
      const norms = body.norms == null ? null : readNorms(body.norms, 'norms');
      const exists = await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
      if (exists) fail(409, 'email_taken', 'email');
      const { hash, salt } = await hashPassword(password);
      const user = await env.DB.prepare(
        'INSERT INTO users (email, password_hash, password_salt, goal, created_at, theme) VALUES (?, ?, ?, ?, ?, \'light\') RETURNING id',
      ).bind(email, hash, salt, goal, now).first();
      await writeProfile(env, user.id, today, profile);
      if (norms) await env.DB.batch(normStatements(env, user.id, today, norms));
      await logLogin(env, request, { userId: user.id, method: 'register', ok: true });
      return ok({ token: await createSession(env, user.id) }, 201);
    }
    if (method === 'POST' && seg[1] === 'login') {
      const body = await readJson(request);
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 200);
      const user = await passwordLogin(env, request, email, body.password);
      await logLogin(env, request, { userId: user.id, method: 'password', ok: true });
      return ok({ token: await createSession(env, user.id) });
    }
    if (method === 'POST' && seg[1] === 'demo') {
      const user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(env.DEMO_EMAIL ?? '').first();
      if (!user) fail(404, 'not_found');
      await logLogin(env, request, { userId: user.id, method: 'demo', ok: true });
      return ok({ token: await createSession(env, user.id) });
    }
    if (method === 'POST' && seg[1] === 'google' && seg[2] === 'start') {
      const body = await readJson(request);
      return ok(await startGoogle(env, request, { challenge: body.challenge, purpose: oneOf(body.purpose, 'purpose', ['login', 'confirm']) }));
    }
    if (method === 'GET' && seg[1] === 'google' && seg[2] === 'callback') return googleCallback(env, request);
    if (method === 'POST' && seg[1] === 'google' && seg.length === 2) {
      const body = await readJson(request);
      const flow = await findFlow(env, body, 'login');
      const linked = await env.DB.prepare('SELECT id FROM users WHERE google_sub = ?').bind(flow.sub).first();
      if (linked) {
        await spendFlow(env, flow);
        await logLogin(env, request, { userId: linked.id, method: 'google', ok: true });
        return ok({ token: await createSession(env, linked.id), isNew: false });
      }
      const same = await env.DB.prepare('SELECT id, password_hash, google_sub FROM users WHERE email = ?').bind(flow.email).first();
      if (same) {
        // E-mails are not verified at sign-up, so the account may be somebody else's: link only after its password.
        if (!same.password_hash || same.google_sub) fail(409, 'email_taken', 'email');
        if (body.password === undefined) return ok({ needPassword: true, email: flow.email });
        await passwordLogin(env, request, flow.email, body.password, 'google');
        await spendFlow(env, flow);
        await env.DB.prepare('UPDATE users SET google_sub = ? WHERE id = ?').bind(flow.sub, same.id).run();
        await logLogin(env, request, { userId: same.id, method: 'google', ok: true });
        return ok({ token: await createSession(env, same.id), isNew: false });
      }
      await spendFlow(env, flow);
      const made = await env.DB.prepare(
        "INSERT INTO users (email, password_hash, password_salt, google_sub, goal, created_at, theme) VALUES (?, '', '', ?, 'keep', ?, 'light') RETURNING id",
      ).bind(flow.email, flow.sub, now).first();
      await writeProfile(env, made.id, today, { name: flow.name });
      await logLogin(env, request, { userId: made.id, method: 'register_google', ok: true });
      return ok({ token: await createSession(env, made.id), isNew: true }, 201);
    }
    if (method === 'POST' && seg[1] === 'logout') {
      await deleteSession(env, request);
      return ok();
    }
    fail(404, 'not_found');
  }

  const user = await requireUser(env, request);
  const uid = user.id;
  await markDay(env, request, uid, today);
  const admin = user.role === 'admin'; // may change and delete any product

  // --- me ---
  if (seg[0] === 'me') {
    if (seg.length === 1 && method === 'GET') return ok(await me(env, user));
    if (seg.length === 1 && method === 'DELETE') {
      if (isDemo(env, user)) fail(403, 'demo_account');
      // Delete the account for good (the password confirms it, or Google when there is none). Everything of the user goes with it (ON DELETE CASCADE);
      // products they added with a barcode stay in the shared library, without the author (created_by → NULL);
      // their own products without a barcode go (unless someone's dish still uses one: that one stays, also without the author).
      const body = await readJson(request);
      if (!user.password_hash) await confirmByGoogle(env, user, body);
      else if (!(await verifyPassword(String(body.password ?? ''), user))) fail(400, 'bad_password', 'password');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM dishes WHERE user_id = ?').bind(uid),
        env.DB.prepare('DELETE FROM products WHERE created_by = ? AND barcode IS NULL AND id NOT IN (SELECT product_id FROM dish_ingredients)').bind(uid),
        env.DB.prepare('UPDATE products SET created_by = NULL WHERE created_by = ?').bind(uid),
        env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind('e:' + user.email),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(uid),
      ]);
      return ok();
    }
    if (seg.length === 1 && method === 'PATCH') {
      const body = await readJson(request);
      if (body.theme !== undefined) {
        await env.DB.prepare('UPDATE users SET theme = ? WHERE id = ?').bind(oneOf(body.theme, 'theme', ['system', 'light', 'dark']), uid).run();
      }
      if (body.goal !== undefined) {
        await env.DB.prepare('UPDATE users SET goal = ? WHERE id = ?').bind(oneOf(body.goal, 'goal', ['lose', 'keep', 'gain']), uid).run();
      }
      return ok();
    }
    if (seg[1] === 'profile' && method === 'PUT') {
      const body = await readJson(request);
      const fields = profileFields(body, { partial: true });
      const cur = await currentProfile(env, uid);
      const map = { name: 'name', weight_kg: 'weight', height_cm: 'height', birth_date: 'birthDate', steps_per_day: 'steps', ...Object.fromEntries(EXTRA) };
      for (const k of Object.keys(fields)) if (fields[k] === cur[map[k]]) delete fields[k];
      await writeProfile(env, uid, today, fields);
      if (body.norms) {
        await env.DB.batch(normStatements(env, uid, today, readNorms(body.norms, 'norms')));
      }
      if (body.goal !== undefined) {
        await env.DB.prepare('UPDATE users SET goal = ? WHERE id = ?').bind(oneOf(body.goal, 'goal', ['lose', 'keep', 'gain']), uid).run();
      }
      return ok(await me(env, { ...user, goal: body.goal ?? user.goal }));
    }
    if (seg[1] === 'norms' && method === 'PUT') {
      const body = await readJson(request);
      await env.DB.batch(normStatements(env, uid, today, readNorms(body, 'norms')));
      return ok(await me(env, user));
    }
    if (seg[1] === 'measurements') {
      if (seg.length === 2 && method === 'GET') return ok({ entries: await measurementsOf(env, uid) });
      const date = day(seg[2], 'date');
      if (date > today) fail(400, 'invalid_date', 'date');
      // One entry per date: the given values are set, a null clears that metric for the date.
      if (seg.length === 3 && method === 'PUT') {
        const body = await readJson(request);
        const values = body?.values && typeof body.values === 'object' ? body.values : fail(400, 'invalid_values', 'values');
        const prof = {}, stmts = [];
        for (const [k, v] of Object.entries(values)) {
          metricOf(k);
          if (k in PROFILE_METRICS) {
            const [col, range] = PROFILE_METRICS[k];
            prof[col] = v === null ? null : num(v, k, range);
          } else if (v === null) {
            stmts.push(env.DB.prepare('DELETE FROM measurements WHERE user_id = ? AND date = ? AND metric = ?').bind(uid, date, k));
          } else {
            stmts.push(env.DB.prepare(`INSERT INTO measurements (user_id, date, metric, value) VALUES (?, ?, ?, ?)
              ON CONFLICT (user_id, date, metric) DO UPDATE SET value = excluded.value`).bind(uid, date, k, num(v, k, { min: 10, max: 250 })));
          }
        }
        if (stmts.length) await env.DB.batch(stmts);
        await writeProfile(env, uid, date, prof);
        return ok({ entries: await measurementsOf(env, uid) });
      }
      if (seg.length === 4 && method === 'DELETE') {
        const m = metricOf(seg[3]);
        if (m in PROFILE_METRICS) {
          await env.DB.prepare(`UPDATE profile_history SET ${PROFILE_METRICS[m][0]} = NULL WHERE user_id = ? AND date = ?`).bind(uid, date).run();
        } else {
          await env.DB.prepare('DELETE FROM measurements WHERE user_id = ? AND date = ? AND metric = ?').bind(uid, date, m).run();
        }
        return ok({ entries: await measurementsOf(env, uid) });
      }
    }
    if (seg[1] === 'password' && method === 'POST') {
      if (isDemo(env, user)) fail(403, 'demo_account');
      const body = await readJson(request);
      if (user.password_hash && !(await verifyPassword(String(body.current ?? ''), user))) fail(400, 'bad_password', 'current');
      const next = typeof body.next === 'string' ? body.next : '';
      if (next.length < 8 || next.length > 128) fail(400, 'invalid_password', 'next');
      if (!user.password_hash) await confirmByGoogle(env, user, body); // the first password of a Google account
      const { hash, salt } = await hashPassword(next);
      await env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').bind(hash, salt, uid).run();
      await deleteOtherSessions(env, request, uid);
      return ok();
    }
    fail(404, 'not_found');
  }

  // --- exercises ---
  if (seg[0] === 'exercises') {
    if (seg.length === 1 && method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM exercises WHERE deleted_at IS NULL AND (owner_id IS NULL OR owner_id = ?) ORDER BY name COLLATE NOCASE',
      ).bind(uid).all();
      return ok({ exercises: results.map(exerciseOut) });
    }
    if (seg.length === 1 && method === 'POST') {
      const f = exerciseFields(await readJson(request));
      await assertUniqueExercise(env, uid, f.name);
      const r = await env.DB.prepare(
        `INSERT INTO exercises (owner_id, name, type, kind, group_key, subtitle, primary_muscles, description, rest_sec_default, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      ).bind(uid, f.name, f.type, f.kind, f.group_key, f.subtitle, f.primary_muscles, f.description, f.rest_sec_default, now).first();
      return ok({ exercise: exerciseOut(r) }, 201);
    }
    const id = num(seg[1], 'id', { min: 1, int: true });
    const own = await env.DB.prepare('SELECT * FROM exercises WHERE id = ? AND owner_id = ? AND deleted_at IS NULL').bind(id, uid).first();
    if (!own) fail(404, 'not_found');
    if (method === 'PUT') {
      const f = exerciseFields(await readJson(request));
      await assertUniqueExercise(env, uid, f.name, id);
      const r = await env.DB.prepare(
        `UPDATE exercises SET name = ?, type = ?, kind = ?, group_key = ?, subtitle = ?, primary_muscles = ?, description = ?, rest_sec_default = ?
         WHERE id = ? RETURNING *`,
      ).bind(f.name, f.type, f.kind, f.group_key, f.subtitle, f.primary_muscles, f.description, f.rest_sec_default, id).first();
      return ok({ exercise: exerciseOut(r) });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('UPDATE exercises SET deleted_at = ? WHERE id = ?').bind(now, id).run();
      return ok();
    }
    fail(405, 'method_not_allowed');
  }

  // --- programs ---
  if (seg[0] === 'programs') {
    if (seg.length === 1 && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM programs WHERE user_id = ? ORDER BY created_at DESC').bind(uid).all();
      return ok({ programs: results.map(programOut) });
    }
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(request);
      const f = programFields(body);
      // Optional start week (a Monday within a month of today) — ready-made programs start on the week of the first workout.
      let start = mondayOf(today);
      if (body.startDate != null) {
        const sd = str(body.startDate, 'startDate', { max: 10 });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sd) || mondayOf(sd) !== sd) fail(400, 'invalid_date', 'startDate');
        const diff = (Date.parse(sd) - Date.parse(start)) / 86400000;
        if (diff < -31 || diff > 31) fail(400, 'invalid_date', 'startDate');
        start = sd;
      }
      const level = body.level == null ? null : num(body.level, 'level', { min: 0, max: 2, int: true });
      await env.DB.prepare('UPDATE programs SET is_active = 0 WHERE user_id = ?').bind(uid).run();
      const r = await env.DB.prepare(
        `INSERT INTO programs (user_id, name, weekdays, weeks, start_date, is_active, plan, level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?) RETURNING *`,
      ).bind(uid, f.name, f.weekdays, f.weeks, start, f.plan, level, now, now).first();
      return ok({ program: programOut(r) }, 201);
    }
    const id = num(seg[1], 'id', { min: 1, int: true });
    const prog = await env.DB.prepare('SELECT * FROM programs WHERE id = ? AND user_id = ?').bind(id, uid).first();
    if (!prog) fail(404, 'not_found');
    if (method === 'GET') return ok({ program: programOut(prog) });
    // One program week's day order after «Перенести»: days = the program day (weekday 0–6) each day of the week hosts, null = rest.
    if (seg[2] === 'schedule' && method === 'PUT') {
      const body = await readJson(request);
      const week = num(body.week, 'week', { min: 1, max: prog.weeks, int: true });
      const moves = parse(prog.moves, {});
      if (body.days == null) delete moves[week];
      else {
        const days = arr(body.days, 'days', { max: 7 });
        if (days.length !== 7) fail(400, 'invalid_array', 'days');
        const vals = days.map((d) => (d == null ? null : num(d, 'days', { min: 0, max: 6, int: true })));
        const used = vals.filter((v) => v !== null);
        if (new Set(used).size !== used.length) fail(400, 'invalid_array', 'days');
        moves[week] = vals;
      }
      const r = await env.DB.prepare('UPDATE programs SET moves = ?, updated_at = ? WHERE id = ? RETURNING *')
        .bind(JSON.stringify(moves), now, id).first();
      return ok({ program: programOut(r) });
    }
    if (method === 'PUT') {
      const f = programFields(await readJson(request));
      const r = await env.DB.prepare(
        'UPDATE programs SET name = ?, weekdays = ?, weeks = ?, plan = ?, updated_at = ? WHERE id = ? RETURNING *',
      ).bind(f.name, f.weekdays, f.weeks, f.plan, now, id).first();
      return ok({ program: programOut(r) });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM programs WHERE id = ?').bind(id).run();
      return ok();
    }
    fail(405, 'method_not_allowed');
  }

  // --- workouts ---
  if (seg[0] === 'workouts') {
    if (seg.length === 1 && method === 'GET') {
      const url = new URL(request.url);
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      if (from && to) return ok({ workouts: await loadWorkouts(env, uid, 'date >= ? AND date <= ?', [day(from, 'from'), day(to, 'to')]) });
      return ok({ workouts: await loadWorkouts(env, uid, '1 = 1', []) });
    }
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(request);
      const exercises = workoutExercisesInput(body);
      const free = body.free === true;
      if (!exercises.length && !free) fail(400, 'invalid_array', 'exercises');
      const finished = free || body.status === 'finished';
      const ff = free ? freeFields(body) : null;
      // Everything is checked before the insert, so a bad request never leaves an empty workout behind.
      const exIds = [...new Set(exercises.map((e) => e.exerciseId).filter((x) => x != null))];
      const known = new Set((await selectIn(env, `SELECT id FROM exercises WHERE (owner_id IS NULL OR owner_id = ${Number(uid)}) AND id IN (#)`, exIds)).map((r) => r.id));
      if (exIds.some((x) => !known.has(x))) fail(400, 'unknown_exercise', 'exercises');
      let programId = free || body.programId == null ? null : num(body.programId, 'programId', { min: 1, int: true });
      if (programId != null && !(await env.DB.prepare('SELECT 1 FROM programs WHERE id = ? AND user_id = ?').bind(programId, uid).first())) programId = null;
      const w = await env.DB.prepare(
        `INSERT INTO workouts (user_id, program_id, program_week, weekday, title, date, status, started_at, finished_at, free, duration_min, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      ).bind(
        uid,
        programId,
        free || body.week == null ? null : num(body.week, 'week', { min: 1, max: 52, int: true }),
        free || body.weekday == null ? null : num(body.weekday, 'weekday', { min: 0, max: 6, int: true }),
        ff ? ff.title : str(body.title, 'title', { min: 1, max: 120 }),
        ff ? ff.date : day(body.date, 'date'),
        finished ? 'finished' : 'in_progress',
        now,
        finished ? now : null,
        free ? 1 : 0,
        ff?.durationMin ?? null,
        ff?.note ?? null,
      ).first();
      await insertWorkoutExercises(env, w.id, exercises, now);
      return ok({ workout: (await loadWorkouts(env, uid, 'id = ?', [w.id]))[0] }, 201);
    }
    const id = num(seg[1], 'id', { min: 1, int: true });
    const w = await ownWorkout(env, uid, id);

    if (seg.length === 2 && method === 'GET') return ok({ workout: (await loadWorkouts(env, uid, 'id = ?', [id]))[0] });
    if (seg.length === 2 && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM workouts WHERE id = ?').bind(id).run();
      return ok();
    }
    if (seg.length === 2 && method === 'PUT') {
      // edit a past workout: replace its exercises and sets
      const body = await readJson(request);
      const exercises = workoutExercisesInput(body);
      if (!exercises.length && !w.free) fail(400, 'invalid_array', 'exercises');
      if (w.free) {
        const exIds = [...new Set(exercises.map((e) => e.exerciseId).filter((x) => x != null))];
        const known = new Set((await selectIn(env, `SELECT id FROM exercises WHERE (owner_id IS NULL OR owner_id = ${Number(uid)}) AND id IN (#)`, exIds)).map((r) => r.id));
        if (exIds.some((x) => !known.has(x))) fail(400, 'unknown_exercise', 'exercises');
        const ff = freeFields(body);
        await env.DB.prepare('UPDATE workouts SET title = ?, date = ?, duration_min = ?, note = ? WHERE id = ?')
          .bind(ff.title, ff.date, ff.durationMin, ff.note, id).run();
      }
      await env.DB.prepare('DELETE FROM workout_exercises WHERE workout_id = ?').bind(id).run();
      await insertWorkoutExercises(env, id, exercises, w.finished_at ?? now);
      return ok({ workout: (await loadWorkouts(env, uid, 'id = ?', [id]))[0] });
    }
    if (seg[2] === 'finish' && method === 'POST') {
      await env.DB.prepare("UPDATE workouts SET status = 'finished', finished_at = ? WHERE id = ?").bind(now, id).run();
      const done = (await loadWorkouts(env, uid, 'id = ?', [id]))[0];
      await calibrateProgram(env, uid, done);
      return ok({ workout: done });
    }
    if (seg[2] === 'exercises') {
      const pos = num(seg[3], 'position', { min: 0, max: 29, int: true });
      const ex = await env.DB.prepare('SELECT id FROM workout_exercises WHERE workout_id = ? AND position = ?').bind(id, pos).first();
      if (!ex) fail(404, 'not_found');
      if (seg.length === 4 && method === 'PATCH') {
        const body = await readJson(request);
        await env.DB.prepare('UPDATE workout_exercises SET skipped_at = ? WHERE id = ?').bind(body.skipped ? now : null, ex.id).run();
        return ok();
      }
      if (seg[4] === 'sets' && method === 'PUT') {
        const idx = num(seg[5], 'set', { min: 0, max: 19, int: true });
        const body = await readJson(request);
        const clear = body.clear === true;
        const res = await env.DB.prepare(
          'UPDATE workout_sets SET weight = ?, reps = ?, completed_at = ? WHERE workout_exercise_id = ? AND set_index = ?',
        ).bind(
          clear ? null : num(body.weight, 'weight', { min: 0, max: 1000 }),
          clear ? null : num(body.reps, 'reps', { min: 0, max: 1000, int: true }),
          clear ? null : now, ex.id, idx,
        ).run();
        if (!res.meta.changes) fail(404, 'not_found');
        return ok();
      }
    }
    fail(404, 'not_found');
  }

  // --- food: products, dishes, diary ---
  if (seg[0] === 'products') {
    // Photo of a nutrition label → kcal and macros per 100 g, read by a vision model on Workers AI (free daily quota).
    if (seg[1] === 'label' && method === 'POST') {
      const image = String((await readJson(request)).image ?? '');
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 2_500_000) fail(400, 'invalid_image', 'image');
      const label = await readLabelAI(env, image);
      return label?.quota ? ok({ label: null, reason: 'quota' }) : ok({ label });
    }
    if (seg.length === 1 && method === 'GET') {
      const url = new URL(request.url);
      const barcode = url.searchParams.get('barcode');
      if (barcode) {
        // A 12-digit UPC-A is the same code as a 13-digit EAN with a leading 0.
        const codes = sameCodes(barcode);
        const r = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.barcode IN (?, ?)`).bind(uid, codes[0], codes[1]).first();
        // Only our own library: found → the product, else null (the app opens the new-product form).
        return ok({ product: r ? productOut(r) : null });
      }
      const q = (url.searchParams.get('q') ?? '').trim();
      const meal = url.searchParams.get('meal');
      // Search covers everything, including products other people added with a barcode (one without a barcode is its author's only).
      if (q) {
        // Full-text index (products_fts, migration 0016): every word of the query as a word prefix; enough candidates that one letter still finds names starting with it.
        const needle = q.toLowerCase().replace(/ё/g, 'е');
        const words = needle.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8);
        if (!words.length) return ok({ products: [] });
        const match = words.map((w) => `"${w.replace(/"/g, '')}"*`).join(' ');
        const [{ results: hits }, { results: eaten }] = await env.DB.batch([
          env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ? LIMIT 3000) AND ${VISIBLE}
          ORDER BY (p.source IS NOT NULL), p.name COLLATE NOCASE`).bind(uid, match, uid),
          env.DB.prepare('SELECT DISTINCT product_id AS id FROM diary_entries WHERE user_id = ? AND product_id IS NOT NULL').bind(uid),
        ]);
        const used = new Set(eaten.map((r) => r.id));
        const norm = (r) => fullName(r).toLowerCase().replace(/ё/g, 'е');
        // Best matches first (a single letter matches almost everything): the name starts with the query,
        // then a word in it does, then anywhere. The sort is stable, so ties stay alphabetical. At most 50 go out.
        const rank = (r) => {
          const n = norm(r);
          if (r.name.toLowerCase().replace(/ё/g, 'е').startsWith(needle) || n.startsWith(needle)) return 0;
          return words.every((w) => n.split(/[^\p{L}\p{N}]+/u).some((t) => t.startsWith(w))) ? 1 : 2;
        };
        // First the user's own products, then the ones they have already logged, then the rest (the user's order, 2026-12-29).
        const tier = (r) => (r.created_by === uid ? 0 : used.has(r.id) ? 1 : 2);
        // At the same match: the shared library, then what other people added, then imported ones.
        const kind = (r) => (r.created_by === uid ? 0 : r.source !== null ? 3 : r.created_by === null ? 1 : 2);
        const ranked = hits.map((r) => [tier(r), rank(r), kind(r), r]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
        return ok({ products: ranked.slice(0, 50).map(([, , , r]) => ({ ...productOut(r), used: used.has(r.id) })) });
      }
      // Browsing: the user's own products (?mine=1, newest first), or the base library — most used first; ?limit=N.
      const bit = meal ? MEAL_BITS[oneOf(meal, 'meal', MEALS)] : 15;
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 1000));
      if (url.searchParams.get('mine') === '1') {
        const { results } = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.created_by = ? ORDER BY p.created_at DESC, p.id DESC LIMIT ?`).bind(uid, uid, limit).all();
        return ok({ products: results.map(productOut) });
      }
      const { results } = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.created_by IS NULL AND p.source IS NULL AND (COALESCE(pm.meals, 15) & ?) != 0
        ORDER BY (SELECT COUNT(*) FROM diary_entries d WHERE d.product_id = p.id) DESC, p.name COLLATE NOCASE LIMIT ?`)
        .bind(uid, bit, limit).all();
      return ok({ products: results.map(productOut) });
    }
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(request);
      const name = str(body.name, 'name', { min: 2, max: 80 });
      const p = num(body.protein, 'protein', { min: 0, max: 100 });
      const f = num(body.fat, 'fat', { min: 0, max: 100 });
      const c = num(body.carbs, 'carbs', { min: 0, max: 100 });
      if (p + f + c > 100.0001) fail(400, 'invalid_macros', 'carbs');
      const k = kcalIn(body.kcal);
      const barcode = str(body.barcode ?? '', 'barcode', { max: 14, optional: true });
      if (barcode && !/^(\d{8}|\d{12,14})$/.test(barcode)) fail(400, 'invalid_barcode', 'barcode');
      if (barcode) {
        const dup = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.barcode IN (?, ?)`).bind(uid, ...sameCodes(barcode)).first();
        if (dup) return json(request, { error: 'barcode_taken', field: 'barcode', product: productOut(dup) }, 409);
      }
      const mealMask = body.meals === undefined ? 15 : maskOf(body.meals, 'meals');
      const portionName = null, portionG = null; // everything is per 100 g; portions were removed
      // Without a barcode the product is the author's only; an admin's goes into the shared library instead (no author).
      const r = await env.DB.prepare(
        `INSERT INTO products (name, brand, barcode, protein, fat, carbs, kcal, portion_name, portion_g, icon, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      ).bind(name, brandIn(body.brand), barcode, p, f, c, k, portionName, portionG, iconFor(name, body.icon), barcode || !admin ? uid : null, now).first();
      if (mealMask !== 15) await env.DB.prepare('INSERT INTO product_meals (user_id, product_id, meals) VALUES (?, ?, ?)').bind(uid, r.id, mealMask).run();
      return ok({ product: productOut({ ...r, my_meals: mealMask }) }, 201);
    }
    // Delete one's own product (an admin: any product). Diary entries keep their copy (product link cleared); a product used in a dish stays.
    if (seg.length === 2 && method === 'DELETE') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      const cur = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
      if (!cur) fail(404, 'not_found');
      if (cur.created_by !== uid && !admin) fail(403, 'forbidden');
      const used = await env.DB.prepare('SELECT d.name FROM dish_ingredients di JOIN dishes d ON d.id = di.dish_id WHERE di.product_id = ? LIMIT 1').bind(id).first();
      if (used) return json(request, { error: 'product_in_dish', dish: used.name }, 409);
      await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id).run();
      return ok({ ok: true });
    }
    // Edit a product: only its author (or an admin). A shared product is fixed for everyone else (own kcal/macros go into a diary entry instead).
    if (seg.length === 2 && method === 'PUT') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      const cur = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
      if (!cur) fail(404, 'not_found');
      if (cur.created_by !== uid && !admin) fail(403, 'forbidden');
      const body = await readJson(request);
      const icon = body.icon === undefined ? cur.icon : oneOf(body.icon, 'icon', SUB_IDS);
      {
        const name = str(body.name ?? cur.name, 'name', { min: 2, max: 80 });
        const brand = body.brand === undefined ? cur.brand : brandIn(body.brand);
        const p = num(body.protein ?? cur.protein, 'protein', { min: 0, max: 100 });
        const f = num(body.fat ?? cur.fat, 'fat', { min: 0, max: 100 });
        const c = num(body.carbs ?? cur.carbs, 'carbs', { min: 0, max: 100 });
        if (p + f + c > 100.0001) fail(400, 'invalid_macros', 'carbs');
        const k = body.kcal === undefined ? cur.kcal : kcalIn(body.kcal);
        const barcode = body.barcode === undefined ? cur.barcode : str(body.barcode ?? '', 'barcode', { max: 14, optional: true }) || null;
        if (barcode && !/^(\d{8}|\d{12,14})$/.test(barcode)) fail(400, 'invalid_barcode', 'barcode');
        if (barcode && barcode !== cur.barcode) {
          const dup = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.barcode IN (?, ?) AND p.id != ?`).bind(uid, ...sameCodes(barcode), id).first();
          if (dup) return json(request, { error: 'barcode_taken', field: 'barcode', product: productOut(dup) }, 409);
        }
        await env.DB.prepare('UPDATE products SET name = ?, brand = ?, barcode = ?, protein = ?, fat = ?, carbs = ?, kcal = ?, icon = ? WHERE id = ?')
          .bind(name, brand, barcode, p, f, c, k, icon, id).run();
      }
      // Diary entries keep their own name and numbers (history); only the picture follows the product.
      await env.DB.prepare('UPDATE diary_entries SET icon = ? WHERE product_id = ?').bind(icon, id).run();
      // Read back without the visibility rule: an admin may have just changed someone's product without a barcode.
      return ok({ product: productOut(await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(uid, id).first()) });
    }
    if (seg.length === 3 && seg[2] === 'meals' && method === 'PUT') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      await itemFor(env, uid, 'product', id);
      const mask = maskOf((await readJson(request)).meals, 'meals');
      await env.DB.prepare(`INSERT INTO product_meals (user_id, product_id, meals) VALUES (?, ?, ?)
        ON CONFLICT (user_id, product_id) DO UPDATE SET meals = excluded.meals`).bind(uid, id, mask).run();
      return ok({ product: await itemFor(env, uid, 'product', id) });
    }
    if (seg.length === 2 && method === 'GET') {
      return ok({ product: await itemFor(env, uid, 'product', num(seg[1], 'id', { min: 1, int: true })) });
    }
    fail(404, 'not_found');
  }

  if (seg[0] === 'dishes') {
    if (seg.length === 1 && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM dishes WHERE user_id = ? ORDER BY created_at DESC').bind(uid).all();
      return ok({ dishes: results.map(dishOut) });
    }
    if (seg.length === 1 && method === 'POST') {
      const D = await dishFrom(env, uid, await readJson(request));
      const r = await env.DB.prepare(
        'INSERT INTO dishes (user_id, name, cooked_weight_g, protein, fat, carbs, kcal, meals, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *',
      ).bind(uid, D.name, D.cooked, ...D.per100, D.mealMask, now).first();
      await env.DB.batch(dishIngredientRows(env, r.id, D.ings));
      return ok({ dish: dishOut(r) }, 201);
    }
    // Change a dish: everything at once, the same body as when made. Diary entries keep their own numbers (history).
    if (seg.length === 2 && method === 'PUT') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      await itemFor(env, uid, 'dish', id);
      const D = await dishFrom(env, uid, await readJson(request), id);
      await env.DB.batch([
        env.DB.prepare('UPDATE dishes SET name = ?, cooked_weight_g = ?, protein = ?, fat = ?, carbs = ?, kcal = ?, meals = ? WHERE id = ? AND user_id = ?')
          .bind(D.name, D.cooked, ...D.per100, D.mealMask, id, uid),
        env.DB.prepare('DELETE FROM dish_ingredients WHERE dish_id = ?').bind(id),
        ...dishIngredientRows(env, id, D.ings),
      ]);
      return ok({ dish: await itemFor(env, uid, 'dish', id) });
    }
    // A new batch: the same totals over its cooked weight. Logged entries keep their numbers.
    if (seg.length === 3 && seg[2] === 'cooked' && method === 'PUT') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      await itemFor(env, uid, 'dish', id);
      const w = num((await readJson(request)).cookedWeight, 'cookedWeight', { min: 1, max: 20000 });
      await env.DB.prepare(`UPDATE dishes SET protein = protein * cooked_weight_g / ?1, fat = fat * cooked_weight_g / ?1, carbs = carbs * cooked_weight_g / ?1,
        kcal = CASE WHEN kcal IS NULL THEN NULL ELSE kcal * cooked_weight_g / ?1 END, cooked_weight_g = ?1 WHERE id = ?2 AND user_id = ?3`).bind(w, id, uid).run();
      return ok({ dish: await itemFor(env, uid, 'dish', id) });
    }
    // Delete a dish: its ingredients go with it, diary entries keep their copy (the dish link is cleared).
    if (seg.length === 2 && method === 'DELETE') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      await itemFor(env, uid, 'dish', id);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM dish_ingredients WHERE dish_id = ?').bind(id),
        env.DB.prepare('UPDATE diary_entries SET dish_id = NULL WHERE dish_id = ? AND user_id = ?').bind(id, uid),
        env.DB.prepare('DELETE FROM dishes WHERE id = ? AND user_id = ?').bind(id, uid),
      ]);
      return ok({ ok: true });
    }
    // The ingredients of a dish for its edit form: the product, raw grams and own values for this dish if any.
    if (seg.length === 3 && seg[2] === 'ingredients' && method === 'GET') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      const dish = await itemFor(env, uid, 'dish', id);
      const { results } = await env.DB.prepare(`SELECT di.grams AS ing_grams, di.protein AS ing_p, di.fat AS ing_f, di.carbs AS ing_c, di.kcal AS ing_k, p.*, pm.meals AS my_meals
        FROM dish_ingredients di JOIN products p ON p.id = di.product_id LEFT JOIN product_meals pm ON pm.product_id = p.id AND pm.user_id = ?
        WHERE di.dish_id = ? ORDER BY di.position`).bind(uid, id).all();
      return ok({ dish, ingredients: results.map((r) => ({
        product: productOut(r), grams: r.ing_grams,
        custom: r.ing_p === null ? null : { protein: r.ing_p, fat: r.ing_f, carbs: r.ing_c, kcal: r.ing_k },
      })) });
    }
    if (seg.length === 2 && method === 'GET') {
      return ok({ dish: await itemFor(env, uid, 'dish', num(seg[1], 'id', { min: 1, int: true })) });
    }
    if (seg.length === 3 && seg[2] === 'meals' && method === 'PUT') {
      const id = num(seg[1], 'id', { min: 1, int: true });
      await itemFor(env, uid, 'dish', id);
      const mask = maskOf((await readJson(request)).meals, 'meals');
      await env.DB.prepare('UPDATE dishes SET meals = ? WHERE id = ? AND user_id = ?').bind(mask, id, uid).run();
      return ok({ dish: await itemFor(env, uid, 'dish', id) });
    }
    fail(404, 'not_found');
  }

  if (seg[0] === 'food') {
    if (seg[1] === 'recent' && method === 'GET') {
      const url = new URL(request.url);
      const meal = url.searchParams.get('meal');
      if (meal) {
        // What this user ate at the same meal over the last few days, newest first, one row per food.
        oneOf(meal, 'meal', MEALS);
        const to = day(url.searchParams.get('date') ?? today, 'date');
        const from = new Date(Date.parse(`${to}T00:00:00Z`) - 3 * 86400000).toISOString().slice(0, 10);
        const { results } = await env.DB.prepare(
          `SELECT * FROM diary_entries WHERE user_id = ? AND meal = ? AND date >= ? AND date <= ? AND (product_id IS NOT NULL OR dish_id IS NOT NULL)
           ORDER BY date DESC, created_at DESC`,
        ).bind(uid, meal, from, to).all();
        const seen = new Set();
        const items = [];
        for (const e of results) {
          const key = e.product_id ? `p${e.product_id}` : `d${e.dish_id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const row = e.product_id
            ? await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND ${VISIBLE}`).bind(uid, e.product_id, uid).first()
            : await env.DB.prepare('SELECT * FROM dishes WHERE id = ? AND user_id = ?').bind(e.dish_id, uid).first();
          if (row) items.push({ ...(e.product_id ? productOut(row) : dishOut(row)), lastGrams: e.grams, lastDate: e.date });
        }
        return ok({ items });
      }
      const { results } = await env.DB.prepare(
        `SELECT product_id, dish_id, MAX(created_at) AS last, grams FROM diary_entries
         WHERE user_id = ? AND (product_id IS NOT NULL OR dish_id IS NOT NULL)
         GROUP BY product_id, dish_id ORDER BY last DESC LIMIT 30`,
      ).bind(uid).all();
      const items = [];
      for (const r of results) {
        const row = r.product_id
          ? await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND ${VISIBLE}`).bind(uid, r.product_id, uid).first()
          : await env.DB.prepare('SELECT * FROM dishes WHERE id = ? AND user_id = ?').bind(r.dish_id, uid).first();
        if (row) items.push(r.product_id ? productOut(row) : dishOut(row));
      }
      return ok({ items });
    }
    if (seg[1] === 'searches') {
      // Search history: GET the last 10, POST {q} to remember one, DELETE ?q= to drop one, DELETE alone to clear.
      if (method === 'GET') {
        const { results } = await env.DB.prepare('SELECT query FROM search_history WHERE user_id = ? ORDER BY used_at DESC LIMIT 10').bind(uid).all();
        return ok({ searches: results.map((r) => r.query) });
      }
      if (method === 'POST') {
        const q = str((await readJson(request)).q, 'q', { min: 1, max: 100 }).trim().replace(/\s+/g, ' ');
        await env.DB.batch([
          env.DB.prepare(`INSERT INTO search_history (user_id, qkey, query, used_at) VALUES (?, ?, ?, ?)
            ON CONFLICT (user_id, qkey) DO UPDATE SET query = excluded.query, used_at = excluded.used_at`).bind(uid, q.toLowerCase(), q, now),
          env.DB.prepare(`DELETE FROM search_history WHERE user_id = ? AND qkey NOT IN
            (SELECT qkey FROM search_history WHERE user_id = ? ORDER BY used_at DESC LIMIT 10)`).bind(uid, uid),
        ]);
        return ok();
      }
      if (method === 'DELETE') {
        const q = new URL(request.url).searchParams.get('q');
        if (q) await env.DB.prepare('DELETE FROM search_history WHERE user_id = ? AND qkey = ?').bind(uid, q.trim().replace(/\s+/g, ' ').toLowerCase()).run();
        else await env.DB.prepare('DELETE FROM search_history WHERE user_id = ?').bind(uid).run();
        return ok();
      }
    }
    if (seg[1] === 'last-grams' && method === 'GET') {
      const url = new URL(request.url);
      const type = oneOf(url.searchParams.get('type'), 'type', ['product', 'dish']);
      const id = num(url.searchParams.get('id'), 'id', { min: 1, int: true });
      const r = await env.DB.prepare(
        `SELECT grams FROM diary_entries WHERE user_id = ? AND ${type === 'product' ? 'product_id' : 'dish_id'} = ? ORDER BY created_at DESC LIMIT 1`,
      ).bind(uid, id).first();
      return ok({ grams: r?.grams ?? null });
    }
    fail(404, 'not_found');
  }

  if (seg[0] === 'diary') {
    if (seg.length === 1 && method === 'GET') {
      const url = new URL(request.url);
      const from = day(url.searchParams.get('from'), 'from');
      const to = day(url.searchParams.get('to'), 'to');
      const { results } = await env.DB.prepare(
        'SELECT * FROM diary_entries WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date, meal, position, id',
      ).bind(uid, from, to).all();
      return ok({ entries: results.map(entryOut) });
    }
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(request);
      const date = day(body.date, 'date');
      const meal = oneOf(body.meal, 'meal', MEALS);
      const type = oneOf(body.itemType, 'itemType', ['product', 'dish']);
      const item = await itemFor(env, uid, type, num(body.itemId, 'itemId', { min: 1, int: true }));
      const grams = num(body.grams, 'grams', { min: 0.01, max: 5000 });
      const portions = num(body.portions, 'portions', { min: 0, max: 100, optional: true });
      // Own kcal / macros per 100 g for this entry only (a product's label can be wrong); the product itself stays as it is.
      let m = { protein: item.protein, fat: item.fat, carbs: item.carbs, kcal: item.kcal };
      const custom = body.custom != null;
      if (custom) {
        if (type !== 'product') fail(400, 'invalid_custom', 'custom');
        m = customIn(body.custom);
      }
      const pos = await env.DB.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ?')
        .bind(uid, date, meal).first();
      const r = await env.DB.prepare(
        `INSERT INTO diary_entries (user_id, date, meal, position, product_id, dish_id, grams, portions, name, icon, protein, fat, carbs, kcal, portion_name, portion_g, created_at, custom)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      ).bind(
        uid, date, meal, pos.p, type === 'product' ? item.id : null, type === 'dish' ? item.id : null, grams, portions,
        item.name, FOOD_ICONS.includes(item.icon) ? item.icon : 'dish', m.protein, m.fat, m.carbs, m.kcal,
        item.portionName, item.portionG, now, custom ? 1 : 0,
      ).first();
      return ok({ entry: entryOut(r) }, 201);
    }
    if (seg[1] === 'dish' && method === 'POST') {
      const body = await readJson(request);
      return ok({ entries: await runEntries(env, await dishStatements(env, uid, day(body.date, 'date'), oneOf(body.meal, 'meal', MEALS), body, now)) }, 201);
    }
    // Everything picked for a meal at once: products and dishes (as their products), all or nothing.
    if (seg[1] === 'batch' && method === 'POST') {
      const body = await readJson(request);
      const date = day(body.date, 'date');
      const meal = oneOf(body.meal, 'meal', MEALS);
      const items = arr(body.items, 'items', { max: 100 });
      if (!items.length) fail(400, 'invalid_array', 'items');
      const stmts = [];
      for (const [k, x] of items.entries()) {
        const at = now + k * 200; // later picks are newer, also after a dish of many products
        if (oneOf(x?.type, 'items', ['product', 'dish']) === 'dish') stmts.push(...await dishStatements(env, uid, date, meal, x, at));
        else stmts.push(await productStatement(env, uid, date, meal, x, at));
      }
      return ok({ entries: await runEntries(env, stmts) }, 201);
    }
    // Several entries at once (a dish added by mistake): DELETE /diary?ids=1,2,3
    if (seg.length === 1 && method === 'DELETE') {
      const ids = arr((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean), 'ids', { max: 200 }).map((x) => num(x, 'ids', { min: 1, int: true }));
      if (!ids.length) fail(400, 'invalid_array', 'ids');
      await removeEntries(env, uid, ids).run();
      return ok();
    }
    if (seg[1] === 'copy' && method === 'POST') {
      const body = await readJson(request);
      const from = day(body.fromDate, 'fromDate');
      const meal = oneOf(body.meal, 'meal', MEALS);
      const mode = oneOf(body.mode ?? 'append', 'mode', ['append', 'replace']);
      // targets: [{ date, meal }], any meal of any day from today on; the older toDates form copies into the same meal.
      const pairs = body.targets !== undefined
        ? arr(body.targets, 'targets', { max: 28 }).map((x) => ({ date: day(x?.date, 'targets'), meal: oneOf(x?.meal, 'targets', MEALS) }))
        : arr(body.toDates, 'toDates', { max: 14 }).map((d) => ({ date: day(d, 'toDates'), meal }));
      const field = body.targets !== undefined ? 'targets' : 'toDates';
      const targets = [...new Map(pairs.map((x) => [`${x.date}|${x.meal}`, x])).values()];
      if (!targets.length) fail(400, 'invalid_array', field);
      for (const t of targets) if ((t.date === from && t.meal === meal) || t.date < today) fail(422, 'invalid_target', field);
      const { results: all } = await env.DB.prepare(
        'SELECT * FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ? ORDER BY position, id',
      ).bind(uid, from, meal).all();
      if (!all.length) fail(400, 'empty_meal', 'meal');
      // entryIds: only these entries of the meal (all of them when left out).
      let src = all;
      if (body.entryIds !== undefined) {
        const ids = new Set(arr(body.entryIds, 'entryIds', { max: 200 }).map((x) => num(x, 'entryIds', { min: 1, int: true })));
        if (!ids.size) fail(400, 'invalid_array', 'entryIds');
        src = all.filter((e) => ids.has(e.id));
        if (src.length !== ids.size) fail(422, 'invalid_entry', 'entryIds');
      }
      const stmts = [];
      for (const { date: t, meal: tm } of targets) {
        if (mode === 'replace') stmts.push(env.DB.prepare('DELETE FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ?').bind(uid, t, tm));
        src.forEach((e, k) => stmts.push(env.DB.prepare(
          `INSERT INTO diary_entries (user_id, date, meal, position, product_id, dish_id, grams, portions, name, icon, protein, fat, carbs, kcal, portion_name, portion_g, created_at, custom)
           VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(uid, t, tm, uid, t, tm, e.product_id, e.dish_id, e.grams, e.portions, e.name, e.icon, e.protein, e.fat, e.carbs, e.kcal, e.portion_name, e.portion_g, now + k, e.custom ?? 0)));
      }
      await env.DB.batch(stmts);
      return ok();
    }
    const id = num(seg[1], 'id', { min: 1, int: true });
    const entry = await env.DB.prepare('SELECT * FROM diary_entries WHERE id = ? AND user_id = ?').bind(id, uid).first();
    if (!entry) fail(404, 'not_found');
    if (method === 'PATCH') {
      const body = await readJson(request);
      const grams = num(body.grams ?? entry.grams, 'grams', { min: 0.01, max: 5000 });
      const meal = oneOf(body.meal ?? entry.meal, 'meal', MEALS);
      let portions = body.portions === undefined ? entry.portions : num(body.portions, 'portions', { min: 0, max: 100, optional: true });
      if (portions && entry.portion_g && Math.abs(portions * entry.portion_g - grams) > 0.01) portions = null;
      // custom: own kcal / macros per 100 g for this entry only (products, not dishes); null = back to the product's values.
      // Left out = the entry keeps its numbers. The product itself never changes.
      let m = { protein: entry.protein, fat: entry.fat, carbs: entry.carbs, kcal: entry.kcal, custom: entry.custom };
      if (body.custom !== undefined) {
        if (entry.dish_id !== null) fail(400, 'invalid_custom', 'custom');
        if (body.custom === null) {
          if (entry.product_id === null) fail(400, 'invalid_custom', 'custom'); // the product was deleted: nothing to go back to
          const p = await itemFor(env, uid, 'product', entry.product_id);
          m = { protein: p.protein, fat: p.fat, carbs: p.carbs, kcal: p.kcal, custom: 0 };
        } else m = { ...customIn(body.custom), custom: 1 };
      }
      const r = await env.DB.prepare('UPDATE diary_entries SET grams = ?, meal = ?, portions = ?, protein = ?, fat = ?, carbs = ?, kcal = ?, custom = ? WHERE id = ? RETURNING *')
        .bind(grams, meal, portions, m.protein, m.fat, m.carbs, m.kcal, m.custom, id).first();
      return ok({ entry: entryOut(r) });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM diary_entries WHERE id = ?').bind(id).run();
      return ok();
    }
    fail(405, 'method_not_allowed');
  }

  fail(404, 'not_found');
}

