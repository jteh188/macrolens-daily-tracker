/** Fixed synthetic scenarios only. No caller-supplied SQL, identities, quotes or clocks.
 * All state/positive synthetic cost authorization lives in the isolated verification DO. */
import { GatewaySqliteStore } from "../src/gateway/sqlite-store.server";
import {
  createInferenceBudget,
  type BudgetPolicy,
  type BudgetLedger,
} from "../src/lib/inference-budget.server";
import { createLocalAdmission, initialAdmissionState } from "../src/gateway/admission.server";
import { createScanSigner, signVerifiedConsent } from "../src/gateway/permits.server";

const h = (n: number) => n.toString(16).padStart(64, "0");
const context = (session = 1, invite = 1) => ({
  session: h(session),
  invite: h(invite),
  operation: "ingredient-review" as const,
  consentVersion: "m35-consent-v1",
  configuration: "synthetic-offline-v1",
});
export const SCENARIOS = [
  "boot",
  "snapshot",
  "reserve-a",
  "reserve-b",
  "reserve-c",
  "dispatch-a",
  "issue-a",
  "consume-a",
  "permit-checks",
  "budget-checks",
  "failures",
  "restart",
  "ping",
  "close",
] as const;
export type Scenario = (typeof SCENARIOS)[number];
export function isScenario(value: string): value is Scenario {
  return (SCENARIOS as readonly string[]).includes(value);
}
export class SyntheticScenarios {
  #store: GatewaySqliteStore;
  #signer: ReturnType<typeof createScanSigner>;
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly anchor: number,
    signingKey: Uint8Array,
  ) {
    this.#store = new GatewaySqliteStore(storage);
    this.#signer = createScanSigner(signingKey);
  }
  #policy(): BudgetPolicy {
    return {
      version: "m36b-synthetic-v1",
      authorizedUntil: this.anchor + 2 * 86400000,
      monthlyMicrodollars: 200,
      dailyScans: 10,
      tariffVersion: "m36b-fixed-v1",
    };
  }
  #quote(n: number, maximum = 100) {
    return {
      requestHash: h(n),
      bindingHash: h(n + 1000),
      tariffVersion: "m36b-fixed-v1",
      estimatedMicrodollars: maximum === 0 ? 0 : 10,
      maximumMicrodollars: maximum,
    };
  }
  #readTime(kind: "budget" | "admission") {
    const row = this.storage.sql
      .exec<{ value: number }>("SELECT value FROM fixture_time WHERE id=?", kind)
      .toArray()[0];
    if (!row) throw new Error("fixture-unavailable");
    return row.value;
  }
  #setTime(kind: "budget" | "admission", now: number) {
    this.storage.sql.exec("UPDATE fixture_time SET value=? WHERE id=?", now, kind);
  }
  #budget(clock = () => this.#readTime("budget")) {
    return createInferenceBudget(this.#store, this.#policy(), clock);
  }
  #admission() {
    return createLocalAdmission(this.#store, this.#signer, undefined, () =>
      this.#readTime("admission"),
    );
  }
  async #receipt(n: number, c = context()) {
    return signVerifiedConsent(this.#signer, c, this.#readTime("admission"), h(n));
  }
  async run(name: Scenario): Promise<Record<string, unknown>> {
    if (name === "boot") {
      const exists = this.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE type='table' AND name='gateway_state'")
        .toArray().length;
      if (exists) return { ok: true, fresh: false };
      this.storage.transactionSync(() => {
        this.#store.bootstrap(this.#policy().version, initialAdmissionState());
        this.storage.sql.exec(
          "CREATE TABLE fixture_time (id TEXT PRIMARY KEY,value INTEGER NOT NULL)",
        );
        this.storage.sql.exec(
          "INSERT INTO fixture_time VALUES ('budget',?),('admission',?)",
          this.anchor,
          this.anchor,
        );
        this.storage.sql.exec(
          "CREATE TABLE fixture_tokens (id TEXT PRIMARY KEY,value TEXT NOT NULL)",
        );
      });
      return { ok: true, fresh: true };
    }
    if (name === "snapshot") {
      const state = this.storage.sql
        .exec<{ id: string; value: string }>("SELECT id,value FROM gateway_state ORDER BY id")
        .toArray();
      if (state.length !== 2) throw new Error("fixture-unavailable");
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(state))),
      );
      return {
        ok: true,
        stateDigest: Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join(""),
      };
    }
    if (name.startsWith("reserve-"))
      return {
        ...(await this.#budget().reserve(
          this.#quote(name === "reserve-a" ? 1 : name === "reserve-b" ? 2 : 3),
        )),
        reservation: undefined,
      };
    if (name === "dispatch-a")
      return { ...(await this.#budget().markDispatched(h(1), h(1001))), reservation: undefined };
    if (name === "issue-a") {
      const reply = await this.#admission().issue(await this.#receipt(101), context());
      if (reply.ok && reply.code === "issued")
        this.storage.sql.exec("INSERT INTO fixture_tokens VALUES ('a',?)", reply.permit);
      return { ok: reply.ok, code: reply.code };
    }
    if (name === "consume-a") {
      const token = this.storage.sql
        .exec<{ value: string }>("SELECT value FROM fixture_tokens WHERE id='a'")
        .toArray()[0]?.value;
      return { ...(await this.#admission().consume(token, context())) };
    }
    if (name === "permit-checks") {
      const checks: Record<string, boolean> = {};
      const admission = this.#admission();
      const receipt = await this.#receipt(102);
      checks["unsignedConsentDenied"] = !(await admission.issue({ granted: true }, context())).ok;
      checks["tamperedConsentDenied"] = !(
        await admission.issue(receipt.slice(0, -4) + "AAAA", context())
      ).ok;
      checks["contextConflictDenied"] = !(
        await admission.issue(receipt, { ...context(), configuration: "paid" })
      ).ok;
      const fresh = await admission.issue(receipt, context());
      if (!fresh.ok || fresh.code !== "issued") throw new Error("fixture-unavailable");
      checks["receiptReplayDenied"] = !(await admission.issue(receipt, context())).ok;
      checks["wrongSessionDenied"] = !(await admission.consume(fresh.permit, context(9))).ok;
      checks["consentReplayDenied"] = !(await admission.issue(await this.#receipt(101), context()))
        .ok;
      const third = await admission.issue(await this.#receipt(103), context());
      checks["sessionAllowedThree"] = third.ok;
      checks["sessionLimit"] = !(await admission.issue(await this.#receipt(104), context())).ok;
      for (const n of [2, 3])
        if (!(await admission.issue(await this.#receipt(110 + n, context(n)), context(n))).ok)
          throw new Error("fixture-unavailable");
      checks["inviteLimit"] = !(
        await admission.issue(await this.#receipt(114, context(4)), context(4))
      ).ok;
      let accepted = 0;
      for (let n = 10; n < 18; n++)
        accepted += Number(
          (await admission.issue(await this.#receipt(200 + n, context(n, n)), context(n, n))).ok,
        );
      checks["globalLimitTen"] = accepted === 5;
      this.#setTime("admission", this.anchor + 60_001);
      checks["permitExpiry"] = !(await admission.consume(fresh.permit, context())).ok;
      this.#setTime("admission", this.anchor);
      checks["clockRollback"] = !(await admission.consume(fresh.permit, context())).ok;
      this.#setTime("admission", this.anchor + 300_001);
      checks["consentExpiry"] = !(await admission.issue(receipt, context())).ok;
      return { ok: Object.values(checks).every(Boolean), checks };
    }
    if (name === "budget-checks") {
      this.#setTime("budget", this.anchor + 60_001);
      await this.#budget().expireReservations();
      const rows = (await this.#store.transaction((s) => s)).reservations;
      const checks: Record<string, boolean> = {
        uncertainHold: rows.find((r) => r.requestHash === h(1))?.status === "uncertain",
        undispatchedExpiry: rows.find((r) => r.requestHash === h(2))?.status === "expired",
      };
      checks["reconcile"] = (await this.#budget().reconcile(h(1), 70, h(900))).ok;
      checks["receiptIdempotency"] = (await this.#budget().reconcile(h(1), 70, h(900))).ok;
      checks["receiptConflict"] = !(await this.#budget().reconcile(h(1), 71, h(900))).ok;
      for (let n = 10; n < 18; n++)
        if (!(await this.#budget().reserve(this.#quote(n, 0))).ok)
          throw new Error("fixture-unavailable");
      checks["dailyLimitTen"] = (await this.#budget().reserve(this.#quote(99, 0))).code === "limit";
      return { ok: Object.values(checks).every(Boolean), checks };
    }
    if (name === "failures") {
      const before = JSON.stringify(await this.#store.transaction((s) => s));
      const faultyStore = {
        consistency: this.#store.consistency,
        transaction: <T>(change: (ledger: BudgetLedger) => T) =>
          this.#store.transaction((s) => {
            const reply = change(s);
            this.storage.sql.exec("INSERT INTO deliberately_absent_verification_table VALUES (1)");
            return reply;
          }),
      };
      const failure = await createInferenceBudget(
        faultyStore,
        this.#policy(),
        () => this.#readTime("budget") + 1,
      ).expireReservations();
      const checks = {
        storageFailureDenied: failure.code === "unavailable",
        actualSqliteRollback: before === JSON.stringify(await this.#store.transaction((s) => s)),
        budgetClockRollback:
          (await this.#budget(() => this.#readTime("budget") - 1).expireReservations()).code ===
          "invalid",
        missingConfigDenied:
          (await createInferenceBudget(null, null).reserve(this.#quote(999))).code ===
          "unconfigured",
      };
      return { ok: Object.values(checks).every(Boolean), checks };
    }
    return { ok: true };
  }
}
