import { afterEach, describe, expect, it, vi } from "vitest";
import { historicalStorage } from "@/test/historical-storage";
import { makeTestFactory, deleteTestDb, fencedStoreDump } from "@/test/test-db";
import { MacroLensDB, SEED_VERSION } from "./db";
import { createGuestRepository } from "./guest-repository";

const opened: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  const dbs = opened.splice(0);
  for (const db of dbs) db.close();
  for (const db of new Map(dbs.map((db) => [db.name, db])).values()) await deleteTestDb(db);
});
function harness() {
  const t = makeTestFactory();
  const client = (version: "m28" | "m29" | "current" = "current", time = 100000) => {
    const code =
      version === "current" ? { MacroLensDB, createGuestRepository } : historicalStorage(version);
    const db = new code.MacroLensDB(t.name);
    opened.push(db);
    return { db, repo: code.createGuestRepository(db, () => time) };
  };
  return { ...t, client };
}
const food = () => ({
  id: crypto.randomUUID(),
  name: "Historical food",
  isCustom: true,
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
});
const entry = () => ({
  id: crypto.randomUUID(),
  date: "2026-11-05",
  meal: "lunch" as const,
  grams: 56.69904625,
  food: food(),
  measure: { quantity: 2, unit: "oz" as const },
});
const dump = async (db: MacroLensDB) =>
  Object.fromEntries(
    await Promise.all(db.tables.map(async (t) => [t.name, JSON.stringify(await t.toArray())])),
  );

async function seed(c: ReturnType<ReturnType<typeof harness>["client"]>) {
  await c.repo.initializeGuest();
  const e = entry();
  await c.repo.addEntry(e, { saveToLibrary: true });
  await c.repo.saveGoals({ kcal: 2075, protein: 125.25, carbs: 231.75, fat: 64.5 });
  const op = () => ({ id: crypto.randomUUID(), issuedAt: 100000 });
  const id = crypto.randomUUID();
  await c.repo.saveRecipe({
    id,
    expectedRevision: null,
    operation: op(),
    content: {
      name: "Historical recipe",
      description: "",
      servings: 4,
      minutes: 10,
      cookedWeightGrams: 600,
      ingredients: [
        {
          id: crypto.randomUUID(),
          food: e.food,
          grams: 60,
          measure: { quantity: 1.5, unit: "portion" },
        },
      ],
      steps: ["Mix"],
    },
  });
  await c.repo.logRecipe({
    source: "personal",
    recipeId: id,
    expectedRevision: 1,
    operation: op(),
    date: e.date,
    meal: e.meal,
    servings: 1,
    measure: { quantity: 150, unit: "g" },
  });
  await c.repo.saveUsdaFood({
    operation: op(),
    food: {
      id: "usda:170899",
      name: "Historical USDA",
      defaultServingGrams: 100,
      per100g: { kcal: 100, protein: 1, carbs: 2, fat: 3 },
      source: { provider: "usda", fdcId: 170899, dataType: "SR Legacy", retrievedAt: 100000 },
    },
  });
  return e;
}

describe("old-client compatibility fence (actual historical code)", () => {
  it.each(["delete", "clear"])(
    "fences an open M2.8 UI connection before %s and rejects its stale retry",
    async (action) => {
      const h = harness(),
        old = h.client("m28");
      const e = await seed(old);
      const changed = vi.fn(() => {
        old.db.close();
        return false;
      });
      // Exact lifecycle used by the M2.8 provider: close disables automatic reopening.
      old.db.on("versionchange", changed);
      const current = h.client();
      await current.repo.initializeGuest();
      if (action === "delete") await current.repo.removeEntry(e.id);
      else await current.repo.clearGuestData();
      await expect(old.repo.addEntry(e)).rejects.toMatchObject({ name: "DatabaseClosedError" });
      expect(changed).toHaveBeenCalledOnce();
      expect(await current.db.diaryEntries.get(e.id)).toBeUndefined();
      expect(await current.db.meta.get(`deleted-entry:${e.id}`)).toBeDefined();
    },
  );

  it("rejects automatic old-client reopening and writes even if failed initialization is ignored", async () => {
    const h = harness(),
      old = h.client("m28");
    const e = await seed(old);
    const current = h.client();
    await current.repo.initializeGuest();
    await current.repo.removeEntry(e.id);
    // Dexie's default versionchange handler permits auto-open; the marker must fence this too.
    await expect(old.repo.addEntry(e)).rejects.toMatchObject({ name: "IntegrityError" });
    await expect(old.repo.initializeGuest()).rejects.toMatchObject({ name: "VersionError" });
    await expect(old.repo.clearGuestData()).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await current.db.diaryEntries.get(e.id)).toBeUndefined();
  });

  it("rejects a restarted M2.8 client without mutating any collection", async () => {
    const h = harness(),
      old = h.client("m28");
    await seed(old);
    old.db.close();
    const current = h.client();
    await current.repo.initializeGuest();
    const before = await dump(current.db);
    const restarted = h.client("m28");
    await expect(restarted.repo.initializeGuest()).rejects.toMatchObject({ name: "VersionError" });
    await expect(restarted.repo.addEntry(entry())).rejects.toMatchObject({
      name: "IntegrityError",
    });
    await expect(
      restarted.repo.saveGoals({ kcal: 1, protein: 1, carbs: 1, fat: 1 }),
    ).rejects.toMatchObject({ name: "IntegrityError" });
    expect(await dump(current.db)).toEqual(before);
  });

  it("waits for an uncooperative old connection, preserving writes made before the upgrade", async () => {
    const h = harness(),
      old = h.client("m28");
    await seed(old);
    old.db.on("versionchange", () => false);
    const current = h.client();
    let blocked!: () => void;
    const blockedEvent = new Promise<void>((resolve) => {
      blocked = resolve;
    });
    current.db.on("blocked", () => blocked());
    let ready = false;
    const upgrading = current.repo.initializeGuest().then(() => {
      ready = true;
    });
    try {
      await blockedEvent;
      expect(ready).toBe(false);
      expect(current.db.isOpen()).toBe(false);
      await old.repo.addEntry(entry());
      const before = await dump(old.db);
      old.db.close();
      await upgrading;
      expect(await dump(current.db)).toEqual(fencedStoreDump(before));
    } finally {
      old.db.close();
      await upgrading;
    }
  });

  it.each(["m28", "m29"] as const)(
    "preserves every %s record, changing only marker compatibility version",
    async (version) => {
      const h = harness(),
        old = h.client(version);
      const e = await seed(old);
      if (version === "m29") await old.repo.removeEntry(crypto.randomUUID());
      const before = await dump(old.db);
      old.db.close();
      const current = h.client();
      await current.repo.initializeGuest();
      expect(current.db.backendDB().version).toBe(70);
      expect(await dump(current.db)).toEqual(fencedStoreDump(before));
      expect((await current.db.diaryEntries.get(e.id))?.measure).toEqual(e.measure);
      await current.repo.clearGuestData();
      const rolled = createGuestRepository(current.db, () => 1);
      await rolled.clearGuestData();
      await expect(rolled.addEntry(e)).rejects.toMatchObject({ name: "EntryMissingError" });
    },
  );

  it("rolls back version, marker and all writes if the upgrade transaction aborts", async () => {
    const h = harness(),
      old = h.client("m28");
    await seed(old);
    const before = await dump(old.db);
    old.db.close();
    const current = h.client();
    current.db.version(7).upgrade(async (tx) => {
      expect((await tx.table("meta").get("initialization")).seedVersion).toBe(SEED_VERSION);
      await tx.table("diaryEntries").clear();
      throw new Error("Synthetic upgrade failure");
    });
    await expect(current.repo.initializeGuest()).rejects.toThrow("Synthetic upgrade failure");
    current.db.close();
    const legacy = h.client("m28");
    await legacy.repo.initializeGuest();
    expect(legacy.db.backendDB().version).toBe(60);
    expect(await dump(legacy.db)).toEqual(before);
    legacy.db.close();
    const retry = h.client();
    await retry.repo.initializeGuest();
    expect(await dump(retry.db)).toEqual(fencedStoreDump(before));
  });
});

it("refuses a corrupt legacy marker without upgrading, repairing or deleting records", async () => {
  const h = harness(),
    old = h.client("m28");
  await seed(old);
  await old.db.meta.put({ key: "initialization", seedVersion: 1, initializedAt: -1 });
  const before = await dump(old.db);
  old.db.close();
  const current = h.client();
  await expect(current.repo.initializeGuest()).rejects.toMatchObject({ name: "IntegrityError" });
  current.db.close();
  const inspect = h.client("m28");
  await inspect.db.open();
  expect(inspect.db.backendDB().version).toBe(60);
  expect(await dump(inspect.db)).toEqual(before);
});

it("initializes an uninitialized v6 database without inventing diary history", async () => {
  const h = harness(),
    old = h.client("m28");
  await old.db.open();
  old.db.close();
  const current = h.client();
  await current.repo.initializeGuest();
  expect(current.db.backendDB().version).toBe(70);
  expect((await current.repo.readSnapshot()).entries).toEqual([]);
  expect(await current.db.meta.get("initialization")).toMatchObject({ seedVersion: SEED_VERSION });
});
