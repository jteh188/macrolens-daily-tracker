import { afterEach, describe, expect, it } from "vitest";
import { asFood } from "@/test/entries";
import type { Food } from "@/domain/types";
import { normalizeDetail } from "@/domain/usda";
import type { MacroLensDB } from "./db";
import { createGuestRepository } from "./guest-repository";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import srLegacy from "@/test/fixtures/usda/detail-170899.json";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await deleteTestDb(db).catch(() => undefined);
});
async function setup() {
  const db = makeTestFactory().open();
  dbs.push(db);
  let t = 1000;
  const repo = createGuestRepository(db, () => ++t);
  await repo.initializeGuest();
  return { db, repo };
}
const usdaFood = (): Food => {
  const r = normalizeDetail(srLegacy, 170899, 5000);
  if (!r.ok || r.status !== "complete") throw new Error("fixture");
  return r.food;
};

describe("USDA provenance in the local diary", () => {
  it("persists the complete snapshot and provenance at the exact portion/date/meal", async () => {
    const { db, repo } = await setup();
    await repo.addEntry({
      id: "e1",
      date: "2026-10-01",
      meal: "lunch",
      grams: 33.3,
      food: usdaFood(),
    });
    const r = await db.diaryEntries.get("e1");
    expect(r).toMatchObject({ date: "2026-10-01", meal: "lunch", grams: 33.3 });
    expect(asFood(r).food).toEqual(usdaFood());
  });

  it("edit changes only grams/meal/date and keeps provenance", async () => {
    const { db, repo } = await setup();
    await repo.addEntry({
      id: "e1",
      date: "2026-10-01",
      meal: "lunch",
      grams: 50,
      food: usdaFood(),
    });
    const expected = (await db.diaryEntries.get("e1"))!;
    await repo.updateEntry({
      id: "e1",
      expected,
      changes: { grams: 80, meal: "dinner", date: "2026-10-02" },
    });
    const after = (await db.diaryEntries.get("e1"))!;
    expect(asFood(after).food).toEqual(asFood(expected).food);
    expect(asFood(after).food.source).toEqual({
      provider: "usda",
      fdcId: 170899,
      dataType: "SR Legacy",
      retrievedAt: 5000,
    });
    expect(after.createdAt).toBe(expected.createdAt);
  });

  it("history is unchanged by a later, different USDA response", async () => {
    const { db, repo } = await setup();
    await repo.addEntry({
      id: "e1",
      date: "2026-10-01",
      meal: "lunch",
      grams: 50,
      food: usdaFood(),
    });
    const before = await db.diaryEntries.get("e1");
    const later = normalizeDetail(
      {
        ...srLegacy,
        foodNutrients: srLegacy.foodNutrients.map((n) =>
          n.nutrient.id === 1008 ? { ...n, amount: 999 } : n,
        ),
      },
      170899,
      9999,
    );
    expect(later.ok && later.status === "complete" && later.food.per100g.kcal).toBe(999);
    expect(await db.diaryEntries.get("e1")).toEqual(before);
    // Re-logging later creates a new entry with its own snapshot; the old one is untouched.
    if (later.ok && later.status === "complete")
      await repo.addEntry({
        id: "e2",
        date: "2026-10-01",
        meal: "lunch",
        grams: 50,
        food: later.food,
      });
    expect(asFood(await db.diaryEntries.get("e1")).food.per100g.kcal).toBe(410);
  });

  it("old foods without provenance remain valid; invalid provenance is rejected", async () => {
    const { repo } = await setup();
    const plain: Food = {
      id: "f1",
      name: "Old",
      per100g: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
      defaultServingGrams: 100,
    };
    await repo.addEntry({ id: "e0", date: "2026-10-01", meal: "lunch", grams: 1, food: plain });
    const base = usdaFood();
    const bad: Food[] = [
      { ...base, id: "usda:1" },
      { ...base, source: { ...base.source!, dataType: "Experimental" as never } },
      { ...base, source: { ...base.source!, fdcId: -3 } },
      { ...base, source: { ...base.source!, retrievedAt: Number.NaN } },
      { ...base, source: { ...base.source!, provider: "other" as never } },
    ];
    for (const [i, food] of bad.entries())
      await expect(
        repo.addEntry({ id: `b${i}`, date: "2026-10-01", meal: "lunch", grams: 1, food }),
      ).rejects.toMatchObject({ name: "ValidationError" });
  });

  it("USDA foods can't be saved to My foods", async () => {
    const { db, repo } = await setup();
    await expect(
      repo.addEntry(
        {
          id: "e1",
          date: "2026-10-01",
          meal: "lunch",
          grams: 1,
          food: { ...usdaFood(), isCustom: true },
        },
        { saveToLibrary: true },
      ),
    ).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.customFoods.count()).toBe(0);
    expect(await db.diaryEntries.count()).toBe(0);
  });
});
