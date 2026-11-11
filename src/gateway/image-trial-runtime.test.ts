// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createImageTrialRuntime,
  type LocalRuntime,
} from "../../gateway/tools/image-trial-runtime.mjs";
import { runImageTrial } from "./image-trial-runner.server";
import { imageFixture } from "./image-fixtures.server";
import { jpegForPng } from "../../gateway/tools/image-pixels.mjs";
import { createScanSigner } from "./permits.server";
import { trialContext } from "./image-trial-store.server";
const runtimes = new Set<LocalRuntime>(),
  dirs: string[] = [];
const window = { start: 1000, end: 901000, fingerprint: "a".repeat(64) };
const signer = createScanSigner(new Uint8Array(32).fill(37));
const token = (n: number, overrides = {}) =>
  signer.sign({
    ...trialContext("clean"),
    version: 1,
    kind: "permit",
    nonce: n.toString(16).padStart(64, "0"),
    issuedAt: 1000,
    expiresAt: 61000,
    ...overrides,
  });
const call = async (runtime: LocalRuntime, action: string, extra: Record<string, unknown> = {}) =>
  (await runtime.command({ action, window, now: 1000, ...extra })) as Record<string, unknown>;
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "macrolens-m37-test-"));
  dirs.push(dir);
  const runtime = await createImageTrialRuntime(dir);
  runtimes.add(runtime);
  expect(await call(runtime, "boot")).toEqual({ ok: true });
  return { runtime, dir };
}
afterEach(async () => {
  await Promise.all([...runtimes].map((r) => r.dispose()));
  runtimes.clear();
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
describe("local native SQLite image trial admission, no Images service", () => {
  it("atomically admits only100 request slots under concurrency", async () => {
    const { runtime } = await setup();
    const replies = await Promise.all(Array.from({ length: 105 }, () => call(runtime, "slot")));
    expect(replies.filter((r) => r["ok"])).toHaveLength(100);
    expect(replies.filter((r) => r["code"] === "limit")).toHaveLength(5);
    expect(new Set(replies.filter((r) => r["ok"]).map((r) => r["used"])).size).toBe(100);
    expect(runtime.outbound).toBe(0);
  });
  it("allows ten durably completed dispatches, rejects duplicates and the eleventh", async () => {
    const { runtime } = await setup();
    for (let n = 1; n <= 10; n++) {
      await call(runtime, "slot");
      const t = await token(n);
      const replies = await Promise.all(
        Array.from({ length: 5 }, () =>
          call(runtime, "dispatch", { slot: n, fixture: "clean", token: t }),
        ),
      );
      expect(replies.filter((r) => r["ok"])).toHaveLength(1);
      const nonce = n.toString(16).padStart(64, "0");
      expect(await call(runtime, "complete", { nonce })).toEqual({ ok: true });
      expect(await call(runtime, "complete", { nonce })).toEqual({ ok: true });
    }
    await call(runtime, "slot");
    expect(
      (await call(runtime, "dispatch", { slot: 11, fixture: "clean", token: await token(11) }))[
        "ok"
      ],
    ).toBe(false);
    const snapshot = await call(runtime, "snapshot");
    expect(snapshot["dispatches"]).toHaveLength(10);
    expect(runtime.outbound).toBe(0);
  });
  it("retains uncertainty, replay records and quotas across full runtime restart", async () => {
    const { runtime, dir } = await setup();
    await call(runtime, "slot");
    expect(
      (await call(runtime, "dispatch", { slot: 1, fixture: "clean", token: await token(1) }))["ok"],
    ).toBe(true);
    const before = await call(runtime, "snapshot");
    await runtime.dispose();
    runtimes.delete(runtime);
    const next = await createImageTrialRuntime(dir);
    runtimes.add(next);
    expect(await call(next, "snapshot")).toEqual(before);
    expect((await call(next, "boot"))["ok"]).toBe(false);
    expect(
      (await call(next, "dispatch", { slot: 1, fixture: "clean", token: await token(1) }))["ok"],
    ).toBe(false);
    await call(next, "slot");
    expect(
      (await call(next, "dispatch", { slot: 2, fixture: "clean", token: await token(2) }))["ok"],
    ).toBe(false);
    expect(
      (await call(next, "slot", { window: { ...window, fingerprint: "b".repeat(64) } }))["ok"],
    ).toBe(false);
  });
  it("denies signature/context/expiry/future-clock failures and pins the window", async () => {
    const { runtime } = await setup();
    await call(runtime, "slot");
    for (const extra of [
      { token: "unsigned" },
      { fixture: "https://example.com/image" },
      { fixture: "metadata" },
      { token: await token(1, { session: "c".repeat(64) }) },
      { token: await token(1, { consentVersion: "wrong" }) },
      { token: await token(1, { issuedAt: 2000, expiresAt: 3000 }) },
      { now: 61000 },
      { window: { ...window, end: 901001 } },
    ])
      expect(
        (
          await call(runtime, "dispatch", {
            slot: 1,
            fixture: "clean",
            token: await token(1),
            ...extra,
          })
        )["ok"],
      ).toBe(false);
    expect((await call(runtime, "snapshot"))["dispatches"]).toEqual([]);
    expect((await call(runtime, "slot", { now: 62000 }))["ok"]).toBe(true);
    expect((await call(runtime, "slot", { now: 61999 }))["ok"]).toBe(false);
    expect((await call(runtime, "slot", { now: window.end }))["code"]).toBe("expired");
    expect((await call(runtime, "slot", { now: 1000 }))["ok"]).toBe(false);
  });
  it("composes real durable admission before a local image double and keeps failure holds", async () => {
    const { runtime } = await setup();
    const bytes = await jpegForPng(imageFixture("clean"));
    const admission = {
      async admit(fixture: import("./image-fixtures.server").ImageFixtureId, permit: unknown) {
        const slot = await call(runtime, "slot");
        if (!slot["ok"]) return { ok: false as const };
        const result = await call(runtime, "dispatch", {
          slot: slot["used"],
          fixture,
          token: permit,
        });
        return result["ok"]
          ? { ok: true as const, nonce: String(result["nonce"]) }
          : { ok: false as const };
      },
      async complete(nonce: string) {
        expect(await call(runtime, "complete", { nonce })).toEqual({ ok: true });
      },
    };
    const binding = {
      input() {
        return {
          transform() {
            return {
              async output() {
                const state = await call(runtime, "snapshot");
                expect(state["dispatches"]).toEqual([
                  { nonce: "1".padStart(64, "0"), slot: 1, fixture: "clean", status: "uncertain" },
                ]);
                return {
                  response: () =>
                    new Response(bytes.slice().buffer, {
                      headers: { "content-type": "image/jpeg" },
                    }),
                };
              },
            };
          },
        };
      },
    };
    expect((await runImageTrial("clean", await token(1), admission, binding)).ok).toBe(true);
    const broken = {
      input() {
        throw new Error("PRIVATE_SERVICE_FAILURE");
      },
    };
    expect(await runImageTrial("clean", await token(2), admission, broken)).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect((await call(runtime, "snapshot"))["dispatches"]).toEqual([
      { nonce: "1".padStart(64, "0"), slot: 1, fixture: "clean", status: "complete" },
      { nonce: "2".padStart(64, "0"), slot: 2, fixture: "clean", status: "uncertain" },
    ]);
    expect((await runImageTrial("clean", await token(3), admission, binding)).ok).toBe(false);
    expect(runtime.outbound).toBe(0);
  });
  it("rolls back native transaction failures, rejects corruption and missing state", async () => {
    const { runtime } = await setup();
    const before = await call(runtime, "snapshot");
    expect(await call(runtime, "rollback")).toEqual({ ok: false, code: "unavailable" });
    expect(await call(runtime, "snapshot")).toEqual(before);
    await call(runtime, "corrupt");
    expect(await call(runtime, "slot")).toEqual({ ok: false, code: "unavailable" });
    expect((await call(runtime, "boot"))["ok"]).toBe(false);
    const dir = await mkdtemp(join(tmpdir(), "macrolens-m37-missing-test-"));
    dirs.push(dir);
    const empty = await createImageTrialRuntime(dir);
    runtimes.add(empty);
    expect(await call(empty, "slot")).toEqual({ ok: false, code: "unavailable" });
    expect(runtime.logs.join("\n")).not.toContain("PRIVATE");
  });
});
