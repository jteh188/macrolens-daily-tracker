import type { Food } from "@/domain/types";

export type FoodDraft = Omit<Food, "id">;

export interface ManualForm {
  name: string;
  grams: string;
  kcal: string;
  protein: string;
  carbs: string;
  fat: string;
}

const parse = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function validateManual(form: ManualForm) {
  const errors: Partial<Record<keyof ManualForm, string>> = {};
  if (!form.name.trim()) errors.name = "Name is required.";
  const grams = parse(form.grams);
  if (!Number.isFinite(grams) || grams <= 0) errors.grams = "Enter grams greater than 0.";
  const nums = {} as Record<"kcal" | "protein" | "carbs" | "fat", number>;
  for (const k of ["kcal", "protein", "carbs", "fat"] as const) {
    const v = parse(form[k]);
    if (!Number.isFinite(v) || v < 0) errors[k] = "Enter a number ≥ 0.";
    nums[k] = v;
  }
  const ok = Object.keys(errors).length === 0;
  // No id here: a UUID is assigned once at submission, keeping validation pure.
  const food: FoodDraft | null = ok
    ? {
        name: form.name.trim(),
        isCustom: true,
        defaultServingGrams: grams,
        per100g: nums,
      }
    : null;
  return { errors, food, grams: ok ? grams : null };
}
