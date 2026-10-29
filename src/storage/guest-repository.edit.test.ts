import { afterEach, describe, expect, it, vi } from "vitest";
import { asFood } from "@/test/entries";
import { liveQuery } from "dexie";
import { entryNutrients } from "@/domain/nutrition";
import type { FoodDiaryEntry, Food } from "@/domain/types";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import { SCHEMA_VERSION, type DiaryEntryRecord, type MacroLensDB } from "./db";
import { createGuestRepository, describeStorageError } from "./guest-repository";

const opened: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function setup() {
  const t = makeTestFactory();
  const client = () => {
    const db = t.open();
    opened.push(db);
    return { db, repo: createGuestRepository(db) };
  };
  return { client };
}

const food = (): Food => ({
  id: "test-bar",
  name: "Test bar",
  brand: "Example",
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
  defaultServingGrams: 50,
});
const entry = (over: Partial<FoodDiaryEntry> = {}): FoodDiaryEntry => ({
  id: crypto.randomUUID(),
  date: "2026-10-26",
  meal: "lunch",
  grams: 150,
  food: food(),
  ...over,
});

async function seeded() {
  const s = setup();
  const a = s.client();
  await a.repo.initializeGuest();
  const e = entry();
  await a.repo.addEntry(e);
  const saved = (await a.db.diaryEntries.get(e.id))!;
  return { s, a, saved };
}

describe("updateEntry", () => {
  it("150g → 100g gives 380/13/60/7 and keeps id, createdAt, food and count", async () => {
    const { a, saved } = await seeded();
    await a.repo.updateEntry({
      id: saved.id,
      expected: saved,
      changes: { grams: 100, meal: "lunch", date: saved.date },
    });
    const after = (await a.db.diaryEntries.get(saved.id))!;
    expect(entryNutrients(after)).toEqual({ kcal: 380, protein: 13, carbs: 60, fat: 7 });
    expect(await a.db.diaryEntries.count()).toBe(1);
    expect(after.createdAt).toBe(saved.createdAt);
    expect(asFood(after).food).toEqual(asFood(saved).food);
  });

  it("meal and date move persists across reopen; schema and marker unchanged", async () => {
    const { s, a, saved } = await seeded();
    const marker = await a.db.meta.get("initialization");
    await a.repo.updateEntry({
      id: saved.id,
      expected: saved,
      changes: { grams: 87.5, meal: "dinner", date: "2026-02-28" },
    });
    a.db.close();
    const b = s.client();
    const r = (await b.db.diaryEntries.get(saved.id))!;
    expect([asFood(r).grams, r.meal, r.date]).toEqual([87.5, "dinner", "2026-02-28"]);
    expect(await b.db.meta.get("initialization")).toEqual(marker);
    expect(b.db.verno).toBe(SCHEMA_VERSION);
    expect(b.db.tables.map((t) => t.name).sort()).toEqual([
      "customFoods",
      "diaryEntries",
      "meta",
      "recipes",
      "savedUsdaFoods",
      "settings",
    ]);
  });

  it.each([
    ["zero grams", { grams: 0 }],
    ["negative grams", { grams: -5 }],
    ["NaN grams", { grams: NaN }],
    ["Infinity grams", { grams: Infinity }],
    ["overflow", { grams: Number.MAX_VALUE }],
    ["impossible date", { date: "2026-02-30" }],
    ["bad date format", { date: "26/10/2026" }],
    ["invalid meal", { meal: "brunch" }],
  ])("rejects %s and leaves the entry unchanged", async (_l, bad) => {
    const { a, saved } = await seeded();
    const changes = { grams: 100, meal: "lunch", date: saved.date, ...bad } as never;
    const err = await a.repo
      .updateEntry({ id: saved.id, expected: saved, changes })
      .catch((e) => e);
    expect(describeStorageError(err).kind).toBe("validation");
    expect(await a.db.diaryEntries.get(saved.id)).toEqual(saved);
  });

  it("rejects empty id and expected.id mismatch", async () => {
    const { a, saved } = await seeded();
    const c = { grams: 1, meal: "lunch" as const, date: saved.date };
    await expect(a.repo.updateEntry({ id: "", expected: saved, changes: c })).rejects.toThrow();
    await expect(a.repo.updateEntry({ id: "other", expected: saved, changes: c })).rejects.toThrow(
      /does not match/,
    );
  });

  it("accepts zero inherited nutrients and stores full precision", async () => {
    const s = setup().client();
    await s.repo.initializeGuest();
    const e = entry({ food: { ...food(), per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 } } });
    await s.repo.addEntry(e);
    const saved = (await s.db.diaryEntries.get(e.id))!;
    await s.repo.updateEntry({
      id: e.id,
      expected: saved,
      changes: { grams: 33.333333, meal: "snacks", date: saved.date },
    });
    expect(asFood(await s.db.diaryEntries.get(e.id)).grams).toBe(33.333333);
  });

  it("identical retry of the intended result succeeds without writing or duplicating", async () => {
    const { a, saved } = await seeded();
    const input = {
      id: saved.id,
      expected: saved,
      changes: { grams: 100, meal: "dinner" as const, date: saved.date },
    };
    await a.repo.updateEntry(input);
    const spy = vi.spyOn(a.db.diaryEntries, "update");
    await a.repo.updateEntry(input);
    expect(spy).not.toHaveBeenCalled();
    expect(await a.db.diaryEntries.count()).toBe(1);
  });

  it("a write failure leaves the original record unchanged", async () => {
    const { a, saved } = await seeded();
    vi.spyOn(a.db.diaryEntries, "update").mockRejectedValueOnce(new Error("boom"));
    await expect(
      a.repo.updateEntry({
        id: saved.id,
        expected: saved,
        changes: { grams: 10, meal: "lunch", date: saved.date },
      }),
    ).rejects.toThrow();
    expect(await a.db.diaryEntries.get(saved.id)).toEqual(saved);
  });

  it("two clients with the same expected: one succeeds, the stale one conflicts without overwriting", async () => {
    const { s, a, saved } = await seeded();
    const b = s.client();
    await a.repo.updateEntry({
      id: saved.id,
      expected: saved,
      changes: { grams: 100, meal: "lunch", date: saved.date },
    });
    const err = await b.repo
      .updateEntry({
        id: saved.id,
        expected: saved,
        changes: { grams: 200, meal: "snacks", date: saved.date },
      })
      .catch((e) => e);
    expect(describeStorageError(err).kind).toBe("conflict");
    expect(asFood(await a.db.diaryEntries.get(saved.id)).grams).toBe(100);
  });

  it("unrelated entries and goals changing do not conflict", async () => {
    const { s, a, saved } = await seeded();
    const b = s.client();
    await b.repo.addEntry(entry());
    await b.repo.saveGoals({ kcal: 1800, protein: 120, carbs: 200, fat: 60 });
    await a.repo.updateEntry({
      id: saved.id,
      expected: saved,
      changes: { grams: 75, meal: "lunch", date: saved.date },
    });
    expect(asFood(await a.db.diaryEntries.get(saved.id)).grams).toBe(75);
    expect(await a.db.diaryEntries.count()).toBe(2);
  });

  it("delete or clear before save reports missing and never resurrects", async () => {
    const { s, a, saved } = await seeded();
    const b = s.client();
    const c = { grams: 75, meal: "lunch" as const, date: saved.date };
    await b.repo.removeEntry(saved.id);
    let err = await a.repo
      .updateEntry({ id: saved.id, expected: saved, changes: c })
      .catch((e) => e);
    expect(describeStorageError(err)).toEqual({
      kind: "missing",
      message: "This entry is no longer available.",
    });
    const e2 = entry();
    await a.repo.addEntry(e2);
    const saved2 = (await a.db.diaryEntries.get(e2.id))!;
    await b.repo.clearGuestData();
    err = await a.repo.updateEntry({ id: e2.id, expected: saved2, changes: c }).catch((e) => e);
    expect(describeStorageError(err).kind).toBe("missing");
    expect(await a.db.diaryEntries.count()).toBe(0);
  });

  it("malformed stored record raises integrity error and is not reset", async () => {
    const { a, saved } = await seeded();
    await a.db.diaryEntries.put({ ...asFood(saved), grams: -1 });
    const err = await a.repo
      .updateEntry({
        id: saved.id,
        expected: saved,
        changes: { grams: 75, meal: "lunch", date: saved.date },
      })
      .catch((e) => e);
    expect(describeStorageError(err).kind).toBe("integrity");
    expect(asFood(await a.db.diaryEntries.get(saved.id)).grams).toBe(-1);
  });

  it("copies input before queueing so later caller mutation has no effect", async () => {
    const { a, saved } = await seeded();
    const expected: DiaryEntryRecord = structuredClone(saved);
    const changes = { grams: 60, meal: "breakfast" as const, date: saved.date };
    const p = a.repo.updateEntry({ id: saved.id, expected, changes });
    changes.grams = 9999;
    asFood(expected).food.per100g.kcal = 1;
    await p;
    const r = (await a.db.diaryEntries.get(saved.id))!;
    expect(asFood(r).grams).toBe(60);
    expect(asFood(r).food.per100g.kcal).toBe(380);
  });

  it("subscriptions in another client observe the edit", async () => {
    const { s, a, saved } = await seeded();
    const b = s.client();
    const seen: number[] = [];
    const sub = liveQuery(() => b.db.diaryEntries.get(saved.id)).subscribe((r) => {
      if (r) seen.push(asFood(r).grams);
    });
    await vi.waitFor(() => expect(seen).toContain(150));
    await a.repo.updateEntry({
      id: saved.id,
      expected: saved,
      changes: { grams: 42, meal: "lunch", date: saved.date },
    });
    await vi.waitFor(() => expect(seen).toContain(42));
    sub.unsubscribe();
  });
});
