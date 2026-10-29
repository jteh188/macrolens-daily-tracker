import type { Recipe, SavedRecipeRecord } from "@/domain/types";

export type LogRecipeTarget =
  | { source: "personal"; recipe: SavedRecipeRecord }
  | { source: "example"; recipe: Recipe };
