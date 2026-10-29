import { isValidDateKey } from "@/domain/dates";
import type { Meal } from "@/domain/types";
import {
  foodConverter,
  resolveDraft,
  type FoodMeasure,
  type FoodUnit,
  type QuantityDraft,
} from "@/domain/units";

export interface EditDraft {
  amount: QuantityDraft<FoodUnit>;
  meal: Meal;
  date: string;
}

export interface FoodEditChanges {
  grams: number;
  measure?: FoodMeasure;
  meal: Meal;
  date: string;
}

/**
 * Pure draft validation; returns parsed changes or field errors. Portion uses the entry's own
 * frozen default serving grams. `omitDefaultMeasure` keeps a legacy (measure-less) entry
 * unchanged when its amount is still expressed in plain grams.
 */
export function validateEditDraft(
  d: EditDraft,
  defaultServingGrams: number,
  opts: { omitDefaultMeasure?: boolean } = {},
) {
  const errors: Partial<Record<"grams" | "date", string>> = {};
  const r = resolveDraft(d.amount, foodConverter(defaultServingGrams));
  if (!r) errors.grams = "Enter a positive amount (at most 100000 in the chosen unit).";
  if (!isValidDateKey(d.date)) errors.date = "Enter a real date.";
  if (!r || errors.date) return { errors, changes: null };
  const changes: FoodEditChanges = {
    grams: r.base,
    ...(opts.omitDefaultMeasure && r.measure.unit === "g" ? {} : { measure: r.measure }),
    meal: d.meal,
    date: d.date,
  };
  return { errors, changes };
}
