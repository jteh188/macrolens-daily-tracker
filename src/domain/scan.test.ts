import { describe, expect, it } from "vitest";
import { isScanCanonicalGrams, parseScanProposal, quantityCalorieSpan } from "./scan";
import type { Food } from "./types";

const proposal = () => ({
  version: 1,
  mainIngredientId: "rice",
  ingredients: [
    { id: "rice", label: "Cooked rice", visibility: "visible", gramsRange: { low: 90, high: 180 } },
    { id: "oil", label: "Oil", visibility: "possible-hidden", gramsRange: null },
  ],
});
const food = (kcal: number): Food => ({
  id: "test",
  name: "Test",
  defaultServingGrams: 100,
  per100g: { kcal, protein: 0, carbs: 0, fat: 0 },
});
describe("untrusted vision proposal boundary", () => {
  it("copies valid ingredient ranges and preserves unknown hidden amounts", () => {
    const raw = proposal();
    const parsed = parseScanProposal(raw);
    expect(parsed).toEqual(raw);
    raw.ingredients[0]!.gramsRange!.low = 5;
    expect(parsed!.ingredients[0]!.gramsRange!.low).toBe(90);
    expect(
      parseScanProposal({ version: 1, mainIngredientId: null, ingredients: [] }),
    ).not.toBeNull();
  });
  it.each([null, [], {}, { ...proposal(), kcal: 500 }])("rejects invalid envelopes %j", (raw) => {
    expect(parseScanProposal(raw)).toBeNull();
  });
  it("rejects invented nutrition or USDA identities, duplicates and hidden main ingredients", () => {
    for (const extra of [{ kcal: 100 }, { fdcId: 123 }, { per100g: food(100).per100g }]) {
      const raw = proposal();
      Object.assign(raw.ingredients[0]!, extra);
      expect(parseScanProposal(raw)).toBeNull();
    }
    const raw = proposal();
    raw.ingredients.push(raw.ingredients[0]!);
    expect(parseScanProposal(raw)).toBeNull();
    expect(parseScanProposal({ ...proposal(), mainIngredientId: "oil" })).toBeNull();
    expect(parseScanProposal({ ...proposal(), mainIngredientId: "missing" })).toBeNull();
  });
  it.each([
    { low: -1, high: 20 },
    { low: 21, high: 20 },
    { low: 0, high: 0 },
    { low: NaN, high: 20 },
    { low: 1, high: Infinity },
    { low: 1, high: 100_001 },
  ])("rejects invalid mass intervals %j", (range) => {
    const raw = proposal();
    raw.ingredients[0]!.gramsRange = range;
    expect(parseScanProposal(raw)).toBeNull();
  });
  it("rejects unbounded row/text output", () => {
    expect(
      parseScanProposal({ ...proposal(), ingredients: Array(31).fill(proposal().ingredients[0]) }),
    ).toBeNull();
    const raw = proposal();
    raw.ingredients[0]!.label = "x".repeat(121);
    expect(parseScanProposal(raw)).toBeNull();
  });
});
describe("quantity uncertainty is separate from food identity and nutrition", () => {
  it("prioritizes a small oil range over a larger low-energy vegetable range", () => {
    const oil = quantityCalorieSpan({ low: 0, high: 15 }, food(884));
    const vegetables = quantityCalorieSpan({ low: 50, high: 150 }, food(30));
    expect(oil).toBeCloseTo(132.6);
    expect(vegetables).toBe(30);
    expect(oil!).toBeGreaterThan(vegetables!);
  });
  it("keeps unknown amounts/mappings unresolved and allows actual zero-energy foods", () => {
    expect(quantityCalorieSpan(null, food(100))).toBeNull();
    expect(quantityCalorieSpan({ low: 1, high: 10 }, null)).toBeNull();
    expect(quantityCalorieSpan({ low: 1, high: 10 }, food(NaN))).toBeNull();
    expect(quantityCalorieSpan({ low: 1, high: 10 }, food(0))).toBe(0);
  });
  it("accepts deliberate canonical amounts beyond the proposal without clamping", () => {
    expect(isScanCanonicalGrams(250)).toBe(true);
    for (const value of [0, -1, NaN, Infinity, 100_001, "50"])
      expect(isScanCanonicalGrams(value)).toBe(false);
  });
});
