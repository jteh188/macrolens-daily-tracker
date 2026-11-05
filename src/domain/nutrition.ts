import type { Food, Nutrients, Recipe, RecipeDiaryEntry, RecipeIngredient } from "./types";

export const ZERO: Nutrients = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

const isValidAmount = (n: number) => Number.isFinite(n) && n >= 0;

/** Scale per-100g nutrients to a gram amount. Invalid grams (negative/non-finite) yield zero. */
export function scaleNutrients(per100g: Nutrients, grams: number): Nutrients {
  if (!isValidAmount(grams)) return { ...ZERO };
  const f = grams / 100;
  // Dividing a subnormal gram amount first loses precision (or becomes zero).
  // Divide the nutrient instead only at this IEEE-754 boundary; ordinary math is unchanged.
  const scale = (n: number) => (grams > 0 && f < 2 ** -1022 ? (n / 100) * grams : n * f);
  return {
    kcal: scale(per100g.kcal),
    protein: scale(per100g.protein),
    carbs: scale(per100g.carbs),
    fat: scale(per100g.fat),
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
  const total = recipeTotal(e.recipe.ingredients);
  const per = perServing(total, e.recipe.servings);
  if (!per || !isValidAmount(e.servings)) return { ...ZERO };
  const result = multiplyNutrients(per, e.servings);
  // A per-serving intermediate can overflow even when the eaten portion is finite.
  // Keep the original order for normal values; never clamp a genuinely overflowing result.
  for (const k of ["kcal", "protein", "carbs", "fat"] as const) {
    if (
      Number.isFinite(total[k]) &&
      total[k] > 0 &&
      e.servings > 0 &&
      (!Number.isFinite(result[k]) || result[k] === 0)
    ) {
      const alternatives = [
        total[k] * (e.servings / e.recipe.servings),
        (total[k] * e.servings) / e.recipe.servings,
      ];
      result[k] = alternatives.find((n) => Number.isFinite(n) && n > 0) ?? result[k];
    }
  }
  return result;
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

// Above this range the number already has no tenths to round; multiplication must not overflow.
const roundTenths = (n: number) => (Number.isFinite(n * 10) ? Math.round(n * 10) / 10 : n);

export const roundNutrients = (n: Nutrients): Nutrients => ({
  kcal: Math.round(n.kcal),
  protein: roundTenths(n.protein),
  carbs: roundTenths(n.carbs),
  fat: roundTenths(n.fat),
});

export const fmtG = (g: number) => `${roundTenths(g)}g`;
export const fmtKcal = (k: number) => `${Math.round(k)}`;
