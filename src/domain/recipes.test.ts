import { describe, expect, it } from "vitest";
import { compareRecipes, normalizeRecipe, savedRecipeProblem } from "./recipes";
import { recipeTotal, recipePerServing } from "./nutrition";
import type { RecipeContent } from "./types";

function first<T>(rows: T[]): T {
  const row = rows[0];
  if (row === undefined) throw new Error("Missing test row");
  return row;
}
const make = (): RecipeContent => ({
  name: " Oats and egg ",
  description: " optional ",
  servings: 4,
  minutes: 0,
  ingredients: [
    {
      id: crypto.randomUUID(),
      grams: 200,
      food: {
        id: "oats",
        name: "Oats",
        defaultServingGrams: 40,
        per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
      },
    },
    {
      id: crypto.randomUUID(),
      grams: 100,
      food: {
        id: "egg",
        name: "Egg",
        defaultServingGrams: 50,
        per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
      },
    },
  ],
  steps: [" ", " Mix ", ""],
});
describe("personal recipe values", () => {
  it("normalizes text and calculates the exact specified totals and serving", () => {
    const { value } = normalizeRecipe(make());
    expect(value?.name).toBe("Oats and egg");
    expect(value?.steps).toEqual(["Mix"]);
    if (!value) throw new Error("Expected valid recipe");
    expect(recipeTotal(value.ingredients)).toEqual({ kcal: 900, protein: 38, carbs: 121, fat: 24 });
    expect(recipePerServing(value)).toEqual({ kcal: 225, protein: 9.5, carbs: 30.25, fat: 6 });
  });
  it.each([
    ["blank name", { name: " " }],
    ["name 121", { name: "a".repeat(121) }],
    ["description 1001", { description: "a".repeat(1001) }],
    ["zero servings", { servings: 0 }],
    ["negative servings", { servings: -1 }],
    ["over 100 servings", { servings: 100.1 }],
    ["nonfinite servings", { servings: Infinity }],
    ["nan servings", { servings: NaN }],
    ["negative minutes", { minutes: -1 }],
    ["fractional minutes", { minutes: 1.5 }],
    ["over 1440 minutes", { minutes: 1441 }],
    ["nonfinite minutes", { minutes: Infinity }],
    ["no ingredients", { ingredients: [] }],
    ["51 instructions", { steps: Array.from({ length: 51 }, () => "step") }],
    ["1001 character instruction", { steps: ["a".repeat(1001)] }],
  ] as [string, Partial<RecipeContent>][])("rejects %s", (_, patch) => {
    expect(normalizeRecipe({ ...make(), ...patch }).value).toBeNull();
  });
  it.each([0, -1, 100001, Infinity, NaN])("rejects ingredient grams %s", (grams) => {
    const recipe = make();
    first(recipe.ingredients).grams = grams;
    expect(normalizeRecipe(recipe).value).toBeNull();
  });
  it("rejects over 100 ingredients and duplicate row IDs", () => {
    const r = make();
    r.ingredients = Array.from({ length: 101 }, () => ({
      ...first(r.ingredients),
      id: crypto.randomUUID(),
    }));
    expect(normalizeRecipe(r).value).toBeNull();
    r.ingredients = [first(r.ingredients), first(r.ingredients)];
    expect(normalizeRecipe(r).value).toBeNull();
  });
  it("allows exact upper bounds, fractional servings, repeated food and zero nutrients", () => {
    const r = make();
    r.name = "a".repeat(120);
    r.description = "a".repeat(1000);
    r.servings = 100;
    r.minutes = 1440;
    r.ingredients = Array.from({ length: 100 }, () => ({
      id: crypto.randomUUID(),
      food: { ...first(r.ingredients).food, per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 } },
      grams: 100000,
    }));
    r.steps = Array.from({ length: 50 }, () => "a".repeat(1000));
    expect(normalizeRecipe(r).error).toBeNull();
    r.servings = 0.25;
    expect(normalizeRecipe(r).value?.servings).toBe(0.25);
  });
  it("rejects nonfinite derived totals and per-serving overflow", () => {
    const r = make();
    first(r.ingredients).food.per100g.kcal = Number.MAX_VALUE;
    first(r.ingredients).grams = 100000;
    expect(normalizeRecipe(r).value).toBeNull();
    first(r.ingredients).food.per100g.kcal = 380;
    r.servings = Number.MIN_VALUE;
    expect(normalizeRecipe(r).value).toBeNull();
  });
  it.each([-1, NaN, Infinity])("rejects nutrient %s", (kcal) => {
    const r = make();
    first(r.ingredients).food.per100g.kcal = kcal;
    expect(normalizeRecipe(r).value).toBeNull();
  });
  it("sorts by case-insensitive name then id", () => {
    expect(
      [
        { id: "b", name: "apple" },
        { id: "z", name: "Banana" },
        { id: "a", name: "Apple" },
      ]
        .sort(compareRecipes)
        .map((r) => r.id),
    ).toEqual(["a", "b", "z"]);
  });
  it("rejects malformed persisted metadata and untrimmed persisted text", () => {
    const content = normalizeRecipe(make()).value;
    if (!content) throw new Error("Invalid test recipe");
    const record = { ...content, id: crypto.randomUUID(), revision: 1, createdAt: 1, updatedAt: 2 };
    expect(savedRecipeProblem(record)).toBeNull();
    for (const patch of [
      { revision: 0 },
      { createdAt: -1 },
      { updatedAt: 0 },
      { name: " untrimmed " },
    ])
      expect(savedRecipeProblem({ ...record, ...patch })).not.toBeNull();
  });
});

it("rejects an overflowing ingredient sum without imposing a minimum recipe yield", () => {
  const r = make();
  r.ingredients = r.ingredients.map((i) => ({
    ...i,
    grams: 100,
    food: { ...i.food, per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 } },
  }));
  expect(normalizeRecipe(r).value).toBeNull();
  r.ingredients = [r.ingredients[0]!];
  expect(normalizeRecipe(r).value).not.toBeNull();
  const tiny = make();
  tiny.servings = 1e-300;
  expect(normalizeRecipe(tiny).value?.servings).toBe(1e-300);
});
