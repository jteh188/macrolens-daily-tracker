import Dexie, { type DexieOptions, type Table } from "dexie";
import type { DiaryEntry, Goals } from "@/domain/types";

/**
 * Browser-local guest database (IndexedDB via Dexie).
 *
 * Schema policy: version 1 has no upgrade function. Future changes must add a
 * new `db.version(n)` with additive stores/indexes and, if data must change, a
 * transactional `.upgrade()` — never delete or recreate the database to recover.
 */
export const GUEST_DB_NAME = "macrolens-guest";
export const SEED_VERSION = 1;
/** Schema version this build declares. */
export const SCHEMA_VERSION = 1;

export type DiaryEntryRecord = DiaryEntry & { createdAt: number };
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

export class MacroLensDB extends Dexie {
  diaryEntries!: Table<DiaryEntryRecord, string>;
  settings!: Table<SettingsRecord, string>;
  meta!: Table<InitializationRecord, string>;

  constructor(name: string = GUEST_DB_NAME, options?: DexieOptions) {
    super(name, options);
    this.version(SCHEMA_VERSION).stores({
      diaryEntries: "id, date, [date+meal]",
      settings: "id",
      meta: "key",
    });
  }
}
