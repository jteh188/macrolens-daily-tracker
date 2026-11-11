// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  imageTrialLifecycle,
  concurrentStatusDelta,
} from "../../gateway/tools/image-hosted-operation.mjs";
import { targetedImageSequence } from "../../gateway/tools/image-targeted-sequence.mjs";
import { imageTrialSequence } from "../../gateway/tools/image-trial-sequence.mjs";
import {
  createImageHostedRuntime,
  type ImageHostedRuntime,
} from "../../gateway/tools/image-hosted-runtime.mjs";
it.each(["success", "metadata", "slow", "targeted-success", "targeted-metadata", "targeted-slow"])(
  "rehearses the complete shared operator and retirement with native SQLite: %s",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "macrolens-m37d-rehearsal-test-"));
    let runtime: ImageHostedRuntime | undefined;
    const key = randomBytes(32).toString("hex");
    let now = Date.now();
    const end = now + 120000;
    const bindings = {
      IMAGE_TRIAL_MODE: "synthetic",
      IMAGE_TRIAL_START: String(now),
      IMAGE_TRIAL_END: String(end),
      IMAGE_TRIAL_AUTH_KEY: key,
      IMAGE_TRIAL_SIGNING_KEY: randomBytes(32).toString("hex"),
    };
    let captured: Record<string, unknown> = {};
    let counters: Record<string, unknown> = {};
    let callsAtRetirement = -1;
    try {
      const result = await imageTrialLifecycle(
        {
          async provisionClosed() {
            runtime = await createImageHostedRuntime(dir, {}, "retired");
            expect((await runtime.request("/trial/status")).status).toBe(410);
          },
          async putSecrets() {
            /* Synthetic keys are injected only into the local runtime. */
          },
          async activate() {
            await runtime!.dispose();
            runtime = await createImageHostedRuntime(dir, bindings);
            await runtime.control({ now, mode: mode.replace("targeted-", "") });
          },
          async retire() {
            callsAtRetirement = (await runtime!.inspect()).calls;
            expect((await runtime!.request("/trial/close", key)).status).toBe(200);
            await runtime!.dispose();
            runtime = await createImageHostedRuntime(dir, {}, "retired");
          },
          async deleteSecrets() {
            expect((await runtime!.request("/trial/status", key)).status).toBe(410);
          },
          async verifyClosed() {
            for (const path of ["/trial/status", "/trial/images/clean", "/trial/permits/clean"])
              for (const credential of [undefined, key, "wrong"])
                expect((await runtime!.request(path, credential)).status).toBe(410);
            return true;
          },
        },
        () =>
          (mode.startsWith("targeted-") ? targetedImageSequence : imageTrialSequence)({
            request: async (path, options = {}) => {
              const r = await runtime!.request(
                path,
                options.key === null ? undefined : (options.key ?? key),
                {
                  ...(options.method ? { method: options.method } : {}),
                  ...(options.body ? { body: options.body } : {}),
                  ...(options.headers ? { headers: options.headers } : {}),
                },
              );
              return { ...r, noStore: r.headers["cache-control"] === "no-store" };
            },
            record: (name, ok) => expect(ok, name).toBe(true),
            snapshot: (v) => {
              captured = v;
            },
            counters: (v) => {
              counters = v;
            },
            now: () => now,
            end: () => end,
            waitUntil: async (time) => {
              now = time;
              await runtime!.control({ now });
            },
          }),
      );
      expect(result.failure).toBe(false);
      expect(result.cleanup).toEqual({ retired: true, secretsDeleted: true, verified: true });
      if (!mode.startsWith("targeted-"))
        expect(Number(counters["after"]) - Number(counters["before"])).toBe(6);
      expect(captured["dispatches"]).toBe(
        mode === "targeted-success" ? 5 : mode === "success" ? 4 : 1,
      );
      expect(callsAtRetirement).toBe(mode === "targeted-success" ? 5 : mode === "success" ? 4 : 1);
      expect(runtime!.outbound).toBe(0);
    } finally {
      await runtime?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  },
  15000,
);
it("accepts identical and mixed repeated snapshots while recording extra legitimate charges", () => {
  expect(
    concurrentStatusDelta(
      8,
      Array.from({ length: 5 }, () => ({ status: 200, body: { used: 13 } })),
      14,
    ),
  ).toBe(true);
  expect(
    concurrentStatusDelta(
      8,
      [9, 10, 13, 13, 13].map((used) => ({ status: 200, body: { used } })),
      15,
    ),
  ).toBe(true);
});
it("settles partial concurrent failures without retrying and always retires", async () => {
  let statusCount = 0;
  const counts = { retire: 0, delete: 0, verify: 0, requests: 0 };
  const result = await imageTrialLifecycle(
    {
      provisionClosed: async () => {},
      putSecrets: async () => {},
      activate: async () => {},
      retire: async () => {
        counts.retire++;
      },
      deleteSecrets: async () => {
        counts.delete++;
      },
      verifyClosed: async () => {
        counts.verify++;
        return true;
      },
    },
    () =>
      imageTrialSequence({
        async request(path, options = {}) {
          counts.requests++;
          if (options.key === null || options.key === "wrong") return { status: 401, body: {} };
          if (options.method === "GET" || options.body) return { status: 400, body: {} };
          if (path.includes("/permits/")) return { status: 403, body: {} };
          statusCount++;
          if (statusCount === 3) throw new Error("synthetic-partial-timeout");
          return { status: 200, body: { used: counts.requests } };
        },
        record: (_name, ok) => {
          if (!ok) throw new Error("check-failed");
        },
        snapshot: () => {},
        counters: () => {},
        now: () => 0,
        end: () => 120000,
        waitUntil: async () => {},
      }),
  );
  expect(result.failure).toBe(true);
  expect(statusCount).toBe(7);
  expect(counts.retire).toBe(1);
  expect(counts.delete).toBe(1);
  expect(counts.verify).toBe(1);
});
it("a timed-out trial runs once and cannot skip cleanup", async () => {
  vi.useFakeTimers();
  const trial = vi.fn(async () => {
    await new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("synthetic-timeout")), 1000),
    );
  });
  const retired = vi.fn(async () => {});
  try {
    const pending = imageTrialLifecycle(
      {
        provisionClosed: async () => {},
        putSecrets: async () => {},
        activate: async () => {},
        retire: retired,
        deleteSecrets: async () => {},
        verifyClosed: async () => true,
      },
      trial,
    );
    await vi.advanceTimersByTimeAsync(1000);
    const r = await pending;
    expect(r.failure).toBe(true);
    expect(trial).toHaveBeenCalledTimes(1);
    expect(retired).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
