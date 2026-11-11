import { syntheticDataset, syntheticAdapter } from "./fixtures";
import { digest, evaluateDataset } from "./runner";
import {
  labelDigest,
  annotationDigest,
  freezePilot,
  openPilotLifecycle,
  registerPilotRun,
  restrictPilot,
} from "./pilot";
import { compareEvaluations } from "./comparison";
import type { PilotPacket } from "./pilot";
/** Entirely fabricated exercise records. Neither weighing, USDA lookup nor human review occurred. */
export function syntheticPilotPacket(): PilotPacket {
  const dataset = structuredClone(syntheticDataset);
  dataset.id = "synthetic-pilot-workflow-v1";
  for (const meal of dataset.meals) {
    meal.labelReview = { annotators: 2, adjudicated: true };
    meal.consent.recordRef = `consent-${meal.id}`;
    meal.consent.expiresAt = "2030-04-01T00:00:00.000Z";
    for (const t of meal.truth) {
      t.weighing.recordRef = `weigh-${meal.id}-${t.id}`;
      if (meal.id === "chicken") {
        t.visibility = "ambiguous";
        t.majorVisible = false;
        t.weightEligible = false;
        t.weighing.method = "excluded";
        meal.mainTruthId = null;
      }
    }
  }
  const annotations = dataset.meals.flatMap((meal) =>
    ["annotator-a", "annotator-b"].map((reviewerId) => ({
      mealId: meal.id,
      reviewerId,
      peerBlind: true as const,
      labelsSha256: labelDigest(meal),
      measurementsChecked: true,
      snapshotsChecked: true,
      sealedAt: "2030-01-02T00:00:00.000Z",
    })),
  );
  return {
    version: 1,
    mode: "synthetic-preparation",
    collectionEnabled: false,
    handling: {
      ownerRef: "synthetic-custodian",
      workspacePlanRef: "proposed-encrypted-offline-v1",
      retentionDays: 90,
      policyApprovalRef: null,
    },
    dataset,
    consents: dataset.meals.map((m) => ({
      ref: m.consent.recordRef,
      version: m.consent.version,
      creatorRef: "synthetic-no-person",
      contactRef: "synthetic-no-contact",
      licenseRef: m.provenance.licenseRef,
      providerIds: [...m.consent.providerIds],
      grantedAt: "2030-01-01T00:00:00.000Z",
      expiresAt: m.consent.expiresAt,
      withdrawnAt: null,
    })),
    measurements: dataset.meals.flatMap((m) =>
      m.truth.map((t) => ({
        ref: t.weighing.recordRef,
        mealId: m.id,
        ingredientId: t.id,
        instrumentRef: "synthetic-scale",
        calibrationRef: "synthetic-scale-check",
        measuredAt: "2030-01-01T12:00:00.000Z",
        method: t.weightEligible ? ("direct" as const) : ("excluded" as const),
        resolutionGrams: 1,
        tareGrams: 200,
        grossGrams: 201 + t.grams,
        transferLossGrams: 1,
        batchCookedGrams: null,
        portionCookedGrams: null,
      })),
    ),
    snapshotReviews: dataset.meals.flatMap((m) =>
      m.truth.map((t) => ({
        mealId: m.id,
        ingredientId: t.id,
        snapshotSha256: digest(t.food),
        reviewerId: "snapshot-reviewer",
        source: "synthetic-proxy" as const,
        reviewedAt: "2030-01-02T00:00:00.000Z",
      })),
    ),
    annotations,
    adjudications: dataset.meals.map((m) => ({
      mealId: m.id,
      reviewerId: "annotator-b",
      annotationSha256s: annotations.filter((a) => a.mealId === m.id).map(annotationDigest),
      finalLabelsSha256: labelDigest(m),
      resolution: "agreement",
    })),
  };
}

/** Exact default CLI rehearsal, also exercised by automated tests. */
export async function rehearseSyntheticPilot() {
  const at = "2030-01-02T00:00:00.000Z",
    packet = syntheticPilotPacket(),
    freeze = freezePilot(packet, at),
    state = registerPilotRun(openPilotLifecycle(freeze), "synthetic-run", freeze.datasetSha256, at);
  const first = freeze.meals[0];
  if (!first) throw Error("synthetic-fixture-missing");
  const withdrawal = restrictPilot(state, { kind: "withdrawal", consentRef: first.consentRef }, at),
    expired = restrictPilot(state, { kind: "retention-expired" }, freeze.expiresAt);
  const left = await evaluateDataset(packet.dataset, syntheticAdapter("reference"), {
      recordedAt: at,
    }),
    right = await evaluateDataset(packet.dataset, syntheticAdapter("stress"), { recordedAt: at });
  return {
    notice: "SYNTHETIC WORKFLOW ONLY — NO REAL MEALS, CONSENTS, WEIGHING OR MODEL RUNS",
    collectionAuthorized: false,
    freeze,
    withdrawal,
    expired,
    comparison: compareEvaluations(packet.dataset, left, right),
  };
}
