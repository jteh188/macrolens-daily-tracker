import type { Food, ScanIngredientProposal, ScanProposal } from "./types";
import { foodProblem } from "./food";
import { scaleNutrients } from "./nutrition";

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const keys = (v: Record<string, unknown>, expected: string[]) =>
  Object.keys(v).length === expected.length && expected.every((key) => Object.hasOwn(v, key));
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max && v === v.trim();
const mass = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100_000;

const unsupportedFields = new Set([
  "calories",
  "kcal",
  "energy",
  "protein",
  "proteingrams",
  "carbs",
  "carbohydrates",
  "fat",
  "sodium",
  "fiber",
  "sugar",
  "nutrition",
  "nutritionfacts",
  "nutrients",
  "macros",
  "per100g",
  "fdcid",
]);
const hasUnsupportedField = (value: Record<string, unknown>) =>
  Object.keys(value).some((key) => unsupportedFields.has(key.toLowerCase().replace(/[_-]/g, "")));

/** Same strict boundary for callers that need a fixed rejection category. */
export function inspectScanProposal(
  raw: unknown,
): ScanProposal | "ingredient-schema" | "ingredient-quantity" | "unsupported-nutrition" {
  if (record(raw) && hasUnsupportedField(raw)) return "unsupported-nutrition";
  if (!record(raw) || !keys(raw, ["version", "mainIngredientId", "ingredients"]))
    return "ingredient-schema";
  if (raw["version"] !== 1 || !Array.isArray(raw["ingredients"])) return "ingredient-schema";
  if (raw["ingredients"].length > 30) return "ingredient-schema";
  const ingredients: ScanIngredientProposal[] = [];
  const ids = new Set<string>();
  for (const row of raw["ingredients"]) {
    if (record(row) && hasUnsupportedField(row)) return "unsupported-nutrition";
    if (!record(row) || !keys(row, ["id", "label", "visibility", "gramsRange"]))
      return "ingredient-schema";
    const { id, label, visibility, gramsRange } = row;
    if (!text(id, 64) || !/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) || !text(label, 120))
      return "ingredient-schema";
    if (visibility !== "visible" && visibility !== "possible-hidden") return "ingredient-schema";
    let range: ScanIngredientProposal["gramsRange"] = null;
    if (gramsRange !== null) {
      if (!record(gramsRange) || !keys(gramsRange, ["low", "high"])) return "ingredient-quantity";
      const { low, high } = gramsRange;
      if (!mass(low) || !mass(high) || high <= 0 || low > high) return "ingredient-quantity";
      range = { low, high };
    }
    ids.add(id);
    ingredients.push({ id, label, visibility, gramsRange: range });
  }
  const main = raw["mainIngredientId"];
  if (
    main !== null &&
    (typeof main !== "string" ||
      !ingredients.some((row) => row.id === main && row.visibility === "visible"))
  )
    return "ingredient-schema";
  return { version: 1, mainIngredientId: main as string | null, ingredients };
}

/** Strict provider boundary. Unknown keys and invalid values are never accepted. */
export function parseScanProposal(raw: unknown): ScanProposal | null {
  const result = inspectScanProposal(raw);
  return typeof result === "string" ? null : result;
}

/** Conditional calorie span, not a calibrated calorie confidence interval.
 * Unmapped/unknown rows return null and must remain visibly unresolved, never zero. */
export function quantityCalorieSpan(
  range: ScanIngredientProposal["gramsRange"],
  food: Food | null,
): number | null {
  if (!range || !food || foodProblem(food)) return null;
  if (!mass(range.low) || !mass(range.high) || range.high <= 0 || range.low > range.high)
    return null;
  const span = scaleNutrients(food.per100g, range.high - range.low).kcal;
  return Number.isFinite(span) ? span : null;
}

/** User may deliberately choose outside a model range; range is advisory, never a clamp. */
export const isScanCanonicalGrams = (grams: unknown): grams is number => mass(grams) && grams > 0;
