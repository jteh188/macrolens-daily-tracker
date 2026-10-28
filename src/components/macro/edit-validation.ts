import { isValidDateKey } from "@/domain/dates";
import type { Meal } from "@/domain/types";

export interface EditDraft {
  grams: string;
  meal: Meal;
  date: string;
}

/** Pure draft validation; returns parsed changes or field errors. */
export function validateEditDraft(d: EditDraft) {
  const errors: Partial<Record<"grams" | "date", string>> = {};
  const g = Number(d.grams);
  if (d.grams.trim() === "" || !Number.isFinite(g) || g <= 0)
    errors.grams = "Enter a positive amount in grams.";
  if (!isValidDateKey(d.date)) errors.date = "Enter a real date.";
  const ok = !errors.grams && !errors.date;
  return { errors, changes: ok ? { grams: g, meal: d.meal, date: d.date } : null };
}
