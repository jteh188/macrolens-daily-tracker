import { foodProblem, pickFood } from "./food";
import { recipePerServing, recipeTotal } from "./nutrition";
import { cookedWeightProblem, foodConverter, measureProblem, pickMeasure } from "./units";
import type { RecipeContent, SavedRecipeRecord } from "./types";

export const isUuid = (n: unknown): n is string =>
  typeof n === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(n);
const finiteRange = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0 && n <= max;

export function normalizeRecipe(input: unknown): {
  value: RecipeContent | null;
  error: string | null;
} {
  const fail = (error: string) => ({ value: null, error });
  if (!input || typeof input !== "object") return fail("Recipe values are missing.");
  const r = input as RecipeContent;
  if (typeof r.name !== "string" || !r.name.trim() || r.name.trim().length > 120)
    return fail("Name must contain 1–120 characters.");
  if (typeof r.description !== "string" || r.description.length > 1000)
    return fail("Description must be at most 1000 characters.");
  if (!finiteRange(r.servings, 100)) return fail("Servings must be above 0 and at most 100.");
  if (!Number.isInteger(r.minutes) || r.minutes < 0 || r.minutes > 1440)
    return fail("Preparation minutes must be a whole number from 0 to 1440.");
  if (!Array.isArray(r.ingredients) || r.ingredients.length < 1 || r.ingredients.length > 100)
    return fail("Choose 1–100 ingredients.");
  const ids = new Set<string>();
  for (const row of r.ingredients) {
    if (!row || !isUuid(row.id) || ids.has(row.id))
      return fail("Ingredient rows need independent IDs.");
    ids.add(row.id);
    if (!finiteRange(row.grams, 100000))
      return fail("Each ingredient must be above 0 and at most 100000 grams.");
    if (foodProblem(row.food)) return fail("An ingredient has invalid food values.");
    if (
      row.measure !== undefined &&
      measureProblem(row.measure, row.grams, foodConverter(row.food.defaultServingGrams))
    )
      return fail("An ingredient quantity doesn't match its amount.");
  }
  if (cookedWeightProblem(r.cookedWeightGrams))
    return fail("Final cooked weight must be blank, or above 0 and at most 100000 grams.");
  if (!Array.isArray(r.steps) || r.steps.some((s) => typeof s !== "string"))
    return fail("Instructions must be text.");
  const steps = r.steps.map((s) => s.trim()).filter(Boolean);
  if (steps.length > 50 || steps.some((s) => s.length > 1000))
    return fail("Use at most 50 steps, each at most 1000 characters.");
  const value: RecipeContent = {
    name: r.name.trim(),
    description: r.description.trim(),
    servings: r.servings,
    minutes: r.minutes,
    ingredients: r.ingredients.map((i) => ({
      id: i.id,
      food: pickFood(i.food),
      grams: i.grams,
      ...pickMeasure(i.measure),
    })),
    steps,
    ...(r.cookedWeightGrams !== undefined ? { cookedWeightGrams: r.cookedWeightGrams } : {}),
  };
  const total = recipeTotal(value.ingredients);
  const per = recipePerServing(value);
  if (!per || [...Object.values(total), ...Object.values(per)].some((n) => !Number.isFinite(n)))
    return fail("Calculated nutrients are too large. Check ingredient amounts and servings.");
  return { value, error: null };
}

export function savedRecipeProblem(input: unknown): string | null {
  if (!input || typeof input !== "object") return "recipe missing";
  const r = input as SavedRecipeRecord;
  const normalized = normalizeRecipe(r);
  if (normalized.error || !normalized.value) return normalized.error;
  if (
    !isUuid(r.id) ||
    !Number.isSafeInteger(r.revision) ||
    r.revision < 1 ||
    !Number.isSafeInteger(r.createdAt) ||
    r.createdAt < 0 ||
    !Number.isSafeInteger(r.updatedAt) ||
    r.updatedAt < r.createdAt
  )
    return "recipe metadata invalid";
  if (
    r.name !== normalized.value.name ||
    r.description !== normalized.value.description ||
    JSON.stringify(r.steps) !== JSON.stringify(normalized.value.steps)
  )
    return "recipe text is not normalized";
  return null;
}

export const compareRecipes = (
  a: Pick<SavedRecipeRecord, "name" | "id">,
  b: Pick<SavedRecipeRecord, "name" | "id">,
) => {
  const x = a.name.toLowerCase(),
    y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};
