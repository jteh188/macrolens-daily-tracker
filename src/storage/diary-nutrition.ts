import { totalForEntries } from "@/domain/nutrition";
import type { DiaryEntryRecord, MacroLensDB } from "./db";
import { ValidationError } from "./errors";

/** Called within the diary write transaction, including for destination-date edits.
 * Nonnegative nutrients make a finite day total sufficient for its meal totals too.
 * No size cap or rounding: reject only results outside the finite number range. */
export async function requireFiniteDayNutrition(db: MacroLensDB, next: DiaryEntryRecord) {
  const day = await db.diaryEntries.where("date").equals(next.date).toArray();
  const total = totalForEntries([...day.filter((e) => e.id !== next.id), next]);
  if (Object.values(total).some((n) => !Number.isFinite(n)))
    throw new ValidationError("Daily nutrient totals are too large. Check the amounts.");
}
