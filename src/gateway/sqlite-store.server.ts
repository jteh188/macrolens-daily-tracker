import type { AtomicBudgetStore, BudgetLedger } from "../lib/inference-budget.server";

export const GATEWAY_SERVER_BOUNDARY = "MACROLENS_GATEWAY_SERVER_BOUNDARY_V1";
/** Structural subset of SQLite DurableObjectStorage; no SDK or remote binding required.
 * transactionSync must be provided by the runtime, never emulated with async callbacks. */
export type SqlValue = ArrayBuffer | string | number | null;
export interface SqliteStorage {
  sql: {
    exec<T extends Record<string, SqlValue> = Record<string, SqlValue>>(
      query: string,
      ...bindings: SqlValue[]
    ): { toArray(): T[] };
  };
  transactionSync<T>(callback: () => T): T;
}
const MAX_STATE_CHARS = 4_000_000;
function encode(value: unknown): string {
  const text = JSON.stringify(value);
  if (typeof text !== "string" || text.length > MAX_STATE_CHARS) throw new Error("state-invalid");
  return text;
}
/** Single fixed project object; keys are compile-time constants, never client-selected scopes.
 * Awaiting clients cannot interleave within a synchronous SQLite transaction. Runtime output
 * durability gates are still a platform integration prerequisite, not proven by local SQLite. */
export class GatewaySqliteStore implements AtomicBudgetStore {
  readonly consistency = "shared-durable-serializable" as const;
  constructor(private readonly storage: SqliteStorage) {}

  /** Explicit local/control-plane bootstrap only. Missing/corrupt state is never auto-reset.
   * Do not expose this method through HTTP/RPC. Existing initialized stores reject bootstrap. */
  bootstrap(policyVersion: string, admission: unknown): void {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(policyVersion)) throw new Error("state-invalid");
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS gateway_state (id TEXT PRIMARY KEY, value TEXT NOT NULL)",
      );
      if (this.storage.sql.exec("SELECT id FROM gateway_state LIMIT 1").toArray().length)
        throw new Error("already-initialized");
      const ledger: BudgetLedger = {
        version: 1,
        policyVersion,
        lastNow: 0,
        circuitOpen: false,
        reservations: [],
      };
      this.write("budget", ledger);
      this.write("admission", admission);
    });
  }
  private write(key: "budget" | "admission", value: unknown): void {
    this.storage.sql.exec(
      "INSERT INTO gateway_state (id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
      key,
      encode(value),
    );
  }
  private change<T, S>(key: "budget" | "admission", callback: (state: S) => T): T {
    return this.storage.transactionSync(() => {
      const rows = this.storage.sql
        .exec<{ value: string }>("SELECT value FROM gateway_state WHERE id=?", key)
        .toArray();
      const text = rows[0]?.value;
      if (rows.length !== 1 || typeof text !== "string" || text.length > MAX_STATE_CHARS)
        throw new Error("state-unavailable");
      const draft = JSON.parse(text) as S;
      const result = callback(draft);
      // Async callbacks could mutate after commit. Reject them and roll back synchronously.
      if (result && typeof (result as { then?: unknown }).then === "function")
        throw new Error("async-transaction-denied");
      this.write(key, draft);
      // Do not leak a reference to mutable committed state.
      return structuredClone(result);
    });
  }
  async transaction<T>(callback: (ledger: BudgetLedger) => T): Promise<T> {
    return this.change("budget", callback);
  }
  async admissionTransaction<T, S>(callback: (state: S) => T): Promise<T> {
    return this.change("admission", callback);
  }
}
