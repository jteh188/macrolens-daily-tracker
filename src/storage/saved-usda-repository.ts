import { foodProblem, pickFood } from "@/domain/food";
import { isUuid } from "@/domain/recipes";
import type { Food } from "@/domain/types";
import type { MacroLensDB, RecipeOperation, SavedFoodReceiptRecord } from "./db";
import { IntegrityError, ValidationError } from "./errors";

export interface SaveUsdaFoodInput {
  food: Food;
  operation: RecipeOperation;
}
export interface DeleteUsdaFoodInput {
  id: string;
  operation: RecipeOperation;
}
export type SaveUsdaFoodResult = "saved" | "already-saved";
const MAX_RECEIPTS = 64;
const RETRY_WINDOW = 24 * 60 * 60 * 1000;
const epoch = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const validOp = (o: RecipeOperation | undefined) => !!o && isUuid(o.id) && epoch(o.issuedAt);
const validId = (id: unknown) =>
  typeof id === "string" && /^usda:[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id.slice(5)));

export function savedUsdaFoodProblem(food: unknown): string | null {
  const problem = foodProblem(food);
  if (problem) return problem;
  const f = food as Food & { createdAt?: unknown };
  if (!f.source || !validId(f.id) || f.isCustom !== undefined)
    return "saved USDA food must have provenance and no custom flag";
  return epoch(f.createdAt) ? null : "createdAt invalid";
}

function signatureValid(signature: unknown, result: unknown): boolean {
  if (typeof signature !== "string") return false;
  try {
    const value = JSON.parse(signature) as { kind?: string; id?: unknown; food?: Food };
    if (value.kind === "delete")
      return (
        validId(value.id) &&
        result === "deleted" &&
        signature === JSON.stringify({ kind: "delete", id: value.id })
      );
    if (
      value.kind !== "save" ||
      !value.food ||
      foodProblem(value.food) ||
      !value.food.source ||
      value.food.isCustom !== undefined
    )
      return false;
    return (
      (result === "saved" || result === "already-saved") &&
      signature === JSON.stringify({ kind: "save", food: pickFood(value.food) })
    );
  } catch {
    return false;
  }
}

export function validateSavedFoodReceipts(
  raw: unknown,
): asserts raw is SavedFoodReceiptRecord | undefined {
  if (raw === undefined) return;
  const r = raw as SavedFoodReceiptRecord;
  if (
    !r ||
    r.key !== "saved-food-receipts" ||
    !epoch(r.expiredThrough) ||
    !Array.isArray(r.receipts) ||
    r.receipts.length > MAX_RECEIPTS ||
    r.receipts.some(
      (x) =>
        !x ||
        !validOp(x.operation) ||
        x.operation.issuedAt <= r.expiredThrough ||
        !signatureValid(x.signature, x.result),
    ) ||
    new Set(r.receipts.map((x) => x.operation.id)).size !== r.receipts.length
  )
    throw new IntegrityError("Stored saved-food retry records are invalid.");
}

export function createSavedUsdaRepository(
  db: MacroLensDB,
  now: () => number,
  serial: <T>(fn: () => Promise<T>) => Promise<T>,
  requireMarker: () => Promise<void>,
) {
  const transact = (
    operation: RecipeOperation,
    signature: string,
    write: () => Promise<SavedFoodReceiptRecord["receipts"][number]["result"]>,
  ) =>
    serial(() =>
      db.transaction("rw", db.savedUsdaFoods, db.meta, async () => {
        await requireMarker();
        const stored = await db.meta.get("saved-food-receipts");
        validateSavedFoodReceipts(stored);
        const book: SavedFoodReceiptRecord = stored
          ? structuredClone(stored)
          : { key: "saved-food-receipts", expiredThrough: 0, receipts: [] };
        const previous = book.receipts.find((r) => r.operation.id === operation.id);
        if (previous) {
          if (
            previous.operation.issuedAt !== operation.issuedAt ||
            previous.signature !== signature
          )
            throw new ValidationError(
              "Saved-food operation ID was already used with different values.",
            );
          return previous.result;
        }
        const time = now();
        if (
          !epoch(time) ||
          operation.issuedAt <= book.expiredThrough ||
          operation.issuedAt < time - RETRY_WINDOW ||
          operation.issuedAt > time
        )
          throw new ValidationError(
            "Saved-food retry expired. Select the food again before saving.",
          );
        const result = await write();
        book.receipts.push({ operation, signature, result });
        book.receipts.sort(
          (a, b) =>
            a.operation.issuedAt - b.operation.issuedAt ||
            a.operation.id.localeCompare(b.operation.id),
        );
        while (book.receipts.length > MAX_RECEIPTS) {
          const first = book.receipts.shift();
          if (first) book.expiredThrough = Math.max(book.expiredThrough, first.operation.issuedAt);
        }
        book.expiredThrough = Math.max(book.expiredThrough, time - RETRY_WINDOW);
        book.receipts = book.receipts.filter((r) => r.operation.issuedAt > book.expiredThrough);
        await db.meta.put(book);
        return result;
      }),
    );
  return {
    saveUsdaFood: (input: SaveUsdaFoodInput): Promise<SaveUsdaFoodResult> => {
      if (
        !validOp(input?.operation) ||
        foodProblem(input?.food) ||
        !input.food.source ||
        input.food.isCustom !== undefined
      )
        return Promise.reject(
          new ValidationError("A complete USDA food and valid operation are required."),
        );
      const food = pickFood(input.food),
        operation = { ...input.operation };
      return transact(operation, JSON.stringify({ kind: "save", food }), async () => {
        const current = await db.savedUsdaFoods.get(food.id);
        if (current) {
          if (savedUsdaFoodProblem(current))
            throw new IntegrityError("Stored USDA food is invalid.");
          return "already-saved";
        }
        const record = { ...food, createdAt: now() };
        if (savedUsdaFoodProblem(record))
          throw new ValidationError("USDA food metadata is invalid.");
        await db.savedUsdaFoods.add(record);
        return "saved";
      }).then((result) => {
        if (result === "deleted") throw new IntegrityError("Invalid saved-food receipt result.");
        return result;
      });
    },
    deleteUsdaFood: (input: DeleteUsdaFoodInput): Promise<void> => {
      if (!validOp(input?.operation) || !validId(input?.id))
        return Promise.reject(new ValidationError("USDA identity or operation is invalid."));
      const id = input.id,
        operation = { ...input.operation };
      return transact(operation, JSON.stringify({ kind: "delete", id }), async () => {
        const current = await db.savedUsdaFoods.get(id);
        if (current && savedUsdaFoodProblem(current))
          throw new IntegrityError("Stored USDA food is invalid.");
        await db.savedUsdaFoods.delete(id);
        return "deleted";
      }).then(() => undefined);
    },
  };
}
