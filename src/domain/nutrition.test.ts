import { describe, expect, it } from "vitest";
import {
  perServing,
  roundNutrients,
  fmtG,
  recipeEntryNutrients,
  recipePerServing,
  recipeTotal,
  scaleNutrients,
  totalForEntries,
} from "./nutrition";
import type { Food } from "./types";

const oats: Food = {
  id: "o",
  name: "Oats",
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
};
const egg: Food = {
  id: "e",
  name: "Egg",
  defaultServingGrams: 50,
  per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
};

describe("scaleNutrients", () => {
  it("returns per-100g values at 100g", () => {
    expect(scaleNutrients(oats.per100g, 100)).toEqual({
      kcal: 380,
      protein: 13,
      carbs: 60,
      fat: 7,
    });
  });
  it("scales to 150g", () => {
    expect(scaleNutrients(oats.per100g, 150)).toEqual({
      kcal: 570,
      protein: 19.5,
      carbs: 90,
      fat: 10.5,
    });
  });
  it("returns zero at 0g", () => {
    expect(scaleNutrients(oats.per100g, 0)).toEqual({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
  });
  it("returns zero for negative or non-finite grams", () => {
    expect(scaleNutrients(oats.per100g, -50).kcal).toBe(0);
    expect(scaleNutrients(oats.per100g, NaN).kcal).toBe(0);
    expect(scaleNutrients(oats.per100g, Infinity).kcal).toBe(0);
  });
});

describe("totalForEntries", () => {
  it("sums multiple entries", () => {
    const t = totalForEntries([
      { food: oats, grams: 50 },
      { food: egg, grams: 100 },
    ]);
    expect(t).toEqual({ kcal: 330, protein: 18.5, carbs: 31, fat: 13.5 });
  });
  it("is zero for no entries", () => {
    expect(totalForEntries([]).kcal).toBe(0);
  });
});

describe("recipe calculations", () => {
  const ingredients = [
    { food: oats, grams: 200 },
    { food: egg, grams: 100 },
  ];
  it("computes recipe total", () => {
    expect(recipeTotal(ingredients)).toEqual({ kcal: 900, protein: 38, carbs: 121, fat: 24 });
  });
  it("divides by servings", () => {
    expect(recipePerServing({ ingredients, servings: 4 })).toEqual({
      kcal: 225,
      protein: 9.5,
      carbs: 30.25,
      fat: 6,
    });
  });
  it("rejects zero, negative and non-finite servings", () => {
    const t = recipeTotal(ingredients);
    expect(perServing(t, 0)).toBeNull();
    expect(perServing(t, -2)).toBeNull();
    expect(perServing(t, NaN)).toBeNull();
    expect(perServing(t, Infinity)).toBeNull();
  });
});

describe("finite arithmetic boundaries", () => {
  it("does not lose a representable nutrient result when grams/100 underflows", () => {
    const n = scaleNutrients({ kcal: 1e308, protein: 0, carbs: 0, fat: 0 }, Number.MIN_VALUE);
    expect(n.kcal).toBe((1e308 / 100) * Number.MIN_VALUE);
    expect(n.kcal).toBeGreaterThan(0);
  });
  it("does not overflow finite nutrients while rounding for display", () => {
    const n = { kcal: 1e308, protein: 1e308, carbs: 1.25, fat: 0 };
    expect(roundNutrients(n)).toEqual({ ...n, carbs: 1.3 });
    expect(fmtG(n.protein)).toBe("1e+308g");
  });
  it("calculates finite eaten portions even when the intermediate per-serving value overflows", () => {
    const recipe = {
      source: "example" as const,
      recipeId: "boundary",
      revision: null,
      name: "Boundary",
      servings: 1e-308,
      ingredients: [
        { food: { ...oats, per100g: { kcal: 100, protein: 0, carbs: 0, fat: 0 } }, grams: 100 },
      ],
    };
    expect(recipeEntryNutrients({ recipe, servings: 1e-308 }).kcal).toBe(100);
    expect(recipeEntryNutrients({ recipe, servings: 1 }).kcal).toBe(Infinity);
  });
});

it("preserves the nutrient precision of equal subnormal recipe portions", () => {
  const recipe = {
    source: "example" as const,
    recipeId: "tiny",
    revision: null,
    name: "Tiny",
    servings: Number.MIN_VALUE,
    ingredients: [
      {
        food: { ...oats, per100g: { kcal: 1.23456789, protein: 0, carbs: 0, fat: 0 } },
        grams: 100,
      },
    ],
  };
  expect(recipeEntryNutrients({ recipe, servings: Number.MIN_VALUE }).kcal).toBe(1.23456789);
});
