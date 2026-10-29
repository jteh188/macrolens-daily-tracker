import type { Food, Nutrients, Recipe, RecipeDiaryEntry, RecipeIngredient } from "./types";

export const ZERO: Nutrients = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

const isValidAmount = (n: number) => Number.isFinite(n) && n >= 0;

/** Scale per-100g nutrients to a gram amount. Invalid grams (negative/non-finite) yield zero. */
export function scaleNutrients(per100g: Nutrients, grams: number): Nutrients {
  if (!isValidAmount(grams)) return { ...ZERO };
  const f = grams / 100;
  return {
    kcal: per100g.kcal * f,
    protein: per100g.protein * f,
    carbs: per100g.carbs * f,
    fat: per100g.fat * f,
  };
}

export function sumNutrients(list: Nutrients[]): Nutrients {
  return list.reduce(
    (a, n) => ({
      kcal: a.kcal + n.kcal,
      protein: a.protein + n.protein,
      carbs: a.carbs + n.carbs,
      fat: a.fat + n.fat,
    }),
    { ...ZERO },
  );
}

export type NutrientEntry =
  | { kind?: "food"; food: Food; grams: number }
  | Pick<RecipeDiaryEntry, "kind" | "recipe" | "servings">;

/** Multiply every nutrient by a factor. Invalid factors (negative/non-finite) yield zero. */
export function multiplyNutrients(n: Nutrients, factor: number): Nutrients {
  if (!isValidAmount(factor)) return { ...ZERO };
  return {
    kcal: n.kcal * factor,
    protein: n.protein * factor,
    carbs: n.carbs * factor,
    fat: n.fat * factor,
  };
}

/** Recipe entry: per-serving of the frozen snapshot × servings eaten. Invalid yield → zero. */
export const recipeEntryNutrients = (e: Pick<RecipeDiaryEntry, "recipe" | "servings">) => {
  const per = perServing(recipeTotal(e.recipe.ingredients), e.recipe.servings);
  return per ? multiplyNutrients(per, e.servings) : { ...ZERO };
};

export const entryNutrients = (e: NutrientEntry): Nutrients =>
  e.kind === "recipe" ? recipeEntryNutrients(e) : scaleNutrients(e.food.per100g, e.grams);

export const totalForEntries = (entries: NutrientEntry[]) =>
  sumNutrients(entries.map(entryNutrients));

export const recipeTotal = (ingredients: RecipeIngredient[]) =>
  sumNutrients(ingredients.map((i) => scaleNutrients(i.food.per100g, i.grams)));

/** Per-serving nutrients. Returns null for invalid servings (zero, negative, non-finite). */
export function perServing(total: Nutrients, servings: number): Nutrients | null {
  if (!Number.isFinite(servings) || servings <= 0) return null;
  return {
    kcal: total.kcal / servings,
    protein: total.protein / servings,
    carbs: total.carbs / servings,
    fat: total.fat / servings,
  };
}

export const recipePerServing = (r: Pick<Recipe, "ingredients" | "servings">) =>
  perServing(recipeTotal(r.ingredients), r.servings);

export const roundNutrients = (n: Nutrients): Nutrients => ({
  kcal: Math.round(n.kcal),
  protein: Math.round(n.protein * 10) / 10,
  carbs: Math.round(n.carbs * 10) / 10,
  fat: Math.round(n.fat * 10) / 10,
});

export const fmtG = (g: number) => `${Math.round(g * 10) / 10}g`;
export const fmtKcal = (k: number) => `${Math.round(k)}`;
