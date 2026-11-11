// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createVerificationRuntime,
  type VerificationRuntime,
} from "../../gateway/tools/verification-runtime.mjs";
import {
  consumeVerificationSlot,
  validVerificationWindow,
  type VerificationGate,
} from "./verification-gate.server";
const running = new Set<VerificationRuntime>(),
  dirs: string[] = [];
afterEach(async () => {
  await Promise.all([...running].map((r) => r.dispose()));
  running.clear();
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const window = { start: 1000, end: 901000, fingerprint: "a".repeat(64) };
const state = (): VerificationGate => ({
  version: 1,
  ...window,
  lastNow: 1000,
  used: 0,
  closed: false,
});
async function setup(overrides: Record<string, string> = {}, closed = false) {
  const dir = await mkdtemp(join(tmpdir(), "macrolens-verification-test-"));
  dirs.push(dir);
  const key = randomBytes(32).toString("hex"),
    start = Date.now();
  const bindings = {
    VERIFY_MODE: "enabled",
    VERIFY_AUTH_KEY: key,
    VERIFY_START: String(start),
    VERIFY_END: String(start + 900000),
    ...overrides,
  };
  const runtime = await createVerificationRuntime(dir, bindings, closed);
  running.add(runtime);
  return {
    runtime,
    dir,
    key,
    bindings,
    request: (name: string) => runtime.request(`/verify/${name}`, key),
  };
}
describe("synthetic verification window reducer", () => {
  it("allows no more than15minutes and rejects invalid state/window configuration", () => {
    expect(validVerificationWindow(window)).toBe(true);
    expect(validVerificationWindow({ ...window, end: 901001 })).toBe(false);
    expect(consumeVerificationSlot({ ...state(), used: 101 }, window, 1000).ok).toBe(false);
    expect(
      consumeVerificationSlot(state(), { ...window, fingerprint: "b".repeat(64) }, 1000).ok,
    ).toBe(false);
  });
  it("denies clock rollback and never reopens after expiry or closure", () => {
    const s = state();
    expect(consumeVerificationSlot(s, window, 2000).ok).toBe(true);
    expect(consumeVerificationSlot(s, window, 1999).ok).toBe(false);
    expect(consumeVerificationSlot(s, window, window.end).code).toBe("expired");
    expect(s.closed).toBe(true);
    expect(consumeVerificationSlot(s, window, 3000).ok).toBe(false);
  });
  it("saturates at100without resetting counters", () => {
    const s = state();
    for (let n = 0; n < 100; n++) expect(consumeVerificationSlot(s, window, 1000).ok).toBe(true);
    expect(consumeVerificationSlot(s, window, 1000).code).toBe("limit");
    expect(s.used).toBe(100);
  });
});
describe("actual workerd temporary verifier", () => {
  it("counts bad authentication/method/body/path before100concurrent admissions", async () => {
    const t = await setup();
    expect((await t.runtime.request("/verify/ping")).status).toBe(401);
    expect((await t.runtime.request("/verify/ping", "0".repeat(64))).status).toBe(401);
    expect((await t.runtime.request("/verify/ping", t.key, "GET")).status).toBe(400);
    expect((await t.runtime.request("/verify/ping", t.key, "POST", "synthetic")).status).toBe(400);
    expect((await t.runtime.request("/scan", t.key)).status).toBe(400);
    const replies = await Promise.all(Array.from({ length: 105 }, () => t.request("ping")));
    const allowed = replies.filter((r) => r.status === 200);
    expect(allowed).toHaveLength(95);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(10);
    expect(new Set(allowed.map((r) => r.body["used"])).size).toBe(95);
    expect(Math.max(...allowed.map((r) => Number(r.body["used"])))).toBe(100);
    expect(t.runtime.outbound).toBe(0);
    expect(t.runtime.logs.join("\n")).not.toContain(t.key);
  });
  it("persists quota and closure across full runtime restart", async () => {
    const t = await setup();
    expect((await t.request("ping")).body["used"]).toBe(1);
    await t.runtime.dispose();
    running.delete(t.runtime);
    const restarted = await createVerificationRuntime(t.dir, t.bindings);
    running.add(restarted);
    expect((await restarted.request("/verify/ping", t.key)).body["used"]).toBe(2);
    expect((await restarted.request("/verify/close", t.key)).status).toBe(200);
    await restarted.dispose();
    running.delete(restarted);
    const again = await createVerificationRuntime(t.dir, t.bindings);
    running.add(again);
    expect((await again.request("/verify/ping", t.key)).status).toBe(403);
  });
  it("pins key and window against restart-based renewal", async () => {
    const t = await setup();
    await t.request("ping");
    await t.runtime.dispose();
    running.delete(t.runtime);
    const changed = await createVerificationRuntime(t.dir, {
      ...t.bindings,
      VERIFY_END: String(Number(t.bindings.VERIFY_END) + 1),
    });
    running.add(changed);
    expect((await changed.request("/verify/ping", t.key)).status).toBe(503);
  });
  it.each([
    { VERIFY_AUTH_KEY: "" },
    { VERIFY_MODE: "disabled" },
    { VERIFY_START: "1", VERIFY_END: "900002" },
    { AI: "forbidden" },
  ])("fails closed on configuration %j", async (overrides) => {
    const t = await setup(overrides);
    expect((await t.request("ping")).status).toBe(503);
  });
  it("runs the fixed synthetic scenarios, actual rollback and actor restart", async () => {
    const t = await setup();
    expect((await t.request("boot")).body["fresh"]).toBe(true);
    expect((await t.request("boot")).body["fresh"]).toBe(false);
    const reserves = await Promise.all(Array.from({ length: 5 }, () => t.request("reserve-a")));
    expect(reserves.filter((r) => r.body["ok"])).toHaveLength(1);
    expect((await t.request("reserve-b")).body["ok"]).toBe(true);
    expect((await t.request("reserve-c")).body["code"]).toBe("limit");
    const dispatched = await Promise.all(Array.from({ length: 5 }, () => t.request("dispatch-a")));
    expect(dispatched.filter((r) => r.body["ok"])).toHaveLength(1);
    const issued = await Promise.all(Array.from({ length: 5 }, () => t.request("issue-a")));
    expect(issued.filter((r) => r.body["ok"])).toHaveLength(1);
    const consumed = await Promise.all(Array.from({ length: 5 }, () => t.request("consume-a")));
    expect(consumed.filter((r) => r.body["ok"])).toHaveLength(1);
    for (const name of ["permit-checks", "budget-checks", "failures"]) {
      const reply = await t.request(name);
      expect(reply.status, name).toBe(200);
      expect(reply.body["ok"], JSON.stringify(reply.body)).toBe(true);
    }
    const before = await t.request("snapshot");
    expect((await t.request("restart")).status).toBe(503);
    const after = await t.request("snapshot");
    expect(after.body["stateDigest"]).toBe(before.body["stateDigest"]);
    expect(after.body["birth"]).not.toBe(before.body["birth"]);
    expect(t.runtime.logs.join("\n")).not.toContain(t.key);
    expect(t.runtime.outbound).toBe(0);
  });
  it("replaces the active entry with an independent closed implementation", async () => {
    const t = await setup();
    await t.request("boot");
    await t.runtime.dispose();
    running.delete(t.runtime);
    const closed = await createVerificationRuntime(t.dir, t.bindings, true);
    running.add(closed);
    for (const name of ["boot", "ping", "snapshot", "restart", "issue-a"])
      expect(await closed.request(`/verify/${name}`, t.key)).toEqual({
        status: 410,
        body: { ok: false, code: "closed" },
      });
    expect((await closed.request("/verify/ping")).status).toBe(410);
  });
});
