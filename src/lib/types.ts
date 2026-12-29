export type Macros = [number, number, number]; // P, F, C grams

export type Sex = 'm' | 'f';
export type TrainingMode = 'none' | 'time' | 'kcal';
export type Goal = 'lose' | 'keep' | 'gain';

export interface Me {
  user: { id: number; email: string; theme: 'system' | 'light' | 'dark'; goal: 'lose' | 'keep' | 'gain'; createdAt: number; role?: 'user' | 'admin'; /** false: made through Google, no password set */ hasPassword?: boolean; /** the shared demo account: no password change, no deleting */ demo?: boolean };
  profile: {
    name: string | null; weight: number | null; height: number | null; birthDate: string | null; steps: number | null;
    sex: Sex | null; bodyFat: number | null; trainingMode: TrainingMode | null; trainingMin: number | null; trainingKcal: number | null;
  };
  /** macros null = training-day norm "not set": such days use the rest-day norm. */
  norms: { from: string; type: 'training' | 'rest'; macros: Macros | null }[];
}

export interface Exercise {
  id: number; own: boolean; name: string; type: 'weight_reps' | 'time'; kind: string | null; group: string | null;
  subtitle: string | null; primary: string[]; secondary: string[]; description: string | null; steps: string[]; rest: number;
}

/** pct: share of the working weight for this slot (70 in a deload week) — calibration applies it. */
export interface PlanRow { exerciseId: number; sets: number; reps: string; kg: string; rest?: number | null; note?: string | null; pct?: number | null }
export type Plan = Record<string, Record<string, PlanRow[]>>;

export interface Program {
  id: number; name: string; weekdays: number[]; weeks: number; startDate: string; active: boolean; plan: Plan;
  /** Level of the ready-made program it was started from (0–2); null = own program. */
  level?: number | null;
  /** «Перенести»: per program week, the program day each day Mon..Sun hosts (null = rest); absent = as planned. */
  moves?: Record<string, (number | null)[]>;
  createdAt: number; updatedAt: number;
}

export interface WSet { index: number; plannedWeight: number | null; plannedReps: number; weight: number | null; reps: number | null; completedAt: number | null }
export interface WExercise { position: number; exerciseId: number | null; name: string; kind: string | null; muscles: string | null; type: string; rest: number; skippedAt: number | null; sets: WSet[] }
export interface Workout {
  id: number; programId: number | null; week: number | null; weekday: number | null; title: string; date: string;
  status: 'in_progress' | 'finished'; startedAt: number; finishedAt: number | null; exercises: WExercise[];
  /** «Записать тренировку»: outside the program (never takes a program day), exercises optional, its own length and note. */
  free?: boolean; durationMin?: number | null; note?: string | null;
}

export type Meal = 'breakfast' | 'lunch' | 'snack' | 'dinner';
export interface FoodItem {
  type: 'product' | 'dish'; id: number; name: string; protein: number; fat: number; carbs: number;
  /** Label kcal per 100 g; null = computed from macros. */
  kcal?: number | null;
  portionName: string | null; portionG: number | null; icon: string; barcode?: string | null; cookedWeight?: number;
  /** A dish: added in parts last time (true), all at once (false), not added yet (null). */
  part?: boolean | null;
  /** Meals this food is offered for (the current user's tags for shared products). */
  meals?: Meal[];
  /** Shared base library product (not added by a user). */
  base?: boolean;
  /** Products: name without brand, and the brand (`name` is «brand · title»). */
  title?: string; brand?: string | null;
  /** Author of a product (null = shared base library). */
  createdBy?: number | null;
  /** From the search: the user has logged this product before. */
  used?: boolean;
  /** From /food/recent?meal=: amount and date of the latest such entry. */
  lastGrams?: number; lastDate?: string;
}
export interface Entry {
  id: number; date: string; meal: Meal; position: number; productId: number | null; dishId: number | null; grams: number;
  portions: number | null; name: string; icon: string; protein: number; fat: number; carbs: number; kcal?: number | null; portionName: string | null; portionG: number | null;
  /** The entry carries the user's own kcal/macros per 100 g instead of the product's. */
  custom?: boolean;
}
