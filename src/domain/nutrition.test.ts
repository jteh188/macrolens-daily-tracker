import { describe, expect, it } from "vitest";
import {
  perServing,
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
