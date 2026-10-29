import type { RecipeContent, SavedRecipeRecord, Food } from "@/domain/types";
import { pickFood } from "@/domain/food";

export interface RecipeDraft {
  name: string;
  description: string;
  servings: string;
  minutes: string;
  ingredients: { id: string; food: Food; grams: string }[];
  steps: string[];
}
export function recipeDraft(r?: SavedRecipeRecord): RecipeDraft {
  return r
    ? {
        name: r.name,
        description: r.description,
        servings: String(r.servings),
        minutes: String(r.minutes),
        ingredients: r.ingredients.map((i) => ({
          id: i.id,
          food: pickFood(i.food),
          grams: String(i.grams),
        })),
        steps: [...r.steps],
      }
    : { name: "", description: "", servings: "1", minutes: "0", ingredients: [], steps: [] };
}
export const draftContent = (d: RecipeDraft): RecipeContent => ({
  name: d.name,
  description: d.description,
  servings: d.servings.trim() ? Number(d.servings) : NaN,
  minutes: d.minutes.trim() ? Number(d.minutes) : NaN,
  ingredients: d.ingredients.map((i) => ({ ...i, grams: i.grams.trim() ? Number(i.grams) : NaN })),
  steps: d.steps,
});
