import type { RecipeContent, SavedRecipeRecord, Food } from "@/domain/types";
import { pickFood } from "@/domain/food";
import {
  foodConverter,
  foodDraftFor,
  resolveDraft,
  type FoodMeasure,
  type FoodUnit,
  type QuantityDraft,
} from "@/domain/units";

export interface RecipeDraftIngredient {
  id: string;
  food: Food;
  amount: QuantityDraft<FoodUnit>;
}
export interface RecipeDraft {
  name: string;
  description: string;
  servings: string;
  minutes: string;
  /** Optional final cooked weight in grams; blank = none. */
  cookedWeight: string;
  ingredients: RecipeDraftIngredient[];
  steps: string[];
}
export function recipeDraft(r?: SavedRecipeRecord): RecipeDraft {
  return r
    ? {
        name: r.name,
        description: r.description,
        servings: String(r.servings),
        minutes: String(r.minutes),
        cookedWeight: r.cookedWeightGrams !== undefined ? String(r.cookedWeightGrams) : "",
        ingredients: r.ingredients.map((i) => ({
          id: i.id,
          food: pickFood(i.food),
          amount: foodDraftFor(i.grams, i.food.defaultServingGrams, i.measure),
        })),
        steps: [...r.steps],
      }
    : {
        name: "",
        description: "",
        servings: "1",
        minutes: "0",
        cookedWeight: "",
        ingredients: [],
        steps: [],
      };
}

/** Canonical grams + entered measure. Plain grams store no measure (grams are canonical). */
export function ingredientAmount(i: RecipeDraftIngredient): {
  grams: number;
  measure?: FoodMeasure;
} {
  const r = resolveDraft(i.amount, foodConverter(i.food.defaultServingGrams));
  if (!r) return { grams: NaN };
  return r.measure.unit === "g" ? { grams: r.base } : { grams: r.base, measure: r.measure };
}

export const draftContent = (d: RecipeDraft): RecipeContent => ({
  name: d.name,
  description: d.description,
  servings: d.servings.trim() ? Number(d.servings) : NaN,
  minutes: d.minutes.trim() ? Number(d.minutes) : NaN,
  ingredients: d.ingredients.map((i) => ({ id: i.id, food: i.food, ...ingredientAmount(i) })),
  steps: d.steps,
  ...(d.cookedWeight.trim() ? { cookedWeightGrams: Number(d.cookedWeight) } : {}),
});
