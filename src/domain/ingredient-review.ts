import type { Food, FoodDiaryEntry, IngredientReviewRow, Meal } from "./types";
import { foodProblem, pickFood } from "./food";
import { parseScanProposal, quantityCalorieSpan, isScanCanonicalGrams } from "./scan";
import { foodConverter, foodDraftFor, resolveDraft } from "./units";
import { sumNutrients, scaleNutrients } from "./nutrition";

export function reviewRows(raw: unknown, foods: readonly Food[]): IngredientReviewRow[] | null {
  const proposal = parseScanProposal(raw);
  if (!proposal) return null;
  return proposal.ingredients
    .filter((r) => r.visibility === "visible")
    .map((row) => {
      // Synthetic local matching only; provider outputs never contain food IDs or nutrients.
      const match = foods.find((f) => f.name.toLowerCase() === row.label.toLowerCase());
      const food = match && !foodProblem(match) ? pickFood(match) : null;
      const range = row.gramsRange;
      return {
        id: row.id,
        label: row.label,
        visibility: row.visibility,
        food,
        quantity: range
          ? foodDraftFor((range.low + range.high) / 2, food?.defaultServingGrams ?? 100)
          : { text: "", unit: "g", anchor: null },
        low: range ? String(range.low) : "",
        high: range ? String(range.high) : "",
        confirmed: false,
      };
    });
}

export function reviewRange(row: Pick<IngredientReviewRow, "low" | "high">) {
  if (!row.low.trim() && !row.high.trim()) return { valid: true, range: null };
  const low = Number(row.low),
    high = Number(row.high);
  if (
    !row.low.trim() ||
    !row.high.trim() ||
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    low < 0 ||
    high <= 0 ||
    high > 100_000 ||
    low > high
  )
    return { valid: false, range: null };
  return { valid: true, range: { low, high } };
}
export function reviewAmount(row: IngredientReviewRow) {
  if (!row.food || foodProblem(row.food)) return null;
  const amount = resolveDraft(row.quantity, foodConverter(row.food.defaultServingGrams));
  return amount && isScanCanonicalGrams(amount.base) ? amount : null;
}
export const reviewImpact = (row: IngredientReviewRow) =>
  quantityCalorieSpan(reviewRange(row).range, row.food);

/** Unknown impacts remain first; no focus-changing live reordering of editable rows. */
export const reviewPriorities = (rows: IngredientReviewRow[]) =>
  [...rows].sort((a, b) => {
    const x = reviewImpact(a),
      y = reviewImpact(b);
    return x === null
      ? y === null
        ? a.id.localeCompare(b.id)
        : -1
      : y === null
        ? 1
        : y - x || a.id.localeCompare(b.id);
  });
export function reviewNutrition(rows: IngredientReviewRow[]) {
  const values = rows.map((r) => {
    const amount = reviewAmount(r);
    return amount && r.food ? scaleNutrients(r.food.per100g, amount.base) : null;
  });
  if (values.some((v) => v === null)) return null;
  const total = sumNutrients(values.filter((v) => v !== null));
  return Object.values(total).every(Number.isFinite) ? total : null;
}
export function confirmedIngredientEntries(
  rows: IngredientReviewRow[],
  date: string,
  meal: Meal,
  ids: string[],
): FoodDiaryEntry[] | null {
  if (
    rows.length < 1 ||
    rows.length > 30 ||
    ids.length !== rows.length ||
    new Set(ids).size !== ids.length ||
    !reviewNutrition(rows)
  )
    return null;
  const entries: FoodDiaryEntry[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const amount = reviewAmount(row);
    if (!row.confirmed || !row.food || !amount || !reviewRange(row).valid) return null;
    entries.push({
      id: ids[i]!,
      date,
      meal,
      grams: amount.base,
      food: pickFood(row.food),
      ...(amount.measure.unit === "g" ? {} : { measure: { ...amount.measure } }),
    });
  }
  return entries;
}
