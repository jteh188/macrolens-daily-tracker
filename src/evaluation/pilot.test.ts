import { describe, it, expect } from "vitest";
import { syntheticPilotPacket, rehearseSyntheticPilot } from "./pilot-sample";
import {
  freezePilot,
  inspectPilot,
  annotationDigest,
  labelDigest,
  openPilotLifecycle,
  registerPilotRun,
  restrictPilot,
  validatePilotPacket,
} from "./pilot";
import { digest } from "./runner";
import type { PilotPacket } from "./pilot";
const at = "2030-01-02T00:00:00.000Z";
const firstMeal = (p: PilotPacket) => {
  const m = p.dataset.meals[0];
  if (!m) throw Error("fixture");
  return m;
};
const reseal = (p: PilotPacket) => {
  for (const m of p.dataset.meals) {
    for (const a of p.annotations.filter((a) => a.mealId === m.id)) a.labelsSha256 = labelDigest(m);
    const j = p.adjudications.find((a) => a.mealId === m.id);
    if (j) {
      j.annotationSha256s = p.annotations.filter((a) => a.mealId === m.id).map(annotationDigest);
      j.finalLabelsSha256 = labelDigest(m);
    }
  }
};
describe("synthetic pilot preparation only", () => {
  it("freezes a reproducible six-meal rehearsal without collecting or authorizing data", () => {
    const p = syntheticPilotPacket(),
      inspection = inspectPilot(p, at);
    expect(inspection.ready).toBe(true);
    expect(inspection.collectionAuthorized).toBe(false);
    const frozen = freezePilot(p, at);
    expect(frozen).toEqual(freezePilot(structuredClone(p), at));
    expect(frozen.evidence).toBe("synthetic");
    expect(frozen.meals).toHaveLength(6);
    expect(p.dataset.meals.some((m) => m.truth.some((t) => t.visibility === "hidden"))).toBe(true);
    expect(
      p.dataset.meals.some((m) =>
        m.truth.some((t) => t.visibility === "ambiguous" && !t.weightEligible),
      ),
    ).toBe(true);
    expect(frozen.expiresAt).toBe("2030-04-01T00:00:00.000Z");
  });
  it("rejects real collection modes, personal-detail fields and unsupported cohort sizes", () => {
    const p = syntheticPilotPacket();
    expect(() => validatePilotPacket({ ...p, collectionEnabled: true })).toThrow();
    expect(() => validatePilotPacket({ ...p, mode: "genuine-collection" })).toThrow();
    expect(() => validatePilotPacket({ ...p, contactEmail: "private" })).toThrow();
    p.dataset.meals.pop();
    expect(() => validatePilotPacket(p)).toThrow();
  });
  it("keeps incomplete independent review unfreezable", () => {
    const p = syntheticPilotPacket();
    p.annotations = [];
    const checked = inspectPilot(p, at);
    expect(checked.ready).toBe(false);
    expect(checked.issues.some((i) => i.code === "independent-reviews-required")).toBe(true);
    expect(() => freezePilot(p, at)).toThrow();
  });
  it("rejects repeated reviewer identity and modified sealed reviews", () => {
    const p = syntheticPilotPacket();
    const a = p.annotations[0],
      b = p.annotations[1];
    if (!a || !b) throw Error("fixture");
    b.reviewerId = a.reviewerId;
    expect(() => validatePilotPacket(p)).toThrow();
    b.reviewerId = "different";
    expect(inspectPilot(p, at).ready).toBe(false);
  });
  it("requires independent adjudication for disagreement and binds final labels", () => {
    const p = syntheticPilotPacket(),
      a = p.annotations[0],
      j = p.adjudications[0];
    if (!a || !j) throw Error("fixture");
    a.labelsSha256 = digest("different independent annotation");
    j.annotationSha256s = p.annotations.filter((a) => a.mealId === j.mealId).map(annotationDigest);
    expect(inspectPilot(p, at).issues.some((i) => i.code === "adjudication-conflict")).toBe(true);
    j.resolution = "adjudicated";
    expect(inspectPilot(p, at).ready).toBe(false);
    j.reviewerId = "third-independent-reviewer";
    expect(inspectPilot(p, at).ready).toBe(true);
    j.finalLabelsSha256 = digest("different-final");
    expect(inspectPilot(p, at).ready).toBe(false);
  });
  it("requires weighed edible net mass, source resolution and calibration references", () => {
    const p = syntheticPilotPacket(),
      r = p.measurements[0];
    if (!r) throw Error("fixture");
    r.grossGrams += 2;
    expect(inspectPilot(p, at).issues.some((i) => i.code === "weighing-inconsistent")).toBe(true);
    r.grossGrams -= 2;
    r.resolutionGrams = 2;
    expect(inspectPilot(p, at).ready).toBe(false);
  });
  it("checks allocation proportions, losses and defensible bounds", () => {
    const p = syntheticPilotPacket(),
      m = firstMeal(p),
      t = m.truth[0],
      r = p.measurements[0];
    if (!t || !r) throw Error("fixture");
    r.method = "allocation";
    r.batchCookedGrams = 1000;
    r.portionCookedGrams = 250;
    r.grossGrams = r.tareGrams + r.transferLossGrams + t.grams * 4;
    t.weighing.allocationRange = { low: t.grams - 5, high: t.grams + 5 };
    reseal(p);
    expect(inspectPilot(p, at).ready).toBe(true);
    r.portionCookedGrams = 125;
    expect(inspectPilot(p, at).issues.some((i) => i.code === "allocation-inconsistent")).toBe(true);
  });
  it("rejects stale snapshot hashes and unbacked USDA review declarations", () => {
    const p = syntheticPilotPacket(),
      r = p.snapshotReviews[0];
    if (!r) throw Error("fixture");
    r.snapshotSha256 = digest("changed");
    expect(inspectPilot(p, at).ready).toBe(false);
    const t = firstMeal(p).truth[0];
    if (!t) throw Error("fixture");
    r.snapshotSha256 = digest(t.food);
    r.source = "usda-reviewed";
    expect(inspectPilot(p, at).ready).toBe(false);
  });
  it("validates USDA-shaped snapshots with the existing strict provenance rules", () => {
    const p = syntheticPilotPacket(),
      t = firstMeal(p).truth[0],
      r = p.snapshotReviews[0];
    if (!t?.food || !r) throw Error("fixture");
    t.food = {
      ...t.food,
      id: "usda:999999999",
      source: {
        provider: "usda",
        fdcId: 999999999,
        dataType: "Foundation",
        retrievedAt: Date.parse(at),
      },
    };
    r.source = "usda-reviewed";
    r.snapshotSha256 = digest(t.food);
    reseal(p);
    expect(inspectPilot(p, at).ready).toBe(true);
    if (!t.food.source) throw Error("fixture");
    t.food.source.fdcId = 1;
    expect(() => inspectPilot(p, at)).toThrow();
  });
  it.each(["withdrawn", "expired", "scope", "version"] as const)("blocks consent %s", (kind) => {
    const p = syntheticPilotPacket(),
      c = p.consents[0];
    if (!c) throw Error("fixture");
    if (kind === "withdrawn") c.withdrawnAt = at;
    if (kind === "expired") c.expiresAt = "2030-01-01T00:00:00.000Z";
    if (kind === "scope") c.providerIds = ["unapproved"];
    if (kind === "version") c.version = "changed";
    expect(inspectPilot(p, at).ready).toBe(false);
  });
  it("invalidates all dependent runs on withdrawal, supplies erasure checklist and never claims deletion", () => {
    const p = syntheticPilotPacket(),
      f = freezePilot(p, at),
      s = registerPilotRun(openPilotLifecycle(f), "run1", f.datasetSha256, at),
      m = f.meals[0];
    if (!m) throw Error("fixture");
    const result = restrictPilot(s, { kind: "withdrawal", consentRef: m.consentRef }, at);
    expect(result.state.runs.every((r) => r.invalidated)).toBe(true);
    expect(result.erasureChecklist.mealIds).toEqual([m.id]);
    expect(result.erasureChecklist.deletionConfirmed).toBe(false);
    expect(result.erasureChecklist.includeBackupsAndTrash).toBe(true);
    expect(() => registerPilotRun(result.state, "run2", f.datasetSha256, at)).toThrow();
    expect(s.withdrawnConsentRefs).toHaveLength(0);
  });
  it("expires at the fixed deadline, denies rollback and never silently reinitializes runs", () => {
    const p = syntheticPilotPacket(),
      f = freezePilot(p, at),
      s = openPilotLifecycle(f);
    expect(() => registerPilotRun(s, "late", f.datasetSha256, f.expiresAt)).toThrow();
    expect(() =>
      registerPilotRun(s, "back", f.datasetSha256, "2030-01-01T00:00:00.000Z"),
    ).toThrow();
    expect(() => restrictPilot(s, { kind: "retention-expired" }, at)).toThrow();
    const expired = restrictPilot(s, { kind: "retention-expired" }, f.expiresAt);
    expect(expired.erasureChecklist.mealIds).toHaveLength(6);
    const next = registerPilotRun(s, "once", f.datasetSha256, at);
    expect(() => registerPilotRun(next, "once", f.datasetSha256, at)).toThrow();
    expect(() => registerPilotRun(s, "wrong", digest("wrong"), at)).toThrow();
  });
  it("rejects cross-split group leakage and unreviewed labels through the unchanged final dataset gate", () => {
    const p = syntheticPilotPacket();
    firstMeal(p).labelReview.adjudicated = false;
    expect(() => inspectPilot(p, at)).toThrow();
  });
});

it("rejects review receipts that predate weighing or reference future snapshot checks", () => {
  const p = syntheticPilotPacket();
  const w = p.measurements[0],
    r = p.snapshotReviews[0];
  if (!w || !r) throw Error("fixture");
  w.measuredAt = "2030-01-03T00:00:00.000Z";
  expect(inspectPilot(p, at).issues.some((i) => i.code === "review-order-invalid")).toBe(true);
  w.measuredAt = "2030-01-01T12:00:00.000Z";
  r.reviewedAt = "2030-01-03T00:00:00.000Z";
  expect(inspectPilot(p, at).ready).toBe(false);
});

it("executes the exact CLI rehearsal against the frozen pilot and retains withdrawal/expiry results", async () => {
  const result = await rehearseSyntheticPilot();
  expect(result.freeze.datasetSha256).toBe(result.comparison.datasetSha256);
  expect(result.collectionAuthorized).toBe(false);
  expect(result.comparison.point.support.meals).toBe(6);
  expect(result.withdrawal.state.runs.every((r) => r.invalidated)).toBe(true);
  expect(result.expired.erasureChecklist.mealIds).toHaveLength(6);
});
