// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  processImageFixture,
  IMAGE_TRIAL_TRANSFORM,
  IMAGE_TRIAL_OUTPUT,
} from "./image-trial.server";
import { runImageTrial } from "./image-trial-runner.server";
import { IMAGE_FIXTURE_DIGESTS, imageFixture, isImageFixture } from "./image-fixtures.server";
import { inspectServerPng } from "../lib/image-ingress.server";
import { preparedJpegIsClean } from "../lib/image-preparation.server";
import type { ManagedImagesBinding } from "./managed-images.server";
import { decodePixels, jpegForPng } from "../../gateway/tools/image-pixels.mjs";
const reply = (bytes: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(bytes.slice().buffer, { headers: { "content-type": "image/jpeg", ...headers } });
function fake(make: () => Response | Promise<Response>) {
  let received = new Uint8Array();
  const output = vi.fn(async () => ({ response: () => make() as Response }));
  const transform = vi.fn(() => ({ output }));
  const input = vi.fn((stream: ReadableStream<Uint8Array>) => {
    void new Response(stream).arrayBuffer().then((b) => {
      received = new Uint8Array(b);
    });
    return { transform };
  });
  const binding: ManagedImagesBinding = { input };
  return {
    binding,
    input,
    transform,
    output,
    get received() {
      return received;
    },
  };
}
const clean = async () => jpegForPng(imageFixture("clean"));
afterEach(() => vi.useRealTimers());
describe("local managed image fixture adapter, no live binding", () => {
  it("pins every synthetic fixture digest for permit configuration binding", async () => {
    for (const [id, expected] of Object.entries(IMAGE_FIXTURE_DIGESTS)) {
      if (!isImageFixture(id)) throw new Error("Invalid catalogue");
      const bytes = new Uint8Array(
        await crypto.subtle.digest("SHA-256", new Uint8Array(imageFixture(id))),
      );
      expect(Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")).toBe(expected);
    }
  });
  it("accepts only own fixed catalogue identifiers, rejects malformed ingress before dispatch", async () => {
    const t = fake(() => reply(new Uint8Array()));
    for (const id of [
      null,
      {},
      "__proto__",
      "https://private.example/image",
      "file.png",
      "clean?width=1",
    ])
      expect(await processImageFixture(id, t.binding)).toEqual({ ok: false, code: "invalid" });
    expect(isImageFixture("metadata")).toBe(true);
    for (const id of [
      "truncated",
      "oversized",
      "bad-crc",
      "overpixels",
      "overdimension",
      "too-many-chunks",
      "animated",
    ])
      expect(await processImageFixture(id, t.binding)).toEqual({ ok: false, code: "input" });
    expect(t.input).not.toHaveBeenCalled();
    expect(await processImageFixture("clean", null)).toEqual({ ok: false, code: "unavailable" });
  });
  it.each(["clean", "metadata", "wide"] as const)(
    "independently decodes %s output, strips metadata and never upscales",
    async (id) => {
      const bytes = await jpegForPng(imageFixture(id));
      let captured = new Uint8Array();
      const binding: ManagedImagesBinding = {
        input(stream) {
          return {
            transform(options) {
              expect(options).toEqual(IMAGE_TRIAL_TRANSFORM);
              return {
                async output(options) {
                  expect(options).toEqual(IMAGE_TRIAL_OUTPUT);
                  captured = new Uint8Array(await new Response(stream).arrayBuffer());
                  return { response: () => reply(bytes) };
                },
              };
            },
          };
        },
      };
      const result = await processImageFixture(id, binding);
      expect(result.ok).toBe(true);
      const stripped = inspectServerPng(captured, "image/png");
      expect(stripped.ok && stripped.envelope.removedMetadataChunks).toBe(0);
      expect(new TextDecoder().decode(captured)).not.toContain("tEXt");
      if (result.ok) {
        const width = id === "wide" ? 512 : 2,
          height = id === "wide" ? 256 : 2;
        expect(result).toMatchObject({ width, height });
        expect(preparedJpegIsClean(result.jpeg, width, height)).toBe(true);
        expect(await decodePixels(result.jpeg)).toEqual({
          width,
          height,
          channels: 3,
          bytes: width * height * 3,
        });
      }
    },
  );
  it("rejects metadata-bearing, progressive, corrupt, mismatched, and trailing JPEG output", async () => {
    const bytes = await clean();
    const metadata = (marker: number) =>
      new Uint8Array([...bytes.subarray(0, 2), 255, marker, 0, 4, 65, 66, ...bytes.subarray(2)]);
    const progressive = bytes.slice();
    const sof = progressive.findIndex((b, i) => b === 255 && progressive[i + 1] === 192);
    progressive[sof + 1] = 194;
    for (const bad of [
      new Uint8Array(10),
      bytes.slice(0, -1),
      new Uint8Array([...bytes, 1]),
      progressive,
      ...[225, 226, 237, 254].map(metadata),
      await jpegForPng(imageFixture("wide")),
    ])
      expect(await processImageFixture("clean", fake(() => reply(bad)).binding)).toEqual({
        ok: false,
        code: "output",
      });
  });
  it("rejects wrong types, encodings, lying lengths, oversized and over-chunked responses", async () => {
    const bytes = await clean();
    for (const headers of [
      { "content-type": "image/png" },
      { "content-encoding": "gzip" },
      { "content-length": "1048577" },
      { "content-length": "nonsense" },
      { "content-length": "1" },
    ])
      expect(await processImageFixture("clean", fake(() => reply(bytes, headers)).binding)).toEqual(
        { ok: false, code: "output" },
      );
    for (const parts of [
      [new Uint8Array(1048577)],
      Array.from({ length: 129 }, () => new Uint8Array(1)),
    ]) {
      const cancel = vi.fn();
      const response = new Response(
        new ReadableStream({
          start(c) {
            parts.forEach((p) => c.enqueue(p));
          },
          cancel,
        }),
        { headers: { "content-type": "image/jpeg" } },
      );
      expect(await processImageFixture("clean", fake(() => response).binding)).toEqual({
        ok: false,
        code: "output",
      });
      expect(cancel).toHaveBeenCalledTimes(1);
    }
  });
  it("exercises invalid compressed pixels through a deterministic service failure", async () => {
    const bad = imageFixture("bad-deflate");
    expect(inspectServerPng(bad, "image/png").ok).toBe(true);
    await expect(decodePixels(bad)).rejects.toThrow();
    const t = fake(() => reply(new Uint8Array()));
    t.output.mockRejectedValue(new Error("PRIVATE_CREDENTIAL_METADATA"));
    expect(await processImageFixture("bad-deflate", t.binding)).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(t.output).toHaveBeenCalledTimes(1);
  });
  it("bounds the whole output deadline, ignores late completion and never retries", async () => {
    const bytes = await clean();
    vi.useFakeTimers();
    let resolve!: (v: { response(): Response }) => void;
    const t = fake(() => reply(bytes));
    t.output.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = processImageFixture("clean", t.binding);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
    const cancel = vi.fn();
    resolve({
      response: () =>
        new Response(new ReadableStream({ cancel }), { headers: { "content-type": "image/jpeg" } }),
    });
    await vi.advanceTimersByTimeAsync(10000);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(t.output).toHaveBeenCalledTimes(1);
  });
  it("times out trickling output and sanitizes stream exceptions", async () => {
    vi.useFakeTimers();
    const response = new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([255, 216]));
        },
      }),
      { headers: { "content-type": "image/jpeg" } },
    );
    const pending = processImageFixture("clean", fake(() => response).binding);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
    const broken = new Response(
      new ReadableStream({
        start(c) {
          c.error(new Error("PRIVATE_PAYLOAD"));
        },
      }),
      { headers: { "content-type": "image/jpeg" } },
    );
    expect(await processImageFixture("clean", fake(() => broken).binding)).toEqual({
      ok: false,
      code: "unavailable",
    });
  });
  it("does not process a delayed admission acknowledgement or return a delayed completion", async () => {
    const bytes = await clean();
    vi.useFakeTimers();
    let admitted!: (value: { ok: true; nonce: string }) => void;
    const admission = {
      admit: vi.fn(
        () =>
          new Promise<{ ok: true; nonce: string }>((resolve) => {
            admitted = resolve;
          }),
      ),
      complete: vi.fn(async () => {}),
    };
    const t = fake(() => reply(bytes));
    const pending = runImageTrial("clean", "token", admission, t.binding);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
    admitted({ ok: true, nonce: "a".repeat(64) });
    await vi.advanceTimersByTimeAsync(10);
    expect(t.input).not.toHaveBeenCalled();
    admission.admit.mockResolvedValue({ ok: true, nonce: "a".repeat(64) });
    let completed!: () => void;
    admission.complete.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          completed = resolve;
        }),
    );
    const second = runImageTrial("clean", "token", admission, t.binding);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await second).toEqual({ ok: false, code: "timeout" });
    completed();
    await vi.advanceTimersByTimeAsync(10);
    expect(t.input).toHaveBeenCalledTimes(1);
    expect(admission.complete).toHaveBeenCalledTimes(1);
  });
  it("commits admission before I/O, retains uncertain holds, and discards unacknowledged output", async () => {
    const bytes = await clean(),
      order: string[] = [];
    const t = fake(() => {
      order.push("image");
      return reply(bytes);
    });
    const admission = {
      admit: vi.fn(async () => {
        order.push("durable");
        return { ok: true as const, nonce: "a".repeat(64) };
      }),
      complete: vi.fn(async () => {
        order.push("complete");
      }),
    };
    expect((await runImageTrial("clean", "token", admission, t.binding)).ok).toBe(true);
    expect(order).toEqual(["durable", "image", "complete"]);
    admission.complete.mockRejectedValue(new Error("PRIVATE_STORAGE"));
    expect(await runImageTrial("clean", "token", admission, t.binding)).toEqual({
      ok: false,
      code: "unavailable",
    });
    admission.admit.mockRejectedValue(new Error("PRIVATE_STORAGE"));
    const calls = t.input.mock.calls.length;
    expect(await runImageTrial("clean", "token", admission, t.binding)).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(t.input).toHaveBeenCalledTimes(calls);
    admission.admit.mockResolvedValue({ ok: true, nonce: "a".repeat(64) });
    admission.complete.mockClear();
    t.output.mockRejectedValue(new Error("PRIVATE_UPSTREAM"));
    expect(await runImageTrial("clean", "token", admission, t.binding)).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(admission.complete).not.toHaveBeenCalled();
  });
});
