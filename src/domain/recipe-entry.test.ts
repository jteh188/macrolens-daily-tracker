import { describe, expect, it } from "vitest";
import { entryNutrients, recipeEntryNutrients, totalForEntries } from "./nutrition";
import {
  parseServings,
  recipeEntryProblem,
  recipeSnapshotProblem,
  validateRecipeLogDraft,
} from "./recipe-entry";
import type { Food, RecipeDiaryEntry, RecipeSnapshot } from "./types";

const oats: Food = {
  id: "oats",
  name: "Oats",
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
};
const egg: Food = {
  id: "egg",
  name: "Egg",
  defaultServingGrams: 50,
  per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
};
const fixtureSnapshot = (): RecipeSnapshot => ({
  source: "personal",
  recipeId: crypto.randomUUID(),
  revision: 1,
  name: "Oats and egg",
  servings: 4,
  ingredients: [
    { food: oats, grams: 200 },
    { food: egg, grams: 100 },
  ],
});
const entry = (servings: number, recipe = fixtureSnapshot()): RecipeDiaryEntry => ({
  kind: "recipe",
  id: "r1",
  date: "2026-10-29",
  meal: "lunch",
  servings,
  recipe,
});

describe("recipe entry nutrition", () => {
  it("logs 1.5 servings of the 4-serving fixture exactly", () => {
    expect(recipeEntryNutrients(entry(1))).toEqual({
      kcal: 225,
      protein: 9.5,
      carbs: 30.25,
      fat: 6,
    });
    expect(entryNutrients(entry(1.5))).toEqual({
      kcal: 337.5,
      protein: 14.25,
      carbs: 45.375,
      fat: 9,
    });
    expect(entryNutrients(entry(0.5))).toEqual({
      kcal: 112.5,
      protein: 4.75,
      carbs: 15.125,
      fat: 3,
    });
  });
  it("totals mixed food and recipe entries at full precision", () => {
    const food = { food: oats, grams: 33.3 };
    const t = totalForEntries([food, entry(1.5)]);
    expect(t.kcal).toBe(380 * (33.3 / 100) + 337.5);
    expect(t.carbs).toBe(60 * (33.3 / 100) + 45.375);
  });
  it("accepts positive fractions and zero-nutrient recipes", () => {
    for (const v of ["0.5", "1.5", "2.25", "1000"]) expect(parseServings(v).value).toBe(Number(v));
    const zero = fixtureSnapshot();
    zero.ingredients = [
      { food: { ...oats, per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 } }, grams: 10 },
    ];
    expect(recipeEntryProblem(entry(2, zero))).toBeNull();
    expect(recipeEntryNutrients(entry(2, zero)).kcal).toBe(0);
  });
  it("rejects zero, negative, blank, NaN, Infinity and excessive servings", () => {
    for (const v of ["0", "-1", "", "  ", "NaN", "abc", "Infinity", "1000.01", "1e309"])
      expect(parseServings(v).value).toBeNull();
    for (const n of [0, -1, NaN, Infinity, 1001])
      expect(recipeEntryProblem(entry(n))).not.toBeNull();
  });
  it("rejects overflowing computed nutrients", () => {
    const huge = fixtureSnapshot();
    huge.ingredients = [
      { food: { ...oats, per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 } }, grams: 100000 },
    ];
    expect(recipeSnapshotProblem(huge)).not.toBeNull();
    const { errors, changes } = validateRecipeLogDraft(
      {
        amount: { text: "1", unit: "serving" as const, anchor: null },
        meal: "lunch",
        date: "2026-10-29",
      },
      {
        ...fixtureSnapshot(),
        ingredients: [
          {
            food: { ...oats, per100g: { kcal: 1e306, protein: 0, carbs: 0, fat: 0 } },
            grams: 99999,
          },
        ],
        servings: 0.001,
      },
    );
    expect(changes).toBeNull();
    expect(errors.servings).toBeDefined();
  });
  it("rejects invalid dates and meals", () => {
    expect(recipeEntryProblem({ ...entry(1), date: "2026-02-30" })).toBe("invalid date");
    expect(recipeEntryProblem({ ...entry(1), meal: "brunch" })).toBe("invalid meal");
    expect(
      validateRecipeLogDraft(
        {
          amount: { text: "1", unit: "serving" as const, anchor: null },
          meal: "lunch",
          date: "29/10/2026",
        },
        fixtureSnapshot(),
      ).errors.date,
    ).toBeDefined();
  });
  it("rejects malformed snapshots", () => {
    expect(recipeSnapshotProblem({ ...fixtureSnapshot(), source: "usda" })).not.toBeNull();
    expect(recipeSnapshotProblem({ ...fixtureSnapshot(), revision: null })).not.toBeNull();
    expect(recipeSnapshotProblem({ ...fixtureSnapshot(), servings: 0 })).not.toBeNull();
    expect(recipeSnapshotProblem({ ...fixtureSnapshot(), ingredients: [] })).not.toBeNull();
    expect(
      recipeSnapshotProblem({
        ...fixtureSnapshot(),
        source: "example",
        recipeId: "x",
        revision: 2,
      }),
    ).not.toBeNull();
  });
});
