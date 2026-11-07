import { SCHEMA_VERSION } from "./db";
import { afterEach, describe, expect, it, vi } from "vitest";
import Dexie, { liveQuery } from "dexie";
import { makeTestFactory, deleteTestDb, fencedStoreDump } from "@/test/test-db";
import { MacroLensDB } from "./db";
import { createGuestRepository } from "./guest-repository";
import type { SaveRecipeInput } from "./recipe-repository";
import type { Food, RecipeContent } from "@/domain/types";
import { recipeTotal } from "@/domain/nutrition";
import { DEFAULT_GOALS } from "@/data/fixtures";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
function first<T>(rows: T[]): T {
  const row = rows[0];
  if (row === undefined) throw new Error("Missing test row");
  return row;
}
const food = (): Food => ({
  id: crypto.randomUUID(),
  name: "Oats",
  brand: "Test brand",
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
});
const content = (): RecipeContent => ({
  name: "Disposable test recipe",
  description: "Exact precision",
  servings: 4,
  minutes: 0,
  ingredients: [{ id: crypto.randomUUID(), food: food(), grams: 200.12345 }],
  steps: ["Mix"],
});
function harness() {
  const factory = makeTestFactory();
  let time = 1000000;
  const client = () => {
    const db = factory.open();
    dbs.push(db);
    return { db, repo: createGuestRepository(db, () => time) };
  };
  const operation = () => ({ id: crypto.randomUUID(), issuedAt: ++time });
  const input = (): SaveRecipeInput => ({
    id: crypto.randomUUID(),
    expectedRevision: null,
    content: content(),
    operation: operation(),
  });
  return { ...factory, client, operation, input, setTime: (value: number) => (time = value) };
}
describe("personal recipe storage", () => {
  it("adds empty recipes upgrading populated v2, changing only marker compatibility", async () => {
    const h = harness();
    const old = new Dexie(h.name);
    old.version(1).stores({ diaryEntries: "id, date, [date+meal]", settings: "id", meta: "key" });
    old.version(2).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
    });
    const source: Food = {
      ...food(),
      id: "usda:169901",
      source: { provider: "usda", fdcId: 169901, dataType: "SR Legacy", retrievedAt: 123 },
    };
    const records = {
      diaryEntries: [
        {
          id: "legacy",
          food: source,
          grams: 12.3456,
          date: "2026-10-20",
          meal: "lunch",
          createdAt: 5,
        },
      ],
      settings: [
        {
          id: "guest",
          goals: { kcal: 1800.25, protein: 100.5, carbs: 210, fat: 70 },
          updatedAt: 6,
        },
      ],
      customFoods: [{ ...food(), isCustom: true, createdAt: 7 }],
      meta: [{ key: "initialization", seedVersion: 1, initializedAt: 4 }],
    };
    for (const [table, rows] of Object.entries(records)) await old.table(table).bulkAdd(rows);
    const before = Object.fromEntries(
      await Promise.all(
        Object.keys(records).map(async (k) => [k, JSON.stringify(await old.table(k).toArray())]),
      ),
    );
    old.close();
    const { db, repo } = h.client();
    await repo.initializeGuest();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(await db.recipes.count()).toBe(0);
    for (const [k, raw] of Object.entries(fencedStoreDump(before)))
      expect(JSON.stringify(await db.table(k).toArray())).toBe(raw);
  });
  it("saves and reopens full precision, independent rows, snapshots and metadata without totals", async () => {
    const h = harness();
    const a = h.client();
    await a.repo.initializeGuest();
    const input = h.input();
    input.content.ingredients.push({
      ...first(input.content.ingredients),
      id: crypto.randomUUID(),
      grams: 1.125,
    });
    const original = structuredClone(input.content);
    const p = a.repo.saveRecipe(input);
    first(input.content.ingredients).food.name = "Changed after selection";
    await p;
    const stored = await a.db.recipes.get(input.id);
    expect(stored).toMatchObject({
      ...original,
      revision: 1,
      createdAt: input.operation.issuedAt,
      updatedAt: input.operation.issuedAt,
    });
    expect(stored).not.toHaveProperty("totals");
    a.db.close();
    const b = h.client();
    await b.repo.initializeGuest();
    expect((await b.repo.readSnapshot()).recipes).toEqual([stored]);
    expect(await b.db.diaryEntries.count()).toBe(0);
    expect(await b.db.customFoods.count()).toBe(0);
  });
  it("deleting source food preserves recipe snapshot/totals, including provenance copies", async () => {
    const h = harness();
    const { db, repo } = h.client();
    await repo.initializeGuest();
    const f = { ...food(), isCustom: true as const };
    await repo.addEntry(
      { id: crypto.randomUUID(), food: f, grams: 10, date: "2026-10-26", meal: "lunch" },
      { saveToLibrary: true },
    );
    const input = h.input();
    first(input.content.ingredients).food = f;
    await repo.saveRecipe(input);
    const before = await db.recipes.get(input.id);
    await repo.removeCustomFood(f.id);
    expect(await db.recipes.get(input.id)).toEqual(before);
    if (!before) throw new Error("Recipe missing");
    expect(recipeTotal(before.ingredients)).toEqual(recipeTotal(input.content.ingredients));
    const sourced = h.input();
    first(sourced.content.ingredients).food = {
      ...food(),
      id: "usda:169901",
      source: { provider: "usda", fdcId: 169901, dataType: "SR Legacy", retrievedAt: 9 },
    };
    await repo.saveRecipe(sourced);
    expect((await db.recipes.get(sourced.id))?.ingredients[0]?.food.source).toEqual(
      first(sourced.content.ingredients).food.source,
    );
  });
  it("identical concurrent creates/edits/retries do not duplicate or increment twice; differing reuse rejects", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    await b.repo.initializeGuest();
    const input = h.input();
    await Promise.all([a.repo.saveRecipe(input), b.repo.saveRecipe(input)]);
    expect(await a.db.recipes.count()).toBe(1);
    const edit = {
      ...input,
      expectedRevision: 1,
      content: { ...input.content, servings: 2.5 },
      operation: h.operation(),
    };
    await Promise.all([a.repo.saveRecipe(edit), b.repo.saveRecipe(edit)]);
    await a.repo.saveRecipe(edit);
    expect((await a.db.recipes.get(input.id))?.revision).toBe(2);
    expect((await a.db.recipes.get(input.id))?.createdAt).toBe(input.operation.issuedAt);
    await expect(
      a.repo.saveRecipe({ ...edit, content: { ...edit.content, servings: 3 } }),
    ).rejects.toMatchObject({ name: "ValidationError" });
  });
  it("two-client stale edits and deletes conflict, deleted recipes never resurrect even on create retry", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    const input = h.input();
    await a.repo.saveRecipe(input);
    const edit = {
      ...input,
      expectedRevision: 1,
      content: { ...input.content, name: "New name" },
      operation: h.operation(),
    };
    await b.repo.saveRecipe(edit);
    await expect(a.repo.saveRecipe({ ...edit, operation: h.operation() })).rejects.toMatchObject({
      name: "RecipeConflictError",
    });
    await expect(
      a.repo.deleteRecipe({ id: input.id, expectedRevision: 1, operation: h.operation() }),
    ).rejects.toMatchObject({ name: "RecipeConflictError" });
    const del = { id: input.id, expectedRevision: 2, operation: h.operation() };
    await b.repo.deleteRecipe(del);
    await a.repo.deleteRecipe(del);
    await a.repo.saveRecipe(input);
    expect(await a.db.recipes.count()).toBe(0);
    await expect(
      a.repo.saveRecipe({ ...edit, expectedRevision: 2, operation: h.operation() }),
    ).rejects.toMatchObject({ name: "RecipeMissingError" });
  });
  it("injected save/receipt/delete failure rolls back recipe and operation together, retry works", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const input = h.input();
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.saveRecipe(input)).rejects.toThrow();
    expect(await db.recipes.count()).toBe(0);
    expect(await db.meta.get("recipe-receipts")).toBeUndefined();
    await repo.saveRecipe(input);
    const before = await db.recipes.get(input.id);
    vi.spyOn(db.recipes, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(
      repo.saveRecipe({ ...input, expectedRevision: 1, operation: h.operation() }),
    ).rejects.toThrow();
    expect(await db.recipes.get(input.id)).toEqual(before);
    const del = { id: input.id, expectedRevision: 1, operation: h.operation() };
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.deleteRecipe(del)).rejects.toThrow();
    expect(await db.recipes.get(input.id)).toEqual(before);
    await repo.deleteRecipe(del);
    expect(await db.recipes.count()).toBe(0);
  });
  it("isolated clear rolls back all collections on failure, then atomically clears without changing marker", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const input = h.input();
    await repo.saveRecipe(input);
    await repo.addEntry(
      {
        id: crypto.randomUUID(),
        food: { ...food(), isCustom: true },
        grams: 10,
        date: "2026-10-26",
        meal: "lunch",
      },
      { saveToLibrary: true },
    );
    await repo.saveGoals({ kcal: 1800, protein: 100, carbs: 200, fat: 70 });
    const before = await repo.readSnapshot(),
      marker = await db.meta.get("initialization");
    const receiptsBefore = await db.meta.get("recipe-receipts");
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("injected"));
    await expect(repo.clearGuestData()).rejects.toThrow();
    expect(await repo.readSnapshot()).toEqual(before);
    expect(await db.meta.get("recipe-receipts")).toEqual(receiptsBefore);
    await repo.clearGuestData();
    expect(await repo.readSnapshot()).toEqual({
      recipes: [],
      entries: [],
      customFoods: [],
      savedUsdaFoods: [],
      goals: DEFAULT_GOALS,
    });
    expect(await db.meta.get("initialization")).toEqual(marker);
    await expect(repo.saveRecipe(input)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.recipes.count()).toBe(0);
  });
  it("repeated clear after clock rollback never makes an expired create eligible again", async () => {
    const h = harness(),
      { db, repo } = h.client(),
      other = h.client();
    await repo.initializeGuest();
    const stale = h.input();
    h.setTime(2000000);
    await repo.clearGuestData();
    h.setTime(500000);
    await other.repo.clearGuestData();
    expect(await db.meta.get("recipe-receipts")).toEqual({
      key: "recipe-receipts",
      expiredThrough: 2000000,
      receipts: [],
    });
    h.setTime(1500000);
    await expect(other.repo.saveRecipe(stale)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.recipes.count()).toBe(0);
    h.setTime(2000001);
    await repo.saveRecipe(h.input());
    expect(await db.recipes.count()).toBe(1);
  });
  it("clear includes retained receipt timestamps when the clock rolls back", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const saved = h.input();
    await repo.saveRecipe(saved);
    h.setTime(500000);
    await repo.clearGuestData();
    expect(await db.meta.get("recipe-receipts")).toEqual({
      key: "recipe-receipts",
      expiredThrough: saved.operation.issuedAt,
      receipts: [],
    });
    h.setTime(saved.operation.issuedAt + 1);
    await expect(repo.saveRecipe(saved)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.recipes.count()).toBe(0);
  });
  it("clear rejects malformed recipe receipts and rolls back without discarding data", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    await repo.saveRecipe(h.input());
    await repo.saveGoals({ kcal: 1800, protein: 100, carbs: 200, fat: 70 });
    const recipes = await db.recipes.toArray(),
      settings = await db.settings.toArray(),
      marker = await db.meta.get("initialization");
    const invalid = { key: "recipe-receipts" as const, expiredThrough: -1, receipts: [] };
    await db.meta.put(invalid);
    await expect(repo.clearGuestData()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.recipes.toArray()).toEqual(recipes);
    expect(await db.settings.toArray()).toEqual(settings);
    expect(await db.meta.get("initialization")).toEqual(marker);
    expect(await db.meta.get("recipe-receipts")).toEqual(invalid);
  });
  it("malformed recipes and receipts produce safe integrity errors with no reset", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const input = h.input();
    await repo.saveRecipe(input);
    await db.recipes.update(input.id, { servings: 0 });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.recipes.count()).toBe(1);
    await db.recipes.update(input.id, { servings: 4 });
    await db.meta.put({
      key: "recipe-receipts",
      expiredThrough: 0,
      receipts: [{ operation: h.operation(), signature: "not a canonical recipe request" }],
    });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    await db.meta.put({ key: "recipe-receipts", expiredThrough: -1, receipts: [] });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.recipes.count()).toBe(1);
  });
  it("bounds receipt metadata at 64 and rejects expired replay without resurrection", async () => {
    const h = harness(),
      { db, repo } = h.client();
    await repo.initializeGuest();
    const first = h.input();
    await repo.saveRecipe(first);
    await repo.deleteRecipe({ id: first.id, expectedRevision: 1, operation: h.operation() });
    for (let i = 0; i < 65; i++) await repo.saveRecipe(h.input());
    const book = await db.meta.get("recipe-receipts");
    if (book?.key !== "recipe-receipts") throw new Error("No receipts");
    expect(book.receipts.length).toBe(64);
    await expect(repo.saveRecipe(first)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.recipes.get(first.id)).toBeUndefined();
  });
  it("live query observes another client's committed recipe", async () => {
    const h = harness(),
      a = h.client(),
      b = h.client();
    await a.repo.initializeGuest();
    const input = h.input();
    await new Promise<void>((resolve, reject) => {
      const sub = liveQuery(() => a.repo.readSnapshot()).subscribe({
        next: (s) => {
          if (s.recipes.some((r) => r.id === input.id)) {
            sub.unsubscribe();
            resolve();
          }
        },
        error: reject,
      });
      void b.repo.saveRecipe(input).catch(reject);
    });
    expect(first((await a.repo.readSnapshot()).recipes).id).toBe(input.id);
  });
});
