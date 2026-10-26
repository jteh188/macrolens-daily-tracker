export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface Food {
  id: string;
  name: string;
  brand?: string;
  /** Nutrients per 100 g */
  per100g: Nutrients;
  defaultServingGrams: number;
  isCustom?: boolean;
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
