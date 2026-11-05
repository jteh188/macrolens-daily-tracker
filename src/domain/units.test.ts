import { describe, expect, it } from "vitest";
import {
  GRAMS_PER,
  approxEqual,
  cookedWeightProblem,
  draftFromBase,
  foodConverter,
  massToGrams,
  measureProblem,
  recipeConverter,
  resolveDraft,
  rebaseRecipeDraft,
  fmtQuantity,
  switchUnit,
  typeQuantity,
  type FoodUnit,
} from "./units";
import { recipeEntryNutrients, scaleNutrients } from "./nutrition";
import type { RecipeSnapshot } from "./types";

const snapshot = (cookedWeightGrams?: number): RecipeSnapshot => ({
  source: "example",
  recipeId: "x",
  revision: null,
  name: "Fixture",
  servings: 4,
  ingredients: [
    {
      food: {
        id: "oats",
        name: "Oats",
        defaultServingGrams: 40,
        per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
      },
      grams: 200,
    },
    {
      food: {
        id: "egg",
        name: "Egg",
        defaultServingGrams: 50,
        per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
      },
      grams: 100,
    },
  ],
  ...(cookedWeightGrams !== undefined ? { cookedWeightGrams } : {}),
});

describe("mass constants", () => {
  it("uses exact international definitions", () => {
    expect(GRAMS_PER).toEqual({ g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 });
    expect(massToGrams(1, "kg")).toBe(1000);
    expect(massToGrams(1, "lb")).toBeCloseTo(massToGrams(16, "oz"), 12);
    expect(massToGrams(2, "oz")).toBe(56.69904625);
  });
  it("default portion 1.5 × 40 g is 60 g with the same nutrients", () => {
    const c = foodConverter(40);
    expect(c.toBase(1.5, "portion")).toBe(60);
    const per100g = { kcal: 380, protein: 13, carbs: 60, fat: 7 };
    expect(scaleNutrients(per100g, c.toBase(1.5, "portion"))).toEqual(scaleNutrients(per100g, 60));
  });
});

describe("unit switching", () => {
  it("keeps tiny converted quantities visible and equal to the anchored quantity", () => {
    const c = foodConverter(40);
    const d = switchUnit(draftFromBase(0.000001, "g", c), "kg", c);
    expect(Number(d.text)).toBeGreaterThan(0);
    expect(Number(d.text)).toBe(d.anchor!.quantity);
    expect(fmtQuantity(Number(d.text))).not.toBe("0");
  });
  it("restores the full entered precision so confirming unchanged text cannot change grams", () => {
    const c = foodConverter(40);
    const measure = { quantity: 1.23456789123, unit: "oz" as const };
    const base = c.toBase(measure.quantity, measure.unit);
    const d = draftFromBase(base, measure.unit, c, measure);
    expect(Number(d.text)).toBe(measure.quantity);
    expect(resolveDraft(typeQuantity(d, d.text), c)?.base).toBe(base);
  });
  it("retains the exact represented mass when rebasing against a new cooked weight", () => {
    const before = recipeConverter(4, 600);
    const after = recipeConverter(4, 300);
    const mass = 150.123456789;
    const d = draftFromBase(before.toBase(mass, "g"), "g", before);
    const rebased = rebaseRecipeDraft(d);
    expect(resolveDraft(rebased, after)?.measure.quantity).toBe(mass);
    expect(resolveDraft(rebased, after)?.base).toBe(after.toBase(mass, "g"));
  });
  it("long switch chains keep the unrounded canonical amount (no drift)", () => {
    const c = foodConverter(40);
    let d = draftFromBase(56.69904625, "g", c);
    const units: FoodUnit[] = ["oz", "kg", "lb", "portion", "g", "oz", "lb", "kg", "portion"];
    for (let i = 0; i < 50; i++) for (const u of units) d = switchUnit(d, u, c);
    expect(resolveDraft(d, c)?.base).toBe(56.69904625);
    d = switchUnit(d, "oz", c);
    const r = resolveDraft(d, c);
    expect(r?.base).toBe(56.69904625);
    expect(measureProblem(r?.measure, 56.69904625, c)).toBeNull();
  });
  it("typing replaces the anchor; blank/invalid stays invalid across switches", () => {
    const c = foodConverter(40);
    let d = typeQuantity(draftFromBase(100, "g", c), "");
    d = switchUnit(d, "oz", c);
    expect(d.text).toBe("");
    expect(resolveDraft(d, c)).toBeNull();
    d = switchUnit(typeQuantity(d, "abc"), "kg", c);
    expect(resolveDraft(d, c)).toBeNull();
    d = typeQuantity(d, "0.25");
    expect(resolveDraft(d, c)?.base).toBe(250);
  });
});

describe("measure validation", () => {
  const c = foodConverter(40);
  it("accepts matching measures and fractions", () => {
    expect(measureProblem({ quantity: 2, unit: "oz" }, 56.69904625, c)).toBeNull();
    expect(measureProblem({ quantity: 0.5, unit: "portion" }, 20, c)).toBeNull();
  });
  it("rejects mismatch, unknown units, zero, negative, non-finite and overflow", () => {
    expect(measureProblem({ quantity: 2, unit: "oz" }, 56.7, c)).not.toBeNull();
    expect(measureProblem({ quantity: 1, unit: "cup" }, 1, c)).not.toBeNull();
    expect(measureProblem({ quantity: 1, unit: "serving" }, 1, c)).not.toBeNull();
    for (const q of [0, -1, NaN, Infinity, 1e9])
      expect(measureProblem({ quantity: q, unit: "g" }, q, c)).not.toBeNull();
    expect(measureProblem(undefined, 1, c)).not.toBeNull();
  });
  it("cooked weight: blank allowed, invalid rejected", () => {
    expect(cookedWeightProblem(undefined)).toBeNull();
    expect(cookedWeightProblem(600)).toBeNull();
    for (const w of [0, -5, NaN, Infinity, 100001, "600"])
      expect(cookedWeightProblem(w)).not.toBeNull();
  });
});

describe("weighed recipe portions", () => {
  it("600 g cooked, yield 4: 150 g = 1 serving, 75 g = 0.5 serving", () => {
    const s = snapshot(600);
    const c = recipeConverter(s.servings, s.cookedWeightGrams);
    expect(c.toBase(150, "g")).toBe(1);
    expect(c.toBase(75, "g")).toBe(0.5);
    expect(recipeEntryNutrients({ recipe: s, servings: c.toBase(150, "g") })).toEqual({
      kcal: 225,
      protein: 9.5,
      carbs: 30.25,
      fat: 6,
    });
    expect(recipeEntryNutrients({ recipe: s, servings: c.toBase(75, "g") })).toEqual({
      kcal: 112.5,
      protein: 4.75,
      carbs: 15.125,
      fat: 3,
    });
  });
  it("no cooked weight means no mass units (never summed from ingredients)", () => {
    const c = recipeConverter(4, undefined);
    expect(c.units).toEqual(["serving"]);
    expect(measureProblem({ quantity: 300, unit: "g" }, 2, c)).not.toBeNull();
  });
});

describe("conversion boundaries", () => {
  it("switches back from an over-limit converted quantity without reinterpreting it", () => {
    const c = foodConverter(40);
    let d = typeQuantity(draftFromBase(1, "kg", c), "101");
    d = switchUnit(d, "g", c);
    expect(d.text).toBe("101000");
    expect(resolveDraft(d, c)).toBeNull();
    d = switchUnit(d, "kg", c);
    expect(resolveDraft(d, c)?.base).toBe(101000);
    expect(resolveDraft(d, c)?.measure.quantity).toBe(101);
  });
  it("recovers an exact anchor after conversion underflows to zero", () => {
    const c = foodConverter(40);
    let d = draftFromBase(Number.MIN_VALUE, "g", c);
    d = switchUnit(d, "kg", c);
    expect(resolveDraft(d, c)).toBeNull();
    d = switchUnit(d, "g", c);
    expect(resolveDraft(d, c)?.base).toBe(Number.MIN_VALUE);
  });
  it("never treats non-finite canonical values as approximately equal", () => {
    expect(approxEqual(1, Infinity)).toBe(false);
    expect(measureProblem({ quantity: 1, unit: "g" }, Infinity, foodConverter(40))).not.toBeNull();
  });
});

it("recovers from an infinite converted quantity but discards the anchor when typing", () => {
  const c = foodConverter(Number.MIN_VALUE);
  let d = draftFromBase(1.23456789123, "g", c);
  d = switchUnit(d, "portion", c);
  expect(resolveDraft(d, c)).toBeNull();
  expect(resolveDraft(switchUnit(d, "g", c), c)?.base).toBe(1.23456789123);
  d = typeQuantity(d, "2");
  expect(resolveDraft(switchUnit(d, "g", c), c)?.base).toBe(2 * Number.MIN_VALUE);
});
