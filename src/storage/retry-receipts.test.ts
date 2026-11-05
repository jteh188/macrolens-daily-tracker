import { describe, expect, it } from "vitest";
import { pruneRetryReceipts, RETRY_WINDOW } from "./retry-receipts";

const receipt = (id: string, issuedAt: number) => ({
  operation: { id, issuedAt },
  signature: `unchanged:${id}`,
  result: "saved" as const,
});

describe("retry receipt retention compatibility", () => {
  it("retains the newest 64 and preserves signatures and saved-food results", () => {
    const receipts = Array.from({ length: 65 }, (_, i) => receipt(String(i), i + 1)).reverse();
    const book = { expiredThrough: 0, receipts };
    pruneRetryReceipts(book, 65);
    expect(book.expiredThrough).toBe(1);
    expect(book.receipts).toHaveLength(64);
    expect(book.receipts[0]).toEqual(receipt("1", 2));
    expect(book.receipts[63]).toEqual(receipt("64", 65));
  });

  it("expires every receipt tied at an evicted timestamp", () => {
    const book = {
      expiredThrough: 0,
      receipts: Array.from({ length: 65 }, (_, i) => receipt(String(i), 10)),
    };
    pruneRetryReceipts(book, 10);
    expect(book).toEqual({ expiredThrough: 10, receipts: [] });
  });

  it("expires the exact 24-hour cutoff, keeping later receipts", () => {
    const book = {
      expiredThrough: 0,
      receipts: [receipt("before", 99), receipt("at", 100), receipt("after", 101)],
    };
    pruneRetryReceipts(book, RETRY_WINDOW + 100);
    expect(book).toEqual({ expiredThrough: 100, receipts: [receipt("after", 101)] });
  });

  it("retains a previous watermark and future-issued receipts after clock rollback", () => {
    const book = { expiredThrough: 100, receipts: [receipt("later", 110)] };
    pruneRetryReceipts(book, 50);
    expect(book).toEqual({ expiredThrough: 100, receipts: [receipt("later", 110)] });
  });
});
