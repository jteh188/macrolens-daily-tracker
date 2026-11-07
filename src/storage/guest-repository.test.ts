import { SCHEMA_VERSION, SEED_VERSION } from "./db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asFood } from "@/test/entries";
import { liveQuery } from "dexie";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { entryNutrients, roundNutrients } from "@/domain/nutrition";
import type { FoodDiaryEntry, Food } from "@/domain/types";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import type { MacroLensDB } from "./db";
import { createGuestRepository, describeStorageError } from "./guest-repository";

const opened: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function setup() {
  const t = makeTestFactory();
  const open = () => {
    const db = t.open();
    opened.push(db);
    return { db, repo: createGuestRepository(db) };
  };
  return { ...t, client: open };
}

const testFood = (): Food => ({
  id: "test-bar",
  name: "Test bar",
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
  defaultServingGrams: 50,
});
const entry = (over: Partial<FoodDiaryEntry> = {}): FoodDiaryEntry => ({
  id: crypto.randomUUID(),
  date: "2026-10-26",
  meal: "lunch",
  grams: 150,
  food: testFood(),
  ...over,
});
const counts = async (db: MacroLensDB) => ({
  entries: await db.diaryEntries.count(),
  settings: await db.settings.count(),
  meta: await db.meta.count(),
});

describe("A: initialization", () => {
  it("fresh init creates one settings row with defaults, one marker, zero entries", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    expect(await counts(db)).toEqual({ entries: 0, settings: 1, meta: 1 });
    expect((await db.settings.get("guest"))!.goals).toEqual(DEFAULT_GOALS);
    expect(await db.meta.get("initialization")).toMatchObject({ seedVersion: SEED_VERSION });
  });
  it("repeated, concurrent and multi-client init never duplicates or overwrites", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await Promise.all([
      a.repo.initializeGuest(),
      a.repo.initializeGuest(),
      b.repo.initializeGuest(),
    ]);
    await a.repo.saveGoals({ kcal: 1800, protein: 120, carbs: 200, fat: 60 });
    await a.repo.addEntry(entry());
    const marker = await a.db.meta.get("initialization");
    await b.repo.initializeGuest();
    await s.client().repo.initializeGuest(); // simulated remount / StrictMode re-run
    expect(await counts(a.db)).toEqual({ entries: 1, settings: 1, meta: 1 });
    expect((await a.db.settings.get("guest"))!.goals.kcal).toBe(1800);
    expect(await a.db.meta.get("initialization")).toEqual(marker);
  });
  it("preserves valid pre-existing data when marker is absent and fills only missing defaults", async () => {
    const { db, repo } = setup().client();
    await db.open();
    await db.diaryEntries.add({ ...entry({ id: "pre" }), createdAt: 1 });
    await repo.initializeGuest();
    expect(await counts(db)).toEqual({ entries: 1, settings: 1, meta: 1 });
  });
});

describe("B: snapshot persistence", () => {
  it("150g of 380/13/60/7 persists exactly across reopen and computes 570/19.5/90/10.5", async () => {
    const s = setup();
    const { db, repo } = s.client();
    await repo.initializeGuest();
    const source = testFood();
    const e = entry({ food: source });
    await repo.addEntry(e);
    source.per100g.kcal = 999; // catalogue edit after logging
    source.name = "Renamed";
    db.close();
    const again = s.client();
    const snap = await again.repo.readSnapshot();
    expect(snap.entries).toHaveLength(1);
    const first = snap.entries[0]!;
    expect(asFood(first).grams).toBe(150);
    expect(asFood(first).food.per100g).toEqual({ kcal: 380, protein: 13, carbs: 60, fat: 7 });
    expect(asFood(first).food.name).toBe("Test bar");
    expect(roundNutrients(entryNutrients(first))).toEqual({
      kcal: 570,
      protein: 19.5,
      carbs: 90,
      fat: 10.5,
    });
  });
});

describe("C: identity", () => {
  it("same-named manual foods with different nutrients persist independently", async () => {
    const { repo } = setup().client();
    await repo.initializeGuest();
    const mk = (kcal: number): Food => ({
      id: crypto.randomUUID(),
      name: "Bar",
      isCustom: true,
      defaultServingGrams: 50,
      per100g: { kcal, protein: 1, carbs: 1, fat: 1 },
    });
    await repo.addEntry(entry({ food: mk(100) }));
    await repo.addEntry(entry({ food: mk(200) }));
    const snap = await repo.readSnapshot();
    expect(snap.entries.map((e) => asFood(e).food.per100g.kcal).sort()).toEqual([100, 200]);
    expect(new Set(snap.entries.map((e) => asFood(e).food.id)).size).toBe(2);
    expect(new Set(snap.entries.map((e) => e.id)).size).toBe(2);
  });
  it("double-submit of one pending operation yields exactly one entry; id reuse with different data is rejected", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    const e = entry();
    await Promise.all([a.repo.addEntry(e), a.repo.addEntry(e), b.repo.addEntry(e)]);
    expect(await a.db.diaryEntries.count()).toBe(1);
    await expect(a.repo.addEntry({ ...e, grams: 10 })).rejects.toThrow();
    expect(await a.db.diaryEntries.count()).toBe(1);
  });
});

describe("D: delete and goals", () => {
  it("deleting the last entry stays empty after reopen; missing delete is idempotent", async () => {
    const s = setup();
    const { db, repo } = s.client();
    await repo.initializeGuest();
    const e = entry();
    await repo.addEntry(e);
    await repo.removeEntry(e.id);
    await repo.removeEntry(e.id);
    db.close();
    const again = s.client();
    await again.repo.initializeGuest();
    expect((await again.repo.readSnapshot()).entries).toEqual([]);
  });
  it("goals persist exactly; invalid goals keep the old ones", async () => {
    const s = setup();
    const { db, repo } = s.client();
    await repo.initializeGuest();
    const g = { kcal: 1999.5, protein: 0, carbs: 123.4, fat: 55.55 };
    await repo.saveGoals(g);
    for (const bad of [
      { ...g, kcal: 0 },
      { ...g, fat: -1 },
      { ...g, protein: NaN },
      { ...g, carbs: Infinity },
    ]) {
      await expect(repo.saveGoals(bad)).rejects.toThrow();
    }
    db.close();
    expect((await s.client().repo.readSnapshot()).goals).toEqual(g);
  });
});

describe("E: atomic failures", () => {
  it("init failure leaves no partial seed", async () => {
    const { db, repo } = setup().client();
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.initializeGuest()).rejects.toThrow();
    expect(await counts(db)).toEqual({ entries: 0, settings: 0, meta: 0 });
    await repo.initializeGuest();
    expect(await counts(db)).toEqual({ entries: 0, settings: 1, meta: 1 });
  });
  it("clear failure changes neither entries nor goals", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await repo.addEntry(entry());
    await repo.saveGoals({ kcal: 1500, protein: 1, carbs: 1, fat: 1 });
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.clearGuestData()).rejects.toThrow();
    const snap = await repo.readSnapshot();
    expect(snap.entries).toHaveLength(1);
    expect(snap.goals.kcal).toBe(1500);
  });
  it("add/delete/save failures reject and leave data unchanged", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const e = entry();
    await repo.addEntry(e);
    vi.spyOn(db.diaryEntries, "add").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.addEntry(entry())).rejects.toThrow();
    vi.spyOn(db.diaryEntries, "delete").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.removeEntry(e.id)).rejects.toThrow();
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("boom"));
    await expect(repo.saveGoals({ kcal: 1, protein: 1, carbs: 1, fat: 1 })).rejects.toThrow();
    const snap = await repo.readSnapshot();
    expect(snap.entries.map((x) => x.id)).toEqual([e.id]);
    expect(snap.goals).toEqual(DEFAULT_GOALS);
  });
  it("clear success deletes entries, restores defaults, keeps marker and database", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const marker = await db.meta.get("initialization");
    await repo.addEntry(entry());
    await repo.saveGoals({ kcal: 1500, protein: 1, carbs: 1, fat: 1 });
    await repo.clearGuestData();
    expect(await repo.readSnapshot()).toEqual({
      entries: [],
      goals: DEFAULT_GOALS,
      customFoods: [],
      recipes: [],
      savedUsdaFoods: [],
    });
    expect(await db.meta.get("initialization")).toEqual(marker);
  });
});

describe("F: input validation", () => {
  const f = testFood();
  const bad: [string, Partial<FoodDiaryEntry>][] = [
    ["blank name", { food: { ...f, name: "  " } }],
    ["zero grams", { grams: 0 }],
    ["negative grams", { grams: -5 }],
    ["NaN grams", { grams: NaN }],
    ["infinite grams", { grams: Infinity }],
    ["negative macro", { food: { ...f, per100g: { ...f.per100g, fat: -1 } } }],
    ["non-finite macro", { food: { ...f, per100g: { ...f.per100g, kcal: Infinity } } }],
    ["impossible date", { date: "2026-02-30" }],
    ["malformed date", { date: "26/10/2026" }],
    ["invalid meal", { meal: "brunch" as never }],
    ["overflow", { grams: 1e308, food: { ...f, per100g: { ...f.per100g, kcal: 1e308 } } }],
  ];
  it.each(bad)("rejects %s with no write", async (_label, over) => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await expect(repo.addEntry(entry(over))).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.diaryEntries.count()).toBe(0);
  });
  it("accepts zero macros", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await repo.addEntry(
      entry({ food: { ...f, per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 } } }),
    );
    expect(await db.diaryEntries.count()).toBe(1);
  });
});

describe("H: multiple clients", () => {
  it("concurrent additions from two clients both survive; goals last commit wins", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    await Promise.all([
      a.repo.addEntry(entry({ id: "a1" })),
      b.repo.addEntry(entry({ id: "b1" })),
      a.repo.addEntry(entry({ id: "a2" })),
    ]);
    await a.repo.saveGoals({ kcal: 1000, protein: 1, carbs: 1, fat: 1 });
    await b.repo.saveGoals({ kcal: 2000, protein: 2, carbs: 2, fat: 2 });
    const snap = await a.repo.readSnapshot();
    expect(snap.entries.map((e) => e.id).sort()).toEqual(["a1", "a2", "b1"]);
    expect(snap.goals.kcal).toBe(2000);
  });
  it("subscriptions observe add, delete, goals and clear from another client", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    const seen: { n: number; kcal: number }[] = [];
    const sub = liveQuery(() => a.repo.readSnapshot()).subscribe((v) =>
      seen.push({ n: v.entries.length, kcal: v.goals.kcal }),
    );
    const waitFor = async (pred: () => boolean) => {
      for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
      expect(pred()).toBe(true);
    };
    await waitFor(() => seen.length > 0);
    await b.repo.addEntry(entry({ id: "x" }));
    await waitFor(() => seen.at(-1)!.n === 1);
    await b.repo.saveGoals({ kcal: 1234, protein: 1, carbs: 1, fat: 1 });
    await waitFor(() => seen.at(-1)!.kcal === 1234);
    await b.repo.removeEntry("x");
    await waitFor(() => seen.at(-1)!.n === 0);
    await b.repo.addEntry(entry({ id: "y" }));
    await waitFor(() => seen.at(-1)!.n === 1);
    await b.repo.clearGuestData();
    await waitFor(() => seen.at(-1)!.n === 0 && seen.at(-1)!.kcal === DEFAULT_GOALS.kcal);
    sub.unsubscribe();
  });
});

describe("I: failures and integrity", () => {
  it("mutations before initialization are rejected", async () => {
    const { db, repo } = setup().client();
    await expect(repo.addEntry(entry())).rejects.toMatchObject({ name: "NotInitializedError" });
    expect(await db.diaryEntries.count()).toBe(0);
  });
  it("malformed stored records raise an integrity error and nothing is deleted", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await db.diaryEntries.put({ ...entry({ id: "bad" }), grams: -1, createdAt: 1 });
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(repo.readSnapshot()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.diaryEntries.count()).toBe(1);
    expect(describeStorageError(await repo.readSnapshot().catch((e) => e)).kind).toBe("integrity");
  });
  it("missing settings singleton after init is an integrity error, not a reseed", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    await db.settings.delete("guest");
    await expect(repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await db.settings.count()).toBe(0);
  });
  it("a newer on-disk schema errors without deleting data", async () => {
    const s = setup();
    const { db, repo } = s.client();
    await repo.initializeGuest();
    await repo.addEntry(entry());
    db.close();
    const Dexie = (await import("dexie")).default;
    const newer = new Dexie(s.name);
    newer
      .version(SCHEMA_VERSION + 1)
      .stores({ diaryEntries: "id, date, [date+meal]", settings: "id", meta: "key", extra: "id" });
    await newer.open();
    newer.close();
    const old = s.client();
    const err = await old.repo.initializeGuest().catch((e) => e);
    expect(describeStorageError(err).kind).toBe("newer-version");
    const check = new Dexie(s.name);
    check
      .version(SCHEMA_VERSION + 1)
      .stores({ diaryEntries: "id", settings: "id", meta: "key", extra: "id" });
    expect(await check.table("diaryEntries").count()).toBe(1);
    check.close();
  });
  it("an open connection receives versionchange so it can close", async () => {
    const s = setup();
    const { db, repo } = s.client();
    await repo.initializeGuest();
    const onChange = vi.fn(() => {
      db.close();
      return false;
    });
    db.on("versionchange", onChange);
    const Dexie = (await import("dexie")).default;
    const newer = new Dexie(s.name);
    newer.version(SCHEMA_VERSION + 1).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
    });
    await newer.open();
    expect(onChange).toHaveBeenCalled();
    expect(db.isOpen()).toBe(false);
    newer.close();
  });
  it("error descriptions never contain diary contents", () => {
    for (const name of [
      "VersionError",
      "MissingAPIError",
      "SecurityError",
      "QuotaExceededError",
      "IntegrityError",
      "Other",
    ]) {
      expect(describeStorageError({ name, message: "Secret Food 123" }).message).not.toContain(
        "Secret",
      );
    }
  });
});

describe("ordinary food stale retries", () => {
  it.each(["delete", "clear"])(
    "%s survives reopen and blocks stale atomic food/library additions",
    async (action) => {
      const s = setup();
      const a = s.client();
      await a.repo.initializeGuest();
      const e = entry({ food: { ...testFood(), id: crypto.randomUUID(), isCustom: true } });
      await a.repo.addEntry(e, { saveToLibrary: true });
      const b = s.client();
      if (action === "delete") {
        await b.repo.removeEntry(e.id);
        await b.repo.removeCustomFood(e.food.id);
      } else {
        await b.repo.clearGuestData();
        await b.repo.clearGuestData();
      }
      a.db.close();
      const c = s.client();
      await c.repo.initializeGuest();
      await expect(c.repo.addEntry(e, { saveToLibrary: true })).rejects.toMatchObject({
        name: "EntryMissingError",
      });
      expect(await c.db.diaryEntries.count()).toBe(0);
      expect(await c.db.customFoods.count()).toBe(0);
      await c.repo.addEntry({ ...e, id: crypto.randomUUID() }, { saveToLibrary: true });
      expect(await c.db.diaryEntries.count()).toBe(1);
    },
  );

  it("a saved-food retry cannot recreate a deleted entry while its source still exists", async () => {
    const s = setup();
    const a = s.client();
    await a.repo.initializeGuest();
    const e = entry({ food: { ...testFood(), id: crypto.randomUUID(), isCustom: true } });
    await a.repo.addEntry(e, { saveToLibrary: true });
    const input = {
      entryId: crypto.randomUUID(),
      foodId: e.food.id,
      date: e.date,
      meal: e.meal,
      grams: 20,
    };
    await a.repo.logSavedFood(input);
    await s.client().repo.removeEntry(input.entryId);
    await expect(a.repo.logSavedFood(input)).rejects.toMatchObject({ name: "EntryMissingError" });
    expect(await a.db.diaryEntries.count()).toBe(1);
  });

  it("ordinary retries stay blocked through clock rollback and more than 64 deletions", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    const e = entry({ grams: 28.349523125, measure: { quantity: 1, unit: "oz" } });
    await a.repo.addEntry(e);
    await b.repo.removeEntry(e.id);
    for (let i = 0; i < 65; i++) await b.repo.removeEntry(`other-${i}`);
    const rolledBack = createGuestRepository(b.db, () => 1);
    await rolledBack.clearGuestData();
    await expect(a.repo.addEntry(e)).rejects.toMatchObject({ name: "EntryMissingError" });
    expect(await a.db.diaryEntries.count()).toBe(0);
  });

  it.each(["delete", "clear"])(
    "%s rolls back if retaining deleted identities fails",
    async (action) => {
      const { db, repo } = setup().client();
      await repo.initializeGuest();
      const e = entry();
      await repo.addEntry(e);
      vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("identity write failed"));
      await expect(
        action === "delete" ? repo.removeEntry(e.id) : repo.clearGuestData(),
      ).rejects.toThrow("identity write failed");
      expect(await db.diaryEntries.get(e.id)).toMatchObject(e);
      await repo.addEntry(e);
      expect(await db.diaryEntries.count()).toBe(1);
    },
  );

  it("failed delete and clear roll back retry protection along with the data", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const e = entry();
    await repo.addEntry(e);
    const before = await db.meta.toArray();
    vi.spyOn(db.diaryEntries, "delete").mockRejectedValueOnce(new Error("delete failed"));
    await expect(repo.removeEntry(e.id)).rejects.toThrow("delete failed");
    expect(await db.meta.toArray()).toEqual(before);
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("clear failed"));
    await expect(repo.clearGuestData()).rejects.toThrow("clear failed");
    expect(await db.meta.toArray()).toEqual(before);
    await repo.addEntry(e);
    expect(await db.diaryEntries.count()).toBe(1);
  });
});

describe("daily nutrition overflow", () => {
  it("serializes overflow checks across clients without partially saving either entry", async () => {
    const s = setup();
    const a = s.client();
    const b = s.client();
    await a.repo.initializeGuest();
    const food = { ...testFood(), per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 } };
    const results = await Promise.allSettled([
      a.repo.addEntry(entry({ food, grams: 100 })),
      b.repo.addEntry(entry({ food, grams: 100 })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await a.db.diaryEntries.count()).toBe(1);
  });
  it("rejects overflowing addition atomically but permits the same finite entry on another day", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const food = {
      ...testFood(),
      id: crypto.randomUUID(),
      isCustom: true,
      per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 },
    };
    await repo.addEntry(entry({ food, grams: 100 }));
    const next = entry({ food: { ...food, id: crypto.randomUUID() }, grams: 100 });
    await expect(repo.addEntry(next, { saveToLibrary: true })).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(await db.diaryEntries.count()).toBe(1);
    expect(await db.customFoods.count()).toBe(0);
    await repo.addEntry({ ...next, date: "2026-10-27" });
    expect(await db.diaryEntries.count()).toBe(2);
  });
  it("checks saved-food logging and edits against the destination day", async () => {
    const { db, repo } = setup().client();
    await repo.initializeGuest();
    const food = {
      ...testFood(),
      id: crypto.randomUUID(),
      isCustom: true,
      per100g: { kcal: 1e308, protein: 0, carbs: 0, fat: 0 },
    };
    const first = entry({ food, grams: 100 });
    await repo.addEntry(first, { saveToLibrary: true });
    await expect(
      repo.logSavedFood({
        entryId: crypto.randomUUID(),
        foodId: food.id,
        date: first.date,
        meal: first.meal,
        grams: 100,
      }),
    ).rejects.toMatchObject({ name: "ValidationError" });
    const next = entry({ food, grams: 100, date: "2026-10-27" });
    await repo.addEntry(next);
    const expected = (await db.diaryEntries.get(next.id))!;
    await expect(
      repo.updateEntry({
        id: next.id,
        expected,
        changes: { grams: 100, meal: next.meal, date: first.date },
      }),
    ).rejects.toMatchObject({ name: "ValidationError" });
    expect(await db.diaryEntries.get(next.id)).toEqual(expected);
    await repo.updateEntry({
      id: next.id,
      expected,
      changes: { grams: 50, meal: next.meal, date: first.date },
    });
    expect((await db.diaryEntries.get(next.id))?.date).toBe(first.date);
  });
});
