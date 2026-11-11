import { imageTrialOutputResponse } from "./image-delivery-response.server";
// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  createImageHostedRuntime,
  type ImageHostedRuntime,
} from "../../gateway/tools/image-hosted-runtime.mjs";
import { inspectDeliveredJpeg } from "../../gateway/tools/image-delivery.mjs";
import { jpegForPng } from "../../gateway/tools/image-pixels.mjs";
import { imageFixture } from "./image-fixtures.server";
const dirs: string[] = [];
const runtimes = new Set<ImageHostedRuntime>();
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all([...runtimes].map((r) => r.dispose()));
  runtimes.clear();
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "macrolens-m37g-delivery-"));
  dirs.push(dir);
  const now = Date.now();
  const key = randomBytes(32).toString("hex");
  const bindings = {
    IMAGE_TRIAL_MODE: "synthetic",
    IMAGE_TRIAL_START: String(now),
    IMAGE_TRIAL_END: String(now + 180000),
    IMAGE_TRIAL_AUTH_KEY: key,
    IMAGE_TRIAL_SIGNING_KEY: randomBytes(32).toString("hex"),
  };
  const runtime = await createImageHostedRuntime(dir, bindings);
  runtimes.add(runtime);
  await runtime.control({ now });
  const mint = async (id = "clean", output = true) => {
    const r = await runtime.request(`/trial/${output ? "output-permits" : "permits"}/${id}`, key, {
      headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
    });
    expect(r.status).toBe(200);
    return { permit: String(r.body["permit"]), id: String(r.body["operationId"]) };
  };
  const output = (id: string, permit: string, auth: string | undefined = key) =>
    runtime.requestRaw(`/trial/outputs/${id}`, auth, {
      headers: { "x-macrolens-scan-permit": permit },
    });
  return { dir, now, key, runtime, mint, output, bindings };
}
it("delivers each fixed successful control once, independently decodes, persists no image and retires", async () => {
  const t = await setup();
  for (const id of ["clean", "metadata", "transparency", "wide"]) {
    const p = await t.mint(id);
    const r = await t.output(id, p.permit);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    const attestation = await inspectDeliveredJpeg(r, id, p.id);
    expect(attestation.ok, id).toBe(true);
    if (attestation.ok && id === "transparency")
      expect(attestation.transparencyVerified).toBe(true);
    expect((await t.output(id, p.permit)).status).toBe(403);
  }
  const state = await t.runtime.inspect();
  expect(state.calls).toBe(4);
  expect(state.state.dispatches.every((d) => d.status === "complete")).toBe(true);
  expect(state.stored).toHaveLength(4);
  expect(JSON.stringify(state.stored)).not.toMatch(/base64|data:image|\/9j\/|iVBOR|Bearer/);
  expect(t.runtime.logs.join("\n")).not.toContain(t.key);
  expect(t.runtime.outbound).toBe(0);
  expect((await t.runtime.request("/trial/close", t.key)).status).toBe(200);
  await t.runtime.dispose();
  runtimes.delete(t.runtime);
  const retired = await createImageHostedRuntime(t.dir, {}, "retired");
  runtimes.add(retired);
  for (const path of ["/trial/output-permits/clean", "/trial/outputs/clean", "/trial/status"])
    for (const key of [undefined, t.key, "wrong"]) {
      const r = await retired.requestRaw(path, key);
      expect(r.status).toBe(410);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
}, 15000);
it("requires authenticated consent, fixed fixtures, correct delivery context and unexpired permits", async () => {
  const t = await setup();
  const p = await t.mint();
  for (const key of [undefined, "wrong"])
    expect(
      (
        await t.runtime.requestRaw("/trial/outputs/clean", key, {
          headers: { "x-macrolens-scan-permit": p.permit },
        })
      ).status,
    ).toBe(401);
  expect((await t.runtime.request("/trial/output-permits/clean", t.key)).status).toBe(403);
  expect((await t.output("metadata", p.permit)).status).toBe(403);
  const ordinary = await t.mint("clean", false);
  expect((await t.output("clean", ordinary.permit)).status).toBe(403);
  expect(
    (
      await t.runtime.request("/trial/images/clean", t.key, {
        headers: { "x-macrolens-scan-permit": p.permit },
      })
    ).status,
  ).toBe(403);
  for (const path of [
    "/trial/outputs/https://example.com/image",
    "/trial/outputs/clean?source=private",
    "/trial/outputs/__proto__",
  ])
    expect((await t.runtime.requestRaw(path, t.key)).status).toBe(400);
  await t.runtime.control({ now: t.now + 60001 });
  expect((await t.output("clean", p.permit)).status).toBe(403);
  expect((await t.runtime.inspect()).calls).toBe(0);
});
it("concurrent delivery duplicates have one output and cannot redeliver after restart", async () => {
  const t = await setup();
  const p = await t.mint();
  const results = await Promise.all(Array.from({ length: 5 }, () => t.output("clean", p.permit)));
  expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  expect(results.filter((r) => r.status === 403)).toHaveLength(4);
  expect(
    (
      await inspectDeliveredJpeg(
        results.find((r) => r.status === 200)!,
        "clean",
        p.id,
      )
    ).ok,
  ).toBe(true);
  await t.runtime.dispose();
  runtimes.delete(t.runtime);
  // Same persisted state, same keys/window; restart preserves the consumed nonce.
  const restarted = await createImageHostedRuntime(t.dir, t.bindings);
  runtimes.add(restarted);
  expect(
    (
      await restarted.requestRaw("/trial/outputs/clean", t.key, {
        headers: { "x-macrolens-scan-permit": p.permit },
      })
    ).status,
  ).toBe(403);
  const state = await restarted.inspect();
  expect(state.calls).toBe(0);
  expect(state.state.dispatches).toHaveLength(1);
  expect(state.state.dispatches[0]?.status).toBe("complete");
});
it.each(["metadata", "oversized", "wrong-format"])(
  "never delivers %s output and retains the uncertain hold",
  async (mode) => {
    const t = await setup();
    await t.runtime.control({ mode });
    const p = await t.mint();
    const r = await t.output("clean", p.permit);
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toContain("application/json");
    const body = await r.json();
    expect(JSON.stringify(body)).not.toMatch(/PRIVATE|Bearer|base64/);
    const s = await t.runtime.inspect();
    expect(s.calls).toBe(1);
    expect(s.state.dispatches[0]?.status).toBe("uncertain");
    await t.runtime.control({ mode: "success" });
    expect((await t.output("clean", p.permit)).status).toBe(403);
  },
);
it("times out managed delivery without late output, retry or hold release", async () => {
  const t = await setup();
  await t.runtime.control({ mode: "slow" });
  const p = await t.mint();
  const r = await t.output("clean", p.permit);
  expect(r.status).toBe(503);
  expect((await r.json()).code).toBe("timeout");
  await new Promise((r) => setTimeout(r, 400));
  expect((await t.output("clean", p.permit)).status).toBe(403);
  const s = await t.runtime.inspect();
  expect(s.calls).toBe(1);
  expect(s.state.dispatches[0]?.status).toBe("uncertain");
}, 10000);
it("bounds verification-client output and rejects corruption or dishonest delivery metadata", async () => {
  const bytes = await jpegForPng(imageFixture("clean"));
  const op = "a".repeat(64);
  const headers = {
    "content-type": "image/jpeg",
    "cache-control": "no-store",
    "content-length": String(bytes.length),
    "x-macrolens-operation-id": op,
    "x-macrolens-output-digest": createHash("sha256").update(bytes).digest("hex"),
  };
  for (const h of [
    { ...headers, "content-length": "1048577" },
    { ...headers, "x-macrolens-output-digest": "b".repeat(64) },
    { ...headers, "cache-control": "public" },
  ])
    expect(
      (await inspectDeliveredJpeg(new Response(bytes.slice().buffer, { headers: h }), "clean", op))
        .ok,
    ).toBe(false);
  const corrupt = bytes.slice(0, -1);
  expect(
    (
      await inspectDeliveredJpeg(
        new Response(corrupt.buffer, {
          headers: {
            ...headers,
            "content-length": String(corrupt.length),
            "x-macrolens-output-digest": createHash("sha256").update(corrupt).digest("hex"),
          },
        }),
        "clean",
        op,
      )
    ).ok,
  ).toBe(false);
  vi.useFakeTimers();
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), { headers });
  const pending = inspectDeliveredJpeg(response, "clean", op);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await pending).toEqual({ ok: false, code: "timeout" });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it("rehearses the complete delivered-output sequence and mandatory retirement", async () => {
  const { deliveredImageSequence } =
    await import("../../gateway/tools/image-delivered-sequence.mjs");
  const { imageTrialLifecycle } = await import("../../gateway/tools/image-hosted-operation.mjs");
  const t = await setup();
  let active = t.runtime;
  const attestations: Record<string, unknown>[] = [];
  const observations: Record<string, unknown>[] = [];
  const result = await imageTrialLifecycle(
    {
      provisionClosed: async () => {},
      putSecrets: async () => {},
      activate: async () => {},
      retire: async () => {
        expect((await active.request("/trial/close", t.key)).status).toBe(200);
        await active.dispose();
        runtimes.delete(active);
        active = await createImageHostedRuntime(t.dir, {}, "retired");
        runtimes.add(active);
      },
      deleteSecrets: async () => {},
      verifyClosed: async () => {
        for (const path of ["/trial/outputs/clean", "/trial/output-permits/clean", "/trial/status"])
          for (const key of [undefined, t.key, "wrong"])
            expect((await active.requestRaw(path, key)).status).toBe(410);
        return true;
      },
    },
    () =>
      deliveredImageSequence({
        requestRaw: (path, options = {}) =>
          active.requestRaw(path, options.key === null ? undefined : (options.key ?? t.key), {
            ...(options.headers ? { headers: options.headers } : {}),
            ...(options.method ? { method: options.method } : {}),
            ...(options.body ? { body: options.body } : {}),
          }),
        record: (name, ok) => expect(ok, name).toBe(true),
        snapshot: () => {},
        counters: () => {},
        now: () => t.now + 60001,
        end: () => t.now + 180000,
        waitUntil: async (time) => {
          await active.control({ now: time });
        },
        attestation: (value) => attestations.push(value),
        observation: (value) => observations.push(value),
      }),
  );
  expect(result.failure).toBe(false);
  expect(result.cleanup).toEqual({ retired: true, secretsDeleted: true, verified: true });
  expect(result.outcome).toMatchObject({ complete: true });
  expect(observations.some((v) => v["diagnostic"] === "service-exception")).toBe(true);
  const safe = JSON.stringify(observations);
  expect(safe).not.toContain(t.key);
  expect(safe).not.toContain(t.bindings.IMAGE_TRIAL_SIGNING_KEY);
  expect(safe).not.toMatch(/"permit":|Bearer|data:image|base64|\/9j\//);
  expect(attestations).toHaveLength(4);
  expect(attestations.every((a) => a["ok"] === true)).toBe(true);
  expect(active.outbound).toBe(0);
}, 15000);

it("clears owned transfer buffers on success and rejection while preserving copied response bytes", async () => {
  const jpeg = await jpegForPng(imageFixture("clean"));
  const original = jpeg.slice();
  const digest = createHash("sha256").update(jpeg).digest("hex");
  const body = {
    operationId: "a".repeat(64),
    outputDigest: digest,
    deliveryExpiresAt: Date.now() + 60000,
    width: 2,
    height: 2,
  };
  const response = imageTrialOutputResponse(200, body, jpeg);
  expect(response.status).toBe(200);
  expect(jpeg.every((b) => b === 0)).toBe(true);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(original);
  for (const mode of ["expired", "oversized", "corrupt"]) {
    const bytes = mode === "oversized" ? new Uint8Array(1048577).fill(1) : original.slice();
    if (mode === "corrupt") bytes[0] = 0;
    const rejected = imageTrialOutputResponse(
      200,
      { ...body, ...(mode === "expired" ? { deliveryExpiresAt: Date.now() - 1 } : {}) },
      bytes,
    );
    expect(rejected.status).toBe(503);
    expect(bytes.every((b) => b === 0)).toBe(true);
    expect(await rejected.json()).toEqual({ ok: false, code: "unavailable" });
  }
});

it("copies only the output view into an unshared response body and clears no unrelated bytes", async () => {
  const original = await jpegForPng(imageFixture("clean"));
  const body = {
    operationId: "a".repeat(64),
    outputDigest: createHash("sha256").update(original).digest("hex"),
    deliveryExpiresAt: Date.now() + 60000,
    width: 2,
    height: 2,
  };
  // Node-only boundary controls. No shared-memory support is assumed for Cloudflare.
  for (const buffer of [
    new ArrayBuffer(original.length + 4),
    new SharedArrayBuffer(original.length + 4),
  ]) {
    const backing = new Uint8Array(buffer).fill(170);
    backing.set(original, 2);
    const view = backing.subarray(2, -2);
    const response = imageTrialOutputResponse(200, body, view);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(String(original.length));
    expect(view.every((byte) => byte === 0)).toBe(true);
    expect(Array.from(backing.subarray(0, 2))).toEqual([170, 170]);
    expect(Array.from(backing.subarray(-2))).toEqual([170, 170]);
    backing.fill(17);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(original);
  }
});
