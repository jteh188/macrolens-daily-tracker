import { afterEach, describe, expect, it, vi } from "vitest";
import { createGuestRepository } from "./guest-repository";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import type { MacroLensDB } from "./db";
import { SCHEMA_VERSION } from "./db";
import { FOODS } from "@/data/fixtures";
import { pickFood } from "@/domain/food";
import type { FoodDiaryEntry } from "@/domain/types";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of dbs) db.close();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
async function setup() {
  const factory = makeTestFactory();
  const client = () => {
    const db = factory.open();
    dbs.push(db);
    return { db, repo: createGuestRepository(db, () => 1000) };
  };
  const a = client();
  await a.repo.initializeGuest();
  return { ...a, client };
}
const batch = (): FoodDiaryEntry[] =>
  [0, 1].map((i) => ({
    id: crypto.randomUUID(),
    date: "2026-11-07",
    meal: "lunch",
    grams: 56.69904625,
    measure: { quantity: 2, unit: "oz" },
    food: pickFood(FOODS[i]!),
  }));

describe("schema7 atomic ingredient snapshot logging", () => {
  it("persists independent precise food snapshots, no receipt/schema changes, identical concurrent retries", async () => {
    const { db, repo, client } = await setup();
    const rows = batch();
    const other = client();
    await other.repo.initializeGuest();
    await Promise.all([repo.addIngredientEntries(rows), other.repo.addIngredientEntries(rows)]);
    rows[0]!.food.per100g.kcal = 999;
    const saved = await db.diaryEntries.toArray();
    expect(saved).toHaveLength(2);
    expect(saved.find((entry) => entry.id === rows[0]!.id)).toMatchObject({
      grams: 56.69904625,
      measure: { quantity: 2, unit: "oz" },
      food: { per100g: { kcal: 379 } },
    });
    expect(SCHEMA_VERSION).toBe(7);
    expect(await db.meta.count()).toBe(1);
    expect(await db.customFoods.count()).toBe(0);
    expect(await db.savedUsdaFoods.count()).toBe(0);
    db.close();
    expect((await other.repo.readSnapshot()).entries).toHaveLength(2);
  });
  it("copies caller inputs before a queued write", async () => {
    const { db, repo } = await setup();
    const rows = batch();
    const saving = repo.addIngredientEntries(rows);
    rows[0]!.grams = 1;
    rows[0]!.food.name = "Changed";
    await saving;
    expect(await db.diaryEntries.get(rows[0]!.id)).toMatchObject({
      grams: 56.69904625,
      food: { name: "Rolled oats" },
    });
  });
  it("rolls back the first insert when the second fails, preserving existing diary", async () => {
    const { db, repo } = await setup();
    const prior = batch()[0]!;
    await repo.addEntry(prior);
    const original = db.diaryEntries.add.bind(db.diaryEntries);
    let calls = 0;
    vi.spyOn(db.diaryEntries, "add").mockImplementation((...args) => {
      if (++calls === 2) throw new Error("injected second write failure");
      return original(...args);
    });
    const rows = batch();
    await expect(repo.addIngredientEntries(rows)).rejects.toThrow("injected");
    expect((await db.diaryEntries.toArray()).map((e) => e.id)).toEqual([prior.id]);
    vi.restoreAllMocks();
    await repo.addIngredientEntries(rows);
    expect(await db.diaryEntries.count()).toBe(3);
  });
  it("rejects combined daily overflow atomically even when each ingredient alone is finite", async () => {
    const { db, repo } = await setup();
    const rows = batch();
    for (const row of rows) {
      row.grams = 100;
      delete row.measure;
      row.food.per100g.kcal = Number.MAX_VALUE * 0.6;
    }
    await expect(repo.addIngredientEntries(rows)).rejects.toThrow("too large");
    expect(await db.diaryEntries.count()).toBe(0);
  });
  it("rejects duplicates, empty/oversize batches, invalid nutrients, measures and mixed destinations", async () => {
    const { db, repo } = await setup();
    const same = batch()[0]!;
    for (const rows of [
      [],
      Array(31).fill(same),
      [same, same],
      [{ ...same, grams: NaN }],
      [{ ...same, measure: { quantity: 1, unit: "g" as const } }],
      [same, { ...batch()[1]!, date: "2026-11-08" }],
      [same, { ...batch()[1]!, meal: "dinner" as const }],
      [{ ...same, food: { ...same.food, per100g: { ...same.food.per100g, kcal: -1 } } }],
    ]) {
      await expect(repo.addIngredientEntries(rows)).rejects.toThrow();
    }
    expect(await db.diaryEntries.count()).toBe(0);
  });
  it("rejects partial overlap, changed retries and reused IDs without adding rows", async () => {
    const { db, repo } = await setup();
    const rows = batch();
    await repo.addEntry(rows[0]!);
    await expect(repo.addIngredientEntries(rows)).rejects.toThrow("Partial");
    expect(await db.diaryEntries.count()).toBe(1);
    await repo.addEntry(rows[1]!);
    const changed = batch();
    changed[0]!.id = rows[0]!.id;
    changed[0]!.food.name = "Different snapshot";
    await expect(repo.addIngredientEntries(changed)).rejects.toThrow("changed");
    expect(await db.diaryEntries.count()).toBe(2);
  });
  it.each(["delete", "clear"])(
    "never resurrects a committed batch after %s from another client",
    async (action) => {
      const { db, repo, client } = await setup();
      const rows = batch();
      await repo.addIngredientEntries(rows);
      const b = client();
      await b.repo.initializeGuest();
      if (action === "clear") await b.repo.clearGuestData();
      else await b.repo.removeEntry(rows[0]!.id);
      await expect(repo.addIngredientEntries(rows)).rejects.toThrow("deleted or cleared");
      expect(await db.diaryEntries.count()).toBe(action === "clear" ? 0 : 1);
    },
  );
  it("rejects retry after a normal diary edit and retains the edited value", async () => {
    const { db, repo } = await setup();
    const rows = batch();
    await repo.addIngredientEntries(rows);
    const expected = (await db.diaryEntries.get(rows[0]!.id))!;
    await repo.updateEntry({
      id: expected.id,
      expected,
      changes: { grams: 12, meal: "dinner", date: expected.date },
    });
    await expect(repo.addIngredientEntries(rows)).rejects.toThrow("changed");
    expect(await db.diaryEntries.get(expected.id)).toMatchObject({ grams: 12, meal: "dinner" });
  });
});

it.each(["manual", "usda"] as const)(
  "revalidates %s library snapshots in the batch transaction, while committed retries ignore later library deletion",
  async (source) => {
    const { db, repo } = await setup();
    const rows = batch();
    const row = rows[0]!;
    if (source === "manual") {
      row.food = { ...row.food, id: crypto.randomUUID(), isCustom: true };
      await db.customFoods.add({ ...row.food, isCustom: true, createdAt: 1 });
    } else {
      row.food = {
        ...row.food,
        id: "usda:123",
        source: { provider: "usda", fdcId: 123, dataType: "Foundation", retrievedAt: 1 },
      };
      await db.savedUsdaFoods.add({ ...row.food, createdAt: 1 });
    }
    const table = source === "manual" ? db.customFoods : db.savedUsdaFoods;
    const saved = (await table.get(row.food.id))!;
    await table.delete(row.food.id);
    await expect(
      repo.addIngredientEntries(rows, { sources: { [row.id]: source } }),
    ).rejects.toThrow("no longer available");
    expect(await db.diaryEntries.count()).toBe(0);
    if (source === "manual") await db.customFoods.put({ ...saved, isCustom: true });
    else await db.savedUsdaFoods.put(saved);
    const changed = structuredClone(rows);
    changed[0]!.food.name = "Stale corrected snapshot";
    await expect(
      repo.addIngredientEntries(changed, { sources: { [row.id]: source } }),
    ).rejects.toThrow("changed");
    expect(await db.diaryEntries.count()).toBe(0);
    await repo.addIngredientEntries(rows, { sources: { [row.id]: source } });
    await table.delete(row.food.id);
    await repo.addIngredientEntries(rows, { sources: { [row.id]: source } });
    expect(await db.diaryEntries.count()).toBe(2);
    expect(await table.count()).toBe(0);
  },
);
