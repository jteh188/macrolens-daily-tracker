import { requireFiniteDayNutrition } from "./diary-nutrition";
import { foodProblem, pickFood } from "@/domain/food";
export { foodProblem } from "@/domain/food";
import { savedRecipeProblem, compareRecipes } from "@/domain/recipes";
import type { SavedRecipeRecord } from "@/domain/types";
import { createRecipeRepository, validateRecipeReceipts } from "./recipe-repository";
import { IntegrityError, ValidationError } from "./errors";
import {
  createSavedUsdaRepository,
  savedUsdaFoodProblem,
  validateSavedFoodReceipts,
} from "./saved-usda-repository";
export { IntegrityError, ValidationError } from "./errors";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { isValidDateKey } from "@/domain/dates";
import { scaleNutrients } from "@/domain/nutrition";
import {
  foodConverter,
  measureProblem,
  pickMeasure,
  sameMeasure,
  type FoodMeasure,
  type RecipeMeasure,
} from "@/domain/units";
import {
  MEALS,
  type DiaryEntry,
  type Food,
  type FoodDiaryEntry,
  type IngredientEntrySources,
  type Goals,
  type Meal,
  type RecipeDiaryEntry,
} from "@/domain/types";
import { pickRecipeSnapshot, recipeEntryProblem } from "@/domain/recipe-entry";
import {
  clearedRecipeLogBook,
  createRecipeLogRepository,
  validateRecipeLogReceipts,
} from "./recipe-log-repository";
import {
  SCHEMA_VERSION,
  SEED_VERSION,
  type CustomFoodRecord,
  type SavedUsdaFoodRecord,
  type DiaryEntryRecord,
  type FoodEntryRecord,
  type InitializationRecord,
  type MacroLensDB,
  type SettingsRecord,
} from "./db";

/** On-disk database was created by a newer MacroLens. Never downgrade or delete. */
export class NewerSchemaError extends Error {
  override name = "VersionError";
}
export class NotInitializedError extends Error {
  override name = "NotInitializedError";
}
/** The entry being edited no longer exists (deleted or cleared). Never recreated. */
export class EntryMissingError extends Error {
  override name = "EntryMissingError";
}
/** The entry changed since the edit opened and differs from the intended result. Never overwritten. */
export class EntryConflictError extends Error {
  override name = "EntryConflictError";
}

/** The saved food was deleted (e.g. in another tab). Never recreated. */
export class FoodMissingError extends Error {
  override name = "FoodMissingError";
}

// Persist only the deleted identity, never the food snapshot. Unlike timestamped recipe
// operations, ordinary food IDs cannot be safely forgotten: an old retry carries no age.
const deletedEntryKey = (id: string): `deleted-entry:${string}` => `deleted-entry:${id}`;

const isFiniteNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const isEpoch = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const isMeal = (m: unknown): m is Meal =>
  typeof m === "string" && (MEALS as readonly string[]).includes(m);
const NUTRIENT_KEYS = ["kcal", "protein", "carbs", "fat"] as const;

function nutrientsProblem(n: unknown): string | null {
  if (!n || typeof n !== "object") return "nutrients missing";
  for (const k of NUTRIENT_KEYS) {
    const v = (n as Record<string, unknown>)[k];
    if (!isFiniteNum(v) || v < 0) return `${k} must be a finite number ≥ 0`;
  }
  return null;
}

export function goalsProblem(g: unknown): string | null {
  const p = nutrientsProblem(g);
  if (p) return p;
  if ((g as Goals).kcal <= 0) return "kcal goal must be > 0";
  return null;
}

function entryProblem(e: Partial<FoodDiaryEntry>): string | null {
  if (e.kind !== undefined && e.kind !== "food") return "entry kind invalid";
  if (typeof e.id !== "string" || !e.id) return "entry id missing";
  if (!isValidDateKey(e.date)) return "invalid date";
  if (!isMeal(e.meal)) return "invalid meal";
  if (!isFiniteNum(e.grams) || e.grams <= 0) return "grams must be > 0";
  const fp = foodProblem(e.food);
  if (fp) return fp;
  if (!e.food) return "food missing";
  if (e.measure !== undefined) {
    const mp = measureProblem(e.measure, e.grams, foodConverter(e.food.defaultServingGrams));
    if (mp) return mp;
  }
  const scaled = scaleNutrients(e.food.per100g, e.grams);
  if (NUTRIENT_KEYS.some((k) => !Number.isFinite(scaled[k]))) return "nutrient values overflow";
  return null;
}

function recordProblem(r: unknown): string | null {
  if (!r || typeof r !== "object") return "record missing";
  const kind = (r as { kind?: unknown }).kind;
  const p = kind === "recipe" ? recipeEntryProblem(r) : entryProblem(r as Partial<FoodDiaryEntry>);
  if (p) return p;
  return isEpoch((r as DiaryEntryRecord).createdAt) ? null : "createdAt invalid";
}

const settingsProblem = (s: unknown): string | null =>
  !s || typeof s !== "object" || (s as SettingsRecord).id !== "guest"
    ? "settings missing"
    : !isEpoch((s as SettingsRecord).updatedAt)
      ? "updatedAt invalid"
      : goalsProblem((s as SettingsRecord).goals);

const markerProblem = (m: unknown): string | null =>
  !m ||
  typeof m !== "object" ||
  (m as InitializationRecord).key !== "initialization" ||
  (m as InitializationRecord).seedVersion !== SEED_VERSION ||
  !isEpoch((m as InitializationRecord).initializedAt)
    ? "initialization marker invalid"
    : null;

export function customFoodProblem(r: unknown): string | null {
  const p = foodProblem(r);
  if (p) return p;
  const c = r as CustomFoodRecord;
  if (c.isCustom !== true) return "saved food must be custom";
  if (c.source !== undefined) return "USDA foods can't be saved to My foods";
  return isEpoch(c.createdAt) ? null : "createdAt invalid";
}

const validateCustomFoods = (foods: unknown[]) => {
  for (const f of foods) {
    const p = customFoodProblem(f);
    if (p) throw new IntegrityError(`Stored saved food problem: ${p}.`);
  }
};

/** Case-insensitive name, then id. */
export const compareFoods = (a: Food, b: Food) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** Deterministic display order: createdAt, then id. */
export const compareEntries = (a: DiaryEntryRecord, b: DiaryEntryRecord) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const sameEntry = (a: DiaryEntry, b: DiaryEntry): boolean => {
  if (a.date !== b.date || a.meal !== b.meal || !sameMeasure(a.measure, b.measure)) return false;
  if (a.kind === "recipe" || b.kind === "recipe")
    return (
      a.kind === "recipe" &&
      b.kind === "recipe" &&
      a.servings === b.servings &&
      JSON.stringify(pickRecipeSnapshot(a.recipe)) === JSON.stringify(pickRecipeSnapshot(b.recipe))
    );
  return (
    a.grams === b.grams && JSON.stringify(pickFood(a.food)) === JSON.stringify(pickFood(b.food))
  );
};

/** Deep copy of exactly the persisted fields of a record. */
export const copyEntryRecord = (r: DiaryEntryRecord): DiaryEntryRecord =>
  r.kind === "recipe"
    ? {
        kind: "recipe",
        id: r.id,
        date: r.date,
        meal: r.meal,
        servings: r.servings,
        recipe: pickRecipeSnapshot(r.recipe),
        ...pickMeasure(r.measure),
        createdAt: r.createdAt,
      }
    : {
        ...(r.kind === "food" ? { kind: "food" as const } : {}),
        id: r.id,
        date: r.date,
        meal: r.meal,
        grams: r.grams,
        food: pickFood(r.food),
        ...pickMeasure(r.measure),
        createdAt: r.createdAt,
      };

/** Compares every persisted field explicitly (not object identity). */
export const sameEntryRecord = (a: DiaryEntryRecord, b: DiaryEntryRecord) =>
  a.id === b.id && a.createdAt === b.createdAt && sameEntry(a, b);

export interface EntryChanges {
  grams: number;
  /** Entered quantity/unit; omit to store no measure (legacy grams-only). */
  measure?: FoodMeasure;
  meal: Meal;
  date: string;
}
export interface RecipeEntryChanges {
  servings: number;
  measure?: RecipeMeasure;
  meal: Meal;
  date: string;
}
export interface UpdateEntryInput {
  id: string;
  /** Copy of the saved record as it was when the edit opened. */
  expected: DiaryEntryRecord;
  /** Grams for food entries; servings for recipe entries. */
  changes: EntryChanges | RecipeEntryChanges;
}

export interface GuestSnapshot {
  entries: DiaryEntryRecord[];
  goals: Goals;
  customFoods: CustomFoodRecord[];
  recipes: SavedRecipeRecord[];
  savedUsdaFoods: SavedUsdaFoodRecord[];
}

export interface LogSavedFoodInput {
  /** Operation/entry UUID, kept for retries. */
  entryId: string;
  foodId: string;
  library?: "manual" | "usda";
  date: string;
  meal: Meal;
  grams: number;
  /** Entered quantity/unit, validated against the saved food's own default portion. */
  measure?: FoodMeasure;
}

const sameFood = (a: Food, b: Food) => JSON.stringify(pickFood(a)) === JSON.stringify(pickFood(b));

export function createGuestRepository(db: MacroLensDB, now: () => number = Date.now) {
  // Serialize this tab's mutations (including clear) so they never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const requireMarker = async () => {
    const m = await db.meta.get("initialization");
    if (!m) throw new NotInitializedError("Guest storage is not initialized.");
    const p = markerProblem(m);
    if (p) throw new IntegrityError(`Stored data problem: ${p}.`);
  };

  const validateRecipes = async () => {
    const recipes = await db.recipes.toArray();
    for (const recipe of recipes) {
      if (savedRecipeProblem(recipe)) throw new IntegrityError("Stored recipe is invalid.");
    }
    validateRecipeReceipts(await db.meta.get("recipe-receipts"));
    return recipes.sort(compareRecipes);
  };

  return {
    ...createRecipeRepository(db, now, serial, requireMarker),
    ...createSavedUsdaRepository(db, now, serial, requireMarker),
    ...createRecipeLogRepository(db, now, serial, requireMarker),
    /** Idempotent; one transaction over all stores. Never seeds diary entries. */
    initializeGuest: () =>
      serial(async () => {
        await db.open();
        // Dexie 4 opens a newer on-disk version without error; refuse to touch it.
        // Dexie stores the native version as declared version × 10.
        if (db.backendDB().version / 10 > SCHEMA_VERSION) {
          db.close(); // Fail closed even if a caller ignores failed initialization.
          throw new NewerSchemaError("Stored data comes from a newer app version.");
        }
        return db.transaction(
          "rw",
          [db.diaryEntries, db.settings, db.meta, db.customFoods, db.recipes, db.savedUsdaFoods],
          async () => {
            const marker = await db.meta.get("initialization");
            await validateRecipes();
            for (const f of await db.savedUsdaFoods.toArray()) {
              if (savedUsdaFoodProblem(f)) throw new IntegrityError("Stored USDA food is invalid.");
            }
            validateSavedFoodReceipts(await db.meta.get("saved-food-receipts"));
            validateRecipeLogReceipts(await db.meta.get("recipe-log-receipts"));
            validateCustomFoods(await db.customFoods.toArray());
            const settings = await db.settings.get("guest");
            const entries = await db.diaryEntries.toArray();
            for (const e of entries) {
              const p = recordProblem(e);
              if (p) throw new IntegrityError(`Stored diary entry problem: ${p}.`);
            }
            if (marker) {
              const mp = markerProblem(marker);
              if (mp) throw new IntegrityError(`Stored data problem: ${mp}.`);
              const sp = settingsProblem(settings);
              if (sp) throw new IntegrityError(`Stored settings problem: ${sp}.`);
              return;
            }
            if (settings) {
              const sp = settingsProblem(settings);
              if (sp) throw new IntegrityError(`Stored settings problem: ${sp}.`);
            } else {
              await db.settings.put({ id: "guest", goals: { ...DEFAULT_GOALS }, updatedAt: now() });
            }
            await db.meta.put({
              key: "initialization",
              seedVersion: SEED_VERSION,
              initializedAt: now(),
            });
          },
        );
      }),

    /** Reads and validates everything; malformed data raises IntegrityError. */
    readSnapshot: (): Promise<GuestSnapshot> =>
      db.transaction(
        "r",
        [db.diaryEntries, db.settings, db.meta, db.customFoods, db.recipes, db.savedUsdaFoods],
        async () => {
          await requireMarker();
          const settings = await db.settings.get("guest");
          const sp = settingsProblem(settings);
          if (sp) throw new IntegrityError(`Stored settings problem: ${sp}.`);
          const entries = await db.diaryEntries.toArray();
          for (const e of entries) {
            const p = recordProblem(e);
            if (p) throw new IntegrityError(`Stored diary entry problem: ${p}.`);
          }
          const recipes = await validateRecipes();
          const savedUsdaFoods = await db.savedUsdaFoods.toArray();
          for (const f of savedUsdaFoods) {
            if (savedUsdaFoodProblem(f)) throw new IntegrityError("Stored USDA food is invalid.");
          }
          validateSavedFoodReceipts(await db.meta.get("saved-food-receipts"));
          validateRecipeLogReceipts(await db.meta.get("recipe-log-receipts"));
          const customFoods = await db.customFoods.toArray();
          validateCustomFoods(customFoods);
          return {
            entries: entries.sort(compareEntries),
            goals: (settings as SettingsRecord).goals,
            customFoods: customFoods.sort(compareFoods),
            recipes,
            savedUsdaFoods: savedUsdaFoods.sort(compareFoods),
          };
        },
      ),

    /**
     * Insert one entry. Re-submitting the same operation id with identical data is a no-op success.
     * With `saveToLibrary`, the entry's food is also saved to My foods in the same transaction
     * (its id must be a fresh UUID); either both commit or neither does.
     */
    addEntry: (input: FoodDiaryEntry, opts: { saveToLibrary?: boolean } = {}) => {
      const p = entryProblem(input ?? {});
      if (p) return Promise.reject(new ValidationError(`Entry rejected: ${p}.`));
      const save = opts.saveToLibrary === true;
      if (save && (input.food.isCustom !== true || input.food.source !== undefined))
        return Promise.reject(new ValidationError("Only custom foods can be saved."));
      const ts = now();
      const record: DiaryEntryRecord = {
        id: input.id,
        date: input.date,
        meal: input.meal,
        grams: input.grams,
        food: pickFood(input.food),
        ...pickMeasure(input.measure),
        createdAt: ts,
      };
      const saved: CustomFoodRecord | null = save
        ? { ...pickFood(input.food), isCustom: true, createdAt: ts }
        : null;
      return serial(() =>
        db.transaction(
          "rw",
          [db.diaryEntries, db.meta, db.customFoods, db.savedUsdaFoods],
          async () => {
            await requireMarker();
            if (await db.meta.get(deletedEntryKey(record.id)))
              throw new EntryMissingError("Entry is no longer available.");
            const existing = await db.diaryEntries.get(record.id);
            if (existing) {
              // Already committed: succeed without touching the library (it may have been deleted since).
              if (sameEntry(existing, record)) return;
              throw new ValidationError("Entry rejected: id already used.");
            }
            await requireFiniteDayNutrition(db, record);
            if (saved) {
              const prior = await db.customFoods.get(saved.id);
              if (prior) {
                if (!sameFood(prior, saved))
                  throw new ValidationError("Saved food rejected: id already used.");
              } else {
                await db.customFoods.add(saved);
              }
            }
            await db.diaryEntries.add(record);
          },
        ),
      );
    },

    /** Atomic snapshot-only batch. No library writes or new persisted representation.
     * Stable row IDs belong to one frozen submission. Complete identical retries succeed;
     * partial overlaps reject rather than treating independent entries as a batch receipt. */
    addIngredientEntries: (
      inputs: FoodDiaryEntry[],
      opts: { sources?: IngredientEntrySources } = {},
    ) => {
      if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 30)
        return Promise.reject(new ValidationError("Choose 1–30 ingredients."));
      const ids = new Set<string>();
      const records: FoodEntryRecord[] = [];
      const ts = now();
      for (const input of inputs) {
        const problem = entryProblem(input ?? {});
        if (problem) return Promise.reject(new ValidationError(`Entry rejected: ${problem}.`));
        if (ids.has(input.id)) return Promise.reject(new ValidationError("Duplicate entry id."));
        if (input.date !== inputs[0]!.date || input.meal !== inputs[0]!.meal)
          return Promise.reject(new ValidationError("Ingredients must share a date and meal."));
        ids.add(input.id);
        records.push({
          id: input.id,
          date: input.date,
          meal: input.meal,
          grams: input.grams,
          food: pickFood(input.food),
          ...pickMeasure(input.measure),
          createdAt: ts,
        });
      }
      const sources = { ...opts.sources };
      if (
        Object.entries(sources).some(
          ([id, source]) => !ids.has(id) || (source !== "manual" && source !== "usda"),
        )
      )
        return Promise.reject(new ValidationError("Invalid ingredient library origin."));
      return serial(() =>
        db.transaction(
          "rw",
          [db.diaryEntries, db.meta, db.customFoods, db.savedUsdaFoods],
          async () => {
            await requireMarker();
            const existing = await db.diaryEntries.bulkGet(records.map((r) => r.id));
            for (let i = 0; i < records.length; i++) {
              const next = records[i]!;
              if (await db.meta.get(deletedEntryKey(next.id)))
                throw new EntryMissingError(
                  "An ingredient was deleted or cleared. Nothing was added.",
                );
              const prior = existing[i];
              if (prior && recordProblem(prior))
                throw new IntegrityError("Stored ingredient is invalid.");
              if (prior && !sameEntry(prior, next))
                throw new EntryConflictError("An ingredient changed. Nothing was added.");
            }
            if (existing.every(Boolean)) return;
            if (existing.some(Boolean))
              throw new EntryConflictError("Partial ingredient batch. Nothing was added.");
            for (const next of records) {
              const source = sources[next.id];
              if (!source) continue;
              const current =
                source === "manual"
                  ? await db.customFoods.get(next.food.id)
                  : await db.savedUsdaFoods.get(next.food.id);
              if (!current) throw new FoodMissingError("Saved ingredient is no longer available.");
              const problem =
                source === "manual" ? customFoodProblem(current) : savedUsdaFoodProblem(current);
              if (problem) throw new IntegrityError("Stored saved ingredient is invalid.");
              if (!sameFood(current, next.food))
                throw new EntryConflictError("Saved ingredient changed. Nothing was added.");
            }
            // Validate against the progressively written day INSIDE the same transaction. A later
            // overflow/failure rolls all prior inserts back; no partial meal becomes observable.
            for (const next of records) {
              await requireFiniteDayNutrition(db, next);
              await db.diaryEntries.add(next);
            }
          },
        ),
      );
    },

    /**
     * Log a My foods item: reads the saved food and copies its snapshot into a new entry.
     * A committed retry succeeds even if the saved food was later deleted; otherwise a
     * missing food raises FoodMissingError and is never recreated.
     */
    logSavedFood: (input: LogSavedFoodInput) => {
      const c: LogSavedFoodInput = {
        entryId: input?.entryId,
        foodId: input?.foodId,
        library: input?.library ?? "manual",
        date: input?.date,
        meal: input?.meal,
        grams: input?.grams,
        ...(input?.measure !== undefined
          ? {
              measure:
                input.measure && typeof input.measure === "object"
                  ? { quantity: input.measure.quantity, unit: input.measure.unit }
                  : input.measure,
            }
          : {}),
      };
      if (c.library !== "manual" && c.library !== "usda")
        return Promise.reject(new ValidationError("Invalid saved library."));
      if (typeof c.entryId !== "string" || !c.entryId)
        return Promise.reject(new ValidationError("Entry id missing."));
      if (typeof c.foodId !== "string" || !c.foodId)
        return Promise.reject(new ValidationError("Food id missing."));
      if (!isValidDateKey(c.date)) return Promise.reject(new ValidationError("Invalid date."));
      if (!isMeal(c.meal)) return Promise.reject(new ValidationError("Invalid meal."));
      if (!isFiniteNum(c.grams) || c.grams <= 0)
        return Promise.reject(new ValidationError("Grams must be > 0."));
      return serial(() =>
        db.transaction(
          "rw",
          [db.diaryEntries, db.meta, db.customFoods, db.savedUsdaFoods],
          async () => {
            await requireMarker();
            if (await db.meta.get(deletedEntryKey(c.entryId)))
              throw new EntryMissingError("Entry is no longer available.");
            const existing = await db.diaryEntries.get(c.entryId);
            if (existing) {
              if (
                existing.kind !== "recipe" &&
                existing.food.id === c.foodId &&
                existing.date === c.date &&
                existing.meal === c.meal &&
                existing.grams === c.grams &&
                sameMeasure(existing.measure, c.measure)
              )
                return;
              throw new ValidationError("Entry rejected: id already used.");
            }
            const food =
              c.library === "usda"
                ? await db.savedUsdaFoods.get(c.foodId)
                : await db.customFoods.get(c.foodId);
            if (!food) throw new FoodMissingError("Saved food is no longer available.");
            const fp = c.library === "usda" ? savedUsdaFoodProblem(food) : customFoodProblem(food);
            if (fp) throw new IntegrityError(`Stored saved food problem: ${fp}.`);
            const record: DiaryEntryRecord = {
              id: c.entryId,
              date: c.date,
              meal: c.meal,
              grams: c.grams,
              food: pickFood(food),
              ...pickMeasure(c.measure),
              createdAt: now(),
            };
            const ep = entryProblem(record);
            if (ep) throw new ValidationError(`Entry rejected: ${ep}.`);
            await requireFiniteDayNutrition(db, record);
            await db.diaryEntries.add(record);
          },
        ),
      );
    },

    /** Delete a saved food. Diary entries keep their own snapshots and are never touched. Idempotent. */
    removeCustomFood: (id: string) => {
      if (typeof id !== "string" || !id)
        return Promise.reject(new ValidationError("Food id missing."));
      return serial(() =>
        db.transaction("rw", db.customFoods, db.meta, async () => {
          await requireMarker();
          await db.customFoods.delete(id);
        }),
      );
    },

    /** Deleting a missing entry is an idempotent success. */
    removeEntry: (id: string) => {
      if (typeof id !== "string" || !id)
        return Promise.reject(new ValidationError("Entry id missing."));
      return serial(() =>
        db.transaction("rw", db.diaryEntries, db.meta, async () => {
          await requireMarker();
          await db.meta.put({ key: deletedEntryKey(id), entryId: id });
          await db.diaryEntries.delete(id);
        }),
      );
    },

    /**
     * Conditionally edit grams/meal/date of one entry, preserving id, createdAt and food snapshot.
     * Succeeds without writing if the entry already equals the intended result (safe retry).
     */
    updateEntry: (input: UpdateEntryInput) => {
      const id = input?.id;
      if (typeof id !== "string" || !id)
        return Promise.reject(new ValidationError("Entry id missing."));
      const ex = input.expected;
      if (!ex || typeof ex !== "object" || ex.id !== id)
        return Promise.reject(new ValidationError("Expected entry does not match id."));
      const ep = recordProblem(ex);
      if (ep) return Promise.reject(new ValidationError(`Expected entry invalid: ${ep}.`));
      const c = input.changes;
      if (!c || typeof c !== "object")
        return Promise.reject(new ValidationError("Changes missing."));
      // Copy everything now so later caller mutation can't affect the queued write.
      const expected = copyEntryRecord(ex);
      let intended: DiaryEntryRecord;
      if (expected.kind === "recipe") {
        const rc = c as Partial<RecipeEntryChanges>;
        if ("grams" in c)
          return Promise.reject(new ValidationError("Recipe entries use servings."));
        const { measure: _m, ...base } = copyEntryRecord(expected) as RecipeDiaryEntry & {
          createdAt: number;
        };
        void _m;
        intended = {
          ...base,
          servings: rc.servings as number,
          meal: rc.meal as Meal,
          date: rc.date as string,
          ...(rc.measure !== undefined
            ? { measure: { quantity: rc.measure.quantity, unit: rc.measure.unit } }
            : {}),
        } as RecipeDiaryEntry & { createdAt: number };
      } else {
        const fc = c as Partial<EntryChanges>;
        if ("servings" in c) return Promise.reject(new ValidationError("Food entries use grams."));
        const { measure: _m, ...base } = copyEntryRecord(expected) as FoodDiaryEntry & {
          createdAt: number;
        };
        void _m;
        intended = {
          ...base,
          grams: fc.grams as number,
          meal: fc.meal as Meal,
          date: fc.date as string,
          ...(fc.measure !== undefined
            ? { measure: { quantity: fc.measure.quantity, unit: fc.measure.unit } }
            : {}),
        } as FoodDiaryEntry & { createdAt: number };
      }
      const ip = recordProblem(intended);
      if (ip) return Promise.reject(new ValidationError(`Entry rejected: ${ip}.`));
      return serial(() =>
        db.transaction("rw", db.diaryEntries, db.meta, async () => {
          await requireMarker();
          const current = await db.diaryEntries.get(id);
          if (!current) throw new EntryMissingError("Entry is no longer available.");
          const p = recordProblem(current);
          if (p) throw new IntegrityError(`Stored diary entry problem: ${p}.`);
          if (sameEntryRecord(current, intended)) return;
          if (!sameEntryRecord(current, expected))
            throw new EntryConflictError("Entry changed since editing began.");
          // Full replacement with the validated intended record (same id/createdAt/snapshot),
          // so a removed measure is removed too.
          await requireFiniteDayNutrition(db, intended);
          await db.diaryEntries.put(intended);
        }),
      );
    },

    saveGoals: (goals: Goals) => {
      const p = goalsProblem(goals);
      if (p) return Promise.reject(new ValidationError(`Goals rejected: ${p}.`));
      const g: Goals = {
        kcal: goals.kcal,
        protein: goals.protein,
        carbs: goals.carbs,
        fat: goals.fat,
      };
      return serial(() =>
        db.transaction("rw", db.settings, db.meta, async () => {
          await requireMarker();
          await db.settings.put({ id: "guest", goals: g, updatedAt: now() });
        }),
      );
    },

    /** Atomically delete all diary entries and saved foods and restore default goals; keeps the marker and the database. */
    clearGuestData: () =>
      serial(() =>
        db.transaction(
          "rw",
          [db.diaryEntries, db.settings, db.meta, db.customFoods, db.recipes, db.savedUsdaFoods],
          async () => {
            await requireMarker();
            // Preserve identities in the same transaction before discarding snapshots.
            // Keep existing tombstones across repeated clears, including clock rollback.
            for (const id of await db.diaryEntries.toCollection().primaryKeys()) {
              await db.meta.put({ key: deletedEntryKey(id), entryId: id });
            }
            await db.diaryEntries.clear();
            await db.customFoods.clear();
            await db.recipes.clear();
            await db.savedUsdaFoods.clear();
            const savedReceipts = await db.meta.get("saved-food-receipts");
            validateSavedFoodReceipts(savedReceipts);
            await db.meta.put({
              key: "saved-food-receipts",
              expiredThrough: Math.max(
                now(),
                savedReceipts?.expiredThrough ?? 0,
                ...(savedReceipts?.receipts.map((r) => r.operation.issuedAt) ?? []),
              ),
              receipts: [],
            });
            const recipeReceipts = await db.meta.get("recipe-receipts");
            validateRecipeReceipts(recipeReceipts);
            await db.meta.put({
              key: "recipe-receipts",
              expiredThrough: Math.max(
                now(),
                recipeReceipts?.expiredThrough ?? 0,
                ...(recipeReceipts?.receipts.map((r) => r.operation.issuedAt) ?? []),
              ),
              receipts: [],
            });
            const logReceipts = await db.meta.get("recipe-log-receipts");
            validateRecipeLogReceipts(logReceipts);
            await db.meta.put(clearedRecipeLogBook(logReceipts, now()));
            await db.settings.put({ id: "guest", goals: { ...DEFAULT_GOALS }, updatedAt: now() });
          },
        ),
      ),
  };
}

export type GuestRepository = ReturnType<typeof createGuestRepository>;

export type StorageErrorKind =
  | "unavailable"
  | "security"
  | "quota"
  | "blocked"
  | "newer-version"
  | "version-change"
  | "integrity"
  | "validation"
  | "missing"
  | "food-missing"
  | "conflict"
  | "unknown";

/** Map storage failures to user-facing messages. Never includes diary contents. */
export function describeStorageError(err: unknown): { kind: StorageErrorKind; message: string } {
  const e = err as { name?: string; inner?: { name?: string } } | null;
  const names = [e?.name, e?.inner?.name].filter(Boolean) as string[];
  const has = (n: string) => names.includes(n);
  if (has("IntegrityError") || has("NotInitializedError"))
    return {
      kind: "integrity",
      message:
        "Saved guest data in this browser looks damaged or incomplete. Nothing was deleted. Try again, or clear site data for this site in your browser settings to start over.",
    };
  if (has("RecipeMissingError"))
    return { kind: "missing", message: "This recipe is no longer available." };
  if (has("RecipeConflictError"))
    return {
      kind: "conflict",
      message: "This recipe changed in another tab. Reload the saved recipe.",
    };
  if (has("EntryMissingError"))
    return { kind: "missing", message: "This entry is no longer available." };
  if (has("FoodMissingError"))
    return {
      kind: "food-missing",
      message: "This saved food was deleted, so it can't be logged. Pick another food.",
    };
  if (has("EntryConflictError"))
    return {
      kind: "conflict",
      message:
        "This entry changed in another tab. Reload the saved entry, then make your changes again.",
    };
  if (has("ValidationError"))
    return {
      kind: "validation",
      message: "That entry has invalid values. Check the numbers and try again.",
    };
  if (has("VersionError"))
    return {
      kind: "newer-version",
      message:
        "This browser has data from a newer version of MacroLens. Refresh the page to load the latest version. Nothing was deleted.",
    };
  if (has("MissingAPIError"))
    return {
      kind: "unavailable",
      message:
        "This browser can't save guest data (storage is unavailable, for example in some private modes).",
    };
  if (has("SecurityError"))
    return {
      kind: "security",
      message:
        "Your browser blocked local storage for this site. Allow site data in browser settings, then try again.",
    };
  if (has("QuotaExceededError"))
    return {
      kind: "quota",
      message: "Your browser's storage is full. Free up space, then try again.",
    };
  return {
    kind: "unknown",
    message: "Couldn't access guest data in this browser. Please try again.",
  };
}
