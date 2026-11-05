import type { RecipeOperation } from "./db";

export const MAX_RECEIPTS = 64;
export const RETRY_WINDOW = 24 * 60 * 60 * 1000;

/** Retain bounded receipts after a mutation. Callers validate their own book/signatures
 * and persist it in the same transaction as the mutation. Never lower the watermark. */
export function pruneRetryReceipts<T extends { operation: RecipeOperation }>(
  book: { expiredThrough: number; receipts: T[] },
  time: number,
): void {
  book.receipts.sort(
    (a, b) =>
      a.operation.issuedAt - b.operation.issuedAt || a.operation.id.localeCompare(b.operation.id),
  );
  while (book.receipts.length > MAX_RECEIPTS) {
    const first = book.receipts.shift();
    if (first) book.expiredThrough = Math.max(book.expiredThrough, first.operation.issuedAt);
  }
  book.expiredThrough = Math.max(book.expiredThrough, time - RETRY_WINDOW);
  book.receipts = book.receipts.filter((r) => r.operation.issuedAt > book.expiredThrough);
}
