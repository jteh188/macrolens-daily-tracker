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

/** M3.1 ephemeral proposals only; never persisted as schema7 records. */
export interface ScanIngredientProposal {
  id: string;
  label: string;
  visibility: "visible" | "possible-hidden";
  /** Conditional on ingredient identity; null means the image cannot support a mass range. */
  gramsRange: { low: number; high: number } | null;
}
export interface ScanProposal {
  version: 1;
  /** Must identify a visible row, or be null when no main ingredient is identifiable. */
  mainIngredientId: string | null;
  ingredients: ScanIngredientProposal[];
}
export type VisionResult =
  | { ok: true; proposal: ScanProposal }
  | { ok: false; reason: "disabled" | "invalid-output" | "unavailable" | "cancelled" };
/** Server-side adapter contract. Only sanitized, bounded bytes; no URLs, diary or credentials. */
export interface VisionProvider {
  readonly id: string;
  analyze(
    input: { jpeg: Uint8Array; promptVersion: "m3-v1" },
    signal: AbortSignal,
  ): Promise<VisionResult>;
}

/** Component-local review state, excluded from persisted diary shapes. */
export interface IngredientReviewRow {
  id: string;
  label: string;
  visibility: ScanIngredientProposal["visibility"];
  food: Food | null;
  quantity: import("./units").QuantityDraft<import("./units").FoodUnit>;
  low: string;
  high: string;
  confirmed: boolean;
}

/** Frozen, synthetic-only evaluation labels. Ontology identities are adjudicated inputs. */
export interface SyntheticEvaluationMeal {
  id: string;
  evidence: "synthetic";
  truth: { ontologyId: string; grams: number }[];
  predictions: {
    id: string;
    ontologyId: string | null;
    visibility: "visible" | "possible-hidden";
    gramsRange: { low: number; high: number } | null;
  }[];
  /** Scenario inputs, never claimed as measured latency/cost or model output. */
  scenario: { latencyMs: number; costMicrodollars: number; successfulLog: boolean };
}

/** Ephemeral saved-library origins, keyed by submitted diary entry ID. */
export type IngredientEntrySources = Record<string, "manual" | "usda">;
