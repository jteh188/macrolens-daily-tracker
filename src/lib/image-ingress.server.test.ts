// @vitest-environment node
import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  inspectServerPng,
  pngCrc,
  readBoundedImageBody,
  matchesScanConsent,
  SERVER_IMAGE_LIMITS,
} from "./image-ingress.server";
const fixture = () =>
  new Uint8Array(readFileSync("src/test/fixtures/images/synthetic-metadata.png"));
export function chunk(name: string, data: Uint8Array) {
  const b = new Uint8Array(data.length + 12),
    v = new DataView(b.buffer);
  v.setUint32(0, data.length);
  b.set(
    [...name].map((s) => s.charCodeAt(0)),
    4,
  );
  b.set(data, 8);
  v.setUint32(b.length - 4, pngCrc(b.subarray(4, b.length - 4)));
  return b;
}
const concat = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of parts) {
    all.set(b, at);
    at += b.length;
  }
  return all;
};
function editedHeader(edit: (b: Uint8Array) => void) {
  const raw = fixture(),
    header = raw.slice(16, 29);
  edit(header);
  return concat(raw.slice(0, 8), chunk("IHDR", header), raw.slice(33));
}
const stream = (parts: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const part of parts) c.enqueue(part);
      c.close();
    },
  });
afterEach(() => vi.useRealTimers());
describe("strict bounded server PNG envelope (not a native decoder)", () => {
  it("validates CRCs and drops all fictional ancillary metadata without mutating caller data", () => {
    const raw = fixture(),
      before = raw.slice(),
      r = inspectServerPng(raw, "image/png");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.envelope).toMatchObject({
      width: 2,
      height: 2,
      maximumDecodedBytes: 14,
      removedMetadataChunks: 3,
    });
    expect(new TextDecoder().decode(r.envelope.bytes)).not.toContain("SYNTHETIC_");
    expect(raw).toEqual(before);
    const again = inspectServerPng(r.envelope.bytes, "image/png");
    expect(again.ok && again.envelope.removedMetadataChunks).toBe(0);
  });
  it("rejects malformed signatures, MIME spoofing, CRC corruption, truncation and trailing/polyglot data", () => {
    for (const [bytes, type] of [
      [fixture(), "image/jpeg"],
      [new Uint8Array(50), "image/png"],
      [fixture().slice(0, -1), "image/png"],
      [concat(fixture(), new Uint8Array([1])), "image/png"],
    ] as const)
      expect(inspectServerPng(bytes, type).ok).toBe(false);
    const broken = fixture();
    broken[50] = broken[50]! ^ 1;
    expect(inspectServerPng(broken, "image/png")).toEqual({ ok: false, code: "checksum" });
    expect(inspectServerPng(new Uint8Array(1_048_577), "image/png")).toEqual({
      ok: false,
      code: "size",
    });
  });
  it("rejects excessive decoded dimensions/pixels, animation, unknown formats and chunk floods", () => {
    expect(
      inspectServerPng(
        editedHeader((h) => new DataView(h.buffer).setUint32(0, 100000)),
        "image/png",
      ),
    ).toEqual({ ok: false, code: "resource" });
    expect(
      inspectServerPng(
        editedHeader((h) => {
          const v = new DataView(h.buffer);
          v.setUint32(0, 2048);
          v.setUint32(4, 2048);
        }),
        "image/png",
      ).ok,
    ).toBe(false);
    for (const field of [8, 9, 10, 11, 12])
      expect(
        inspectServerPng(
          editedHeader((h) => {
            h[field] = 99;
          }),
          "image/png",
        ).ok,
      ).toBe(false);
    const raw = fixture();
    expect(
      inspectServerPng(
        concat(raw.slice(0, 33), chunk("acTL", new Uint8Array(8)), raw.slice(33)),
        "image/png",
      ).ok,
    ).toBe(false);
    expect(
      inspectServerPng(
        concat(
          raw.slice(0, 33),
          ...Array.from({ length: 129 }, () => chunk("tEXt", new Uint8Array())),
          raw.slice(33),
        ),
        "image/png",
      ),
    ).toEqual({ ok: false, code: "resource" });
  });
  it("supplies a precise decoded scanline bound that rejects a small compressed decompression bomb", () => {
    const raw = fixture(),
      compressed = deflateSync(new Uint8Array(1024 * 1024));
    const png = concat(
      raw.slice(0, 33),
      chunk("IDAT", compressed),
      chunk("IEND", new Uint8Array()),
    );
    const result = inspectServerPng(png, "image/png");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Test-only native inflater, not installed as a production decoder. Real output bound enforced.
    expect(() =>
      inflateSync(compressed, { maxOutputLength: result.envelope.maximumDecodedBytes }),
    ).toThrow();
    expect(compressed.length).toBeLessThan(2048);
  });
});
describe("bounded streaming body reader", () => {
  it("accepts a bounded body but rejects mismatched/lying lengths and too many chunks", async () => {
    const raw = fixture();
    expect(await readBoundedImageBody(stream([raw]), String(raw.length))).toEqual({
      ok: true,
      bytes: raw,
    });
    expect(await readBoundedImageBody(stream([raw]), "1")).toEqual({ ok: false, code: "size" });
    expect(await readBoundedImageBody(stream([new Uint8Array(1_048_577)]), null)).toEqual({
      ok: false,
      code: "size",
    });
    expect(
      await readBoundedImageBody(stream(Array.from({ length: 129 }, () => new Uint8Array())), null),
    ).toEqual({ ok: false, code: "resource" });
    expect(await readBoundedImageBody(null, null)).toEqual({ ok: false, code: "body" });
  });
  it("rejects an oversized advertised length without reading and sanitizes stream failures", async () => {
    const getReader = vi.fn();
    const fake = { getReader } as unknown as ReadableStream<Uint8Array>;
    expect(await readBoundedImageBody(fake, "99999999")).toEqual({ ok: false, code: "size" });
    expect(getReader).not.toHaveBeenCalled();
    expect(
      await readBoundedImageBody(
        new ReadableStream({
          start(c) {
            c.error(new Error("PRIVATE_PHOTO_LOCATION_SECRET"));
          },
        }),
        null,
      ),
    ).toEqual({ ok: false, code: "body" });
  });
  it("terminates slow body reads and handles abort without returning payloads", async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    const slow = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => {}),
      cancel: cancelled,
    });
    const read = readBoundedImageBody(slow, null);
    await vi.advanceTimersByTimeAsync(SERVER_IMAGE_LIMITS.bodyMs);
    expect(await read).toEqual({ ok: false, code: "timeout" });
    expect(cancelled).toHaveBeenCalledTimes(1);
    const c = new AbortController();
    const aborted = readBoundedImageBody(
      new ReadableStream({ pull: () => new Promise(() => {}) }),
      null,
      c.signal,
    );
    c.abort();
    expect(await aborted).toEqual({ ok: false, code: "cancelled" });
  });
});
it("binds explicit consent to request/provider/terms/TTL; this is not a signature verifier", () => {
  const now = 1000,
    expected = {
      providerId: "test-double",
      termsVersion: "test-terms-v1",
      requestBindingHash: "a".repeat(64),
    },
    receipt = { ...expected, explicitlyGranted: true, issuedAt: 900, expiresAt: 2000 };
  expect(matchesScanConsent(receipt, expected, now)).toBe(true);
  for (const extra of [
    { explicitlyGranted: false },
    { providerId: "other" },
    { termsVersion: "stale" },
    { requestBindingHash: "b".repeat(64) },
    { issuedAt: 1001 },
    { expiresAt: 1000 },
    { expiresAt: 700000 },
    { photo: "forbidden" },
  ])
    expect(matchesScanConsent({ ...receipt, ...extra }, expected, now)).toBe(false);
});
