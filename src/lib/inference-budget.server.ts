/** Server ledger protocol only. No storage adapter, credentials, provider or route is installed.
 * Every mutation MUST execute in one durable, serializable transaction in a future adapter. */
export const INFERENCE_SERVER_BOUNDARY = "MACROLENS_INFERENCE_SERVER_BOUNDARY_V1";
export const PLANNING_INFERENCE_LIMITS = Object.freeze({
  monthlyMicrodollars: 5_000_000,
  dailyScans: 10,
});
export interface BudgetPolicy {
  version: string;
  /** Trusted server authorization, not a browser flag. Null denies all reservations. */
  authorizedUntil: number | null;
  monthlyMicrodollars: number;
  dailyScans: number;
  tariffVersion: string;
}
export interface ScanReservation {
  requestHash: string;
  /** HMAC binding sanitized content + consent + model/prompt/tariff + permit; never raw-image hash. */
  bindingHash: string;
  day: string;
  month: string;
  estimatedMicrodollars: number;
  reservedMicrodollars: number;
  actualMicrodollars: number | null;
  receiptHash: string | null;
  expiresAt: number;
  status: "reserved" | "dispatched" | "uncertain" | "settled" | "expired";
}
export interface BudgetLedger {
  version: 1;
  policyVersion: string;
  lastNow: number;
  circuitOpen: boolean;
  reservations: ScanReservation[];
}
export interface AtomicBudgetStore {
  /** An asserted contract, NOT proof: adapter requires independent durability/concurrency tests. */
  readonly consistency: "shared-durable-serializable";
  /** No implicit initialization/reset. Callback commits once with its result, or neither commits.
   * Lock/fence across every worker/region; never rerun side effects inside callback. */
  transaction<T>(change: (ledger: BudgetLedger) => T): Promise<T>;
}
export interface BudgetQuote {
  requestHash: string;
  bindingHash: string;
  tariffVersion: string;
  estimatedMicrodollars: number;
  /** Trusted conservative bound, including bounded image/input/output/thinking charges. */
  maximumMicrodollars: number;
}
type Code =
  | "unconfigured"
  | "disabled"
  | "invalid"
  | "unavailable"
  | "conflict"
  | "limit"
  | "expired"
  | "duplicate"
  | "reserved"
  | "dispatch"
  | "settled"
  | "uncertain"
  | "overrun"
  | "expired-reservations";
export interface BudgetReply {
  ok: boolean;
  code: Code;
  reservation?: ScanReservation;
}
const fail = (code: Code): BudgetReply => ({ ok: false, code });
const hash = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const amount = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000_000;
const epoch = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 8_000_000_000_000;
const tag = (s: unknown): s is string => typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
const exactKeys = (o: object, names: string[]) =>
  Object.keys(o).sort().join(",") === names.sort().join(",");
function policyValid(p: BudgetPolicy): boolean {
  return (
    !!p &&
    exactKeys(p, [
      "version",
      "authorizedUntil",
      "monthlyMicrodollars",
      "dailyScans",
      "tariffVersion",
    ]) &&
    tag(p.version) &&
    tag(p.tariffVersion) &&
    (p.authorizedUntil === null || epoch(p.authorizedUntil)) &&
    amount(p.monthlyMicrodollars) &&
    Number.isSafeInteger(p.dailyScans) &&
    p.dailyScans >= 0 &&
    p.dailyScans <= 10_000
  );
}
function ledgerValid(s: BudgetLedger, p: BudgetPolicy): boolean {
  if (
    !s ||
    !exactKeys(s, ["version", "policyVersion", "lastNow", "circuitOpen", "reservations"]) ||
    s.version !== 1 ||
    s.policyVersion !== p.version ||
    !epoch(s.lastNow) ||
    typeof s.circuitOpen !== "boolean" ||
    !Array.isArray(s.reservations) ||
    s.reservations.length > 4096
  )
    return false;
  const ids = new Set<string>(),
    receipts = new Set<string>();
  let sum = 0;
  for (const r of s.reservations) {
    if (
      !r ||
      !exactKeys(r, [
        "requestHash",
        "bindingHash",
        "day",
        "month",
        "estimatedMicrodollars",
        "reservedMicrodollars",
        "actualMicrodollars",
        "receiptHash",
        "expiresAt",
        "status",
      ]) ||
      !hash(r.requestHash) ||
      !hash(r.bindingHash) ||
      ids.has(r.requestHash) ||
      !epoch(r.expiresAt) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.day) ||
      r.month !== r.day.slice(0, 7) ||
      !amount(r.estimatedMicrodollars) ||
      !amount(r.reservedMicrodollars) ||
      r.reservedMicrodollars < r.estimatedMicrodollars ||
      !["reserved", "dispatched", "uncertain", "settled", "expired"].includes(r.status)
    )
      return false;
    const dayStart = Date.parse(`${r.day}T00:00:00Z`);
    if (
      !Number.isFinite(dayStart) ||
      new Date(dayStart).toISOString().slice(0, 10) !== r.day ||
      r.expiresAt <= dayStart ||
      r.expiresAt > dayStart + 86400000
    )
      return false;
    ids.add(r.requestHash);
    if (r.status === "settled") {
      if (!amount(r.actualMicrodollars) || !hash(r.receiptHash) || receipts.has(r.receiptHash))
        return false;
      receipts.add(r.receiptHash);
      if (r.actualMicrodollars > r.reservedMicrodollars && !s.circuitOpen) return false;
    } else if (r.actualMicrodollars !== null || r.receiptHash !== null) return false;
    sum += r.reservedMicrodollars + (r.actualMicrodollars ?? 0);
    if (!Number.isSafeInteger(sum)) return false;
  }
  return true;
}
/** Derived totals avoid independently mutable balance counters. Estimated is informational;
 * available funds subtract ACTUAL plus HELD, never actual + original reservation twice. */
export function budgetTotals(s: BudgetLedger, month: string) {
  const rows = s.reservations.filter((r) => r.month === month);
  return {
    estimatedMicrodollars: rows.reduce((n, r) => n + r.estimatedMicrodollars, 0),
    heldMicrodollars: rows
      .filter((r) => ["reserved", "dispatched", "uncertain"].includes(r.status))
      .reduce((n, r) => n + r.reservedMicrodollars, 0),
    actualMicrodollars: rows.reduce((n, r) => n + (r.actualMicrodollars ?? 0), 0),
  };
}
function expire(s: BudgetLedger, now: number) {
  for (const r of s.reservations)
    if (now >= r.expiresAt) {
      if (r.status === "reserved") r.status = "expired";
      else if (r.status === "dispatched") r.status = "uncertain"; // TTL is NEVER proof of no bill.
    }
}
/** No provider dispatch occurs here. Only a missing-adapter/default-denied service is usable
 * in production today. Tests supply an explicitly NONDURABLE shared test double. */
export function createInferenceBudget(
  store: AtomicBudgetStore | null,
  suppliedPolicy: BudgetPolicy | null,
  clock: () => number = Date.now,
) {
  const policy = suppliedPolicy ? { ...suppliedPolicy } : null;
  const transact = async (
    fn: (s: BudgetLedger, now: number, p: BudgetPolicy) => BudgetReply,
    allowReconcile = false,
  ): Promise<BudgetReply> => {
    if (!store || !policy) return fail("unconfigured");
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!policyValid(policy) || store.consistency !== "shared-durable-serializable")
        return fail("invalid");
      if (!allowReconcile && policy.authorizedUntil === null) return fail("disabled");
      const pending = store.transaction((s) => {
        // Read the trusted clock AFTER acquiring the durable lock, not before queueing.
        const now = clock();
        if (!epoch(now)) return fail("invalid");
        if (!allowReconcile && (policy.authorizedUntil === null || now >= policy.authorizedUntil))
          return fail("disabled");
        if (!ledgerValid(s, policy) || now < s.lastNow) return fail("invalid");
        s.lastNow = now;
        expire(s, now);
        if (!allowReconcile && s.circuitOpen) return fail("limit");
        return fn(s, now, policy);
      });
      // Logical deadline only: an adapter may still commit after its acknowledgment is lost.
      // Deny dispatch, retain any resulting hold, and rely on idempotency/reconciliation.
      return await Promise.race([
        pending,
        new Promise<BudgetReply>((resolve) => {
          deadline = setTimeout(() => resolve(fail("unavailable")), 2000);
        }),
      ]);
    } catch {
      return fail("unavailable");
    } finally {
      if (deadline !== undefined) clearTimeout(deadline);
    }
    // Never return/log adapter messages, payloads or keys.
  };
  return {
    reserve: (quote: BudgetQuote) => {
      // Copy before awaiting the durable lock. Quotes are trusted server inputs, not request JSON.
      const q = { ...quote };
      return transact((s, now, p) => {
        if (
          !hash(q.requestHash) ||
          !hash(q.bindingHash) ||
          q.tariffVersion !== p.tariffVersion ||
          !amount(q.estimatedMicrodollars) ||
          !amount(q.maximumMicrodollars) ||
          q.maximumMicrodollars < q.estimatedMicrodollars
        )
          return fail("invalid");
        const old = s.reservations.find((r) => r.requestHash === q.requestHash);
        if (old)
          return old.bindingHash === q.bindingHash &&
            old.estimatedMicrodollars === q.estimatedMicrodollars &&
            old.reservedMicrodollars === q.maximumMicrodollars
            ? { ok: false, code: "duplicate", reservation: { ...old } }
            : fail("conflict");
        const day = new Date(now).toISOString().slice(0, 10),
          month = day.slice(0, 7);
        const totals = budgetTotals(s, month);
        // Count admitted reservations (even expired) conservatively against the global UTC day.
        if (
          s.reservations.length >= 4096 ||
          s.reservations.filter((r) => r.day === day).length >= p.dailyScans ||
          totals.heldMicrodollars + totals.actualMicrodollars + q.maximumMicrodollars >
            p.monthlyMicrodollars
        )
          return fail("limit");
        const endOfDay = Date.parse(`${day}T00:00:00Z`) + 86400000;
        const r: ScanReservation = {
          requestHash: q.requestHash,
          bindingHash: q.bindingHash,
          day,
          month,
          estimatedMicrodollars: q.estimatedMicrodollars,
          reservedMicrodollars: q.maximumMicrodollars,
          actualMicrodollars: null,
          receiptHash: null,
          expiresAt: Math.min(now + 60_000, endOfDay, p.authorizedUntil!),
          status: "reserved",
        };
        s.reservations.push(r);
        return { ok: true, code: "reserved", reservation: { ...r } };
      });
    },
    markDispatched: (requestHash: string, bindingHash: string) =>
      transact((s) => {
        if (!hash(requestHash) || !hash(bindingHash)) return fail("invalid");
        const r = s.reservations.find((r) => r.requestHash === requestHash);
        if (!r || r.bindingHash !== bindingHash) return fail("conflict");
        if (r.status === "expired") return fail("expired");
        if (r.status !== "reserved") return { ok: false, code: "duplicate", reservation: { ...r } };
        // Commit BEFORE egress. Only this successful transition may own one future attempt.
        r.status = "dispatched";
        return { ok: true, code: "dispatch", reservation: { ...r } };
      }),
    markUncertain: (requestHash: string) =>
      transact((s) => {
        const r = s.reservations.find((r) => r.requestHash === requestHash);
        if (!r || !["dispatched", "uncertain"].includes(r.status)) return fail("conflict");
        r.status = "uncertain";
        return { ok: true, code: "uncertain", reservation: { ...r } };
      }, true),
    /** ONLY a trusted future billing-reconciliation adapter may supply this evidence.
     * No browser input, model-reported cost or timeout can establish an actual charge. */
    reconcile: (requestHash: string, actualMicrodollars: number, receiptHash: string) =>
      transact((s) => {
        if (!hash(requestHash) || !amount(actualMicrodollars) || !hash(receiptHash))
          return fail("invalid");
        const r = s.reservations.find((r) => r.requestHash === requestHash);
        if (!r) return fail("conflict");
        if (r.status === "settled")
          return r.actualMicrodollars === actualMicrodollars && r.receiptHash === receiptHash
            ? { ok: true, code: "settled", reservation: { ...r } }
            : fail("conflict");
        if (
          !["dispatched", "uncertain"].includes(r.status) ||
          s.reservations.some((r) => r.receiptHash === receiptHash)
        )
          return fail("conflict");
        r.actualMicrodollars = actualMicrodollars;
        r.receiptHash = receiptHash;
        r.status = "settled";
        if (actualMicrodollars > r.reservedMicrodollars) s.circuitOpen = true;
        return { ok: true, code: s.circuitOpen ? "overrun" : "settled", reservation: { ...r } };
      }, true),
    expireReservations: () => transact(() => ({ ok: true, code: "expired-reservations" }), true),
  };
}
