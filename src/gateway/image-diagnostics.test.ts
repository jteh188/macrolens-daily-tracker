// @vitest-environment node
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  IMAGE_DIAGNOSTICS,
  isImageDiagnostic,
  rejectedJpegDiagnostic,
  type ImageDiagnostic,
} from "./image-diagnostics.server";
import { processImageFixture } from "./image-trial.server";
import { runImageTrial } from "./image-trial-runner.server";
import { imageFixture } from "./image-fixtures.server";
import { preparedJpegIsClean } from "../lib/image-preparation.server";
import {
  jpegForPng,
  decodePixels,
  transparencySamples,
} from "../../gateway/tools/image-pixels.mjs";
import { wideCompatibilityControls } from "../../gateway/tools/image-compatibility-cases.mjs";
import type { ManagedImagesBinding } from "./managed-images.server";
let jpeg: Uint8Array;
beforeAll(async () => {
  jpeg = await jpegForPng(imageFixture("wide"));
});
afterEach(() => vi.useRealTimers());
const fake = (response: () => Response): ManagedImagesBinding => ({
  input: () => ({ transform: () => ({ output: async () => ({ response }) }) }),
});
const response = (bytes: Uint8Array, headers: Record<string, string> = {}, status = 200) =>
  new Response(bytes.slice().buffer, {
    status,
    headers: { "content-type": "image/jpeg", ...headers },
  });
async function category(make: () => Response, expected: ImageDiagnostic) {
  const received: ImageDiagnostic[] = [];
  const result = await processImageFixture("wide", fake(make), (c) => received.push(c));
  expect(result).toEqual({ ok: false, code: "output" });
  expect(received).toEqual([expected]);
  expect(isImageDiagnostic(received[0])).toBe(true);
  expect(JSON.stringify(received)).not.toMatch(/PRIVATE|Bearer|image\/jpeg|base64|EXIF|1024/);
}
it.each([
  ["response-status", { status: 503 }],
  ["response-mime", { headers: { "content-type": "PRIVATE_MIME" } }],
  ["response-encoding", { headers: { "content-encoding": "PRIVATE_ENCODING" } }],
  ["declared-length-syntax", { headers: { "content-length": "PRIVATE_LENGTH" } }],
  ["declared-length-cap", { headers: { "content-length": "1048577" } }],
  ["stream-length-mismatch", { headers: { "content-length": "1" } }],
] as const)("emits stable %s without the upstream value", async (code, options) => {
  await category(
    () =>
      response(
        jpeg,
        "headers" in options ? options.headers : {},
        "status" in options ? options.status : 200,
      ),
    code,
  );
});
it("distinguishes a missing output body", async () => {
  await category(
    () => new Response(null, { headers: { "content-type": "image/jpeg" } }),
    "response-body",
  );
});
it.each(["stream-byte-cap", "stream-chunk-cap", "stream-type"] as const)(
  "identifies %s and cancels bounded reading",
  async (code) => {
    const cancel = vi.fn();
    await category(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              if (code === "stream-byte-cap") c.enqueue(new Uint8Array(1048577));
              else if (code === "stream-type") c.enqueue("PRIVATE_BYTES" as unknown as Uint8Array);
              else for (let n = 0; n < 129; n++) c.enqueue(new Uint8Array([0]));
            },
            cancel,
          }),
          { headers: { "content-type": "image/jpeg" } },
        ),
      code,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  },
);
it("distinguishes real local nonbaseline, grayscale, metadata and geometry output", async () => {
  const controls = await wideCompatibilityControls(imageFixture("wide"));
  for (const [kind, code] of [
    ["progressive", "jpeg-nonbaseline-frame"],
    ["grayscale", "jpeg-components"],
    ["metadata", "jpeg-metadata"],
    ["square", "jpeg-dimensions"],
  ] as const) {
    await decodePixels(controls[kind]);
    await category(() => response(controls[kind]), code);
  }
});
it("observes every structural rejection family without ever granting acceptance", async () => {
  const sof = jpeg.findIndex((b, i) => b === 255 && jpeg[i + 1] === 192);
  const scan = jpeg.findIndex((b, i) => b === 255 && jpeg[i + 1] === 218);
  const mutated = (at: number, n: number) => {
    const copy = jpeg.slice();
    copy[at] = n;
    return copy;
  };
  const insert = (marker: number, body: number[]) =>
    new Uint8Array([255, 216, 255, marker, 0, body.length + 2, ...body, ...jpeg.subarray(2)]);
  const cases: [Uint8Array, ImageDiagnostic][] = [
    [new Uint8Array(8), "jpeg-envelope"],
    [mutated(2, 0), "jpeg-marker-boundary"],
    [mutated(4, 255), "jpeg-segment-length"],
    [insert(224, [65, 66]), "jpeg-jfif"],
    [mutated(sof + 4, 12), "jpeg-frame-layout"],
    [mutated(scan + 4, 1), "jpeg-scan-layout"],
    [insert(238, [65, 66]), "jpeg-unsupported-marker"],
    [new Uint8Array([...jpeg, 0]), "jpeg-end-or-trailing"],
    [new Uint8Array([255, 216, 255, 219, 0, 2, 0, 0]), "jpeg-structural-rejection"],
  ];
  for (const [bytes, code] of cases) {
    expect(preparedJpegIsClean(bytes, 512, 256)).toBe(false);
    expect(rejectedJpegDiagnostic(bytes, 512, 256)).toBe(code);
    await category(() => response(bytes), code);
  }
  expect(preparedJpegIsClean(jpeg, 512, 256)).toBe(true);
  expect(rejectedJpegDiagnostic(jpeg, 512, 256)).toBeNull();
  expect(isImageDiagnostic("PRIVATE_EXCEPTION")).toBe(false);
  expect(new Set(IMAGE_DIAGNOSTICS).size).toBe(IMAGE_DIAGNOSTICS.length);
});
it("reports one deadline only and ignores delayed diagnostic completion", async () => {
  vi.useFakeTimers();
  const sink = vi.fn();
  let release!: () => void;
  const pending = processImageFixture(
    "wide",
    {
      input: () => ({
        transform: () => ({
          output: async () => {
            await new Promise<void>((r) => {
              release = r;
            });
            return { response: () => response(new Uint8Array(8)) };
          },
        }),
      }),
    },
    sink,
  );
  await vi.advanceTimersByTimeAsync(3000);
  expect(await pending).toEqual({ ok: false, code: "timeout" });
  release();
  await vi.advanceTimersByTimeAsync(100);
  expect(sink.mock.calls).toEqual([["output-deadline"]]);
});
it("sanitizes service and stream exceptions; diagnostic failures cannot change results", async () => {
  const sink = vi.fn();
  expect(
    await processImageFixture(
      "wide",
      {
        input() {
          throw new Error("PRIVATE_KEY_IMAGE_EXIF");
        },
      },
      sink,
    ),
  ).toEqual({ ok: false, code: "unavailable" });
  expect(sink.mock.calls).toEqual([["service-exception"]]);
  await category(() => response(jpeg, { "content-type": "PRIVATE" }), "response-mime");
  const result = await processImageFixture(
    "wide",
    fake(() => response(new Uint8Array(8))),
    () => {
      throw new Error("PRIVATE_OBSERVER");
    },
  );
  expect(result).toEqual({ ok: false, code: "output" });
});
it("distinguishes admission, completion and pipeline failures without refunds or retries", async () => {
  const admit = vi.fn(async () => ({ ok: true as const, nonce: "a".repeat(64) }));
  const complete = vi.fn(async () => {});
  const sink = vi.fn();
  admit.mockRejectedValueOnce(new Error("PRIVATE_ADMISSION"));
  const images = fake(() => response(jpeg));
  expect((await runImageTrial("wide", "token", { admit, complete }, images, sink)).ok).toBe(false);
  expect(sink.mock.calls).toEqual([["admission-unavailable"]]);
  sink.mockClear();
  complete.mockRejectedValueOnce(new Error("PRIVATE_COMMIT"));
  expect((await runImageTrial("wide", "token", { admit, complete }, images, sink)).ok).toBe(false);
  expect(sink.mock.calls).toEqual([["completion-unavailable"]]);
  sink.mockClear();
  vi.useFakeTimers();
  admit.mockImplementationOnce(() => new Promise(() => {}));
  const pending = runImageTrial("wide", "token", { admit, complete }, images, sink);
  await vi.advanceTimersByTimeAsync(3000);
  expect((await pending).ok).toBe(false);
  expect(sink.mock.calls).toEqual([["pipeline-deadline"]]);
  expect(admit).toHaveBeenCalledTimes(3);
  expect(complete).toHaveBeenCalledTimes(1);
});
it("independently decodes proposed RGBA compositing using transient local pixels only", async () => {
  const png = imageFixture("transparency");
  const output = await jpegForPng(png);
  const diagnostics = vi.fn();
  const result = await processImageFixture(
    "transparency",
    fake(() => response(output)),
    diagnostics,
  );
  expect(result.ok).toBe(true);
  expect(diagnostics).not.toHaveBeenCalled();
  if (!result.ok) throw new Error("local-control-rejected");
  expect(await decodePixels(result.jpeg)).toEqual({
    width: 48,
    height: 16,
    channels: 3,
    bytes: 48 * 16 * 3,
  });
  const samples = await transparencySamples(result.jpeg);
  for (const [n, expected] of [
    [0, [255, 255, 255]],
    [1, [127, 127, 127]],
    [2, [255, 0, 0]],
  ] as const)
    for (let channel = 0; channel < 3; channel++)
      expect(Math.abs(samples[n]![channel]! - expected[channel]!)).toBeLessThanOrEqual(12);
});
