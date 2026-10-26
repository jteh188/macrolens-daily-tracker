import { describe, expect, it } from "vitest";
import { validateManual } from "./manual-validation";

const base = { name: "Bar", grams: "50", kcal: "400", protein: "20", carbs: "40", fat: "15" };

describe("validateManual", () => {
  it("accepts valid input", () => {
    const r = validateManual(base);
    expect(r.food?.per100g).toEqual({ kcal: 400, protein: 20, carbs: 40, fat: 15 });
    expect(r.grams).toBe(50);
  });
  it("requires a name", () => {
    expect(validateManual({ ...base, name: "  " }).errors.name).toBeDefined();
  });
  it("rejects zero grams", () => {
    expect(validateManual({ ...base, grams: "0" }).errors.grams).toBeDefined();
  });
  it("rejects negative or empty nutrients", () => {
    expect(validateManual({ ...base, fat: "-1" }).errors.fat).toBeDefined();
    expect(validateManual({ ...base, kcal: "" }).errors.kcal).toBeDefined();
  });
});
