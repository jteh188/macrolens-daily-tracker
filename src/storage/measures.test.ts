import { SCHEMA_VERSION } from "./db";
import { afterEach, describe, expect, it, vi } from "vitest";
import Dexie from "dexie";
import { makeTestFactory, deleteTestDb, fencedStoreDump } from "@/test/test-db";
import type { FoodEntryRecord, MacroLensDB, RecipeEntryRecord } from "./db";
import { createGuestRepository, describeStorageError } from "./guest-repository";
import type { LogRecipeInput } from "./recipe-log-repository";
import type { Food, RecipeContent } from "@/domain/types";
import { entryNutrients } from "@/domain/nutrition";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});

const oats = (): Food => ({
  id: crypto.randomUUID(),
  name: "Oats",
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
});
const egg = (): Food => ({
  id: "usda:171287",
  name: "Egg",
  defaultServingGrams: 100,
  per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
  source: { provider: "usda", fdcId: 171287, dataType: "SR Legacy", retrievedAt: 99 },
});
const content = (
  over: Partial<Omit<RecipeContent, "cookedWeightGrams">> & {
    cookedWeightGrams?: number | undefined;
  } = {},
): RecipeContent => {
  const { cookedWeightGrams = 600, ...rest } = over;
  const noWeight = "cookedWeightGrams" in over && over.cookedWeightGrams === undefined;
  return {
    name: "M28 test recipe",
    description: "",
    servings: 4,
    minutes: 0,
    ingredients: [
      {
        id: crypto.randomUUID(),
        food: oats(),
        grams: 200,
        measure: { quantity: 5, unit: "portion" },
      },
      { id: crypto.randomUUID(), food: egg(), grams: 100, measure: { quantity: 0.1, unit: "kg" } },
    ],
    steps: [],
    ...rest,
    ...(noWeight ? {} : { cookedWeightGrams }),
  };
};

function harness() {
  const factory = makeTestFactory();
  let time = 10_000_000;
  const client = () => {
    const db = factory.open();
    dbs.push(db);
    return { db, repo: createGuestRepository(db, () => time) };
  };
  const operation = () => ({ id: crypto.randomUUID(), issuedAt: ++time });
  return { ...factory, client, operation };
}

async function ready() {
  const h = harness();
  const c = h.client();
  await c.repo.initializeGuest();
  return { h, ...c };
}

describe("food entries with units", () => {
  it("2 oz saves canonical grams + measure, reopens faithfully", async () => {
    const { db, repo } = await ready();
    const food = oats();
    await repo.addEntry({
      id: "e1",
      date: "2026-10-29",
      meal: "lunch",
      grams: 56.69904625,
      food,
      measure: { quantity: 2, unit: "oz" },
    });
    const saved = (await db.diaryEntries.get("e1")) as FoodEntryRecord;
    expect(saved.grams).toBe(56.69904625);
    expect(saved.measure).toEqual({ quantity: 2, unit: "oz" });
    expect((await repo.readSnapshot()).entries[0]).toEqual(saved);
  });

  it("rejects mismatched, unknown or non-mass units", async () => {
    const { db, repo } = await ready();
    const base = { id: "e1", date: "2026-10-29", meal: "lunch" as const, food: oats() };
    for (const measure of [
      { quantity: 2, unit: "oz" as const },
      { quantity: 1, unit: "cup" as never },
      { quantity: 1, unit: "serving" as never },
      { quantity: 0, unit: "g" as const },
    ])
      await expect(repo.addEntry({ ...base, grams: 56.7, measure })).rejects.toThrow();
    expect(await db.diaryEntries.count()).toBe(0);
  });

  it("unit-only edit (same grams) persists and is compared in conflicts", async () => {
    const { h, db, repo } = await ready();
    await repo.addEntry({
      id: "e1",
      date: "2026-10-29",
      meal: "lunch",
      grams: 60,
      food: oats(),
      measure: { quantity: 1.5, unit: "portion" },
    });
    const expected = (await db.diaryEntries.get("e1")) as FoodEntryRecord;
    const other = h.client();
    await other.repo.updateEntry({
      id: "e1",
      expected,
      changes: {
        grams: 60,
        measure: { quantity: 60, unit: "g" },
        meal: "lunch",
        date: expected.date,
      },
    });
    expect(((await db.diaryEntries.get("e1")) as FoodEntryRecord).measure).toEqual({
      quantity: 60,
      unit: "g",
    });
    // A stale client that still expects the portion measure conflicts instead of overwriting.
    await expect(
      repo.updateEntry({
        id: "e1",
        expected,
        changes: {
          grams: 60,
          measure: { quantity: 0.06, unit: "kg" },
          meal: "lunch",
          date: expected.date,
        },
      }),
    ).rejects.toMatchObject({ name: "EntryConflictError" });
    const after = (await db.diaryEntries.get("e1")) as FoodEntryRecord;
    expect(after.createdAt).toBe(expected.createdAt);
    expect(after.food).toEqual(expected.food);
  });

  it("logSavedFood validates portion against the saved snapshot's own default", async () => {
    const { db, repo } = await ready();
    const food = { ...oats(), isCustom: true as const };
    await repo.addEntry(
      { id: "seed", date: "2026-10-29", meal: "lunch", grams: 40, food },
      {
        saveToLibrary: true,
      },
    );
    await repo.logSavedFood({
      entryId: "e2",
      foodId: food.id,
      date: "2026-10-29",
      meal: "lunch",
      grams: 60,
      measure: { quantity: 1.5, unit: "portion" },
    });
    expect(((await db.diaryEntries.get("e2")) as FoodEntryRecord).measure).toEqual({
      quantity: 1.5,
      unit: "portion",
    });
    await expect(
      repo.logSavedFood({
        entryId: "e3",
        foodId: food.id,
        date: "2026-10-29",
        meal: "lunch",
        grams: 50,
        measure: { quantity: 1.5, unit: "portion" },
      }),
    ).rejects.toThrow();
  });

  it("caller mutation after a queued add cannot change the write", async () => {
    const { db, repo } = await ready();
    const input = {
      id: "e1",
      date: "2026-10-29",
      meal: "lunch" as const,
      grams: 56.69904625,
      food: oats(),
      measure: { quantity: 2, unit: "oz" as const },
    };
    const p = repo.addEntry(input);
    input.measure.quantity = 99;
    input.measure.unit = "lb" as never;
    await p;
    expect(((await db.diaryEntries.get("e1")) as FoodEntryRecord).measure).toEqual({
      quantity: 2,
      unit: "oz",
    });
  });

  it("malformed stored measure raises an integrity error without deleting", async () => {
    const { db, repo } = await ready();
    await db.diaryEntries.put({
      id: "bad",
      date: "2026-10-29",
      meal: "lunch",
      grams: 10,
      food: oats(),
      measure: { quantity: 1, unit: "oz" },
      createdAt: 1,
    });
    expect(describeStorageError(await repo.readSnapshot().catch((e) => e)).kind).toBe("integrity");
    expect(await db.diaryEntries.count()).toBe(1);
  });
});

describe("recipes with cooked weight", () => {
  async function withRecipe(over: Parameters<typeof content>[0] = {}) {
    const r = await ready();
    const id = crypto.randomUUID();
    await r.repo.saveRecipe({
      id,
      expectedRevision: null,
      content: content(over),
      operation: r.h.operation(),
    });
    const log = (o: Partial<LogRecipeInput> = {}): LogRecipeInput =>
      ({
        source: "personal",
        recipeId: id,
        expectedRevision: 1,
        operation: r.h.operation(),
        date: "2026-10-29",
        meal: "dinner",
        servings: 1,
        measure: { quantity: 150, unit: "g" },
        ...o,
      }) as LogRecipeInput;
    return { ...r, id, log };
  }

  it("saves ingredient measures and optional cooked weight; rejects invalid weight", async () => {
    const { repo, h } = await withRecipe();
    const saved = (await repo.readSnapshot()).recipes[0]!;
    expect(saved.cookedWeightGrams).toBe(600);
    expect(saved.ingredients[0]!.measure).toEqual({ quantity: 5, unit: "portion" });
    for (const w of [0, -1, Infinity, 100001])
      await expect(
        repo.saveRecipe({
          id: crypto.randomUUID(),
          expectedRevision: null,
          content: content({ cookedWeightGrams: w }),
          operation: h.operation(),
        }),
      ).rejects.toThrow();
  });

  it("logs 150 g = 1 serving with exact nutrition and a frozen weight/ingredient snapshot", async () => {
    const s = await withRecipe();
    const input = s.log();
    await s.repo.logRecipe(input);
    const e = (await s.db.diaryEntries.get(input.operation.id)) as RecipeEntryRecord;
    expect(e.servings).toBe(1);
    expect(e.measure).toEqual({ quantity: 150, unit: "g" });
    expect(e.recipe.cookedWeightGrams).toBe(600);
    expect(e.recipe.ingredients[1]!.measure).toEqual({ quantity: 0.1, unit: "kg" });
    expect(entryNutrients(e)).toEqual({ kcal: 225, protein: 9.5, carbs: 30.25, fat: 6 });

    // Removing the source weight (future logs) and deleting the recipe never changes history.
    const current = (await s.repo.readSnapshot()).recipes[0]!;
    const { cookedWeightGrams: _w, ...rest } = content();
    void _w;
    await s.repo.saveRecipe({
      id: s.id,
      expectedRevision: current.revision,
      content: { ...rest, ingredients: current.ingredients },
      operation: s.h.operation(),
    });
    await expect(s.repo.logRecipe(s.log({ expectedRevision: 2 }))).rejects.toThrow();
    await s.repo.deleteRecipe({ id: s.id, expectedRevision: 2, operation: s.h.operation() });
    await s.repo.clearGuestData().catch(() => undefined);
  });

  it("history stays identical after the source is edited and deleted", async () => {
    const s = await withRecipe();
    const input = s.log({ servings: 0.5, measure: { quantity: 75, unit: "g" } });
    await s.repo.logRecipe(input);
    const before = JSON.stringify(await s.db.diaryEntries.get(input.operation.id));
    const current = (await s.repo.readSnapshot()).recipes[0]!;
    await s.repo.saveRecipe({
      id: s.id,
      expectedRevision: 1,
      content: { ...content(), ingredients: current.ingredients, cookedWeightGrams: 900 },
      operation: s.h.operation(),
    });
    await s.repo.deleteRecipe({ id: s.id, expectedRevision: 2, operation: s.h.operation() });
    const after = (await s.db.diaryEntries.get(input.operation.id)) as RecipeEntryRecord;
    expect(JSON.stringify(after)).toBe(before);
    expect(entryNutrients(after)).toEqual({ kcal: 112.5, protein: 4.75, carbs: 15.125, fat: 3 });
  });

  it("mass logging requires the snapshot's cooked weight", async () => {
    const s = await withRecipe({ cookedWeightGrams: undefined });
    await expect(s.repo.logRecipe(s.log())).rejects.toThrow();
    await s.repo.logRecipe(s.log({ measure: { quantity: 1, unit: "serving" } }));
    expect(await s.db.diaryEntries.count()).toBe(1);
  });

  it("measure mismatch rejects; retry with same payload succeeds; reuse with a different unit rejects", async () => {
    const s = await withRecipe();
    await expect(s.repo.logRecipe(s.log({ servings: 2 }))).rejects.toThrow();
    const input = s.log();
    await s.repo.logRecipe(input);
    await s.repo.logRecipe(structuredClone(input));
    await expect(
      s.repo.logRecipe({ ...input, measure: { quantity: 0.15, unit: "kg" } }),
    ).rejects.toThrow(/different values/);
    expect(await s.db.diaryEntries.count()).toBe(1);
  });

  it("caller mutation after a queued log cannot change the write", async () => {
    const s = await withRecipe();
    const input = s.log();
    const p = s.repo.logRecipe(input);
    (input.measure as { quantity: number }).quantity = 300;
    await p;
    const e = (await s.db.diaryEntries.get(input.operation.id)) as RecipeEntryRecord;
    expect(e.measure).toEqual({ quantity: 150, unit: "g" });
  });

  it("unit-only recipe edit persists; deleted entries and cleared data are not resurrected", async () => {
    const s = await withRecipe();
    const input = s.log();
    await s.repo.logRecipe(input);
    const expected = (await s.db.diaryEntries.get(input.operation.id)) as RecipeEntryRecord;
    await s.repo.updateEntry({
      id: expected.id,
      expected,
      changes: {
        servings: 1,
        measure: { quantity: 1, unit: "serving" },
        meal: expected.meal,
        date: expected.date,
      },
    });
    const edited = (await s.db.diaryEntries.get(expected.id)) as RecipeEntryRecord;
    expect(edited.measure).toEqual({ quantity: 1, unit: "serving" });
    expect(edited.recipe).toEqual(expected.recipe);
    await s.repo.removeEntry(expected.id);
    await s.repo.logRecipe(structuredClone(input));
    expect(await s.db.diaryEntries.get(expected.id)).toBeUndefined();
    const second = s.log();
    await s.repo.logRecipe(second);
    await s.repo.clearGuestData();
    await expect(s.repo.logRecipe(second)).rejects.toThrow();
    expect(await s.db.diaryEntries.count()).toBe(0);
  });
});

describe("legacy v5 to current schema", () => {
  it("upgrades populated v5 preserving bytes except the compatibility marker", async () => {
    const h = harness();
    const old = new Dexie(h.name);
    old.version(5).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
      savedUsdaFoods: "id",
    });
    const recipeId = crypto.randomUUID();
    const recipe = {
      name: "Legacy",
      description: "",
      servings: 2,
      minutes: 0,
      ingredients: [{ id: crypto.randomUUID(), food: egg(), grams: 100 }],
      steps: [],
    };
    const records: Record<string, unknown[]> = {
      diaryEntries: [
        { id: "a", date: "2026-10-01", meal: "lunch", grams: 30, food: oats(), createdAt: 5 },
        {
          kind: "recipe",
          id: crypto.randomUUID(),
          date: "2026-10-02",
          meal: "dinner",
          servings: 1.5,
          recipe: {
            source: "personal",
            recipeId,
            revision: 1,
            name: "Legacy",
            servings: 2,
            ingredients: [{ food: egg(), grams: 100 }],
          },
          createdAt: 6,
        },
      ],
      settings: [
        { id: "guest", goals: { kcal: 2000, protein: 1, carbs: 2, fat: 3 }, updatedAt: 6 },
      ],
      customFoods: [{ ...oats(), isCustom: true, createdAt: 7 }],
      savedUsdaFoods: [{ ...egg(), createdAt: 8 }],
      recipes: [{ ...recipe, id: recipeId, revision: 1, createdAt: 9, updatedAt: 9 }],
      meta: [
        { key: "initialization", seedVersion: 1, initializedAt: 4 },
        {
          key: "recipe-log-receipts",
          expiredThrough: 0,
          receipts: [
            {
              operation: { id: crypto.randomUUID(), issuedAt: 9 },
              signature: JSON.stringify({
                kind: "recipe-log",
                source: "personal",
                recipeId,
                revision: 1,
                date: "2026-10-02",
                meal: "dinner",
                servings: 1.5,
              }),
            },
          ],
        },
      ],
    };
    for (const [t, rows] of Object.entries(records)) await old.table(t).bulkAdd(rows);
    const dump = async (d: Dexie) =>
      Object.fromEntries(
        await Promise.all(
          Object.keys(records).map(async (k) => [k, JSON.stringify(await d.table(k).toArray())]),
        ),
      );
    const before = await dump(old);
    old.close();
    const { db, repo } = h.client();
    await repo.initializeGuest();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(await dump(db)).toEqual(fencedStoreDump(before));
    const snap = await repo.readSnapshot();
    expect(snap.entries.every((e) => e.measure === undefined)).toBe(true);
  });
});
