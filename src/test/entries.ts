import type { DiaryEntryRecord, FoodEntryRecord } from "@/storage/db";

/** Narrow a stored diary record to a food entry in tests (throws for recipe entries). */
export function asFood(e: DiaryEntryRecord | undefined | null): FoodEntryRecord {
  if (!e || e.kind === "recipe") throw new Error("expected a food entry");
  return e;
}
