import { describe, expect, it, vi } from "vitest";
import {
  budgetTotals,
  createInferenceBudget,
  PLANNING_INFERENCE_LIMITS,
  type BudgetPolicy,
} from "./inference-budget.server";
import { TestBudgetStore } from "@/test/inference-budget-double";

const start = Date.parse("2026-11-07T12:00:00Z");
const h = (n: number) => n.toString(16).padStart(64, "0");
const quote = (n = 1, maximum = 100) => ({
  requestHash: h(n),
  bindingHash: h(n + 1000),
  tariffVersion: "synthetic-tariff-v1",
  estimatedMicrodollars: 20,
  maximumMicrodollars: maximum,
});
function setup(overrides: Partial<BudgetPolicy> = {}) {
  const policy: BudgetPolicy = {
    version: "test-only-v1",
    authorizedUntil: start + 90 * 86400000,
    monthlyMicrodollars: 1000,
    dailyScans: 10,
    tariffVersion: "synthetic-tariff-v1",
    ...overrides,
  };
  const store = new TestBudgetStore(policy);
  let now = start;
  const client = () => createInferenceBudget(store, policy, () => now);
  return {
    store,
    policy,
    client,
    advance: (ms: number) => {
      now += ms;
    },
    setTime: (ms: number) => {
      now = ms;
    },
  };
}
describe("provider-disabled durable budget protocol with a NONDURABLE test store", () => {
  it("denies missing configuration/adapter and disabled authorization without calls or spending", async () => {
    expect(PLANNING_INFERENCE_LIMITS).toEqual({ monthlyMicrodollars: 5_000_000, dailyScans: 10 });
    expect(await createInferenceBudget(null, null).reserve(quote())).toEqual({
      ok: false,
      code: "unconfigured",
    });
    const t = setup({ authorizedUntil: null });
    const spy = vi.spyOn(t.store, "transaction");
    expect(await t.client().reserve(quote())).toEqual({ ok: false, code: "disabled" });
    expect(spy).not.toHaveBeenCalled();
    expect(t.store.state.reservations).toHaveLength(0);
  });
  it("serializes competing clients against one monthly balance; estimates never replace maximum reservations", async () => {
    const t = setup({ monthlyMicrodollars: 250 });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => t.client().reserve(quote(i + 1))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(budgetTotals(t.store.state, "2026-11")).toEqual({
      estimatedMicrodollars: 40,
      heldMicrodollars: 200,
      actualMicrodollars: 0,
    });
    expect(t.store.state.reservations).toHaveLength(2);
  });
  it("enforces the GLOBAL daily allowance independently of monthly funds and keeps expired attempts counted", async () => {
    const t = setup({ dailyScans: 2 });
    expect((await t.client().reserve(quote(1))).ok).toBe(true);
    expect((await t.client().reserve(quote(2))).ok).toBe(true);
    t.advance(61000);
    await t.client().expireReservations();
    expect(budgetTotals(t.store.state, "2026-11").heldMicrodollars).toBe(0);
    expect(await t.client().reserve(quote(3))).toEqual({ ok: false, code: "limit" });
  });
  it("admits one duplicate and grants exactly one dispatch fence across concurrent clients", async () => {
    const t = setup();
    const results = await Promise.all(Array.from({ length: 8 }, () => t.client().reserve(quote())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => r.code === "duplicate")).toHaveLength(7);
    const dispatch = await Promise.all(
      Array.from({ length: 8 }, () => t.client().markDispatched(h(1), h(1001))),
    );
    expect(dispatch.filter((r) => r.ok)).toHaveLength(1);
    expect((await t.client().reserve({ ...quote(), bindingHash: h(9999) })).code).toBe("conflict");
    expect((await t.client().reserve({ ...quote(), maximumMicrodollars: 101 })).code).toBe(
      "conflict",
    );
  });
  it("expires only undispatched reservations; timeout/abort/provider failures keep dispatched money held", async () => {
    const t = setup();
    const api = t.client();
    await api.reserve(quote());
    await api.reserve(quote(2));
    await api.markDispatched(h(2), h(1002));
    t.advance(60000);
    await api.expireReservations();
    expect(t.store.state.reservations.map((r) => r.status)).toEqual(["expired", "uncertain"]);
    expect(budgetTotals(t.store.state, "2026-11").heldMicrodollars).toBe(100);
    expect((await api.markDispatched(h(1), h(1001))).code).toBe("expired");
    expect((await api.reserve(quote())).code).toBe("duplicate");
    const provider = {
      analyze: vi.fn(async () => {
        throw new Error("PRIVATE_UPSTREAM_KEY_PHOTO");
      }),
    };
    await api.reserve(quote(3));
    expect((await api.markDispatched(h(3), h(1003))).ok).toBe(true);
    try {
      await provider.analyze();
    } catch {
      await api.markUncertain(h(3));
    }
    expect(provider.analyze).toHaveBeenCalledTimes(1);
    expect(budgetTotals(t.store.state, "2026-11").heldMicrodollars).toBe(200);
  });
  it("reconciles actual billed cost once, releases excess hold, rejects contradictory/shared receipts", async () => {
    const t = setup();
    const api = t.client();
    await api.reserve(quote());
    await api.markDispatched(h(1), h(1001));
    expect((await api.reconcile(h(1), 30, h(9001))).code).toBe("settled");
    expect((await t.client().reconcile(h(1), 30, h(9001))).code).toBe("settled");
    expect(budgetTotals(t.store.state, "2026-11")).toEqual({
      estimatedMicrodollars: 20,
      heldMicrodollars: 0,
      actualMicrodollars: 30,
    });
    expect((await api.reconcile(h(1), 0, h(9001))).code).toBe("conflict");
    await api.reserve(quote(2));
    await api.markDispatched(h(2), h(1002));
    expect((await api.reconcile(h(2), 0, h(9001))).code).toBe("conflict");
    expect((await api.reconcile(h(2), 0, h(9002))).code).toBe("settled");
  });
  it("records actual overruns honestly and opens a sticky circuit instead of clamping the bill", async () => {
    const t = setup();
    const api = t.client();
    await api.reserve(quote());
    await api.markDispatched(h(1), h(1001));
    expect((await api.reconcile(h(1), 1500, h(9001))).code).toBe("overrun");
    expect(budgetTotals(t.store.state, "2026-11").actualMicrodollars).toBe(1500);
    expect(t.store.state.circuitOpen).toBe(true);
    expect((await api.reserve(quote(2))).code).toBe("limit");
  });
  it("survives lost commit acknowledgments without double reservations/dispatch and never resets on outages", async () => {
    const t = setup();
    t.store.commitThenThrow = true;
    expect(await t.client().reserve(quote())).toEqual({ ok: false, code: "unavailable" });
    t.store.commitThenThrow = false;
    expect((await t.client().reserve(quote())).code).toBe("duplicate");
    t.store.commitThenThrow = true;
    expect((await t.client().markDispatched(h(1), h(1001))).code).toBe("unavailable");
    t.store.commitThenThrow = false;
    expect((await t.client().markDispatched(h(1), h(1001))).code).toBe("duplicate");
    t.store.failBeforeCommit = true;
    expect(await t.client().reserve(quote(2))).toEqual({ ok: false, code: "unavailable" });
    expect(t.store.state.reservations).toHaveLength(1);
  });
  it("pins old holds to original UTC month, expires midnight leases, and reconciles after authorization expiry", async () => {
    const t = setup();
    t.setTime(Date.parse("2026-11-30T23:59:50Z"));
    const api = t.client();
    await api.reserve(quote());
    await api.reserve(quote(2));
    await api.markDispatched(h(2), h(1002));
    t.advance(11000);
    expect((await api.markDispatched(h(1), h(1001))).code).toBe("expired");
    expect((await api.reserve(quote(3))).ok).toBe(true);
    expect(budgetTotals(t.store.state, "2026-11").heldMicrodollars).toBe(100);
    expect(budgetTotals(t.store.state, "2026-12").heldMicrodollars).toBe(100);
    t.setTime(t.policy.authorizedUntil!);
    expect((await api.reserve(quote(4))).code).toBe("disabled");
    expect((await api.reconcile(h(2), 50, h(9002))).ok).toBe(true);
    expect(budgetTotals(t.store.state, "2026-11").actualMicrodollars).toBe(50);
  });
  it("fails closed on clock rollback, corrupt state, stale policy, invalid costs/tariffs and exhausted ledger capacity", async () => {
    const t = setup();
    await t.client().reserve(quote());
    t.advance(-1);
    expect((await t.client().reserve(quote(2))).code).toBe("invalid");
    t.advance(1);
    for (const bad of [NaN, -1, 1.2, Infinity, 1e13])
      expect((await t.client().reserve({ ...quote(2), maximumMicrodollars: bad })).code).toBe(
        "invalid",
      );
    expect((await t.client().reserve({ ...quote(2), tariffVersion: "unknown" })).code).toBe(
      "invalid",
    );
    const stale = createInferenceBudget(
      t.store,
      { ...t.policy, version: "different" },
      () => start,
    );
    expect((await stale.reserve(quote(2))).code).toBe("invalid");
    t.store.state.reservations[0]!.actualMicrodollars = 1;
    expect((await t.client().reserve(quote(2))).code).toBe("invalid");
    const full = setup({ monthlyMicrodollars: 1e12, dailyScans: 10000 });
    full.store.state.reservations = Array.from({ length: 4096 }, (_, i) => ({
      requestHash: h(i + 1),
      bindingHash: h(i + 10001),
      day: "2026-11-07",
      month: "2026-11",
      estimatedMicrodollars: 0,
      reservedMicrodollars: 0,
      actualMicrodollars: null,
      receiptHash: null,
      expiresAt: start + 60000,
      status: "reserved",
    }));
    expect((await full.client().reserve(quote(5000))).code).toBe("limit");
  });
});

it("checks lease expiration under the transaction lock rather than at request queue time", async () => {
  const t = setup();
  await t.client().reserve(quote());
  const dispatch = t.client().markDispatched(h(1), h(1001));
  t.advance(60001);
  expect(await dispatch).toEqual({ ok: false, code: "expired" });
  expect(t.store.state.reservations[0]!.status).toBe("expired");
});

it("rejects unexpected persisted fields and adapter failures without logging or resetting the ledger", async () => {
  const t = setup();
  await t.client().reserve(quote());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    Object.assign(t.store.state.reservations[0]!, { photo: "PRIVATE_TEST_SENTINEL" });
    expect(await t.client().reserve(quote(2))).toEqual({ ok: false, code: "invalid" });
    expect(t.store.state.reservations).toHaveLength(1);
    const badStore = {
      get consistency(): "shared-durable-serializable" {
        throw new Error("PRIVATE_ADAPTER_SECRET");
      },
      transaction: vi.fn(),
    };
    expect(await createInferenceBudget(badStore, t.policy, () => start).reserve(quote())).toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it("bounds a stalled store wait and preserves a possible late commit instead of dispatching or releasing money", async () => {
  vi.useFakeTimers();
  try {
    const t = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const delayed = {
      consistency: "shared-durable-serializable" as const,
      transaction: async <T>(
        change: (s: import("./inference-budget.server").BudgetLedger) => T,
      ) => {
        await gate;
        return t.store.transaction(change);
      },
    };
    const service = createInferenceBudget(delayed, t.policy, () => start);
    const request = service.reserve(quote());
    await vi.advanceTimersByTimeAsync(2000);
    expect(await request).toEqual({ ok: false, code: "unavailable" });
    expect(t.store.state.reservations).toHaveLength(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.store.state.reservations).toHaveLength(1);
    expect((await t.client().reserve(quote())).code).toBe("duplicate");
    expect(budgetTotals(t.store.state, "2026-11").heldMicrodollars).toBe(100);
  } finally {
    vi.useRealTimers();
  }
});
