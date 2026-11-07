import { SCHEMA_VERSION, SEED_VERSION } from "./db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asFood } from "@/test/entries";
import Dexie from "dexie";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { scaleNutrients, totalForEntries } from "@/domain/nutrition";
import type { FoodDiaryEntry, Food } from "@/domain/types";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import { MacroLensDB } from "./db";
import { createGuestRepository, describeStorageError } from "./guest-repository";

const opened: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function setup() {
  const t = makeTestFactory();
  let clock = 1_000;
  const client = () => {
    const db = t.open();
    opened.push(db);
    return { db, repo: createGuestRepository(db, () => ++clock) };
  };
  return { ...t, client };
}

const manualFood = (over: Partial<Food> = {}): Food => ({
  id: crypto.randomUUID(),
  name: "Gran's flapjack",
  isCustom: true,
  defaultServingGrams: 65,
  per100g: { kcal: 451.3, protein: 6.25, carbs: 58.1, fat: 21.7 },
  ...over,
});
const entryFor = (food: Food, over: Partial<FoodDiaryEntry> = {}): FoodDiaryEntry => ({
  id: crypto.randomUUID(),
  date: "2026-10-26",
  meal: "snacks",
  grams: food.defaultServingGrams,
  food,
  ...over,
});
const counts = async (db: MacroLensDB) => ({
  foods: await db.customFoods.count(),
  entries: await db.diaryEntries.count(),
});

describe("1–2: schema version 2", () => {
  it("upgrades a populated version-1 database, preserving every record exactly", async () => {
    const s = setup();
    const v1 = new Dexie(s.name);
    v1.version(1).stores({ diaryEntries: "id, date, [date+meal]", settings: "id", meta: "key" });
    const food = manualFood({ id: "legacy" });
    const records = [
      { ...entryFor(food, { id: "e1" }), createdAt: 5 },
      { ...entryFor(food, { id: "e2", grams: 12.345, meal: "lunch" }), createdAt: 6 },
    ];
    const settings = {
      id: "guest",
      goals: { kcal: 1999.5, protein: 120, carbs: 200, fat: 60 },
      updatedAt: 7,
    };
    const marker = { key: "initialization", seedVersion: 1, initializedAt: 3 };
    await v1.table("diaryEntries").bulkAdd(records);
    await v1.table("settings").add(settings);
    await v1.table("meta").add(marker);
    v1.close();

    const { db, repo } = s.client();
    await repo.initializeGuest();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect((await db.diaryEntries.toArray()).sort((a, b) => a.createdAt - b.createdAt)).toEqual(
      records,
    );
    expect(await db.settings.toArray()).toEqual([settings]);
    expect(await db.meta.toArray()).toEqual([{ ...marker, seedVersion: SEED_VERSION }]);
    expect(await db.customFoods.count()).toBe(0);
  });

  it("a fresh database has an empty diary and library and default goals", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const snap = await repo.readSnapshot();
    expect(snap).toEqual({
      entries: [],
      customFoods: [],
      recipes: [],
      savedUsdaFoods: [],
      goals: DEFAULT_GOALS,
    });
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(await db.meta.get("initialization")).toMatchObject({ seedVersion: SEED_VERSION });
  });
});

describe("3–6: saving manual foods", () => {
  it("checked saves exactly one food and one entry; unchecked saves the entry only", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const f = manualFood();
    await repo.addEntry(entryFor(f), { saveToLibrary: true });
    expect(await counts(db)).toEqual({ foods: 1, entries: 1 });
    const saved = (await repo.readSnapshot()).customFoods[0];
    expect(saved).toMatchObject({ ...f, isCustom: true, defaultServingGrams: 65 });
    expect(Number.isSafeInteger(saved!.createdAt)).toBe(true);
    await repo.addEntry(entryFor(manualFood()));
    expect(await counts(db)).toEqual({ foods: 1, entries: 2 });
  });

  it("a forced failure in either write commits neither", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    vi.spyOn(db.diaryEntries, "add").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.addEntry(entryFor(manualFood()), { saveToLibrary: true })).rejects.toThrow();
    expect(await counts(db)).toEqual({ foods: 0, entries: 0 });
    vi.spyOn(db.customFoods, "add").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.addEntry(entryFor(manualFood()), { saveToLibrary: true })).rejects.toThrow();
    expect(await counts(db)).toEqual({ foods: 0, entries: 0 });
  });

  it("identical retries are no-op successes; conflicting id reuse is rejected", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const e = entryFor(manualFood());
    await Promise.all([
      repo.addEntry(e, { saveToLibrary: true }),
      repo.addEntry(e, { saveToLibrary: true }),
    ]);
    await repo.addEntry(e, { saveToLibrary: true });
    expect(await counts(db)).toEqual({ foods: 1, entries: 1 });
    await expect(
      repo.addEntry(
        { ...e, id: crypto.randomUUID(), food: { ...e.food, name: "Other" } },
        {
          saveToLibrary: true,
        },
      ),
    ).rejects.toMatchObject({ name: "ValidationError" });
    await expect(repo.addEntry({ ...e, grams: 1 }, { saveToLibrary: true })).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(await counts(db)).toEqual({ foods: 1, entries: 1 });
  });

  it("same names with different nutrients stay separate foods", async () => {
    const { repo } = setup().client();
    await repo.initializeGuest();
    const a = manualFood({ name: "Shake" });
    const b = manualFood({ name: "Shake", per100g: { kcal: 90, protein: 9, carbs: 5, fat: 1 } });
    await repo.addEntry(entryFor(a), { saveToLibrary: true });
    await repo.addEntry(entryFor(b), { saveToLibrary: true });
    const foods = (await repo.readSnapshot()).customFoods;
    expect(foods).toHaveLength(2);
    expect(foods.map((f) => f.per100g.kcal).sort((x, y) => x - y)).toEqual([90, 451.3]);
  });
});

describe("7–10: logging and deleting saved foods", () => {
  it("logs a saved food with new grams, copying the snapshot to the captured date", async () => {
    const s = setup();
    const { repo } = s.client();
    await repo.initializeGuest();
    const f = manualFood();
    await repo.addEntry(entryFor(f), { saveToLibrary: true });
    await repo.logSavedFood({
      entryId: "op-1",
      foodId: f.id,
      date: "2026-10-20",
      meal: "dinner",
      grams: 130,
    });
    // 8: reopen in a new connection
    const again = s.client().repo;
    await again.initializeGuest();
    const snap = await again.readSnapshot();
    expect(snap.customFoods).toHaveLength(1);
    const logged = snap.entries.find((e) => e.id === "op-1")!;
    expect(logged).toMatchObject({ date: "2026-10-20", meal: "dinner", grams: 130 });
    expect(asFood(logged).food).toEqual(f);
    expect(scaleNutrients(asFood(logged).food.per100g, 130).kcal).toBeCloseTo(586.69);
  });

  it("deleting a saved food leaves diary snapshots and totals unchanged", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const f = manualFood();
    await repo.addEntry(entryFor(f), { saveToLibrary: true });
    await repo.logSavedFood({
      entryId: "x",
      foodId: f.id,
      date: "2026-10-26",
      meal: "lunch",
      grams: 30,
    });
    const before = await repo.readSnapshot();
    const spy = vi.spyOn(db.diaryEntries, "delete");
    await repo.removeCustomFood(f.id);
    await repo.removeCustomFood(f.id); // idempotent
    const after = await repo.readSnapshot();
    expect(spy).not.toHaveBeenCalled();
    expect(after.customFoods).toEqual([]);
    expect(after.entries).toEqual(before.entries);
    expect(totalForEntries(after.entries)).toEqual(totalForEntries(before.entries));
  });

  it("a food deleted in another tab can't be logged or resurrected; committed retries still succeed", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    await b.repo.initializeGuest();
    const f = manualFood();
    await a.repo.addEntry(entryFor(f), { saveToLibrary: true });
    const done = {
      entryId: "done",
      foodId: f.id,
      date: "2026-10-26",
      meal: "lunch" as const,
      grams: 40,
    };
    await a.repo.logSavedFood(done);
    await b.repo.removeCustomFood(f.id);
    const err = await a.repo.logSavedFood({ ...done, entryId: "new" }).catch((e: unknown) => e);
    expect(describeStorageError(err).kind).toBe("food-missing");
    await a.repo.logSavedFood(done); // retry of committed op
    expect(await counts(a.db)).toEqual({ foods: 0, entries: 2 });
  });

  it("copies caller input before queueing", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const f = manualFood();
    await repo.addEntry(entryFor(f), { saveToLibrary: true });
    const input = {
      entryId: "m",
      foodId: f.id,
      date: "2026-10-26",
      meal: "lunch" as const,
      grams: 10,
    };
    const p = repo.logSavedFood(input);
    input.grams = 999;
    await p;
    expect(asFood(await db.diaryEntries.get("m")).grams).toBe(10);
  });
});

describe("11: clear guest data", () => {
  it("clears diary and saved foods, restores goals; forced failure rolls back all", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const e = entryFor(manualFood());
    await repo.addEntry(e, { saveToLibrary: true });
    await repo.saveGoals({ kcal: 1800, protein: 100, carbs: 150, fat: 50 });
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.clearGuestData()).rejects.toThrow();
    expect(await counts(db)).toEqual({ foods: 1, entries: 1 });
    expect((await repo.readSnapshot()).goals.kcal).toBe(1800);
    await repo.clearGuestData();
    expect(await repo.readSnapshot()).toEqual({
      entries: [],
      customFoods: [],
      recipes: [],
      savedUsdaFoods: [],
      goals: DEFAULT_GOALS,
    });
    expect(await db.meta.count()).toBe(5);
    expect(await db.meta.get(`deleted-entry:${e.id}`)).toEqual({
      key: `deleted-entry:${e.id}`,
      entryId: e.id,
    });
  });
});

describe("12: validation and integrity", () => {
  it("rejects invalid foods and log inputs without writing", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const bad = [
      manualFood({ name: " " }),
      manualFood({ defaultServingGrams: 0 }),
      manualFood({ per100g: { kcal: NaN, protein: 0, carbs: 0, fat: 0 } }),
      (({ isCustom: _drop, ...rest }) => rest as Food)(manualFood()),
    ];
    for (const f of bad)
      await expect(
        repo.addEntry(entryFor(f, { grams: 10 }), { saveToLibrary: true }),
      ).rejects.toMatchObject({
        name: "ValidationError",
      });
    await expect(
      repo.logSavedFood({ entryId: "a", foodId: "b", date: "2026-02-30", meal: "lunch", grams: 1 }),
    ).rejects.toMatchObject({ name: "ValidationError" });
    expect(await counts(db)).toEqual({ foods: 0, entries: 0 });
  });

  it("malformed stored foods raise an integrity error and nothing is deleted", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await db.customFoods.put({ ...manualFood({ id: "bad" }), isCustom: true, createdAt: -1 });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.customFoods.count()).toBe(1);
  });
});
