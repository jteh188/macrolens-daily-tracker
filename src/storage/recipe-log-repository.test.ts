import { SCHEMA_VERSION } from "./db";
import { afterEach, describe, expect, it, vi } from "vitest";
import Dexie from "dexie";
import { makeTestFactory, deleteTestDb, fencedStoreDump } from "@/test/test-db";
import type { MacroLensDB, RecipeEntryRecord } from "./db";
import { createGuestRepository, describeStorageError } from "./guest-repository";
import type { LogRecipeInput } from "./recipe-log-repository";
import type { Food, RecipeContent } from "@/domain/types";
import { entryNutrients, totalForEntries } from "@/domain/nutrition";
import { RECIPES } from "@/data/fixtures";
import { pickFood } from "@/domain/food";
import { normalizeRecipe } from "@/domain/recipes";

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
  defaultServingGrams: 50,
  per100g: { kcal: 140, protein: 12, carbs: 1, fat: 10 },
  source: { provider: "usda", fdcId: 171287, dataType: "SR Legacy", retrievedAt: 99 },
});
const content = (): RecipeContent => ({
  name: "M27 test recipe",
  description: "",
  servings: 4,
  minutes: 0,
  ingredients: [
    { id: crypto.randomUUID(), food: oats(), grams: 200 },
    { id: crypto.randomUUID(), food: egg(), grams: 100 },
  ],
  steps: [],
});

function harness() {
  const factory = makeTestFactory();
  let time = 10_000_000;
  const client = () => {
    const db = factory.open();
    dbs.push(db);
    return { db, repo: createGuestRepository(db, () => time) };
  };
  const operation = () => ({ id: crypto.randomUUID(), issuedAt: ++time });
  const advance = (ms: number) => (time += ms);
  return { ...factory, client, operation, advance };
}

async function withRecipe(h: ReturnType<typeof harness>) {
  const c = h.client();
  await c.repo.initializeGuest();
  const id = crypto.randomUUID();
  await c.repo.saveRecipe({
    id,
    expectedRevision: null,
    content: content(),
    operation: h.operation(),
  });
  const log = (over: Partial<LogRecipeInput> = {}): LogRecipeInput =>
    ({
      source: "personal",
      recipeId: id,
      expectedRevision: 1,
      operation: h.operation(),
      date: "2026-10-29",
      meal: "lunch",
      servings: 1.5,
      ...over,
    }) as LogRecipeInput;
  return { ...c, id, log };
}
const rec = async (db: MacroLensDB, id: string) =>
  (await db.diaryEntries.get(id)) as RecipeEntryRecord | undefined;

describe("recipe diary logging", () => {
  it("logs servings with a frozen snapshot and exact nutrition", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await s.repo.logRecipe(input);
    const r = await rec(s.db, input.operation.id);
    expect(r).toMatchObject({ kind: "recipe", servings: 1.5, meal: "lunch", date: "2026-10-29" });
    expect(r).not.toHaveProperty("grams");
    expect(r).not.toHaveProperty("food");
    expect(r!.recipe).toMatchObject({
      source: "personal",
      recipeId: s.id,
      revision: 1,
      servings: 4,
    });
    expect(r!.recipe.ingredients[1]!.food.source?.fdcId).toBe(171287);
    expect(entryNutrients(r!)).toEqual({ kcal: 337.5, protein: 14.25, carbs: 45.375, fat: 9 });
    await s.repo.addEntry({
      id: "food-1",
      date: "2026-10-29",
      meal: "lunch",
      grams: 50,
      food: oats(),
    });
    const snap = await s.repo.readSnapshot();
    expect(totalForEntries(snap.entries).kcal).toBe(337.5 + 190);
  });

  it("history ignores later source edits, deletion and library deletion", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await s.repo.logRecipe(input);
    const before = JSON.stringify(await rec(s.db, input.operation.id));
    const changed = { ...content(), name: "Renamed", servings: 1 };
    await s.repo.saveRecipe({
      id: s.id,
      expectedRevision: 1,
      content: changed,
      operation: h.operation(),
    });
    expect(JSON.stringify(await rec(s.db, input.operation.id))).toBe(before);
    await s.repo.deleteRecipe({ id: s.id, expectedRevision: 2, operation: h.operation() });
    expect(JSON.stringify(await rec(s.db, input.operation.id))).toBe(before);
    expect((await s.repo.readSnapshot()).entries).toHaveLength(1);
  });

  it("stale revision conflicts and deleted source is missing; nothing is written", async () => {
    const h = harness();
    const s = await withRecipe(h);
    await s.repo.saveRecipe({
      id: s.id,
      expectedRevision: 1,
      content: content(),
      operation: h.operation(),
    });
    const stale = s.log();
    expect(describeStorageError(await s.repo.logRecipe(stale).catch((e) => e)).kind).toBe(
      "conflict",
    );
    await s.repo.deleteRecipe({ id: s.id, expectedRevision: 2, operation: h.operation() });
    const gone = s.log({ expectedRevision: 2 } as Partial<LogRecipeInput>);
    expect(describeStorageError(await s.repo.logRecipe(gone).catch((e) => e)).kind).toBe("missing");
    expect(await s.db.diaryEntries.count()).toBe(0);
  });

  it("committed retry succeeds after the source changed or was deleted, without duplicates", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await Promise.all([s.repo.logRecipe(input), s.repo.logRecipe(input)]);
    await s.repo.saveRecipe({
      id: s.id,
      expectedRevision: 1,
      content: content(),
      operation: h.operation(),
    });
    await s.repo.logRecipe(input);
    await s.repo.deleteRecipe({ id: s.id, expectedRevision: 2, operation: h.operation() });
    await s.repo.logRecipe(input);
    expect(await s.db.diaryEntries.count()).toBe(1);
  });

  it("reusing an operation with a different payload is rejected", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await s.repo.logRecipe(input);
    const err = await s.repo.logRecipe({ ...input, servings: 2 }).catch((e) => e);
    expect(describeStorageError(err).kind).toBe("validation");
    expect((await rec(s.db, input.operation.id))!.servings).toBe(1.5);
  });

  it("deleted entries and cleared data are never recreated by a stale retry", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const a = s.log();
    await s.repo.logRecipe(a);
    await s.repo.removeEntry(a.operation.id);
    await s.repo.logRecipe(a);
    expect(await s.db.diaryEntries.count()).toBe(0);
    const s2 = await withRecipe(h);
    const b = s2.log();
    await s2.repo.logRecipe(b);
    await s2.repo.clearGuestData();
    const err = await s2.repo.logRecipe(b).catch((e) => e);
    expect(describeStorageError(err).kind).toBe("validation");
    expect(await s2.db.diaryEntries.count()).toBe(0);
    expect(await s2.db.meta.get("initialization")).toBeDefined();
  });

  it("expired operations are rejected; a fresh deliberate log is allowed", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const old = s.log();
    h.advance(25 * 60 * 60 * 1000);
    expect(describeStorageError(await s.repo.logRecipe(old).catch((e) => e)).kind).toBe(
      "validation",
    );
    await s.repo.logRecipe(s.log());
    expect(await s.db.diaryEntries.count()).toBe(1);
  });

  it("bounds log receipts and rejects evicted retries without resurrecting entries", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const recipeBook = await s.db.meta.get("recipe-receipts");
    const first = s.log();
    await s.repo.logRecipe(first);
    await s.repo.removeEntry(first.operation.id);
    for (let i = 0; i < 64; i++) await s.repo.logRecipe(s.log());
    const book = await s.db.meta.get("recipe-log-receipts");
    if (book?.key !== "recipe-log-receipts") throw new Error("Missing log receipts");
    expect(book.receipts).toHaveLength(64);
    expect(book.expiredThrough).toBeGreaterThanOrEqual(first.operation.issuedAt);
    await expect(s.repo.logRecipe(first)).rejects.toMatchObject({ name: "ValidationError" });
    expect(await s.db.diaryEntries.get(first.operation.id)).toBeUndefined();
    expect(await s.db.diaryEntries.count()).toBe(64);
    expect(await s.db.meta.get("recipe-receipts")).toEqual(recipeBook);
  });

  it("rejects malformed receipt source identities and revisions without altering diary history", async () => {
    const h = harness();
    const s = await withRecipe(h);
    await s.repo.logRecipe(s.log());
    const book = await s.db.meta.get("recipe-log-receipts");
    if (book?.key !== "recipe-log-receipts") throw new Error("Missing log receipts");
    const before = await s.db.diaryEntries.toArray();
    const original = book.receipts[0]!;
    for (const patch of [
      { revision: 0 },
      { revision: -1 },
      { revision: 1.5 },
      { recipeId: "not-a-personal-uuid" },
      { source: "example", revision: 1 },
      { source: "example", recipeId: "", revision: null },
    ]) {
      const malformed = structuredClone(book);
      malformed.receipts[0]!.signature = JSON.stringify({
        ...JSON.parse(original.signature),
        ...patch,
      });
      await s.db.meta.put(malformed);
      await expect(s.repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
      expect(await s.db.diaryEntries.toArray()).toEqual(before);
    }
  });

  it("two clients logging concurrently both survive", async () => {
    const h = harness();
    const a = await withRecipe(h);
    const b = h.client();
    const x = a.log(),
      y = a.log({ servings: 0.5 });
    await Promise.all([a.repo.logRecipe(x), b.repo.logRecipe(y)]);
    expect(await a.db.diaryEntries.count()).toBe(2);
  });

  it("logs bundled examples from the app's own snapshot, never seeding examples", async () => {
    const h = harness();
    const c = h.client();
    await c.repo.initializeGuest();
    const ex = RECIPES[0]!;
    const op = h.operation();
    await c.repo.logRecipe({
      source: "example",
      recipeId: ex.id,
      operation: op,
      date: "2026-10-29",
      meal: "dinner",
      servings: 2.25,
    });
    const r = await rec(c.db, op.id);
    expect(r!.recipe).toMatchObject({
      source: "example",
      recipeId: ex.id,
      revision: null,
      name: ex.name,
    });
    expect(await c.db.recipes.count()).toBe(0);
    const err = await c.repo
      .logRecipe({
        source: "example",
        recipeId: "nope",
        operation: h.operation(),
        date: "2026-10-29",
        meal: "dinner",
        servings: 1,
      })
      .catch((e) => e);
    expect(describeStorageError(err).kind).toBe("missing");
  });

  it("rejects invalid servings, dates and meals before writing", async () => {
    const h = harness();
    const s = await withRecipe(h);
    for (const over of [
      { servings: 0 },
      { servings: -1 },
      { servings: NaN },
      { servings: Infinity },
      { servings: 1001 },
      { date: "2026-13-01" },
      { meal: "brunch" },
    ])
      await expect(s.repo.logRecipe(s.log(over as Partial<LogRecipeInput>))).rejects.toThrow();
    expect(await s.db.diaryEntries.count()).toBe(0);
  });

  it("input mutation after queuing cannot change the write", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    const p = s.repo.logRecipe(input);
    input.servings = 900;
    input.operation.id = crypto.randomUUID();
    await p;
    expect((await s.db.diaryEntries.toArray())[0]!.kind).toBe("recipe");
    expect(((await s.db.diaryEntries.toArray())[0] as RecipeEntryRecord).servings).toBe(1.5);
  });

  it("a failing receipt write rolls back the entry", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const spy = vi.spyOn(s.db.meta, "put").mockRejectedValueOnce(new Error("boom"));
    await expect(s.repo.logRecipe(s.log())).rejects.toThrow();
    spy.mockRestore();
    expect(await s.db.diaryEntries.count()).toBe(0);
  });
});

describe("editing recipe entries", () => {
  it("edits servings/date/meal only, preserving id, createdAt and snapshot", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await s.repo.logRecipe(input);
    const expected = (await rec(s.db, input.operation.id))!;
    const changes = { servings: 0.5, meal: "dinner" as const, date: "2026-10-30" };
    await s.repo.updateEntry({ id: expected.id, expected, changes });
    await s.repo.updateEntry({ id: expected.id, expected, changes }); // safe retry
    const after = (await rec(s.db, expected.id))!;
    expect(after).toEqual({ ...expected, ...changes });
    expect(entryNutrients(after)).toEqual({ kcal: 112.5, protein: 4.75, carbs: 15.125, fat: 3 });
    await expect(
      s.repo.updateEntry({
        id: expected.id,
        expected: after,
        changes: { grams: 5, meal: "lunch", date: "2026-10-30" },
      }),
    ).rejects.toThrow();
  });

  it("conflicts on concurrent edits and never recreates a deleted entry", async () => {
    const h = harness();
    const s = await withRecipe(h);
    const input = s.log();
    await s.repo.logRecipe(input);
    const expected = (await rec(s.db, input.operation.id))!;
    const other = h.client();
    await other.repo.updateEntry({
      id: expected.id,
      expected,
      changes: { servings: 3, meal: "lunch", date: expected.date },
    });
    const err = await s.repo
      .updateEntry({
        id: expected.id,
        expected,
        changes: { servings: 2, meal: "lunch", date: expected.date },
      })
      .catch((e) => e);
    expect(describeStorageError(err).kind).toBe("conflict");
    expect((await rec(s.db, expected.id))!.servings).toBe(3);
    await s.repo.removeEntry(expected.id);
    const gone = await s.repo
      .updateEntry({
        id: expected.id,
        expected,
        changes: { servings: 2, meal: "lunch", date: expected.date },
      })
      .catch((e) => e);
    expect(describeStorageError(gone).kind).toBe("missing");
    expect(await s.db.diaryEntries.count()).toBe(0);
  });
});

describe("legacy v4 compatibility", () => {
  it("upgrades populated v4 preserving bytes except the compatibility marker; kindless entries stay valid", async () => {
    const h = harness();
    const old = new Dexie(h.name);
    old.version(4).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
      savedUsdaFoods: "id",
    });
    const usda = egg();
    const recipeId = crypto.randomUUID();
    const recipe = normalizeRecipe(content()).value!;
    const records = {
      diaryEntries: [
        {
          id: "legacy",
          food: usda,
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
      customFoods: [{ ...oats(), isCustom: true, createdAt: 7 }],
      savedUsdaFoods: [{ ...usda, createdAt: 8 }],
      recipes: [{ ...recipe, id: recipeId, revision: 1, createdAt: 9, updatedAt: 9 }],
      meta: [
        { key: "initialization", seedVersion: 1, initializedAt: 4 },
        {
          key: "recipe-receipts",
          expiredThrough: 0,
          receipts: [
            {
              operation: { id: crypto.randomUUID(), issuedAt: 9 },
              signature: JSON.stringify({
                kind: "save",
                id: recipeId,
                revision: null,
                content: recipe,
              }),
            },
          ],
        },
        {
          key: "saved-food-receipts",
          expiredThrough: 0,
          receipts: [
            {
              operation: { id: crypto.randomUUID(), issuedAt: 8 },
              signature: JSON.stringify({ kind: "save", food: pickFood(usda) }),
              result: "saved",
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
    expect(snap.entries[0]).not.toHaveProperty("kind");
    expect(snap.recipes).toEqual(records.recipes);
  });

  it("malformed recipe entries raise an integrity error without deleting anything", async () => {
    const h = harness();
    const s = await withRecipe(h);
    await s.db.diaryEntries.put({
      kind: "recipe",
      id: "bad",
      date: "2026-10-29",
      meal: "lunch",
      servings: 1,
      recipe: {
        source: "personal",
        recipeId: s.id,
        revision: 1,
        name: "x",
        servings: 0,
        ingredients: [],
      },
      createdAt: 1,
    } as RecipeEntryRecord);
    await s.db.diaryEntries.put({ kind: "mystery", id: "odd", createdAt: 1 } as never);
    expect(describeStorageError(await s.repo.readSnapshot().catch((e) => e)).kind).toBe(
      "integrity",
    );
    expect(await s.db.diaryEntries.count()).toBe(2);
  });
});

it("rejects recipe logging that overflows the day without committing a receipt", async () => {
  const h = harness();
  const s = await withRecipe(h);
  const r = content();
  r.servings = 1;
  r.ingredients = [
    {
      id: crypto.randomUUID(),
      food: { ...oats(), per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 } },
      grams: 100,
    },
  ];
  await s.repo.saveRecipe({ id: s.id, expectedRevision: 1, content: r, operation: h.operation() });
  const input = s.log({ expectedRevision: 2, servings: 1 });
  await s.repo.logRecipe(input);
  const book = await s.db.meta.get("recipe-log-receipts");
  await expect(s.repo.logRecipe({ ...input, operation: h.operation() })).rejects.toMatchObject({
    name: "ValidationError",
  });
  expect(await s.db.diaryEntries.count()).toBe(1);
  expect(await s.db.meta.get("recipe-log-receipts")).toEqual(book);
});
