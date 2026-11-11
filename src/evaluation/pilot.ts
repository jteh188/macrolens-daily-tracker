/** Preparation metadata only. No filesystem, camera, photo decoder, provider or diary access. */
import { digest } from "./runner";
import {
  EvaluationInputError,
  object,
  identity,
  hash,
  list,
  oneOf,
  number,
  validateDataset,
} from "./validation";
import type { EvaluationDataset, EvaluationMeal } from "./contracts";
const fail = (): never => {
  throw new EvaluationInputError();
};
export function utc(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    return fail();
  return value;
}
export interface Annotation {
  mealId: string;
  reviewerId: string;
  peerBlind: true;
  labelsSha256: string;
  measurementsChecked: boolean;
  snapshotsChecked: boolean;
  sealedAt: string;
}
export interface ConsentRecord {
  ref: string;
  version: string;
  creatorRef: string;
  contactRef: string;
  licenseRef: string;
  providerIds: string[];
  grantedAt: string;
  expiresAt: string;
  withdrawnAt: string | null;
}
export interface MeasurementRecord {
  ref: string;
  mealId: string;
  ingredientId: string;
  instrumentRef: string;
  calibrationRef: string;
  measuredAt: string;
  method: "direct" | "allocation" | "excluded";
  resolutionGrams: number;
  tareGrams: number;
  grossGrams: number;
  transferLossGrams: number;
  batchCookedGrams: number | null;
  portionCookedGrams: number | null;
}
export interface PilotPacket {
  version: 1;
  mode: "synthetic-preparation";
  collectionEnabled: false;
  handling: {
    ownerRef: string;
    workspacePlanRef: string;
    retentionDays: 90;
    policyApprovalRef: null;
  };
  dataset: EvaluationDataset;
  consents: ConsentRecord[];
  measurements: MeasurementRecord[];
  snapshotReviews: {
    mealId: string;
    ingredientId: string;
    snapshotSha256: string;
    reviewerId: string;
    source: "synthetic-proxy" | "usda-reviewed";
    reviewedAt: string;
  }[];
  annotations: Annotation[];
  adjudications: {
    mealId: string;
    reviewerId: string;
    annotationSha256s: string[];
    finalLabelsSha256: string;
    resolution: "agreement" | "adjudicated" | "unresolved";
  }[];
}
const unique = (xs: string[]) => {
  if (new Set(xs).size !== xs.length) fail();
  return xs;
};
/** Each reviewer seals their own blinded label document; hash is not proof of human independence. */
export function labelDigest(meal: EvaluationMeal): string {
  return digest({
    mainTruthId: meal.mainTruthId,
    truth: [...meal.truth].sort((a, b) => a.id.localeCompare(b.id)),
  });
}
export function annotationDigest(a: Annotation): string {
  return digest(a);
}
export function validatePilotPacket(value: unknown): PilotPacket {
  const p = object(value, [
    "version",
    "mode",
    "collectionEnabled",
    "handling",
    "dataset",
    "consents",
    "measurements",
    "snapshotReviews",
    "annotations",
    "adjudications",
  ]);
  const h = object(p["handling"], [
    "ownerRef",
    "workspacePlanRef",
    "retentionDays",
    "policyApprovalRef",
  ]);
  if (
    p["version"] !== 1 ||
    p["mode"] !== "synthetic-preparation" ||
    p["collectionEnabled"] !== false ||
    h["retentionDays"] !== 90 ||
    h["policyApprovalRef"] !== null
  )
    fail();
  const dataset = validateDataset(p["dataset"]);
  if (
    dataset.evidence !== "synthetic" ||
    dataset.meals.length < 6 ||
    dataset.meals.length > 8 ||
    dataset.meals.some((m) => m.split !== "development")
  )
    fail();
  const result: PilotPacket = {
    version: 1,
    mode: "synthetic-preparation",
    collectionEnabled: false,
    handling: {
      ownerRef: identity(h["ownerRef"]),
      workspacePlanRef: identity(h["workspacePlanRef"]),
      retentionDays: 90,
      policyApprovalRef: null,
    },
    dataset,
    consents: list(p["consents"], 8).map((v) => {
      const c = object(v, [
        "ref",
        "version",
        "creatorRef",
        "contactRef",
        "licenseRef",
        "providerIds",
        "grantedAt",
        "expiresAt",
        "withdrawnAt",
      ]);
      return {
        ref: identity(c["ref"]),
        version: identity(c["version"]),
        creatorRef: identity(c["creatorRef"]),
        contactRef: identity(c["contactRef"]),
        licenseRef: identity(c["licenseRef"]),
        providerIds: unique(list(c["providerIds"], 30).map(identity)),
        grantedAt: utc(c["grantedAt"]),
        expiresAt: utc(c["expiresAt"]),
        withdrawnAt: c["withdrawnAt"] === null ? null : utc(c["withdrawnAt"]),
      };
    }),
    measurements: list(p["measurements"], 240).map((v) => {
      const r = object(v, [
        "ref",
        "mealId",
        "ingredientId",
        "instrumentRef",
        "calibrationRef",
        "measuredAt",
        "method",
        "resolutionGrams",
        "tareGrams",
        "grossGrams",
        "transferLossGrams",
        "batchCookedGrams",
        "portionCookedGrams",
      ]);
      return {
        ref: identity(r["ref"]),
        mealId: identity(r["mealId"]),
        ingredientId: identity(r["ingredientId"]),
        instrumentRef: identity(r["instrumentRef"]),
        calibrationRef: identity(r["calibrationRef"]),
        measuredAt: utc(r["measuredAt"]),
        method: oneOf(r["method"], ["direct", "allocation", "excluded"]),
        resolutionGrams: number(r["resolutionGrams"], 100000),
        tareGrams: number(r["tareGrams"], 100000),
        grossGrams: number(r["grossGrams"], 100000),
        transferLossGrams: number(r["transferLossGrams"], 100000),
        batchCookedGrams:
          r["batchCookedGrams"] === null ? null : number(r["batchCookedGrams"], 100000),
        portionCookedGrams:
          r["portionCookedGrams"] === null ? null : number(r["portionCookedGrams"], 100000),
      };
    }),
    snapshotReviews: list(p["snapshotReviews"], 240).map((v) => {
      const r = object(v, [
        "mealId",
        "ingredientId",
        "snapshotSha256",
        "reviewerId",
        "source",
        "reviewedAt",
      ]);
      return {
        mealId: identity(r["mealId"]),
        ingredientId: identity(r["ingredientId"]),
        snapshotSha256: hash(r["snapshotSha256"]),
        reviewerId: identity(r["reviewerId"]),
        source: oneOf(r["source"], ["synthetic-proxy", "usda-reviewed"]),
        reviewedAt: utc(r["reviewedAt"]),
      };
    }),
    annotations: list(p["annotations"], 16).map((v) => {
      const a = object(v, [
        "mealId",
        "reviewerId",
        "peerBlind",
        "labelsSha256",
        "measurementsChecked",
        "snapshotsChecked",
        "sealedAt",
      ]);
      if (
        a["peerBlind"] !== true ||
        typeof a["measurementsChecked"] !== "boolean" ||
        typeof a["snapshotsChecked"] !== "boolean"
      )
        return fail();
      return {
        mealId: identity(a["mealId"]),
        reviewerId: identity(a["reviewerId"]),
        peerBlind: true,
        labelsSha256: hash(a["labelsSha256"]),
        measurementsChecked: a["measurementsChecked"],
        snapshotsChecked: a["snapshotsChecked"],
        sealedAt: utc(a["sealedAt"]),
      };
    }),
    adjudications: list(p["adjudications"], 8).map((v) => {
      const a = object(v, [
        "mealId",
        "reviewerId",
        "annotationSha256s",
        "finalLabelsSha256",
        "resolution",
      ]);
      return {
        mealId: identity(a["mealId"]),
        reviewerId: identity(a["reviewerId"]),
        annotationSha256s: unique(list(a["annotationSha256s"], 2).map(hash)),
        finalLabelsSha256: hash(a["finalLabelsSha256"]),
        resolution: oneOf(a["resolution"], ["agreement", "adjudicated", "unresolved"]),
      };
    }),
  };
  unique(result.consents.map((c) => c.ref));
  unique(result.measurements.map((m) => m.ref));
  unique(result.measurements.map((m) => `${m.mealId}:${m.ingredientId}`));
  unique(result.snapshotReviews.map((m) => `${m.mealId}:${m.ingredientId}`));
  unique(result.annotations.map((a) => `${a.mealId}:${a.reviewerId}`));
  unique(result.adjudications.map((a) => a.mealId));
  if (result.consents.some((c) => !dataset.meals.some((m) => m.consent.recordRef === c.ref)))
    fail();
  const mealIds = new Set(dataset.meals.map((m) => m.id));
  for (const row of [
    ...result.measurements,
    ...result.snapshotReviews,
    ...result.annotations,
    ...result.adjudications,
  ])
    if (!mealIds.has(row.mealId)) fail();
  for (const r of [...result.measurements, ...result.snapshotReviews])
    if (
      !dataset.meals.some((m) => m.id === r.mealId && m.truth.some((t) => t.id === r.ingredientId))
    )
      fail();
  return result;
}
export function inspectPilot(value: unknown, at: string) {
  const packet = validatePilotPacket(value),
    now = Date.parse(utc(at));
  const issues: { mealId: string; code: string }[] = [];
  const add = (mealId: string, code: string) => issues.push({ mealId, code });
  for (const meal of packet.dataset.meals) {
    const consent = packet.consents.find((c) => c.ref === meal.consent.recordRef);
    if (
      !consent ||
      consent.withdrawnAt !== null ||
      Date.parse(consent.grantedAt) > now ||
      Date.parse(consent.expiresAt) <= now ||
      Date.parse(consent.grantedAt) >= Date.parse(consent.expiresAt) ||
      consent.version !== meal.consent.version ||
      consent.licenseRef !== meal.provenance.licenseRef ||
      Date.parse(consent.expiresAt) !== Date.parse(meal.consent.expiresAt) ||
      consent.providerIds.slice().sort().join() !== meal.consent.providerIds.slice().sort().join()
    )
      add(meal.id, "consent-not-current");
    const annotations = packet.annotations.filter((a) => a.mealId === meal.id);
    if (
      annotations.length !== 2 ||
      annotations.some(
        (a) => !a.measurementsChecked || !a.snapshotsChecked || Date.parse(a.sealedAt) > now,
      ) ||
      meal.labelReview.annotators !== 2
    )
      add(meal.id, "independent-reviews-required");
    const resolution = packet.adjudications.find((a) => a.mealId === meal.id),
      hashes = annotations.map(annotationDigest).sort();
    if (
      !resolution ||
      resolution.resolution === "unresolved" ||
      resolution.finalLabelsSha256 !== labelDigest(meal) ||
      resolution.annotationSha256s.slice().sort().join() !== hashes.join() ||
      hashes.length !== 2
    )
      add(meal.id, "adjudication-required");
    else {
      const agree = annotations.every((a) => a.labelsSha256 === labelDigest(meal));
      if (
        (resolution.resolution === "agreement" && !agree) ||
        (resolution.resolution === "adjudicated" &&
          annotations.some((a) => a.reviewerId === resolution.reviewerId))
      )
        add(meal.id, "adjudication-conflict");
    }
    for (const t of meal.truth) {
      const record = packet.measurements.find(
        (r) => r.ref === t.weighing.recordRef && r.mealId === meal.id && r.ingredientId === t.id,
      );
      if (
        !record ||
        record.resolutionGrams <= 0 ||
        record.resolutionGrams > 1 ||
        record.resolutionGrams !== t.weighing.resolutionGrams
      ) {
        add(meal.id, "weighing-record-required");
        continue;
      }
      if (
        Date.parse(record.measuredAt) > now ||
        annotations.some((a) => Date.parse(a.sealedAt) < Date.parse(record.measuredAt))
      )
        add(meal.id, "review-order-invalid");
      const net = record.grossGrams - record.tareGrams - record.transferLossGrams;
      if (net < 0) {
        add(meal.id, "weighing-inconsistent");
        continue;
      }
      if (record.method === "excluded") {
        if (t.weightEligible) add(meal.id, "unreliable-weight-must-be-excluded");
      } else if (record.method === "direct") {
        if (
          Math.abs(net - t.grams) > 1e-9 ||
          record.batchCookedGrams !== null ||
          record.portionCookedGrams !== null
        )
          add(meal.id, "weighing-inconsistent");
      } else {
        const b = record.batchCookedGrams,
          p = record.portionCookedGrams,
          r = t.weighing.allocationRange;
        if (
          !b ||
          !p ||
          p > b ||
          !r ||
          r.low > t.grams ||
          r.high < t.grams ||
          Math.abs((net * p) / b - t.grams) > 1e-9
        )
          add(meal.id, "allocation-inconsistent");
      }
      const snapshot = packet.snapshotReviews.find(
        (r) => r.mealId === meal.id && r.ingredientId === t.id,
      );
      if (
        snapshot &&
        (Date.parse(snapshot.reviewedAt) > now ||
          annotations.some((a) => Date.parse(a.sealedAt) < Date.parse(snapshot.reviewedAt)))
      )
        add(meal.id, "review-order-invalid");
      if (
        !t.food ||
        !snapshot ||
        snapshot.snapshotSha256 !== digest(t.food) ||
        (snapshot.source === "usda-reviewed" && !t.food.source)
      )
        add(meal.id, "snapshot-review-required");
    }
  }
  return {
    packet,
    ready: issues.length === 0,
    issues,
    collectionAuthorized: false as const,
    notice: "SYNTHETIC PREPARATION ONLY — NO GENUINE DATA COLLECTED",
  };
}
export interface PilotFreeze {
  version: 1;
  evidence: "synthetic";
  packetSha256: string;
  datasetSha256: string;
  frozenAt: string;
  expiresAt: string;
  meals: { id: string; assetId: string; consentRef: string }[];
}
export function freezePilot(value: unknown, at: string): PilotFreeze {
  const inspected = inspectPilot(value, at);
  if (!inspected.ready) return fail();
  return {
    version: 1,
    evidence: "synthetic",
    packetSha256: digest(inspected.packet),
    datasetSha256: digest(inspected.packet.dataset),
    frozenAt: utc(at),
    expiresAt: new Date(
      Math.min(
        Date.parse(at) + 90 * 86400000,
        ...inspected.packet.consents.map((c) => Date.parse(c.expiresAt)),
      ),
    ).toISOString(),
    meals: inspected.packet.dataset.meals.map((m) => ({
      id: m.id,
      assetId: m.asset.id,
      consentRef: m.consent.recordRef,
    })),
  };
}
export interface PilotLifecycle {
  freeze: PilotFreeze;
  highWaterAt: string;
  withdrawnConsentRefs: string[];
  runs: { id: string; datasetSha256: string; invalidated: boolean }[];
}
export function openPilotLifecycle(freeze: PilotFreeze): PilotLifecycle {
  return {
    freeze: structuredClone(freeze),
    highWaterAt: freeze.frozenAt,
    withdrawnConsentRefs: [],
    runs: [],
  };
}
function advance(state: PilotLifecycle, at: string) {
  if (Date.parse(utc(at)) < Date.parse(state.highWaterAt)) return fail();
  const next = structuredClone(state);
  next.highWaterAt = at;
  return next;
}
export function registerPilotRun(
  state: PilotLifecycle,
  id: string,
  datasetSha256: string,
  at: string,
) {
  const next = advance(state, at);
  identity(id);
  hash(datasetSha256);
  if (
    datasetSha256 !== next.freeze.datasetSha256 ||
    next.withdrawnConsentRefs.length ||
    Date.parse(at) >= Date.parse(next.freeze.expiresAt) ||
    next.runs.some((r) => r.id === id) ||
    next.runs.length >= 100
  )
    return fail();
  next.runs.push({ id, datasetSha256, invalidated: false });
  return next;
}
/** Metadata invalidation plus an erasure checklist, never an assertion that files were erased. */
export function restrictPilot(
  state: PilotLifecycle,
  request: { kind: "withdrawal"; consentRef: string } | { kind: "retention-expired" },
  at: string,
) {
  const next = advance(state, at);
  const ids =
    request.kind === "withdrawal"
      ? [identity(request.consentRef)]
      : [...new Set(next.freeze.meals.map((m) => m.consentRef))];
  if (
    ids.some((id) => !next.freeze.meals.some((m) => m.consentRef === id)) ||
    (request.kind === "retention-expired" && Date.parse(at) < Date.parse(next.freeze.expiresAt))
  )
    return fail();
  next.withdrawnConsentRefs = [...new Set([...next.withdrawnConsentRefs, ...ids])].sort();
  for (const run of next.runs) run.invalidated = true;
  const affected = next.freeze.meals.filter((m) => ids.includes(m.consentRef));
  return {
    state: next,
    erasureChecklist: {
      mealIds: affected.map((m) => m.id),
      assetIds: affected.map((m) => m.assetId),
      consentRefs: ids,
      runIds: next.runs.map((r) => r.id),
      includeAnnotationsAndWeighRecords: true,
      includeRawOutputsAndExports: true,
      includeBackupsAndTrash: true,
      deletionConfirmed: false,
    },
  };
}
