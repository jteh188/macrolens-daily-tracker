import { createInferenceBudget, type BudgetPolicy } from "../lib/inference-budget.server";
import { disabledVisionProvider } from "../lib/vision.server";
import { createLocalAdmission } from "./admission.server";
import { disabledManagedImages } from "./managed-images.server";
import type { ScanSigner } from "./permits.server";
import type { GatewaySqliteStore } from "./sqlite-store.server";

/** Local development limits do not authorize even free hosted inference or image egress. */
export const LOCAL_DISABLED_BUDGET_POLICY: Readonly<BudgetPolicy> = Object.freeze({
  version: "m35-local-budget-v1",
  authorizedUntil: null,
  monthlyMicrodollars: 0,
  dailyScans: 10,
  tariffVersion: "disabled",
});
/** Injected local storage/signers only; never reads environment or provisions resources.
 * Permit possession is independent of the permanently disabled inference composition. */
export function createLocalGatewayFoundation(
  store: GatewaySqliteStore | null,
  signer: ScanSigner | null,
  clock: () => number = Date.now,
) {
  return Object.freeze({
    admission: createLocalAdmission(store, signer, undefined, clock),
    budget: createInferenceBudget(store, LOCAL_DISABLED_BUDGET_POLICY, clock),
    images: disabledManagedImages,
    provider: disabledVisionProvider,
  });
}
