// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRuntime, type LocalRuntime } from "../../gateway/tools/runtime.mjs";
import { createScanSigner, signVerifiedConsent, type ScanContext } from "./permits.server";
import { LOCAL_ADMISSION_POLICY } from "./admission.server";
import type { AdmissionReply } from "./admission.server";
import type { BudgetReply, BudgetLedger } from "../lib/inference-budget.server";

const start = Date.parse("2026-11-07T12:00:00Z");
const h = (n: number) => n.toString(16).padStart(64, "0");
const key = Array.from({ length: 32 }, (_, n) => n.toString(16).padStart(2, "0")).join("");
const bindings = { GATEWAY_MODE: "local-runtime", GATEWAY_SIGNING_KEY: key };
const signer = createScanSigner(Uint8Array.from({ length: 32 }, (_, n) => n));
const context = (session = 1, invite = 1): ScanContext => ({
  session: h(session),
  invite: h(invite),
  operation: "ingredient-review",
  consentVersion: LOCAL_ADMISSION_POLICY.consentVersion,
  configuration: LOCAL_ADMISSION_POLICY.configuration,
});
const quote = (n: number) => ({
  requestHash: h(n),
  bindingHash: h(n + 1000),
  tariffVersion: "test-only",
  estimatedMicrodollars: 10,
  maximumMicrodollars: 100,
});
let serial = 1000;
const receipt = (c = context(), now = start) => signVerifiedConsent(signer, c, now, h(serial++));
const running = new Set<LocalRuntime>();
const directories: string[] = [];
afterEach(async () => {
  await Promise.all([...running].map((runtime) => runtime.dispose()));
  running.clear();
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function boot(overrides: Record<string, string> = {}, directory?: string, initialize = true) {
  const dir = directory ?? (await mkdtemp(join(tmpdir(), "macrolens-m36a-test-")));
  if (!directory) directories.push(dir);
  const runtime = await createRuntime(dir, { ...bindings, ...overrides });
  running.add(runtime);
  if (initialize) expect(await runtime.command({ action: "initialize" })).toEqual({ ok: true });
  return { runtime, dir };
}
async function issue(runtime: LocalRuntime, c = context(), now = start) {
  return (await runtime.command({
    action: "issue",
    receipt: await receipt(c, now),
    context: c,
  })) as AdmissionReply;
}
async function permit(runtime: LocalRuntime, c = context()) {
  const result = await issue(runtime, c);
  if (!result.ok || result.code !== "issued")
    throw new Error(`runtime-fixture:${JSON.stringify(result)}`);
  return result.permit;
}
async function ledger(runtime: LocalRuntime) {
  const rows = (await runtime.command({ action: "inspect" })) as { id: string; value: string }[];
  return JSON.parse(rows.find((row) => row.id === "budget")!.value) as BudgetLedger;
}

describe("actual local workerd + SQLite Durable Object (outbound network denied)", () => {
  it("uses real SQL transactions for concurrent budget reservations and exactly-once dispatch", async () => {
    const { runtime } = await boot();
    const results = await Promise.all(
      Array.from(
        { length: 20 },
        (_, n) =>
          runtime.command({
            action: "budget-reserve",
            quote: quote(n + 1),
          }) as Promise<BudgetReply>,
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(
      ((await runtime.command({ action: "budget-reserve", quote: quote(1) })) as BudgetReply).code,
    ).toBe("duplicate");
    const dispatch = (await Promise.all([
      runtime.command({ action: "budget-dispatch", quote: quote(1) }),
      runtime.command({ action: "budget-dispatch", quote: quote(1) }),
    ])) as BudgetReply[];
    expect(dispatch.filter((r) => r.ok)).toHaveLength(1);
    expect((await ledger(runtime)).reservations).toHaveLength(2);
    expect(runtime.outbound).toBe(0);
  });
  it("persists budget and consumed permits across complete workerd shutdown/restart", async () => {
    const first = await boot();
    const token = await permit(first.runtime);
    expect(
      await first.runtime.command({ action: "consume", permit: token, context: context() }),
    ).toEqual({ ok: true, code: "consumed" });
    await first.runtime.command({ action: "budget-reserve", quote: quote(1) });
    await first.runtime.dispose();
    running.delete(first.runtime);
    const { runtime } = await boot({}, first.dir, false);
    expect(await runtime.command({ action: "consume", permit: token, context: context() })).toEqual(
      { ok: false, code: "denied" },
    );
    expect(
      ((await runtime.command({ action: "budget-reserve", quote: quote(1) })) as BudgetReply).code,
    ).toBe("duplicate");
    expect(await runtime.command({ action: "initialize" })).toEqual({
      ok: false,
      code: "unavailable",
    });
  });
  it("authenticates receipt signatures and durably rejects receipt and permit replays", async () => {
    const { runtime } = await boot();
    const signed = await receipt();
    const issued = (await Promise.all([
      runtime.command({ action: "issue", receipt: signed, context: context() }),
      runtime.command({ action: "issue", receipt: signed, context: context() }),
    ])) as AdmissionReply[];
    expect(issued.filter((r) => r.ok)).toHaveLength(1);
    const result = issued.find((r) => r.ok)!;
    if (!result.ok || result.code !== "issued") throw new Error("fixture");
    const consumed = (await Promise.all([
      runtime.command({ action: "consume", permit: result.permit, context: context() }),
      runtime.command({ action: "consume", permit: result.permit, context: context() }),
    ])) as AdmissionReply[];
    expect(consumed.filter((r) => r.ok)).toHaveLength(1);
    expect(
      (
        (await runtime.command({
          action: "issue",
          receipt: { consent: true },
          context: context(),
        })) as AdmissionReply
      ).ok,
    ).toBe(false);
    expect(
      (
        (await runtime.command({
          action: "issue",
          receipt: signed.slice(0, -3) + "AAA",
          context: context(),
        })) as AdmissionReply
      ).ok,
    ).toBe(false);
  });
  it("enforces the global allowance despite rotating anonymous identities", async () => {
    const { runtime } = await boot();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, n) => issue(runtime, context(n + 1, n + 1))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(10);
  });
  it("enforces session/invite limits and every signed context field", async () => {
    const { runtime } = await boot();
    const token = await permit(runtime);
    for (const [field, value] of Object.entries({
      session: h(9),
      invite: h(9),
      operation: "wrong",
      consentVersion: "wrong",
      configuration: "wrong",
    })) {
      expect(
        (
          (await runtime.command({
            action: "consume",
            permit: token,
            context: { ...context(), [field]: value },
          })) as AdmissionReply
        ).ok,
      ).toBe(false);
    }
    await permit(runtime);
    await permit(runtime);
    expect((await issue(runtime)).ok).toBe(false);
    await permit(runtime, context(2));
    await permit(runtime, context(3));
    expect((await issue(runtime, context(4))).ok).toBe(false);
  });
  it("expires permits/consent and denies durable clock rollback", async () => {
    const { runtime } = await boot();
    const token = await permit(runtime);
    await runtime.command({ action: "clock", now: start + 60_000 });
    expect(
      (
        (await runtime.command({
          action: "consume",
          permit: token,
          context: context(),
        })) as AdmissionReply
      ).ok,
    ).toBe(false);
    await runtime.command({ action: "clock", now: start });
    expect((await issue(runtime, context(2))).ok).toBe(false);
    await runtime.command({ action: "clock", now: start + 300_000 });
    expect(
      (
        (await runtime.command({
          action: "issue",
          receipt: await receipt(),
          context: context(),
        })) as AdmissionReply
      ).ok,
    ).toBe(false);
  });
  it("releases undispatched reservations while retaining uncertain holds and reconciles actuals", async () => {
    const { runtime } = await boot();
    await runtime.command({ action: "budget-reserve", quote: quote(1) });
    await runtime.command({ action: "budget-reserve", quote: quote(2) });
    await runtime.command({ action: "budget-dispatch", quote: quote(1) });
    await runtime.command({ action: "clock", now: start + 60_000 });
    await runtime.command({ action: "budget-expire", quote: quote(1) });
    expect((await ledger(runtime)).reservations.map((row) => row.status)).toEqual([
      "uncertain",
      "expired",
    ]);
    for (let n = 0; n < 2; n++)
      expect(
        ((await runtime.command({ action: "budget-reconcile", quote: quote(1) })) as BudgetReply)
          .code,
      ).toBe("settled");
  });
  it("rolls back actual SQLite transactions and fails closed on corrupt/missing state", async () => {
    const missing = await boot({}, undefined, false);
    expect(
      await missing.runtime.command({
        action: "issue",
        receipt: await receipt(),
        context: context(),
      }),
    ).toEqual({ ok: false, code: "unavailable" });
    await missing.runtime.command({ action: "initialize" });
    const before = await ledger(missing.runtime);
    expect(await missing.runtime.command({ action: "rollback" })).toEqual({ ok: true });
    expect(await ledger(missing.runtime)).toEqual(before);
    await missing.runtime.command({ action: "corrupt" });
    expect((await issue(missing.runtime)).ok).toBe(false);
  });
  it.each([
    { GATEWAY_MODE: "disabled" },
    { GATEWAY_SIGNING_KEY: "" },
    { GATEWAY_SIGNING_KEY: "0".repeat(64) },
    { AI: "unexpected-provider-binding" },
  ])("rejects invalid runtime configuration %j", async (overrides) => {
    const { runtime } = await boot(overrides, undefined, false);
    expect(await runtime.command({ action: "http" })).toEqual({ ok: false, code: "unconfigured" });
    expect((await issue(runtime)).ok).toBe(false);
  });
  it("validates a missing actual namespace binding before serving requests", async () => {
    const dir = await mkdtemp(join(tmpdir(), "macrolens-m36a-test-"));
    directories.push(dir);
    const runtime = await createRuntime(dir, bindings, true);
    running.add(runtime);
    expect(await runtime.command({ action: "http" })).toEqual({ ok: false, code: "unconfigured" });
    expect(runtime.outbound).toBe(0);
  });
  it("fails closed on an unreviewed signing-key change without resetting the ledger", async () => {
    const first = await boot();
    await permit(first.runtime);
    const before = await first.runtime.command({ action: "inspect" });
    await first.runtime.dispose();
    running.delete(first.runtime);
    const { runtime } = await boot(
      { GATEWAY_SIGNING_KEY: key.split("").reverse().join("") },
      first.dir,
      false,
    );
    expect(
      await runtime.command({ action: "issue", receipt: await receipt(), context: context() }),
    ).toEqual({ ok: false, code: "unconfigured" });
    expect(await runtime.command({ action: "inspect" })).toEqual(before);
  });
  it("denies alternate object scopes, public uploads and sensitive logging without egress", async () => {
    const { runtime } = await boot();
    expect(
      await runtime.command({
        action: "issue",
        receipt: await receipt(),
        context: context(),
        object: "attacker-scope",
      }),
    ).toEqual({ ok: false, code: "unconfigured" });
    expect(
      await runtime.command({
        action: "http",
        photo: "M36A_PRIVATE_FAILURE_PHOTO_SECRET",
        apiKey: key,
      }),
    ).toEqual({ ok: false, code: "disabled" });
    await runtime.command({ action: "rollback" });
    const logs = runtime.logs.join("\n");
    expect(logs).not.toContain(key);
    expect(logs).not.toContain("M36A_PRIVATE_FAILURE_PHOTO_SECRET");
    expect(runtime.outbound).toBe(0);
  });
});
