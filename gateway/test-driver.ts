/** TEST ONLY. Never referenced by wrangler.jsonc or included in the production bundle.
 * Explicit bootstrap, injected time, SQL inspection and fault injection live only here. */
import mainWorker, { GatewayLedger } from "./worker";
import {
  PROJECT_OBJECT,
  projectStub,
  validateConfiguration,
  type GatewayEnv,
} from "./runtime-config";
import { GatewaySqliteStore } from "../src/gateway/sqlite-store.server";
import { initialAdmissionState } from "../src/gateway/admission.server";
import { LOCAL_DISABLED_BUDGET_POLICY } from "../src/gateway/foundation.server";
import { createInferenceBudget, type BudgetQuote } from "../src/lib/inference-budget.server";
export { GatewayLedger };

export class TestGatewayLedger extends GatewayLedger {
  #now = Date.parse("2026-11-07T12:00:00Z");
  #storage: DurableObjectStorage;
  constructor(ctx: DurableObjectState, env: GatewayEnv) {
    super(ctx, env, () => this.#now);
    this.#storage = ctx.storage;
  }
  async initialize() {
    const config = await validateConfiguration(this.env);
    if (!config) return { ok: false };
    this.#storage.transactionSync(() => {
      new GatewaySqliteStore(this.#storage).bootstrap(
        LOCAL_DISABLED_BUDGET_POLICY.version,
        initialAdmissionState(),
      );
      this.#storage.sql.exec(
        "CREATE TABLE gateway_runtime (id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL)",
      );
      this.#storage.sql.exec("INSERT INTO gateway_runtime VALUES (1,?)", config.fingerprint);
    });
    await this.#storage.sync();
    return { ok: true };
  }
  async setClock(now: number) {
    this.#now = now;
    return { ok: true };
  }
  async inspect() {
    return this.#storage.sql
      .exec<{ id: string; value: string }>("SELECT id,value FROM gateway_state ORDER BY id")
      .toArray();
  }
  async corrupt() {
    this.#storage.sql.exec("UPDATE gateway_state SET value='{}' WHERE id='admission'");
    await this.#storage.sync();
    return { ok: true };
  }
  async rollback() {
    try {
      await new GatewaySqliteStore(this.#storage).transaction((s) => {
        s.lastNow = 999;
        throw new Error("M36A_PRIVATE_FAILURE_PHOTO_SECRET");
      });
      return { ok: false };
    } catch {
      return { ok: true };
    }
  }
  async budget(action: string, q: BudgetQuote) {
    const store = new GatewaySqliteStore(this.#storage);
    // Synthetic quote processing only. The production wrapper exposes no budget RPC and no provider.
    const budget = createInferenceBudget(
      store,
      {
        ...LOCAL_DISABLED_BUDGET_POLICY,
        authorizedUntil: Date.parse("2026-12-01T00:00:00Z"),
        monthlyMicrodollars: 200,
        tariffVersion: "test-only",
      },
      () => this.#now,
    );
    const result =
      action === "reserve"
        ? await budget.reserve(q)
        : action === "dispatch"
          ? await budget.markDispatched(q.requestHash, q.bindingHash)
          : action === "expire"
            ? await budget.expireReservations()
            : await budget.reconcile(q.requestHash, 70, "f".repeat(64));
    await this.#storage.sync();
    return result;
  }
}
export default {
  async fetch(request: Request, env: GatewayEnv) {
    try {
      const input = (await request.json()) as {
        action: string;
        receipt?: unknown;
        permit?: unknown;
        context?: unknown;
        now?: number;
        quote?: BudgetQuote;
        object?: string;
      };
      if (input.action === "http") return mainWorker.fetch(request, env);
      const namespace = env.GATEWAY_LEDGER! as unknown as DurableObjectNamespace<TestGatewayLedger>;
      // Same fixed project + no-retry options as the actual internal client.
      const stub = (
        input.object
          ? namespace.getByName(input.object, { retry: { maxRetries: 0 } })
          : projectStub(namespace)
      ) as DurableObjectStub<TestGatewayLedger>;
      const result =
        input.action === "initialize"
          ? await stub.initialize()
          : input.action === "clock"
            ? await stub.setClock(input.now!)
            : input.action === "inspect"
              ? await stub.inspect()
              : input.action === "corrupt"
                ? await stub.corrupt()
                : input.action === "rollback"
                  ? await stub.rollback()
                  : input.action === "issue"
                    ? await stub.issue(input.receipt, input.context)
                    : input.action === "consume"
                      ? await stub.consume(input.permit, input.context)
                      : input.action.startsWith("budget-")
                        ? await stub.budget(input.action.slice(7), input.quote!)
                        : { ok: false };
      return Response.json(result);
    } catch {
      return Response.json({ ok: false, code: "unavailable" });
    }
  },
};
