import { describe, it, expect } from "vitest";
import {
  syntheticDataset,
  syntheticAdapter,
  syntheticTelemetry,
  syntheticMetadata,
  recordedAdapter,
} from "./fixtures";
import { compareEvaluations } from "./comparison";
import { evaluateDataset } from "./runner";
import { mealClusters } from "./groups";
import { validateDataset } from "./validation";
import type { EvaluationDataset, AdapterAttempt } from "./contracts";
const reports = async () => ({
  left: await evaluateDataset(syntheticDataset, syntheticAdapter("reference")),
  right: await evaluateDataset(syntheticDataset, syntheticAdapter("stress")),
});
describe("paired offline evaluation readiness", () => {
  it("reproduces paired deltas, counts failures and reports exploratory cluster intervals", async () => {
    const { left, right } = await reports(),
      a = compareEvaluations(syntheticDataset, left, right),
      b = compareEvaluations(syntheticDataset, left, right);
    expect(a).toEqual(b);
    expect(a.notice).toContain("SYNTHETIC");
    expect(a.point.metrics.majorF1).toBeCloseTo(-0.2);
    expect(a.point.metrics.requestSuccessRate).toBeCloseTo(-1 / 6);
    expect(a.point.metrics.unconditionalCoverage).toBe(-0.5);
    expect(a.point.support.meals).toBe(6);
    expect(a.uncertainty.clusters).toBe(6);
    expect(a.uncertainty.resamples).toBe(2000);
    expect(a.uncertainty.intervals["majorF1"]?.definedResamples).toBe(2000);
    expect(a.separateUncertainty.totalCalorieUncertainty).toBeNull();
    expect(a.point.metrics.observedCorrectionCount).toBeNull();
  });
  it("matches meals by identity, not report order, and preserves missing metric support", async () => {
    const { left, right } = await reports();
    const expected = compareEvaluations(syntheticDataset, left, right);
    right.meals.reverse();
    expect(compareEvaluations(syntheticDataset, left, right).perMeal).toEqual(expected.perMeal);
    expect(expected.point.support.completeCaloriePairs).toBe(5);
    expect(expected.point.support.leftWeightRows).toBe(6);
    expect(expected.point.support.rightWeightRows).toBe(3);
  });
  it("compares identical predictions with zero deltas and never invents observed human effort", async () => {
    const { left } = await reports(),
      copy = structuredClone(left);
    copy.model.id = "other";
    const c = compareEvaluations(syntheticDataset, left, copy);
    expect(c.point.metrics.majorF1).toBe(0);
    expect(c.point.metrics.observedCaptureToConfirmedMs).toBeNull();
    expect(c.uncertainty.intervals["majorF1"]).toEqual({ low: 0, high: 0, definedResamples: 2000 });
  });
  it("reverses paired point estimates consistently", async () => {
    const { left, right } = await reports();
    const a = compareEvaluations(syntheticDataset, left, right, { resamples: 100 }),
      b = compareEvaluations(syntheticDataset, right, left, { resamples: 100 });
    expect(a.point.metrics.visibleF1).toBe(-(b.point.metrics.visibleF1 ?? 0));
  });
  it.each([
    "dataset",
    "prompt",
    "schema",
    "preprocessing",
    "cohort",
    "same-model",
    "seed",
    "resamples",
  ] as const)("rejects incompatible %s", async (kind) => {
    const { left, right } = await reports();
    const d = structuredClone(syntheticDataset);
    if (kind === "dataset") d.id = "different";
    if (kind === "prompt") right.model.promptSha256 = "a".repeat(64);
    if (kind === "schema") right.model.schemaSha256 = "a".repeat(64);
    if (kind === "preprocessing") right.model.preprocessingVersion = "other";
    if (kind === "cohort") right.meals.pop();
    if (kind === "same-model") right.model.id = left.model.id;
    expect(() =>
      compareEvaluations(d, left, right, {
        seed: kind === "seed" ? -1 : 3101,
        resamples: kind === "resamples" ? 1 : 100,
      }),
    ).toThrow("invalid-evaluation-input");
  });
  it("clusters transitive recipe, session and near-duplicate relationships", () => {
    const d = structuredClone(syntheticDataset);
    const a = d.meals[0],
      b = d.meals[1],
      c = d.meals[2];
    if (!a || !b || !c) throw Error("fixture");
    b.groups.recipeFamily = a.groups.recipeFamily;
    c.groups.session = b.groups.session;
    expect(
      mealClusters(d.meals).some(
        (group) =>
          group.includes(a.id) &&
          group.includes(b.id) &&
          group.includes(c.id) &&
          group.length === 3,
      ),
    ).toBe(true);
    expect(mealClusters(d.meals)).toEqual(mealClusters([...d.meals].reverse()));
  });
  it("does not fabricate a population interval from one linked cluster", async () => {
    const d = structuredClone(syntheticDataset);
    for (const m of d.meals) m.groups.session = "same-session";
    const left = await evaluateDataset(d, syntheticAdapter("reference")),
      right = await evaluateDataset(d, syntheticAdapter("stress")),
      c = compareEvaluations(d, left, right, { resamples: 100 });
    expect(c.uncertainty.clusters).toBe(1);
    expect(c.uncertainty.intervals["majorF1"]?.low).toBeNull();
    expect(c.uncertainty.intervals["majorF1"]?.high).toBeNull();
  });
  it("does not present synthetic correction scenarios as human observations", async () => {
    const base = syntheticAdapter();
    const adapter = {
      ...base,
      async evaluate(input: Parameters<typeof base.evaluate>[0], signal: AbortSignal) {
        const r = await base.evaluate(input, signal);
        r.telemetry.usability = {
          correctionCount: 4,
          captureToConfirmedMs: 5000,
          correctConfirmedLog: true,
        };
        return r;
      },
    };
    const r = await evaluateDataset(syntheticDataset, adapter);
    expect(r.aggregate.corrections.measuredCorrectionCount).toBeNull();
    expect(r.aggregate.corrections.meanCaptureToConfirmedMs).toBeNull();
    expect(r.aggregate.corrections.observedCorrectionRecords).toBe(0);
    expect(r.aggregate.corrections.syntheticScenarioCorrectionRecords).toBe(6);
  });
  it("accepts observed effort only from independently supplied recorded observations", async () => {
    // Genuine-shaped descriptors and observations are fabricated TEST data; no photos or study exist.
    const d: EvaluationDataset = structuredClone(syntheticDataset);
    d.evidence = "labeled-photo";
    for (const [i, m] of d.meals.entries()) {
      m.asset = {
        kind: "sanitized-photo",
        id: m.id,
        sha256: (i + 1).toString().repeat(64),
        width: 16,
        height: 16,
        bytes: 100,
      };
      m.provenance.source = "owned";
      for (const t of m.truth) {
        t.food = null;
        t.weightEligible = false;
        t.weighing.method = "excluded";
      }
    }
    const make = (count: number) =>
      recordedAdapter(
        { ...syntheticMetadata, id: `recorded-${count}`, evidence: "recorded-model" },
        new Map(
          d.meals.map((m) => {
            const attempt: AdapterAttempt = {
              status: "ok",
              raw: { version: 1, mainIngredientId: null, ingredients: [] },
              telemetry: {
                ...structuredClone(syntheticTelemetry),
                evidence: "recorded-observation",
                usability: {
                  correctionCount: count,
                  captureToConfirmedMs: count * 1000,
                  correctConfirmedLog: true,
                },
              },
            };
            return [m.id, attempt];
          }),
        ),
      );
    const left = await evaluateDataset(d, make(2), { recordedAt: "2030-01-01T00:00:00Z" }),
      right = await evaluateDataset(d, make(3), { recordedAt: "2030-01-01T00:00:00Z" }),
      c = compareEvaluations(d, left, right, { resamples: 100 });
    expect(c.point.metrics.observedCorrectionCount).toBe(1);
    expect(c.point.metrics.observedCaptureToConfirmedMs).toBe(1000);
    expect(c.point.support.observedConfirmedTimePairs).toBe(6);
    expect(c.point.left.corrections.observedConfirmedEntries).toBe(6);
  });
  it("rejects identical-photo split leakage even if declared groups differ", () => {
    const d = structuredClone(syntheticDataset),
      empty = d.meals.find((m) => m.id === "empty");
    if (!empty) throw Error("fixture");
    d.evidence = "labeled-photo";
    d.meals = [structuredClone(empty), structuredClone(empty)];
    for (const [i, m] of d.meals.entries()) {
      m.id = `empty-${i}`;
      m.split = i ? "test" : "development";
      m.groups = { recipeFamily: m.id, batch: m.id, session: m.id, nearDuplicate: m.id };
      m.asset = {
        kind: "sanitized-photo",
        id: m.id,
        sha256: "a".repeat(64),
        width: 16,
        height: 16,
        bytes: 100,
      };
      m.provenance.source = "owned";
    }
    expect(() => validateDataset(d)).toThrow();
  });
  it("rejects duplicate asset identifiers and missing allocation bounds", () => {
    const d = structuredClone(syntheticDataset),
      a = d.meals[0],
      b = d.meals[1];
    if (!a || !b) throw Error("fixture");
    b.asset.id = a.asset.id;
    expect(() => validateDataset(d)).toThrow();
    b.asset.id = b.id;
    const t = a.truth[0];
    if (!t) throw Error("fixture");
    t.weighing.method = "allocation";
    expect(() => validateDataset(d)).toThrow();
  });
});
