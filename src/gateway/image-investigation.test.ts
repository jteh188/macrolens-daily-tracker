// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { imageFixture, IMAGE_FIXTURE_DIGESTS } from "./image-fixtures.server";
import { inspectServerPng } from "../lib/image-ingress.server";
import { preparedJpegIsClean } from "../lib/image-preparation.server";
import { processImageFixture } from "./image-trial.server";
import type { ManagedImagesBinding } from "./managed-images.server";
import { decodePixels } from "../../gateway/tools/image-pixels.mjs";
import { wideCompatibilityControls } from "../../gateway/tools/image-compatibility-cases.mjs";

// Same production processor, distinct deterministic service responses. No fetch/live binding.
function binding(response: () => Response) {
  const output = vi.fn(async () => ({ response }));
  const value: ManagedImagesBinding = {
    input: () => ({ transform: () => ({ output }) }),
  };
  return { value, output };
}
const reply = (bytes: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(bytes.slice().buffer, { headers: { "content-type": "image/jpeg", ...headers } });
let controls: Awaited<ReturnType<typeof wideCompatibilityControls>>;
beforeAll(async () => {
  controls = await wideCompatibilityControls(imageFixture("wide"));
});
describe("M3.7E offline wide-output hypotheses, not vendor attribution", () => {
  it("independently decodes the pinned RGB source and accepts local aspect-preserving baseline output", async () => {
    const raw = imageFixture("wide");
    expect(
      Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(raw))).toString("hex"),
    ).toBe(IMAGE_FIXTURE_DIGESTS.wide);
    const inspected = inspectServerPng(raw, "image/png");
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) throw new Error("invalid-local-source");
    expect(inspected.envelope).toMatchObject({
      width: 1024,
      height: 512,
      removedMetadataChunks: 0,
    });
    expect(inspected.envelope.bytes).toEqual(raw);
    expect(await decodePixels(inspected.envelope.bytes)).toEqual({
      width: 1024,
      height: 512,
      channels: 3,
      bytes: 1024 * 512 * 3,
    });
    const fake = binding(() => reply(controls.baseline));
    const result = await processImageFixture("wide", fake.value);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("invalid-local-control");
    expect(await decodePixels(result.jpeg)).toEqual({
      width: 512,
      height: 256,
      channels: 3,
      bytes: 512 * 256 * 3,
    });
    expect(fake.output).toHaveBeenCalledTimes(1);
  });
  it.each(["progressive", "grayscale", "metadata", "square"] as const)(
    "rejects independently decodable %s output without relaxing the policy",
    async (kind) => {
      // These are genuine local codec outputs, not marker edits that fake a valid image.
      const bytes = controls[kind];
      const pixels = await decodePixels(bytes);
      expect(pixels.width).toBe(512);
      expect(pixels.height).toBe(kind === "square" ? 512 : 256);
      expect(bytes.length).toBeLessThan(1048576);
      expect(preparedJpegIsClean(bytes, 512, 256)).toBe(false);
      const fake = binding(() => reply(bytes));
      expect(await processImageFixture("wide", fake.value)).toEqual({ ok: false, code: "output" });
      expect(fake.output).toHaveBeenCalledTimes(1);
    },
  );
  it("rejects the same valid wide JPEG when transport fragmentation exceeds 128 chunks", async () => {
    expect(preparedJpegIsClean(controls.baseline, 512, 256)).toBe(true);
    const response = (count: number) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (let n = 0; n < count; n++)
              controller.enqueue(
                controls.baseline.slice(
                  Math.floor((n * controls.baseline.length) / count),
                  Math.floor(((n + 1) * controls.baseline.length) / count),
                ),
              );
            controller.close();
          },
        }),
        { headers: { "content-type": "image/jpeg" } },
      );
    expect((await processImageFixture("wide", binding(() => response(128)).value)).ok).toBe(true);
    expect(await processImageFixture("wide", binding(() => response(129)).value)).toEqual({
      ok: false,
      code: "output",
    });
  });
  it.each([
    { "content-type": "image/jpeg; charset=binary" },
    { "content-encoding": "identity" },
    { "content-length": "1" },
    { "content-length": "1048577" },
  ])(
    "maps a distinct transport constraint to the same recorded output code: %j",
    async (headers) => {
      expect(preparedJpegIsClean(controls.baseline, 512, 256)).toBe(true);
      expect(
        await processImageFixture("wide", binding(() => reply(controls.baseline, headers)).value),
      ).toEqual({ ok: false, code: "output" });
    },
  );
  it("preserves corruption/trailing-byte rejection for wide output", async () => {
    for (const bytes of [controls.baseline.slice(0, -1), new Uint8Array([...controls.baseline, 0])])
      expect(await processImageFixture("wide", binding(() => reply(bytes)).value)).toEqual({
        ok: false,
        code: "output",
      });
  });
});

describe("immutable M3.7D evidence reconciliation, no account access", () => {
  const evidence = JSON.parse(readFileSync("docs/m3/evidence/M3.7D-hosted-trial.json", "utf8"));
  it("joins three distinct reservations to three image responses, not five duplicate dispatches", () => {
    const operations = evidence.applicationSnapshot.operations as {
      operationId: string;
      fixture: string;
      status: string;
    }[];
    const requests = evidence.requests as {
      path: string;
      operationId?: string;
      status: number;
      requestId: string;
    }[];
    expect(new Set(operations.map((o) => o.operationId)).size).toBe(3);
    expect(evidence.applicationSnapshot.dispatches).toBe(3);
    for (const op of operations) {
      const result = evidence.applicationSnapshot.results.find(
        (r: { operationId: string }) => r.operationId === op.operationId,
      );
      const response = requests.filter(
        (r) => r.operationId === op.operationId && r.path === `/trial/images/${op.fixture}`,
      );
      expect(response).toHaveLength(1);
      expect(result.outcome).toBe(op.status === "complete" ? "validated" : "output");
      expect(response[0]!.status).toBe(op.status === "complete" ? 200 : 503);
    }
    expect(operations.filter((o) => o.status === "complete")).toHaveLength(2);
    expect(operations.filter((o) => o.status === "uncertain")).toHaveLength(1);
    expect(
      evidence.accountUsage.after.transformations - evidence.accountUsage.before.transformations,
    ).toBe(3);
    expect(evidence.applicationSnapshot.usageEvidence.actualProviderTransformations).toBeNull();
    expect(evidence.accountUsage.settledMonetaryCost).toBeNull();
    const duplicates = requests.filter((r) => /^d02[3-7]$/.test(r.requestId));
    expect(duplicates.filter((r) => r.status === 200)).toHaveLength(1);
    expect(duplicates.filter((r) => r.status === 403)).toHaveLength(4);
  });
  it("localizes the unmatched charge to the first observation without inventing its origin", () => {
    const counter = evidence.controlCounterEvidence;
    expect(counter.before - 6).toBe(1); // d006 is the sixth traced attempt.
    expect(counter.after - counter.before).toBe(12 - 6);
    expect(evidence.applicationSnapshot.used - counter.after).toBe(34 - 12);
    expect(evidence.applicationSnapshot.used - 34).toBe(1);
    expect(evidence.requests).toHaveLength(44);
    expect(
      evidence.accountUsage.after.workerRequestsToday -
        evidence.accountUsage.before.workerRequestsToday,
    ).toBe(49);
    // 44 operator + 3 operator ordinary + 10 independent cleanup probes.
    expect(44 + 3 + evidence.independentClosure.probes.length).toBe(57);
    // Different, asynchronous samples; never convert the difference into a retry or refund.
    expect(evidence.applicationSnapshot.uncertain).toBe(1);
  });
});
