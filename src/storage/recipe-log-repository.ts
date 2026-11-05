import { requireFiniteDayNutrition } from "./diary-nutrition";
import { RECIPES } from "@/data/fixtures";
import { isValidDateKey } from "@/domain/dates";
import {
  MAX_SERVINGS_EATEN,
  recipeEntryProblem,
  snapshotFromExample,
  snapshotFromSaved,
} from "@/domain/recipe-entry";
import { isUuid, savedRecipeProblem } from "@/domain/recipes";
import { MAX_QUANTITY, RECIPE_UNITS, type RecipeMeasure } from "@/domain/units";
import { MEALS, type Meal, type RecipeSnapshot } from "@/domain/types";
import type { DiaryEntryRecord, MacroLensDB, RecipeLogReceiptRecord, RecipeOperation } from "./db";
import { IntegrityError, RecipeConflictError, RecipeMissingError, ValidationError } from "./errors";

/**
 * Logging a recipe to the diary. The operation id is also the new entry id.
 * Same bounded-receipt design as recipe saves: at most MAX_RECEIPTS receipts within a 24h
 * window; evicted/expired operations fall under the `expiredThrough` watermark and are rejected,
 * so a stale retry can never recreate a deleted or cleared entry.
 */
export type LogRecipeInput = {
  operation: RecipeOperation;
  date: string;
  meal: Meal;
  servings: number;
  /** M2.8: entered quantity/unit, validated against the snapshot read in the transaction. */
  measure?: RecipeMeasure;
} & (
  | { source: "personal"; recipeId: string; expectedRevision: number }
  | { source: "example"; recipeId: string }
);

const MAX_RECEIPTS = 64;
const RETRY_WINDOW = 24 * 60 * 60 * 1000;
const epoch = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const operationValid = (o: RecipeOperation | undefined) => !!o && isUuid(o.id) && epoch(o.issuedAt);
const isMeal = (m: unknown): m is Meal =>
  typeof m === "string" && (MEALS as readonly string[]).includes(m);

interface Signed {
  kind: "recipe-log";
  source: "personal" | "example";
  recipeId: string;
  revision: number | null;
  date: string;
  meal: Meal;
  servings: number;
  measure?: RecipeMeasure;
}
// Measure is appended only when present so pre-M2.8 receipts keep their exact signatures.
const sign = (s: Omit<Signed, "kind">) =>
  JSON.stringify({
    kind: "recipe-log",
    source: s.source,
    recipeId: s.recipeId,
    revision: s.revision,
    date: s.date,
    meal: s.meal,
    servings: s.servings,
    ...(s.measure !== undefined
      ? { measure: { quantity: s.measure.quantity, unit: s.measure.unit } }
      : {}),
  });

const measureShapeValid = (m: unknown): m is RecipeMeasure =>
  !!m &&
  typeof m === "object" &&
  (RECIPE_UNITS as readonly unknown[]).includes((m as RecipeMeasure).unit) &&
  typeof (m as RecipeMeasure).quantity === "number" &&
  Number.isFinite((m as RecipeMeasure).quantity) &&
  (m as RecipeMeasure).quantity > 0 &&
  (m as RecipeMeasure).quantity <= MAX_QUANTITY;

function signatureValid(signature: unknown): boolean {
  if (typeof signature !== "string") return false;
  try {
    const r = JSON.parse(signature) as Signed;
    return (
      !!r &&
      r.kind === "recipe-log" &&
      (r.source === "personal"
        ? isUuid(r.recipeId) && Number.isSafeInteger(r.revision) && Number(r.revision) >= 1
        : r.source === "example" &&
          typeof r.recipeId === "string" &&
          r.recipeId.length > 0 &&
          r.revision === null) &&
      isValidDateKey(r.date) &&
      isMeal(r.meal) &&
      typeof r.servings === "number" &&
      Number.isFinite(r.servings) &&
      r.servings > 0 &&
      r.servings <= MAX_SERVINGS_EATEN &&
      (r.measure === undefined || measureShapeValid(r.measure)) &&
      signature === sign(r)
    );
  } catch {
    return false;
  }
}

export function validateRecipeLogReceipts(
  r: unknown,
): asserts r is RecipeLogReceiptRecord | undefined {
  if (r === undefined) return;
  const v = r as RecipeLogReceiptRecord;
  if (
    !v ||
    v.key !== "recipe-log-receipts" ||
    !epoch(v.expiredThrough) ||
    !Array.isArray(v.receipts) ||
    v.receipts.length > MAX_RECEIPTS ||
    v.receipts.some(
      (x) =>
        !x ||
        !operationValid(x.operation) ||
        x.operation.issuedAt <= v.expiredThrough ||
        !signatureValid(x.signature),
    ) ||
    new Set(v.receipts.map((x) => x.operation.id)).size !== v.receipts.length
  )
    throw new IntegrityError("Stored recipe log retry records are invalid.");
}

/** Watermark for clear: covers every receipt (even future-issued) so none can replay. */
export const clearedRecipeLogBook = (
  prior: RecipeLogReceiptRecord | undefined,
  time: number,
): RecipeLogReceiptRecord => ({
  key: "recipe-log-receipts",
  expiredThrough: Math.max(
    time,
    prior?.expiredThrough ?? 0,
    ...(prior?.receipts.map((r) => r.operation.issuedAt) ?? []),
  ),
  receipts: [],
});

export function createRecipeLogRepository(
  db: MacroLensDB,
  now: () => number,
  serial: <T>(fn: () => Promise<T>) => Promise<T>,
  requireMarker: () => Promise<void>,
) {
  return {
    logRecipe: (input: LogRecipeInput): Promise<void> => {
      if (!input || typeof input !== "object")
        return Promise.reject(new ValidationError("Recipe log missing."));
      if (!operationValid(input.operation))
        return Promise.reject(new ValidationError("Recipe log operation invalid."));
      if (!isValidDateKey(input.date)) return Promise.reject(new ValidationError("Invalid date."));
      if (!isMeal(input.meal)) return Promise.reject(new ValidationError("Invalid meal."));
      if (
        typeof input.servings !== "number" ||
        !Number.isFinite(input.servings) ||
        input.servings <= 0 ||
        input.servings > MAX_SERVINGS_EATEN
      )
        return Promise.reject(new ValidationError("Servings invalid."));
      if (input.measure !== undefined && !measureShapeValid(input.measure))
        return Promise.reject(new ValidationError("Recipe quantity invalid."));
      if (typeof input.recipeId !== "string" || !input.recipeId)
        return Promise.reject(new ValidationError("Recipe id missing."));
      let example: RecipeSnapshot | null = null;
      let revision: number | null = null;
      if (input.source === "example") {
        const r = RECIPES.find((x) => x.id === input.recipeId);
        if (!r) return Promise.reject(new RecipeMissingError("Example recipe not found."));
        example = snapshotFromExample(r);
      } else if (input.source === "personal") {
        if (
          !isUuid(input.recipeId) ||
          !Number.isSafeInteger(input.expectedRevision) ||
          input.expectedRevision < 1
        )
          return Promise.reject(new ValidationError("Recipe identity or revision is invalid."));
        revision = input.expectedRevision;
      } else return Promise.reject(new ValidationError("Recipe source invalid."));
      // Copy everything now so later caller mutation can't affect the queued write.
      const operation = { id: input.operation.id, issuedAt: input.operation.issuedAt };
      const fields = {
        source: input.source,
        recipeId: input.recipeId,
        revision,
        date: input.date,
        meal: input.meal,
        servings: input.servings,
        ...(input.measure !== undefined
          ? { measure: { quantity: input.measure.quantity, unit: input.measure.unit } }
          : {}),
      };
      const signature = sign(fields);
      return serial(() =>
        db.transaction("rw", [db.diaryEntries, db.recipes, db.meta], async () => {
          await requireMarker();
          const stored = await db.meta.get("recipe-log-receipts");
          validateRecipeLogReceipts(stored);
          const book: RecipeLogReceiptRecord = stored
            ? structuredClone(stored)
            : { key: "recipe-log-receipts", expiredThrough: 0, receipts: [] };
          const prior = book.receipts.find((r) => r.operation.id === operation.id);
          if (prior) {
            // Committed retry: succeed without rereading the (possibly changed) source,
            // and never recreate an entry deleted or moved since.
            if (prior.operation.issuedAt === operation.issuedAt && prior.signature === signature)
              return;
            throw new ValidationError(
              "Recipe log operation ID was already used with different values.",
            );
          }
          const time = now();
          if (
            operation.issuedAt <= book.expiredThrough ||
            operation.issuedAt < time - RETRY_WINDOW ||
            operation.issuedAt > time
          )
            throw new ValidationError("Recipe log retry expired. Review and log again.");
          if (await db.diaryEntries.get(operation.id))
            throw new ValidationError("Entry rejected: id already used.");
          let snapshot = example;
          if (!snapshot) {
            const current = await db.recipes.get(fields.recipeId);
            if (!current) throw new RecipeMissingError("This recipe is no longer available.");
            if (savedRecipeProblem(current)) throw new IntegrityError("Stored recipe is invalid.");
            if (current.revision !== revision)
              throw new RecipeConflictError("This recipe changed in another tab.");
            snapshot = snapshotFromSaved(current);
          }
          const record: DiaryEntryRecord = {
            kind: "recipe",
            id: operation.id,
            date: fields.date,
            meal: fields.meal,
            servings: fields.servings,
            recipe: snapshot,
            ...(fields.measure ? { measure: fields.measure } : {}),
            createdAt: time,
          };
          const p = recipeEntryProblem(record);
          if (p) throw new ValidationError(`Entry rejected: ${p}.`);
          await requireFiniteDayNutrition(db, record);
          await db.diaryEntries.add(record);
          book.receipts.push({ operation, signature });
          book.receipts.sort(
            (a, b) =>
              a.operation.issuedAt - b.operation.issuedAt ||
              a.operation.id.localeCompare(b.operation.id),
          );
          while (book.receipts.length > MAX_RECEIPTS) {
            const first = book.receipts.shift();
            if (first)
              book.expiredThrough = Math.max(book.expiredThrough, first.operation.issuedAt);
          }
          book.expiredThrough = Math.max(book.expiredThrough, time - RETRY_WINDOW);
          book.receipts = book.receipts.filter((r) => r.operation.issuedAt > book.expiredThrough);
          await db.meta.put(book);
        }),
      );
    },
  };
}
