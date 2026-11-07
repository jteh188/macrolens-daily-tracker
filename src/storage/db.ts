import Dexie, { type DexieOptions, type Table } from "dexie";
import { IntegrityError } from "./errors";
import type {
  DiaryEntry,
  Food,
  FoodDiaryEntry,
  Goals,
  RecipeDiaryEntry,
  SavedRecipeRecord,
} from "@/domain/types";

/**
 * Browser-local guest database (IndexedDB via Dexie).
 *
 * Schema policy: version 1 is kept exactly as first shipped. Version 2 only adds
 * the empty `customFoods` store (no upgrade function: existing records are left
 * untouched and nothing is imported or seeded). Future changes must add a new
 * `db.version(n)` with additive stores/indexes and, if data must change, a
 * transactional `.upgrade()` — never delete or recreate the database to recover.
 */
export const GUEST_DB_NAME = "macrolens-guest";
/** Initialization compatibility version, not a request to seed user records.
 * Older writers require 1 on every transaction; 2 fences even Dexie auto-reopens. */
export const SEED_VERSION = 2;
/** Schema version this build declares. */
export const SCHEMA_VERSION = 7;

export type DiaryEntryRecord = DiaryEntry & { createdAt: number };
export type FoodEntryRecord = FoodDiaryEntry & { createdAt: number };
export type RecipeEntryRecord = RecipeDiaryEntry & { createdAt: number };
/** Saved "My foods" entry: a complete read-only Food with isCustom true. */
export type CustomFoodRecord = Food & { isCustom: true; createdAt: number };
export type SavedUsdaFoodRecord = Food & { createdAt: number };
export interface SavedFoodReceiptRecord {
  key: "saved-food-receipts";
  expiredThrough: number;
  receipts: {
    operation: RecipeOperation;
    signature: string;
    result: "saved" | "already-saved" | "deleted";
  }[];
}
export interface SettingsRecord {
  id: "guest";
  goals: Goals;
  updatedAt: number;
}
export interface InitializationRecord {
  key: "initialization";
  seedVersion: number;
  initializedAt: number;
}

export interface RecipeOperation {
  id: string;
  issuedAt: number;
}
export interface RecipeReceiptRecord {
  key: "recipe-receipts";
  expiredThrough: number;
  receipts: { operation: RecipeOperation; signature: string }[];
}

/** Bounded retry receipts for logging recipes to the diary (M2.7). */
export interface RecipeLogReceiptRecord {
  key: "recipe-log-receipts";
  expiredThrough: number;
  receipts: { operation: RecipeOperation; signature: string }[];
}

/** Identity-only tombstones: ordinary food operation IDs have no issuance timestamp,
 * so they cannot safely be expired using the bounded recipe receipt watermark. */
export interface DeletedEntryRecord {
  key: `deleted-entry:${string}`;
  entryId: string;
}

export class MacroLensDB extends Dexie {
  diaryEntries!: Table<DiaryEntryRecord, string>;
  settings!: Table<SettingsRecord, string>;
  meta!: Table<
    | InitializationRecord
    | RecipeReceiptRecord
    | SavedFoodReceiptRecord
    | RecipeLogReceiptRecord
    | DeletedEntryRecord,
    string
  >;
  customFoods!: Table<CustomFoodRecord, string>;
  recipes!: Table<SavedRecipeRecord, string>;
  savedUsdaFoods!: Table<SavedUsdaFoodRecord, string>;

  constructor(name: string = GUEST_DB_NAME, options?: DexieOptions) {
    super(name, options);
    this.version(1).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
    });
    this.version(2).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
    });
    this.version(3).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
    });
    this.version(4).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
      savedUsdaFoods: "id",
    });
    // v5 (M2.7): same stores/indexes. diaryEntries may now hold servings-based recipe
    // entries (kind "recipe"); existing records are never rewritten. The bump guards
    // older builds from reading the new union.
    this.version(5).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
      savedUsdaFoods: "id",
    });
    // v6 (M2.8): same stores/indexes. Records may carry optional `measure` (entered quantity +
    // unit) and recipes/snapshots optional `cookedWeightGrams`; old records stay valid and are
    // never rewritten. The bump guards older builds from misreading the new fields.
    this.version(6).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
      customFoods: "id",
      recipes: "id",
      savedUsdaFoods: "id",
    });
    // v7: same stores/indexes, no diary/library/recipe/receipt rewrites. The native
    // versionchange closes old UI tabs; the marker also rejects legacy auto-open writers.
    this.version(7)
      .stores({
        diaryEntries: "id, date, [date+meal]",
        settings: "id",
        meta: "key",
        customFoods: "id",
        recipes: "id",
        savedUsdaFoods: "id",
      })
      .upgrade(async (tx) => {
        const marker = await tx.table<InitializationRecord>("meta").get("initialization");
        if (marker === undefined) return; // Uninitialized legacy DB: normal initialization validates it.
        if (
          !marker ||
          marker.key !== "initialization" ||
          marker.seedVersion !== 1 ||
          !Number.isSafeInteger(marker.initializedAt) ||
          marker.initializedAt < 0
        )
          throw new IntegrityError("Stored initialization marker is invalid. Nothing was reset.");
        await tx.table<InitializationRecord>("meta").put({ ...marker, seedVersion: 2 });
      });
  }
}
