// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInferenceBudget,
  budgetTotals,
  type BudgetPolicy,
} from "../lib/inference-budget.server";
import { GatewaySqliteStore, type SqliteStorage, type SqlValue } from "./sqlite-store.server";
import {
  createLocalAdmission,
  initialAdmissionState,
  LOCAL_ADMISSION_POLICY,
} from "./admission.server";
import { createScanSigner, signVerifiedConsent, type ScanContext } from "./permits.server";
import { disabledManagedImages } from "./managed-images.server";
import worker from "./worker.server";
import { createLocalGatewayFoundation, LOCAL_DISABLED_BUDGET_POLICY } from "./foundation.server";

const start = Date.parse("2026-11-07T12:00:00Z");
const h = (n: number) => n.toString(16).padStart(64, "0");
const policy: BudgetPolicy = {
  version: "synthetic-only",
  tariffVersion: "synthetic-only",
  authorizedUntil: start + 86400000,
  monthlyMicrodollars: 200,
  dailyScans: 10,
};
const quote = (n: number) => ({
  requestHash: h(n),
  bindingHash: h(n + 100),
  tariffVersion: policy.tariffVersion,
  estimatedMicrodollars: 10,
  maximumMicrodollars: 100,
});
const context = (session = 1, invite = 1): ScanContext => ({
  session: h(session),
  invite: h(invite),
  operation: "ingredient-review",
  consentVersion: LOCAL_ADMISSION_POLICY.consentVersion,
  configuration: LOCAL_ADMISSION_POLICY.configuration,
});
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanup.length) cleanup.pop()!();
});
/** Actual SQLite for adapter SQL/rollback/reopen tests; synchronous transaction simulation
 * only, NOT a workerd, multi-region or Cloudflare output-durability-gate certification. */
function sqlite(filename = ":memory:") {
  const db = new DatabaseSync(filename);
  cleanup.push(() => db.close());
  const faults = { rollback: false, lostAck: false };
  const storage: SqliteStorage = {
    sql: {
      exec<T extends Record<string, SqlValue>>(query: string, ...values: SqlValue[]) {
        const stmt = db.prepare(query);
        const rows = stmt.all(
          ...values.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)),
        ) as T[];
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(callback: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      let result: T;
      try {
        result = callback();
        if (faults.rollback) throw new Error("PRIVATE SQL CREDENTIAL PHOTO");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      if (faults.lostAck) throw new Error("PRIVATE LOST ACK");
      return result;
    },
  };
  return { db, faults, storage, store: new GatewaySqliteStore(storage) };
}
function setup() {
  const t = sqlite();
  t.store.bootstrap(policy.version, initialAdmissionState());
  let now = start,
    nonce = 1000;
  const signer = createScanSigner(new Uint8Array(32).fill(7));
  const admission = () =>
    createLocalAdmission(
      new GatewaySqliteStore(t.storage),
      signer,
      LOCAL_ADMISSION_POLICY,
      () => now,
      () => h(nonce++),
    );
  return {
    ...t,
    signer,
    admission,
    budget: () => createInferenceBudget(new GatewaySqliteStore(t.storage), policy, () => now),
    time: (value: number) => {
      now = value;
    },
    receipt: (c = context()) => signVerifiedConsent(signer, c, now, h(nonce++)),
  };
}
async function issue(t: ReturnType<typeof setup>, c = context()) {
  const result = await t.admission().issue(await t.receipt(c), c);
  if (!result.ok || result.code !== "issued") throw new Error("fixture-issuance-failed");
  return result.permit;
}

describe("SQLite budget adapter (local simulation, no external services)", () => {
  it("atomically serializes competing clients and fences duplicate dispatch", async () => {
    const t = setup();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => t.budget().reserve(quote(i + 1))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect((await t.budget().reserve(quote(1))).code).toBe("duplicate");
    expect((await t.budget().reserve({ ...quote(1), bindingHash: h(999) })).code).toBe("conflict");
    const dispatched = await Promise.all([
      t.budget().markDispatched(h(1), h(101)),
      t.budget().markDispatched(h(1), h(101)),
    ]);
    expect(dispatched.filter((r) => r.ok)).toHaveLength(1);
  });
  it("reconciles actuals idempotently and retains uncertain dispatched holds", async () => {
    const t = setup();
    await t.budget().reserve(quote(1));
    await t.budget().reserve(quote(2));
    await t.budget().markDispatched(h(1), h(101));
    t.time(start + 60_000);
    await t.budget().expireReservations();
    const state = await t.store.transaction((s) => s);
    expect(state.reservations.map((r) => r.status)).toEqual(["uncertain", "expired"]);
    expect(budgetTotals(state, "2026-11").heldMicrodollars).toBe(100);
    expect((await t.budget().reconcile(h(1), 70, h(500))).code).toBe("settled");
    expect((await t.budget().reconcile(h(1), 70, h(500))).code).toBe("settled");
    expect((await t.budget().reconcile(h(1), 71, h(500))).code).toBe("conflict");
    expect(budgetTotals(await t.store.transaction((s) => s), "2026-11").actualMicrodollars).toBe(
      70,
    );
  });
  it("rolls back writes and sanitizes failures; lost acknowledgments retain committed holds", async () => {
    const t = setup();
    t.faults.rollback = true;
    expect(await t.budget().reserve(quote(1))).toEqual({ ok: false, code: "unavailable" });
    t.faults.rollback = false;
    expect((await t.store.transaction((s) => s)).reservations).toEqual([]);
    t.faults.lostAck = true;
    expect((await t.budget().reserve(quote(1))).code).toBe("unavailable");
    t.faults.lostAck = false;
    expect((await t.budget().reserve(quote(1))).code).toBe("duplicate");
  });
  it("rejects missing/corrupt state and refuses reset or asynchronous transactions", async () => {
    const t = sqlite();
    expect((await createInferenceBudget(t.store, policy, () => start).reserve(quote(1))).code).toBe(
      "unavailable",
    );
    t.store.bootstrap(policy.version, initialAdmissionState());
    expect(() => t.store.bootstrap(policy.version, initialAdmissionState())).toThrow(
      "already-initialized",
    );
    await expect(
      t.store.transaction(async (s) => {
        s.reservations = [];
      }),
    ).rejects.toThrow("async-transaction-denied");
    t.db.prepare("UPDATE gateway_state SET value=? WHERE id='budget'").run('{"secret":"private"}');
    expect((await createInferenceBudget(t.store, policy, () => start).reserve(quote(1))).code).toBe(
      "invalid",
    );
  });
  it("preserves ledger across a disk SQLite reopen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "macrolens-m35-test-"));
    // Cleanup closes databases first, then removes only this test's directory.
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "ledger.sqlite");
    const first = sqlite(path);
    first.store.bootstrap(policy.version, initialAdmissionState());
    await createInferenceBudget(first.store, policy, () => start).reserve(quote(1));
    cleanup.pop()!();
    const reopened = sqlite(path);
    expect(
      (await createInferenceBudget(reopened.store, policy, () => start).reserve(quote(1))).code,
    ).toBe("duplicate");
  });
  it("denies rollback clocks, exhausted daily limits and zero paid authorization", async () => {
    const t = setup();
    await t.budget().reserve(quote(1));
    t.time(start - 1);
    expect((await t.budget().reserve(quote(2))).code).toBe("invalid");
    t.time(start);
    expect(
      (
        await createInferenceBudget(t.store, { ...policy, dailyScans: 1 }, () => start).reserve(
          quote(2),
        )
      ).code,
    ).toBe("limit");
    expect(
      (
        await createInferenceBudget(
          t.store,
          { ...policy, authorizedUntil: null, monthlyMicrodollars: 0 },
          () => start,
        ).reserve(quote(2))
      ).code,
    ).toBe("disabled");
  });
});

describe("authenticated local consent and one-use admission", () => {
  it("allows exactly one consume across concurrent clients and rejects receipt replay", async () => {
    const t = setup(),
      receipt = await t.receipt();
    const issued = await Promise.all([
      t.admission().issue(receipt, context()),
      t.admission().issue(receipt, context()),
    ]);
    expect(issued.filter((r) => r.ok)).toHaveLength(1);
    const result = issued.find((r) => r.ok)!;
    if (!result.ok || result.code !== "issued") throw new Error("fixture");
    const consumed = await Promise.all([
      t.admission().consume(result.permit, context()),
      t.admission().consume(result.permit, context()),
    ]);
    expect(consumed.filter((r) => r.ok)).toHaveLength(1);
    expect(await t.admission().consume(result.permit, context())).toEqual({
      ok: false,
      code: "denied",
    });
  });
  it("rejects client assertions, signature tampering, wrong keys, domains and malformed tokens", async () => {
    const t = setup(),
      receipt = await t.receipt();
    const other = createScanSigner(new Uint8Array(32).fill(8));
    for (const token of [
      undefined,
      {},
      "x".repeat(3000),
      "a.b.c",
      "!!!.???",
      receipt.slice(0, -2) + "AA",
      await signVerifiedConsent(other, context(), start, h(3000)),
    ]) {
      expect((await t.admission().issue(token, context())).ok).toBe(false);
    }
    expect((await t.admission().consume(receipt, context())).ok).toBe(false);
    const permit = await issue(t);
    expect((await t.admission().issue(permit, context())).ok).toBe(false);
    expect(() => createScanSigner(new Uint8Array(1))).toThrow("key-unconfigured");
  });
  it.each(["session", "invite", "operation", "consentVersion", "configuration"])(
    "binds %s to authenticated consent and permits",
    async (key) => {
      const t = setup(),
        receipt = await t.receipt(),
        permit = await issue(t);
      const changed = {
        ...context(),
        [key]: key === "session" || key === "invite" ? h(77) : "wrong",
      };
      expect((await t.admission().issue(receipt, changed)).ok).toBe(false);
      expect((await t.admission().consume(permit, changed)).ok).toBe(false);
    },
  );
  it("rejects consent expiry, future clocks, permit expiry and rollback after restart", async () => {
    const t = setup(),
      receipt = await t.receipt(),
      permit = await issue(t);
    t.time(start - 1);
    expect((await t.admission().consume(permit, context())).ok).toBe(false);
    t.time(start + 60_000);
    expect((await t.admission().consume(permit, context())).ok).toBe(false);
    t.time(start + 300_000);
    expect((await t.admission().issue(receipt, context())).ok).toBe(false);
    // Admission lastNow was durably advanced even for an expired, authenticated permit.
    t.time(start);
    expect((await t.admission().issue(await t.receipt(context(2)), context(2))).ok).toBe(false);
  });
  it("enforces global allowance under concurrency across rotating sessions and invites", async () => {
    const t = setup();
    const receipts = await Promise.all(
      Array.from({ length: 20 }, (_, n) => t.receipt(context(n + 1, n + 1))),
    );
    const results = await Promise.all(
      receipts.map((r, n) => t.admission().issue(r, context(n + 1, n + 1))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(10);
  });
  it("enforces session and invite limits; expired unused permits still count", async () => {
    const t = setup();
    for (let n = 0; n < 3; n++) await issue(t);
    expect((await t.admission().issue(await t.receipt(), context())).ok).toBe(false);
    await issue(t, context(2));
    await issue(t, context(3));
    expect((await t.admission().issue(await t.receipt(context(4)), context(4))).ok).toBe(false);
    t.time(start + 60_000);
    expect((await t.admission().issue(await t.receipt(), context())).ok).toBe(false);
  });
  it("clamps permits to UTC midnight and restores daily capacity without deleting replay records", async () => {
    const t = setup();
    t.time(Date.parse("2026-11-07T23:59:59Z"));
    const permit = await issue(t);
    expect((await t.signer.verify(permit, "permit"))?.expiresAt).toBe(
      Date.parse("2026-11-08T00:00:00Z"),
    );
    t.time(Date.parse("2026-11-08T00:00:00Z"));
    expect((await t.admission().consume(permit, context())).ok).toBe(false);
    expect(await issue(t)).toBeTypeOf("string");
  });
  it("fails closed on rollback, lost acknowledgement, missing configuration and corrupt state", async () => {
    const t = setup(),
      receipt = await t.receipt();
    t.faults.rollback = true;
    expect(await t.admission().issue(receipt, context())).toEqual({
      ok: false,
      code: "unavailable",
    });
    t.faults.rollback = false;
    const permit = await issue(t);
    t.faults.lostAck = true;
    expect((await t.admission().consume(permit, context())).code).toBe("unavailable");
    t.faults.lostAck = false;
    expect((await t.admission().consume(permit, context())).ok).toBe(false);
    expect((await createLocalAdmission(null, null).issue(receipt, context())).code).toBe(
      "unconfigured",
    );
    t.db.prepare("UPDATE gateway_state SET value=? WHERE id='admission'").run("{}");
    expect((await t.admission().issue(await t.receipt(), context())).ok).toBe(false);
  });
  it("rejects stale consent versions, unknown configurations, extra fields and signed malformed claims", async () => {
    const t = setup();
    for (const c of [
      { ...context(), consentVersion: "old" },
      { ...context(), configuration: "paid-provider" },
    ]) {
      expect((await t.admission().issue(await t.receipt(c), c)).ok).toBe(false);
    }
    expect(
      (await t.admission().issue(await t.receipt(), { ...context(), photo: "PRIVATE" })).ok,
    ).toBe(false);
    await expect(
      t.signer.sign({
        ...context(),
        version: 1,
        kind: "permit",
        nonce: h(99),
        issuedAt: start,
        expiresAt: start + 60_001,
      }),
    ).rejects.toThrow("token-invalid");
    await expect(
      signVerifiedConsent(t.signer, { ...context(), session: "raw-session" }, start, h(99)),
    ).rejects.toThrow("consent-invalid");
  });
  it("retains receipt use after an issuance acknowledgement is lost", async () => {
    const t = setup(),
      receipt = await t.receipt();
    t.faults.lostAck = true;
    expect((await t.admission().issue(receipt, context())).code).toBe("unavailable");
    t.faults.lostAck = false;
    expect((await t.admission().issue(receipt, context())).ok).toBe(false);
  });
  it("does not consume a permit when the transaction rolls back", async () => {
    const t = setup(),
      permit = await issue(t);
    t.faults.rollback = true;
    expect((await t.admission().consume(permit, context())).code).toBe("unavailable");
    t.faults.rollback = false;
    expect((await t.admission().consume(permit, context())).ok).toBe(true);
  });
  it("denies stalled admission without returning a permit after a late commit", async () => {
    vi.useFakeTimers();
    try {
      const t = setup(),
        receipt = await t.receipt();
      let release!: () => void;
      let entered!: () => void;
      const reachedStorage = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slow = {
        async admissionTransaction<T, S>(change: (state: S) => T): Promise<T> {
          entered();
          await gate;
          return t.store.admissionTransaction(change);
        },
      };
      const service = createLocalAdmission(
        slow,
        t.signer,
        LOCAL_ADMISSION_POLICY,
        () => start,
        () => h(9999),
      );
      const pending = service.issue(receipt, context());
      await reachedStorage;
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await pending).toEqual({ ok: false, code: "unavailable" });
      release();
      await gate;
      await Promise.resolve();
      expect((await t.admission().issue(receipt, context())).ok).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it("fails closed on a full replay ledger, policy mismatch and invalid persisted rows", async () => {
    const t = setup();
    await issue(t);
    const original = t.db.prepare("SELECT value FROM gateway_state WHERE id='admission'").get()![
      "value"
    ] as string;
    const state = JSON.parse(original);
    state.permits = Array.from({ length: 4096 }, (_, n) => ({
      ...state.permits[0],
      receiptNonce: h(n + 10_000),
      claims: { ...state.permits[0].claims, nonce: h(n + 20_000) },
    }));
    t.db
      .prepare("UPDATE gateway_state SET value=? WHERE id='admission'")
      .run(JSON.stringify(state));
    expect((await t.admission().issue(await t.receipt(context(2)), context(2))).ok).toBe(false);
    for (const value of [
      "not-json",
      JSON.stringify({
        ...JSON.parse(original),
        policy: { ...LOCAL_ADMISSION_POLICY, dailyGlobal: 999 },
      }),
      JSON.stringify({
        ...JSON.parse(original),
        permits: [{ ...JSON.parse(original).permits[0], consumedAt: start - 1 }],
      }),
    ]) {
      t.db.prepare("UPDATE gateway_state SET value=? WHERE id='admission'").run(value);
      expect((await t.admission().issue(await t.receipt(), context())).ok).toBe(false);
    }
  });
  it("does not mutate caller contexts while awaiting signature verification", async () => {
    const t = setup(),
      c = context(),
      receipt = await t.receipt(c);
    const pending = t.admission().issue(receipt, c);
    c.session = h(123);
    const reply = await pending;
    expect(reply.ok).toBe(true);
    if (reply.ok && reply.code === "issued")
      expect((await t.admission().consume(reply.permit, context())).ok).toBe(true);
  });
});

describe("disabled gateway and managed processing", () => {
  it("keeps spending disabled even with a valid consumed permit and configured local store", async () => {
    const t = setup(),
      gateway = createLocalGatewayFoundation(t.store, t.signer, () => start);
    const issued = await gateway.admission.issue(await t.receipt(), context());
    expect(issued.ok).toBe(true);
    if (!issued.ok || issued.code !== "issued") throw new Error("fixture");
    expect((await gateway.admission.consume(issued.permit, context())).ok).toBe(true);
    expect(LOCAL_DISABLED_BUDGET_POLICY.monthlyMicrodollars).toBe(0);
    expect(LOCAL_DISABLED_BUDGET_POLICY.authorizedUntil).toBeNull();
    expect(await gateway.budget.reserve(quote(1))).toEqual({ ok: false, code: "disabled" });
    expect(await gateway.images.prepare()).toEqual({ ok: false, code: "disabled" });
    expect(
      (await createLocalGatewayFoundation(null, null).admission.issue(null, context())).code,
    ).toBe("unconfigured");
  });
  it("does not inspect bodies, use bindings, transmit, infer or log", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must-not-send"));
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    // Runtime may pass malicious requests/env; fetch intentionally reads neither argument.
    const invoke = worker.fetch as (...args: unknown[]) => Promise<Response>;
    const response = await invoke(
      new Proxy(
        {},
        {
          get() {
            throw new Error("PRIVATE PHOTO KEY");
          },
        },
      ),
      new Proxy(
        {},
        {
          get() {
            throw new Error("PRIVATE CONFIG");
          },
        },
      ),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: false, code: "disabled" });
    expect(await disabledManagedImages.prepare()).toEqual({ ok: false, code: "disabled" });
    expect(network).not.toHaveBeenCalled();
    logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  });
});
