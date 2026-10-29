import { USDA_DATA_TYPES, type Food, type FoodSource } from "./types";

export function foodProblem(f: unknown): string | null {
  if (!f || typeof f !== "object") return "food missing";
  const food = f as Partial<Food>;
  if (typeof food.id !== "string" || !food.id) return "food id missing";
  if (typeof food.name !== "string" || !food.name.trim() || food.name !== food.name.trim())
    return "food name must be trimmed and non-empty";
  if (food.brand !== undefined && typeof food.brand !== "string") return "brand must be text";
  if (food.isCustom !== undefined && typeof food.isCustom !== "boolean")
    return "isCustom must be boolean";
  if (
    typeof food.defaultServingGrams !== "number" ||
    !Number.isFinite(food.defaultServingGrams) ||
    food.defaultServingGrams <= 0
  )
    return "default serving must be > 0";
  if (food.source !== undefined) {
    const s: Partial<FoodSource> = food.source;
    if (
      !s ||
      typeof s !== "object" ||
      s.provider !== "usda" ||
      !Number.isSafeInteger(s.fdcId) ||
      Number(s.fdcId) <= 0 ||
      !(USDA_DATA_TYPES as readonly unknown[]).includes(s.dataType) ||
      !Number.isSafeInteger(s.retrievedAt) ||
      Number(s.retrievedAt) < 0
    )
      return "source invalid";
    if (food.id !== `usda:${s.fdcId}`) return "USDA food id must match its record";
  }
  if (!food.per100g || typeof food.per100g !== "object") return "nutrients missing";
  for (const k of ["kcal", "protein", "carbs", "fat"] as const) {
    const n = food.per100g[k];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0)
      return `${k} must be a finite number ≥ 0`;
  }
  return null;
}

/** Explicit full snapshot, excluding storage-only metadata. */
export const pickFood = (f: Food): Food => ({
  id: f.id,
  name: f.name,
  ...(f.brand !== undefined ? { brand: f.brand } : {}),
  per100g: {
    kcal: f.per100g.kcal,
    protein: f.per100g.protein,
    carbs: f.per100g.carbs,
    fat: f.per100g.fat,
  },
  defaultServingGrams: f.defaultServingGrams,
  ...(f.isCustom !== undefined ? { isCustom: f.isCustom } : {}),
  ...(f.source !== undefined
    ? {
        source: {
          provider: f.source.provider,
          fdcId: f.source.fdcId,
          dataType: f.source.dataType,
          retrievedAt: f.source.retrievedAt,
        },
      }
    : {}),
});
