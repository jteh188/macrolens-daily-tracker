import { SCHEMA_VERSION } from "./db";
import Dexie, { liveQuery } from "dexie";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTestFactory, deleteTestDb, fencedStoreDump } from "@/test/test-db";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { pickFood } from "@/domain/food";
import { recipeTotal, totalForEntries } from "@/domain/nutrition";
import type { Food } from "@/domain/types";
import type { MacroLensDB } from "./db";
import { createGuestRepository } from "./guest-repository";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
const food = (id = 170899): Food => ({
  id: `usda:${id}`,
  name: "Disposable USDA oats",
  brand: "Test brand",
  defaultServingGrams: 40.12345,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
  source: { provider: "usda", fdcId: id, dataType: "SR Legacy", retrievedAt: 12345 },
});
function harness() {
  const factory = makeTestFactory();
  let time = 1_000_000;
  const client = () => {
    const db = factory.open();
    dbs.push(db);
    return { db, repo: createGuestRepository(db, () => time) };
  };
  return {
    ...factory,
    client,
    op: () => ({ id: crypto.randomUUID(), issuedAt: ++time }),
    advance: (n: number) => {
      time += n;
    },
  };
}
const log = (f: Food) => ({
  entryId: crypto.randomUUID(),
  foodId: f.id,
  library: "usda" as const,
  date: "2026-10-29",
  meal: "lunch" as const,
  grams: 200,
});

describe("saved USDA foods", () => {
  it("two fresh concurrent saves of one FDC ID commit a single first snapshot", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    const f = food();
    const results = await Promise.all([
      a.repo.saveUsdaFood({ food: f, operation: h.op() }),
      b.repo.saveUsdaFood({ food: f, operation: h.op() }),
    ]);
    expect(results.sort()).toEqual(["already-saved", "saved"]);
    expect(await a.db.savedUsdaFoods.count()).toBe(1);
    const saved = await a.db.savedUsdaFoods.get(f.id);
    expect(saved && pickFood(saved)).toEqual(f);
    const book = await a.db.meta.get("saved-food-receipts");
    if (book?.key !== "saved-food-receipts") throw new Error("Missing receipts");
    expect(book.receipts).toHaveLength(2);
  });
  it("legacy v3 upgrade adds an empty USDA store, changing only marker compatibility", async () => {
    const h = harness(),
      old = new Dexie(h.name);
    old.version(1).stores({ diaryEntries: "id, date, [date+meal]", settings: "id", meta: "key" });
    old.version(2).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
    });
    old.version(3).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
    });
    const f = food();
    const manual = {
      id: crypto.randomUUID(),
      name: f.name,
      brand: f.brand,
      defaultServingGrams: f.defaultServingGrams,
      per100g: f.per100g,
      isCustom: true,
      createdAt: 50,
    };
    const rows = {
      diaryEntries: [
        {
          id: "legacy-entry",
          food: f,
          grams: 200.12345,
          date: "2026-10-28",
          meal: "lunch",
          createdAt: 1,
        },
      ],
      settings: [
        {
          id: "guest",
          goals: { kcal: 1999.5, protein: 110.25, carbs: 240, fat: 70 },
          updatedAt: 2,
        },
      ],
      meta: [{ key: "initialization", seedVersion: 1, initializedAt: 3 }],
      customFoods: [manual],
      recipes: [
        {
          id: crypto.randomUUID(),
          name: "Legacy recipe",
          description: "",
          servings: 4.5,
          minutes: 0,
          ingredients: [{ id: crypto.randomUUID(), food: f, grams: 200.12345 }],
          steps: ["Mix"],
          revision: 2,
          createdAt: 4,
          updatedAt: 5,
        },
      ],
    };
    for (const [key, records] of Object.entries(rows)) await old.table(key).bulkAdd(records);
    const before = Object.fromEntries(
      await Promise.all(
        Object.keys(rows).map(async (key) => [key, JSON.stringify(await old.table(key).toArray())]),
      ),
    );
    old.close();
    const { db, repo } = h.client();
    await repo.initializeGuest();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(await db.savedUsdaFoods.count()).toBe(0);
    for (const [key, value] of Object.entries(fencedStoreDump(before)))
      expect(JSON.stringify(await db.table(key).toArray())).toBe(value);
    expect(db.table("savedUsdaFoods").schema.primKey.name).toBe("id");
  });
  it("concurrent saves retain one first immutable full snapshot; different IDs and manual names remain independent", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    const f = food(),
      first = { food: f, operation: h.op() };
    expect(await a.repo.saveUsdaFood(first)).toBe("saved");
    const original = await a.db.savedUsdaFoods.get(f.id);
    const changed = {
      ...f,
      brand: "Later",
      per100g: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
      source: {
        ...f.source,
        provider: "usda" as const,
        fdcId: 170899,
        dataType: "SR Legacy" as const,
        retrievedAt: 99999,
      },
    };
    expect(
      await Promise.all([
        a.repo.saveUsdaFood({ food: changed, operation: h.op() }),
        b.repo.saveUsdaFood({ food: changed, operation: h.op() }),
      ]),
    ).toEqual(["already-saved", "already-saved"]);
    expect(await a.db.savedUsdaFoods.get(f.id)).toEqual(original);
    await a.repo.saveUsdaFood({ food: food(170900), operation: h.op() });
    const manual: Food = {
      id: crypto.randomUUID(),
      name: f.name,
      defaultServingGrams: 40,
      per100g: f.per100g,
      isCustom: true,
    };
    await a.repo.addEntry(
      { id: crypto.randomUUID(), food: manual, date: "2026-10-29", meal: "lunch", grams: 40 },
      { saveToLibrary: true },
    );
    expect(await a.db.savedUsdaFoods.count()).toBe(2);
    expect(await a.db.customFoods.count()).toBe(1);
    expect(original?.source).toEqual(f.source);
    expect(original?.isCustom).toBeUndefined();
    expect(await a.repo.saveUsdaFood(first)).toBe("saved");
    await expect(a.repo.saveUsdaFood({ ...first, food: changed })).rejects.toMatchObject({
      name: "ValidationError",
    });
  });
  it("save is independent, persisted at full precision without totals and reusable through repository snapshots", async () => {
    const h = harness(),
      a = h.client();
    await a.repo.initializeGuest();
    const f = food();
    await a.repo.saveUsdaFood({ food: f, operation: h.op() });
    expect(await a.db.diaryEntries.count()).toBe(0);
    expect(await a.db.recipes.count()).toBe(0);
    expect(await a.db.customFoods.count()).toBe(0);
    a.db.close();
    const b = h.client();
    await b.repo.initializeGuest();
    const saved = (await b.repo.readSnapshot()).savedUsdaFoods[0];
    expect(saved && pickFood(saved)).toEqual(f);
    expect(saved).not.toHaveProperty("totals");
    const input = log(f);
    await b.repo.logSavedFood(input);
    const recipeId = crypto.randomUUID();
    await b.repo.saveRecipe({
      id: recipeId,
      expectedRevision: null,
      content: {
        name: "Copy",
        description: "",
        servings: 4,
        minutes: 0,
        ingredients: [{ id: crypto.randomUUID(), food: f, grams: 200 }],
        steps: [],
      },
      operation: h.op(),
    });
    await b.repo.deleteUsdaFood({ id: f.id, operation: h.op() });
    expect(totalForEntries((await b.repo.readSnapshot()).entries)).toEqual({
      kcal: 760,
      protein: 26,
      carbs: 120,
      fat: 14,
    });
    const recipe = await b.db.recipes.get(recipeId);
    expect(recipe && recipeTotal(recipe.ingredients)).toEqual({
      kcal: 760,
      protein: 26,
      carbs: 120,
      fat: 14,
    });
    await b.repo.logSavedFood(input); // committed retry does not recreate library item
    await expect(b.repo.logSavedFood(log(f))).rejects.toMatchObject({ name: "FoodMissingError" });
    expect(await b.db.savedUsdaFoods.count()).toBe(0);
    expect(await b.db.diaryEntries.count()).toBe(1);
  });
  it("save/delete retries never resurrect after deletion, but a new deliberate save is allowed", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const f = food(),
      save = { food: f, operation: h.op() };
    await repo.saveUsdaFood(save);
    const del = { id: f.id, operation: h.op() };
    await repo.deleteUsdaFood(del);
    await repo.saveUsdaFood(save);
    await repo.deleteUsdaFood(del);
    expect(await db.savedUsdaFoods.count()).toBe(0);
    await repo.saveUsdaFood({ food: f, operation: h.op() });
    await repo.deleteUsdaFood(del);
    expect(await db.savedUsdaFoods.count()).toBe(1);
    await expect(repo.deleteUsdaFood({ ...del, id: "usda:170900" })).rejects.toMatchObject({
      name: "ValidationError",
    });
    await expect(
      repo.deleteUsdaFood({ id: f.id, operation: save.operation }),
    ).rejects.toMatchObject({ name: "ValidationError" });
  });
  it("save and receipt failures roll back atomically, retaining operation for retry", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const input = { food: food(), operation: h.op() };
    vi.spyOn(db.savedUsdaFoods, "add").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.saveUsdaFood(input)).rejects.toThrow();
    expect(await db.meta.get("saved-food-receipts")).toBeUndefined();
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.saveUsdaFood(input)).rejects.toThrow();
    expect(await db.savedUsdaFoods.count()).toBe(0);
    expect(await db.meta.get("saved-food-receipts")).toBeUndefined();
    await repo.saveUsdaFood(input);
    expect(await db.savedUsdaFoods.count()).toBe(1);
  });
  it("delete and receipt failures retain the record and old receipts", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const f = food();
    await repo.saveUsdaFood({ food: f, operation: h.op() });
    const before = await db.savedUsdaFoods.get(f.id),
      receipts = await db.meta.get("saved-food-receipts"),
      del = { id: f.id, operation: h.op() };
    vi.spyOn(db.savedUsdaFoods, "delete").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.deleteUsdaFood(del)).rejects.toThrow();
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.deleteUsdaFood(del)).rejects.toThrow();
    expect(await db.savedUsdaFoods.get(f.id)).toEqual(before);
    expect(await db.meta.get("saved-food-receipts")).toEqual(receipts);
    await repo.deleteUsdaFood(del);
    expect(await db.savedUsdaFoods.count()).toBe(0);
  });
  it("clear failure rolls back all collections and receipt books; successful clear retains marker and rejects old saves", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const f = food(),
      save = { food: f, operation: h.op() };
    await repo.saveUsdaFood(save);
    await repo.logSavedFood(log(f));
    await repo.addEntry(
      {
        id: crypto.randomUUID(),
        food: {
          id: crypto.randomUUID(),
          name: "Manual",
          per100g: f.per100g,
          defaultServingGrams: 40,
          isCustom: true,
        },
        date: "2026-10-29",
        meal: "lunch",
        grams: 40,
      },
      { saveToLibrary: true },
    );
    await repo.saveRecipe({
      id: crypto.randomUUID(),
      expectedRevision: null,
      content: {
        name: "Clear test",
        description: "",
        servings: 4,
        minutes: 0,
        ingredients: [{ id: crypto.randomUUID(), food: f, grams: 200 }],
        steps: [],
      },
      operation: h.op(),
    });
    await repo.saveGoals({ kcal: 1800, protein: 100, carbs: 200, fat: 70 });
    const snapshot = await repo.readSnapshot(),
      meta = await db.meta.toArray(),
      marker = await db.meta.get("initialization");
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.clearGuestData()).rejects.toThrow();
    expect(await repo.readSnapshot()).toEqual(snapshot);
    expect(await db.meta.toArray()).toEqual(meta);
    await repo.clearGuestData();
    expect(await repo.readSnapshot()).toEqual({
      entries: [],
      customFoods: [],
      recipes: [],
      savedUsdaFoods: [],
      goals: DEFAULT_GOALS,
    });
    expect(await db.meta.get("initialization")).toEqual(marker);
    await expect(repo.saveUsdaFood(save)).rejects.toMatchObject({ name: "ValidationError" });
    await repo.saveUsdaFood({ food: f, operation: h.op() });
    expect(await db.savedUsdaFoods.count()).toBe(1);
  });
  it("bounds receipts at 64, rejects evicted and expired attempts, preserves recipe receipts", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const save = { food: food(), operation: h.op() };
    await repo.saveUsdaFood(save);
    await repo.deleteUsdaFood({ id: save.food.id, operation: h.op() });
    for (let i = 0; i < 65; i++)
      await repo.saveUsdaFood({ food: food(200000 + i), operation: h.op() });
    const book = await db.meta.get("saved-food-receipts");
    if (book?.key !== "saved-food-receipts") throw new Error("Missing book");
    expect(book.receipts).toHaveLength(64);
    await expect(repo.saveUsdaFood(save)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.savedUsdaFoods.get(save.food.id)).toBeUndefined();
    const expired = { food: food(300000), operation: h.op() };
    h.advance(24 * 60 * 60 * 1000 + 1);
    await expect(repo.saveUsdaFood(expired)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.meta.get("recipe-receipts")).toBeUndefined();
  });
  it("rejects incomplete foods, custom flags, invalid provenance, future operations and malformed stored data without reset", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const f = food();
    for (const invalid of [
      { ...f, source: undefined },
      { ...f, isCustom: true },
      { ...f, isCustom: false },
      { ...f, per100g: { ...f.per100g, fat: NaN } },
      { ...f, source: { ...f.source, fdcId: 1 } },
    ]) {
      await expect(
        repo.saveUsdaFood({ food: invalid as Food, operation: h.op() }),
      ).rejects.toMatchObject({ name: "ValidationError" });
    }
    await expect(
      repo.saveUsdaFood({ food: f, operation: { id: crypto.randomUUID(), issuedAt: 9_000_000 } }),
    ).rejects.toMatchObject({ name: "ValidationError" });
    await repo.saveUsdaFood({
      food: { ...f, per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 } },
      operation: h.op(),
    });
    await db.savedUsdaFoods.update(f.id, { createdAt: -1 });
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.savedUsdaFoods.count()).toBe(1);
    await db.savedUsdaFoods.update(f.id, { createdAt: 1 });
    await db.meta.put({
      key: "saved-food-receipts",
      expiredThrough: 0,
      receipts: [{ operation: h.op(), signature: "arbitrary", result: "saved" }],
    });
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.savedUsdaFoods.count()).toBe(1);
  });
  it("live queries reflect committed cross-client saving and deletion", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    const f = food();
    const watch = (count: number) =>
      new Promise<void>((resolve, reject) => {
        const sub = liveQuery(() => a.repo.readSnapshot()).subscribe({
          next: (s) => {
            if (s.savedUsdaFoods.length === count) {
              sub.unsubscribe();
              resolve();
            }
          },
          error: reject,
        });
      });
    const added = watch(1);
    await b.repo.saveUsdaFood({ food: f, operation: h.op() });
    await added;
    const removed = watch(0);
    await b.repo.deleteUsdaFood({ id: f.id, operation: h.op() });
    await removed;
  });
});
