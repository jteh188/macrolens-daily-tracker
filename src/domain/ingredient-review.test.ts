import { describe, expect, it } from "vitest";
import { FOODS } from "@/data/fixtures";
import { SYNTHETIC_SCAN } from "@/data/synthetic-scan";
import {
  confirmedIngredientEntries,
  reviewRows,
  reviewPriorities,
  reviewNutrition,
  reviewRange,
} from "./ingredient-review";
import { foodDraftFor, foodConverter, switchUnit } from "./units";

describe("offline ingredient review math", () => {
  it("rejects invalid predictions and excludes optional hidden suggestions by default", () => {
    expect(reviewRows({ ...SYNTHETIC_SCAN, kcal: 500 }, FOODS)).toBeNull();
    const rows = reviewRows(SYNTHETIC_SCAN, FOODS)!;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => !r.confirmed)).toBe(true);
    expect(confirmedIngredientEntries(rows, "2026-11-07", "lunch", ["a", "b", "c"])).toBeNull();
  });
  it("keeps unknown matching unresolved without fabricating nutrients", () => {
    const rows = reviewRows(SYNTHETIC_SCAN, [])!;
    expect(rows[0]!.food).toBeNull();
    expect(reviewNutrition(rows)).toBeNull();
    expect(reviewPriorities(rows)).toHaveLength(3);
  });
  it("logs confirmed precision beyond advisory range and keeps USDA provenance", () => {
    const rows = reviewRows(SYNTHETIC_SCAN, FOODS)!;
    const first = rows[0]!;
    first.food = {
      ...first.food!,
      id: "usda:123",
      source: { provider: "usda", fdcId: 123, dataType: "Foundation", retrievedAt: 1 },
    };
    first.quantity = foodDraftFor(56.69904625, first.food.defaultServingGrams, {
      quantity: 2,
      unit: "oz",
    });
    for (let i = 0; i < 30; i++) {
      first.quantity = switchUnit(first.quantity, "g", foodConverter(150));
      first.quantity = switchUnit(first.quantity, "oz", foodConverter(150));
    }
    rows.forEach((r) => (r.confirmed = true));
    const entries = confirmedIngredientEntries(rows, "2026-11-07", "dinner", ["a", "b", "c"])!;
    expect(entries[0]).toMatchObject({
      grams: 56.69904625,
      measure: { quantity: 2, unit: "oz" },
      food: { source: { fdcId: 123 } },
    });
    expect(entries[0]!.food).not.toBe(first.food);
    expect(reviewNutrition(rows)!.kcal).toBeCloseTo(56.69904625 * 1.65 + 170 * 1.3 + 100 * 0.34);
  });
  it("supports unknown ranges while rejecting half-filled or reversed estimates", () => {
    expect(reviewRange({ low: "", high: "" })).toEqual({ valid: true, range: null });
    for (const r of [
      { low: "", high: "20" },
      { low: "30", high: "20" },
      { low: "0", high: "0" },
      { low: "-1", high: "2" },
      { low: "1", high: "Infinity" },
    ])
      expect(reviewRange(r).valid).toBe(false);
  });
});
