import { DEFAULT_GOALS } from "@/data/fixtures";
import { isValidDateKey } from "@/domain/dates";
import { scaleNutrients } from "@/domain/nutrition";
import {
  MEALS,
  type DiaryEntry,
  type Food,
  type Goals,
  type Meal,
  type Nutrients,
} from "@/domain/types";
import {
  SCHEMA_VERSION,
  SEED_VERSION,
  type DiaryEntryRecord,
  type InitializationRecord,
  type MacroLensDB,
  type SettingsRecord,
} from "./db";

/** Input rejected before any write. Messages never contain diary contents. */
export class ValidationError extends Error {
  override name = "ValidationError";
}
/** Stored data is malformed or a required record is missing. Never auto-reset. */
export class IntegrityError extends Error {
  override name = "IntegrityError";
}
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

export function foodProblem(f: unknown): string | null {
  if (!f || typeof f !== "object") return "food missing";
  const food = f as Partial<Food>;
  if (typeof food.id !== "string" || !food.id) return "food id missing";
  if (typeof food.name !== "string" || !food.name.trim() || food.name !== food.name.trim())
    return "food name must be trimmed and non-empty";
  if (food.brand !== undefined && typeof food.brand !== "string") return "brand must be text";
  if (food.isCustom !== undefined && typeof food.isCustom !== "boolean")
    return "isCustom must be boolean";
  if (!isFiniteNum(food.defaultServingGrams) || food.defaultServingGrams <= 0)
    return "default serving must be > 0";
  return nutrientsProblem(food.per100g);
}

export function goalsProblem(g: unknown): string | null {
  const p = nutrientsProblem(g);
  if (p) return p;
  if ((g as Goals).kcal <= 0) return "kcal goal must be > 0";
  return null;
}

function entryProblem(e: Partial<DiaryEntry>): string | null {
  if (typeof e.id !== "string" || !e.id) return "entry id missing";
  if (!isValidDateKey(e.date)) return "invalid date";
  if (!isMeal(e.meal)) return "invalid meal";
  if (!isFiniteNum(e.grams) || e.grams <= 0) return "grams must be > 0";
  const fp = foodProblem(e.food);
  if (fp) return fp;
  const scaled = scaleNutrients(e.food!.per100g, e.grams);
  if (NUTRIENT_KEYS.some((k) => !Number.isFinite(scaled[k]))) return "nutrient values overflow";
  return null;
}

function recordProblem(r: unknown): string | null {
  if (!r || typeof r !== "object") return "record missing";
  const p = entryProblem(r as DiaryEntryRecord);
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

/** Deterministic display order: createdAt, then id. */
export const compareEntries = (a: DiaryEntryRecord, b: DiaryEntryRecord) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const pickFood = (f: Food): Food => ({
  id: f.id,
  name: f.name,
  ...(f.brand !== undefined ? { brand: f.brand } : {}),
  per100g: {
    kcal: f.per100g.kcal,
    protein: f.per100g.protein,
    carbs: f.per100g.carbs,
    fat: f.per100g.fat,
  } as Nutrients,
  defaultServingGrams: f.defaultServingGrams,
  ...(f.isCustom !== undefined ? { isCustom: f.isCustom } : {}),
});

const sameEntry = (a: DiaryEntry, b: DiaryEntry) =>
  a.date === b.date &&
  a.meal === b.meal &&
  a.grams === b.grams &&
  JSON.stringify(pickFood(a.food)) === JSON.stringify(pickFood(b.food));

/** Compares every persisted field explicitly (not object identity). */
export const sameEntryRecord = (a: DiaryEntryRecord, b: DiaryEntryRecord) =>
  a.id === b.id && a.createdAt === b.createdAt && sameEntry(a, b);

export interface EntryChanges {
  grams: number;
  meal: Meal;
  date: string;
}
export interface UpdateEntryInput {
  id: string;
  /** Copy of the saved record as it was when the edit opened. */
  expected: DiaryEntryRecord;
  changes: EntryChanges;
}

export interface GuestSnapshot {
  entries: DiaryEntryRecord[];
  goals: Goals;
}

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

  return {
    /** Idempotent; one transaction over all stores. Never seeds diary entries. */
    initializeGuest: () =>
      serial(async () => {
        await db.open();
        // Dexie 4 opens a newer on-disk version without error; refuse to touch it.
        // Dexie stores the native version as declared version × 10.
        if (db.backendDB().version / 10 > SCHEMA_VERSION)
          throw new NewerSchemaError("Stored data comes from a newer app version.");
        return db.transaction("rw", db.diaryEntries, db.settings, db.meta, async () => {
          const marker = await db.meta.get("initialization");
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
        });
      }),

    /** Reads and validates everything; malformed data raises IntegrityError. */
    readSnapshot: (): Promise<GuestSnapshot> =>
      db.transaction("r", db.diaryEntries, db.settings, db.meta, async () => {
        await requireMarker();
        const settings = await db.settings.get("guest");
        const sp = settingsProblem(settings);
        if (sp) throw new IntegrityError(`Stored settings problem: ${sp}.`);
        const entries = await db.diaryEntries.toArray();
        for (const e of entries) {
          const p = recordProblem(e);
          if (p) throw new IntegrityError(`Stored diary entry problem: ${p}.`);
        }
        return { entries: entries.sort(compareEntries), goals: settings!.goals };
      }),

    /** Insert one entry. Re-submitting the same operation id with identical data is a no-op success. */
    addEntry: (input: DiaryEntry) => {
      const p = entryProblem(input);
      if (p) return Promise.reject(new ValidationError(`Entry rejected: ${p}.`));
      const record: DiaryEntryRecord = {
        id: input.id,
        date: input.date,
        meal: input.meal,
        grams: input.grams,
        food: pickFood(input.food),
        createdAt: now(),
      };
      return serial(() =>
        db.transaction("rw", db.diaryEntries, db.meta, async () => {
          await requireMarker();
          const existing = await db.diaryEntries.get(record.id);
          if (existing) {
            if (sameEntry(existing, record)) return;
            throw new ValidationError("Entry rejected: id already used.");
          }
          await db.diaryEntries.add(record);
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
      const expected: DiaryEntryRecord = {
        id: ex.id,
        date: ex.date,
        meal: ex.meal,
        grams: ex.grams,
        food: pickFood(ex.food),
        createdAt: ex.createdAt,
      };
      const intended: DiaryEntryRecord = {
        ...expected,
        food: pickFood(expected.food),
        grams: c.grams,
        meal: c.meal,
        date: c.date,
      };
      const ip = entryProblem(intended);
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
          await db.diaryEntries.update(id, {
            grams: intended.grams,
            meal: intended.meal,
            date: intended.date,
          });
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

    /** Atomically delete all diary entries and restore default goals; keeps the marker and the database. */
    clearGuestData: () =>
      serial(() =>
        db.transaction("rw", db.diaryEntries, db.settings, db.meta, async () => {
          await requireMarker();
          await db.diaryEntries.clear();
          await db.settings.put({ id: "guest", goals: { ...DEFAULT_GOALS }, updatedAt: now() });
        }),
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
  if (has("EntryMissingError"))
    return { kind: "missing", message: "This entry is no longer available." };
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
