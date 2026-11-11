import type { AtomicBudgetStore, BudgetLedger, BudgetPolicy } from "@/lib/inference-budget.server";

/** TEST ONLY, IN MEMORY, NOT DURABLE. Serializes clients to test the required adapter protocol.
 * The consistency tag simulates a future adapter; it is not proof of storage durability. */
export class TestBudgetStore implements AtomicBudgetStore {
  readonly consistency = "shared-durable-serializable" as const;
  private queue: Promise<unknown> = Promise.resolve();
  failBeforeCommit = false;
  commitThenThrow = false;
  state: BudgetLedger;
  constructor(policy: BudgetPolicy) {
    this.state = {
      version: 1,
      policyVersion: policy.version,
      lastNow: 0,
      circuitOpen: false,
      reservations: [],
    };
  }
  transaction<T>(change: (ledger: BudgetLedger) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const draft = structuredClone(this.state);
      const result = change(draft);
      await Promise.resolve();
      if (this.failBeforeCommit) throw new Error("SENSITIVE_ADAPTER_FAILURE body key photo");
      this.state = structuredClone(draft);
      if (this.commitThenThrow) throw new Error("SENSITIVE_COMMIT_ACK body key photo");
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
