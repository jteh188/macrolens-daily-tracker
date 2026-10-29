import type { FoodMeasure, RecipeMeasure } from "./units";

export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** USDA FoodData Central data types MacroLens accepts (Experimental is excluded). */
export const USDA_DATA_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"] as const;
export type UsdaDataType = (typeof USDA_DATA_TYPES)[number];

/** Where a food snapshot came from. Optional: foods without it are local/manual. */
export interface FoodSource {
  provider: "usda";
  fdcId: number;
  dataType: UsdaDataType;
  /** Epoch ms when the USDA record was fetched. History is never refreshed. */
  retrievedAt: number;
}

export interface Food {
  id: string;
  name: string;
  brand?: string;
  /** Nutrients per 100 g */
  per100g: Nutrients;
  defaultServingGrams: number;
  isCustom?: boolean;
  source?: FoodSource;
}

export const MEALS = ["breakfast", "lunch", "dinner", "snacks"] as const;
export type Meal = (typeof MEALS)[number];
export const MEAL_LABELS: Record<Meal, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snacks: "Snacks",
};

/** Gram-based food entry. Legacy records have no `kind`; new ones are also written without it. */
export interface FoodDiaryEntry {
  kind?: "food";
  id: string;
  /** ISO date yyyy-mm-dd */
  date: string;
  meal: Meal;
  grams: number;
  food: Food;
  /** M2.8: what the user entered (e.g. 2 oz). Optional; `grams` stays canonical. */
  measure?: FoodMeasure;
}

/**
 * Frozen recipe inputs captured when a recipe was logged. Nutrition is always recomputed from
 * these ingredients and `servings` (the yield) with the shared pure math; no totals are stored.
 */
export interface RecipeSnapshot {
  source: "personal" | "example";
  recipeId: string;
  /** Personal recipe revision that was logged; null for bundled examples. */
  revision: number | null;
  name: string;
  /** Recipe yield: how many servings the ingredients make. */
  servings: number;
  ingredients: RecipeIngredient[];
  /** M2.8: explicit final cooked weight (g) copied from the source; enables mass logging. */
  cookedWeightGrams?: number;
}

/** Servings-based recipe entry. Never expressed in grams. */
export interface RecipeDiaryEntry {
  kind: "recipe";
  id: string;
  date: string;
  meal: Meal;
  /** Servings eaten (canonical). */
  servings: number;
  recipe: RecipeSnapshot;
  /** M2.8: entered quantity/unit (servings or mass via the snapshot's cooked weight). */
  measure?: RecipeMeasure;
}

export type DiaryEntry = FoodDiaryEntry | RecipeDiaryEntry;

export interface RecipeIngredient {
  food: Food;
  grams: number;
  /** M2.8: entered quantity/unit; `grams` stays canonical. */
  measure?: FoodMeasure;
}

export interface Recipe {
  id: string;
  name: string;
  description: string;
  servings: number;
  minutes: number;
  ingredients: RecipeIngredient[];
  steps: string[];
}

export type Goals = Nutrients;

export interface SavedRecipeIngredient extends RecipeIngredient {
  id: string;
}
export interface RecipeContent {
  name: string;
  description: string;
  servings: number;
  minutes: number;
  ingredients: SavedRecipeIngredient[];
  steps: string[];
  /** M2.8: optional explicit final cooked weight in grams. Never inferred. */
  cookedWeightGrams?: number;
}
export interface SavedRecipeRecord extends RecipeContent {
  id: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
}
