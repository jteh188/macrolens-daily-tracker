// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createServerImagePreparer,
  preparedJpegIsClean,
  type IsolatedImageDecoder,
} from "./image-preparation.server";
const png = () => new Uint8Array(readFileSync("src/test/fixtures/images/synthetic-metadata.png"));
const jpeg = () => new Uint8Array(readFileSync("src/test/fixtures/images/synthetic-clean.jpg"));
const expected = {
  providerId: "test-double",
  termsVersion: "synthetic-terms-v1",
  requestBindingHash: "a".repeat(64),
};
const input = () => ({
  bytes: png(),
  contentType: "image/png",
  expectedConsent: expected,
  consent: { ...expected, explicitlyGranted: true, issuedAt: 1000, expiresAt: 2000 },
});
function fake() {
  const output = jpeg(),
    terminate = vi.fn(async () => {}),
    start = vi.fn((_input: Parameters<IsolatedImageDecoder["start"]>[0]) => ({
      result: Promise.resolve({ jpeg: output, width: 2, height: 2 }),
      terminate,
    }));
  const decoder: IsolatedImageDecoder = { isolation: "externally-terminable", start };
  return { decoder, start, terminate, output, api: createServerImagePreparer(decoder, () => 1000) };
}
afterEach(() => vi.useRealTimers());
describe("server image preparation protocol using deterministic decoder doubles ONLY", () => {
  it("denies an unconfigured decoder and absent/stale consent before processing", async () => {
    const t = fake();
    expect(await createServerImagePreparer(null).prepare(input())).toEqual({
      ok: false,
      code: "unconfigured",
    });
    expect(await t.api.prepare({ ...input(), consent: null })).toEqual({
      ok: false,
      code: "consent",
    });
    expect(
      await t.api.prepare({
        ...input(),
        expectedConsent: { ...expected, termsVersion: "changed" },
      }),
    ).toEqual({ ok: false, code: "consent" });
    expect(t.start).not.toHaveBeenCalled();
  });
  it("passes explicit resource bounds and metadata-free PNG bytes, copies output and clears input after termination", async () => {
    const t = fake();
    const result = await t.api.prepare(input());
    expect(result.ok).toBe(true);
    expect(t.start).toHaveBeenCalledTimes(1);
    expect(t.start.mock.calls[0]![0]).toMatchObject({
      width: 2,
      height: 2,
      maximumDecodedBytes: 14,
      maximumWorkingBytes: 33554432,
      maximumOutputBytes: 1048576,
      maximumOutputDimension: 512,
    });
    // Buffers passed to the trusted decoder are scrubbed after termination; original fixture is unchanged.
    expect(t.start.mock.calls[0]![0].png.every((n) => n === 0)).toBe(true);
    expect(t.terminate).toHaveBeenCalledTimes(1);
    if (result.ok) {
      expect(result.jpeg).toEqual(jpeg());
      expect(result.jpeg).not.toBe(t.output);
    }
  });
  it("never starts decoding malformed/oversized files and sanitizes private decoder failures", async () => {
    const t = fake();
    expect(await t.api.prepare({ ...input(), bytes: new Uint8Array(1048577) })).toEqual({
      ok: false,
      code: "size",
    });
    expect(t.start).not.toHaveBeenCalled();
    t.start.mockImplementation(() => {
      throw new Error("PRIVATE_PHOTO_EXIF_KEY_STACK");
    });
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "decoder" });
    t.start.mockImplementation(() => ({
      result: Promise.reject(new Error("PRIVATE_UPSTREAM_BYTES")),
      terminate: t.terminate,
    }));
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "decoder" });
    expect(t.terminate).toHaveBeenCalledTimes(1);
  });
  it("enforces deadline, single local decoder and no automatic restart", async () => {
    vi.useFakeTimers();
    const t = fake();
    t.start.mockImplementation(() => ({ result: new Promise(() => {}), terminate: t.terminate }));
    const first = t.api.prepare(input());
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "resource" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await first).toEqual({ ok: false, code: "timeout" });
    expect(t.start).toHaveBeenCalledTimes(1);
    expect(t.terminate).toHaveBeenCalledTimes(1);
  });
  it("aborts and terminates only the active job, with no decoding after pre-abort", async () => {
    const t = fake(),
      c = new AbortController();
    t.start.mockImplementation(() => ({ result: new Promise(() => {}), terminate: t.terminate }));
    const result = t.api.prepare(input(), c.signal);
    c.abort();
    expect(await result).toEqual({ ok: false, code: "cancelled" });
    expect(t.terminate).toHaveBeenCalledTimes(1);
    expect(await t.api.prepare(input(), c.signal)).toEqual({ ok: false, code: "cancelled" });
    expect(t.start).toHaveBeenCalledTimes(1);
  });
  it("quarantines a failed termination, even when the job produced an apparently valid image", async () => {
    const t = fake();
    t.terminate.mockRejectedValueOnce(new Error("PRIVATE_NATIVE_WORKER_ERROR"));
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "resource" });
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "resource" });
    expect(t.start).toHaveBeenCalledTimes(1);
  });
  it("bounds termination grace and quarantines non-acknowledging adapters", async () => {
    vi.useFakeTimers();
    const t = fake();
    t.terminate.mockImplementation(() => new Promise(() => {}));
    const result = t.api.prepare(input());
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toEqual({ ok: false, code: "resource" });
    expect(await t.api.prepare(input())).toEqual({ ok: false, code: "resource" });
  });
  it("rejects oversized, malformed, metadata-bearing, trailing and dimension-mismatched codec output", async () => {
    const t = fake();
    for (const bad of [
      new Uint8Array(1048577),
      new Uint8Array(10),
      new Uint8Array([...jpeg(), 1]),
    ]) {
      t.start.mockReturnValue({
        result: Promise.resolve({ jpeg: bad, width: 2, height: 2 }),
        terminate: t.terminate,
      });
      expect(await t.api.prepare(input())).toEqual({ ok: false, code: "decoder" });
    }
    const withComment = new Uint8Array(jpeg().length + 6);
    withComment.set(jpeg().subarray(0, 2));
    withComment.set([255, 254, 0, 4, 65, 66], 2);
    withComment.set(jpeg().subarray(2), 8);
    expect(preparedJpegIsClean(withComment, 2, 2)).toBe(false);
    expect(preparedJpegIsClean(jpeg(), 3, 2)).toBe(false);
    expect(preparedJpegIsClean(jpeg(), 2, 2)).toBe(true);
  });
});
