// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectReviewPng, sanitizeReviewPng } from "./image-privacy";
const fixture = () =>
  new Uint8Array(readFileSync("src/test/fixtures/images/synthetic-metadata.png"));
const blob = () => new Blob([fixture()], { type: "image/png" });
afterEach(() => vi.unstubAllGlobals());
describe("bounded offline image prototype", () => {
  it("checks static PNG dimensions before decoder access", () => {
    expect(inspectReviewPng(fixture())).toEqual({ width: 2, height: 2 });
    for (const bytes of [
      new Uint8Array(1_048_577),
      new Uint8Array(10),
      new Uint8Array(50),
      fixture().slice(0, -1),
      new Uint8Array([...fixture(), 1]),
    ])
      expect(() => inspectReviewPng(bytes)).toThrow();
    const huge = fixture();
    new DataView(huge.buffer).setUint32(16, 4097);
    expect(() => inspectReviewPng(huge)).toThrow("bound");
    const bomb = fixture();
    new DataView(bomb.buffer).setUint32(16, 2048);
    new DataView(bomb.buffer).setUint32(20, 2048);
    expect(() => inspectReviewPng(bomb)).toThrow("bound");
  });
  it("rejects false types, oversize files and cancellation without decoding", async () => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    for (const input of [
      new Blob([fixture()], { type: "image/jpeg" }),
      new Blob([new Uint8Array(1_048_577)], { type: "image/png" }),
    ])
      await expect(sanitizeReviewPng(input)).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(sanitizeReviewPng(blob(), controller.signal)).rejects.toThrow("cancelled");
    expect(decode).not.toHaveBeenCalled();
  });
  it("holds the concurrency gate during decode and closes resources after abort", async () => {
    let resolve!: (v: unknown) => void;
    const close = vi.fn();
    const decode = vi.fn(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    vi.stubGlobal("createImageBitmap", decode);
    const controller = new AbortController();
    const first = sanitizeReviewPng(blob(), controller.signal);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    await expect(sanitizeReviewPng(blob())).rejects.toThrow("already in progress");
    controller.abort();
    resolve({ width: 2, height: 2, close });
    await expect(first).rejects.toThrow("cancelled");
    expect(close).toHaveBeenCalledTimes(1);
    decode.mockRejectedValueOnce(new Error("decoder failed"));
    await expect(sanitizeReviewPng(blob())).rejects.toThrow("decoder failed");
    decode.mockRejectedValueOnce(new Error("unlocked"));
    await expect(sanitizeReviewPng(blob())).rejects.toThrow("unlocked");
  });
  it("releases bitmap and canvas even when encoding fails", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 2, height: 2, close })),
    );
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() }),
      toBlob: (callback: (v: Blob | null) => void) => callback(null),
    };
    vi.stubGlobal("document", { createElement: () => canvas });
    await expect(sanitizeReviewPng(blob())).rejects.toThrow("encoding failed");
    expect(close).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
