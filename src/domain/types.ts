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

export interface DiaryEntry {
  id: string;
  /** ISO date yyyy-mm-dd */
  date: string;
  meal: Meal;
  grams: number;
  food: Food;
}

export interface RecipeIngredient {
  food: Food;
  grams: number;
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
}
export interface SavedRecipeRecord extends RecipeContent {
  id: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
}
