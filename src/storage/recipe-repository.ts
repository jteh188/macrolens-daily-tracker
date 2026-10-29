import { isUuid, normalizeRecipe, savedRecipeProblem } from "@/domain/recipes";
import type { RecipeContent, SavedRecipeRecord } from "@/domain/types";
import type { MacroLensDB, RecipeOperation, RecipeReceiptRecord } from "./db";
import { IntegrityError, RecipeConflictError, RecipeMissingError, ValidationError } from "./errors";

export interface SaveRecipeInput {
  id: string;
  expectedRevision: number | null;
  content: RecipeContent;
  operation: RecipeOperation;
}
export interface DeleteRecipeInput {
  id: string;
  expectedRevision: number;
  operation: RecipeOperation;
}
const MAX_RECEIPTS = 64;
const RETRY_WINDOW = 24 * 60 * 60 * 1000;
const epoch = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const operationValid = (o: RecipeOperation | undefined) => !!o && isUuid(o.id) && epoch(o.issuedAt);

function signatureValid(signature: unknown): boolean {
  if (typeof signature !== "string") return false;
  try {
    const r = JSON.parse(signature) as {
      kind?: string;
      id?: string;
      revision?: number | null;
      content?: unknown;
    };
    if (!r || !isUuid(r.id)) return false;
    if (r.kind === "delete")
      return (
        Number.isSafeInteger(r.revision) &&
        Number(r.revision) > 0 &&
        signature === JSON.stringify({ kind: "delete", id: r.id, revision: r.revision })
      );
    if (
      r.kind !== "save" ||
      (r.revision !== null && (!Number.isSafeInteger(r.revision) || Number(r.revision) < 1))
    )
      return false;
    const normalized = normalizeRecipe(r.content);
    return (
      !!normalized.value &&
      signature ===
        JSON.stringify({ kind: "save", id: r.id, revision: r.revision, content: normalized.value })
    );
  } catch {
    return false;
  }
}

export function validateRecipeReceipts(r: unknown): asserts r is RecipeReceiptRecord | undefined {
  if (r === undefined) return;
  const v = r as RecipeReceiptRecord;
  if (
    !v ||
    v.key !== "recipe-receipts" ||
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
    throw new IntegrityError("Stored recipe retry records are invalid.");
}

/** Receipts are bounded; an eviction watermark rejects expired operations instead of replaying them. */
export function createRecipeRepository(
  db: MacroLensDB,
  now: () => number,
  serial: <T>(fn: () => Promise<T>) => Promise<T>,
  requireMarker: () => Promise<void>,
) {
  const transact = (operation: RecipeOperation, signature: string, write: () => Promise<void>) =>
    serial(() =>
      db.transaction("rw", db.recipes, db.meta, async () => {
        await requireMarker();
        const stored = await db.meta.get("recipe-receipts");
        validateRecipeReceipts(stored);
        const book: RecipeReceiptRecord = stored
          ? structuredClone(stored)
          : { key: "recipe-receipts", expiredThrough: 0, receipts: [] };
        const existing = book.receipts.find((r) => r.operation.id === operation.id);
        if (existing) {
          if (
            existing.operation.issuedAt === operation.issuedAt &&
            existing.signature === signature
          )
            return;
          throw new ValidationError("Recipe operation ID was already used with different values.");
        }
        const time = now();
        if (
          operation.issuedAt <= book.expiredThrough ||
          operation.issuedAt < time - RETRY_WINDOW ||
          operation.issuedAt > time
        )
          throw new ValidationError("Recipe retry expired. Reload before saving again.");
        await write();
        book.receipts.push({ operation, signature });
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
      }),
    );
  return {
    saveRecipe: (input: SaveRecipeInput): Promise<void> => {
      if (
        !isUuid(input?.id) ||
        !operationValid(input?.operation) ||
        (input.expectedRevision !== null &&
          (!Number.isSafeInteger(input.expectedRevision) ||
            input.expectedRevision < 1 ||
            input.expectedRevision >= Number.MAX_SAFE_INTEGER))
      )
        return Promise.reject(new ValidationError("Recipe identity or revision is invalid."));
      const { value, error } = normalizeRecipe(input.content);
      if (!value) return Promise.reject(new ValidationError(error ?? "Recipe values are invalid."));
      const id = input.id,
        revision = input.expectedRevision,
        operation = { ...input.operation };
      const signature = JSON.stringify({ kind: "save", id, revision, content: value });
      return transact(operation, signature, async () => {
        const current = await db.recipes.get(id);
        if (current && savedRecipeProblem(current))
          throw new IntegrityError("Stored recipe is invalid.");
        if (revision === null) {
          if (current) throw new RecipeConflictError("Recipe ID is already used.");
        } else {
          if (!current) throw new RecipeMissingError("This recipe is no longer available.");
          if (current.revision !== revision)
            throw new RecipeConflictError("This recipe changed in another tab.");
        }
        const time = now();
        const record: SavedRecipeRecord = {
          ...value,
          id,
          revision: (revision ?? 0) + 1,
          createdAt: current?.createdAt ?? time,
          updatedAt: Math.max(time, current?.updatedAt ?? 0),
        };
        if (savedRecipeProblem(record)) throw new ValidationError("Recipe metadata is invalid.");
        await db.recipes.put(record);
      });
    },
    deleteRecipe: (input: DeleteRecipeInput): Promise<void> => {
      if (
        !isUuid(input?.id) ||
        !operationValid(input?.operation) ||
        !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 1
      )
        return Promise.reject(new ValidationError("Recipe identity or revision is invalid."));
      const { id, expectedRevision } = input,
        operation = { ...input.operation };
      return transact(
        operation,
        JSON.stringify({ kind: "delete", id, revision: expectedRevision }),
        async () => {
          const current = await db.recipes.get(id);
          if (!current) throw new RecipeMissingError("This recipe is no longer available.");
          if (savedRecipeProblem(current)) throw new IntegrityError("Stored recipe is invalid.");
          if (current.revision !== expectedRevision)
            throw new RecipeConflictError("This recipe changed in another tab.");
          await db.recipes.delete(id);
        },
      );
    },
  };
}
