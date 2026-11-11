import { describe, it, expect, vi } from "vitest";
import {
  syntheticDataset,
  syntheticAdapter,
  syntheticTelemetry,
  recordedAdapter,
  syntheticMetadata,
} from "./fixtures";
import { evaluateDataset, digest } from "./runner";
import { validateDataset, validateModel } from "./validation";
import type { EvaluationAdapter, AdapterAttempt } from "./contracts";
const run = (adapter = syntheticAdapter("reference"), dataset: unknown = syntheticDataset) =>
  evaluateDataset(dataset, adapter);
const custom = (attempt: AdapterAttempt): EvaluationAdapter => ({
  ...syntheticAdapter(),
  evaluate: async () => structuredClone(attempt),
});
describe("offline evaluation contract", () => {
  it("reproduces reference scenario with exact metrics, not real accuracy", async () => {
    const a = await run(),
      b = await run();
    expect(a).toEqual(b);
    expect(a.disclaimer).toContain("SYNTHETIC");
    expect(a.aggregate.major).toEqual({ tp: 5, fp: 0, fn: 0, precision: 1, recall: 1, f1: 1 });
    expect(a.aggregate.ranges.unconditionalCoverage).toBe(1);
    expect(a.aggregate.weights.maeGrams).toBe(0);
    expect(a.aggregate.cost.actualPerSuccessfulScan).toBe(150);
    expect(a.aggregate.latency.meanMs).toBe(120);
    expect(a.aggregate.corrections.meanCaptureToConfirmedMs).toBeNull();
  });
  it("counts failures, duplicates, missing ranges and high calorie omissions", async () => {
    const r = await run(syntheticAdapter("stress"));
    expect(r.aggregate.major).toMatchObject({ tp: 4, fp: 1, fn: 1 });
    expect(r.aggregate.requestSuccessRate).toBe(5 / 6);
    expect(r.aggregate.ranges.unconditionalCoverage).toBe(3 / 6);
    expect(r.aggregate.calories.missingHighCalorie).toBe(2);
    expect(r.aggregate.cost.actualPerSuccessfulScan).toBe(180);
    expect(r.aggregate.failureCounts).toEqual({ timeout: 1 });
    expect(
      r.meals.find((m) => m.mealId === "rice-oil")?.calories.knownAbsoluteErrorKcal,
    ).toBeCloseTo(88.4);
  });
  it("fails closed on strict-schema nutrition injection and retains billed failure cost", async () => {
    const r = await run(
      custom({
        status: "ok",
        raw: { version: 1, mainIngredientId: null, ingredients: [], kcal: 1 },
        telemetry: syntheticTelemetry,
      }),
    );
    expect(r.aggregate.successfulScans).toBe(0);
    expect(r.aggregate.major.recall).toBe(0);
    expect(r.aggregate.cost.knownActual).toBe(900);
    expect(r.aggregate.cost.actualPerSuccessfulScan).toBeNull();
    expect(r.aggregate.failureCounts).toEqual({ "invalid-output": 6 });
  });
  it("does not expose exception content or fabricate missing costs/latency", async () => {
    const r = await run({
      ...syntheticAdapter(),
      evaluate: async () => {
        throw new Error("private-photo-secret");
      },
    });
    expect(JSON.stringify(r)).not.toContain("private-photo-secret");
    expect(r.aggregate.cost.unknownActualRequests).toBe(6);
    expect(r.aggregate.latency.meanMs).toBeNull();
    expect(r.aggregate.failureCounts).toEqual({ "adapter-exception": 6 });
  });
  it("times out once per meal, aborts and never retries late results", async () => {
    let calls = 0,
      aborts = 0;
    const r = await evaluateDataset(
      syntheticDataset,
      {
        ...syntheticAdapter(),
        evaluate: async (_, signal) => {
          calls++;
          signal.addEventListener("abort", () => aborts++);
          return new Promise(() => {});
        },
      },
      { recordedAt: "2030-01-01", timeoutMs: 2 },
    );
    expect(calls).toBe(6);
    expect(aborts).toBe(6);
    expect(r.aggregate.failureCounts).toEqual({ timeout: 6 });
  });
  it("supplies blind inputs only, in frozen ID order", async () => {
    const seen: string[] = [];
    const base = syntheticAdapter();
    await run({
      ...base,
      evaluate: async (input, signal) => {
        expect(Object.keys(input).sort()).toEqual(["asset", "mealId", "promptVersion"]);
        expect(JSON.stringify(input)).not.toContain("truth");
        seen.push(input.mealId);
        return base.evaluate(input, signal);
      },
    });
    expect(seen).toEqual([...seen].sort());
  });
  it("rejects group split leakage", () => {
    const d = structuredClone(syntheticDataset);
    const first = d.meals[0],
      second = d.meals[1];
    if (!first || !second) throw Error("fixture");
    second.groups.batch = first.groups.batch;
    second.split = "test";
    expect(() => validateDataset(d)).toThrow("invalid-evaluation-input");
  });
  it.each(["withdrawn", "provider", "expired"] as const)(
    "rejects invalid consent: %s",
    async (kind) => {
      const d = structuredClone(syntheticDataset);
      for (const m of d.meals) {
        if (kind === "withdrawn") m.consent.withdrawn = true;
        if (kind === "provider") m.consent.providerIds = ["other"];
        if (kind === "expired") m.consent.expiresAt = "2020-01-01";
      }
      await expect(run(syntheticAdapter(), d)).rejects.toThrow("invalid-evaluation-input");
    },
  );
  it("rejects malformed food snapshots and unadjudicated truth", () => {
    const d = structuredClone(syntheticDataset);
    const m = d.meals[0];
    if (!m) throw Error("fixture");
    m.labelReview.adjudicated = false;
    expect(() => validateDataset(d)).toThrow();
    m.labelReview.adjudicated = true;
    const t = m.truth[0];
    if (!t?.food) throw Error("fixture");
    t.food.per100g.kcal = NaN;
    expect(() => validateDataset(d)).toThrow();
  });
  it("does not treat a synthetic adapter as genuine photo evidence", async () => {
    const d = structuredClone(syntheticDataset);
    d.evidence = "labeled-photo";
    await expect(run(syntheticAdapter(), d)).rejects.toThrow();
  });
  it("records missing replay records as failures and never calls transport", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const r = recordedAdapter({ ...syntheticMetadata, evidence: "recorded-model" }, new Map());
    expect(
      (
        await r.evaluate(
          { mealId: "absent", asset: syntheticDataset.meals[0]!.asset, promptVersion: "m3-v1" },
          new AbortController().signal,
        )
      ).status,
    ).toBe("missing-record");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
  it("invalid telemetry is rejected without trusting a successful log", async () => {
    const telemetry = structuredClone(syntheticTelemetry);
    telemetry.cost.actualMicrodollars = -1;
    telemetry.usability.correctConfirmedLog = true;
    const r = await run(custom({ status: "ok", raw: {}, telemetry }));
    expect(r.aggregate.failureCounts).toEqual({ "invalid-telemetry": 6 });
    expect(r.aggregate.corrections.confirmedEntries).toBe(0);
  });
  it("keeps hidden detection and quantity-only spans separate from total calorie uncertainty", async () => {
    const r = await run();
    const meal = r.meals.find((m) => m.mealId === "rice-oil");
    expect(meal?.hidden).toEqual({ truth: 1, matched: 1, suggestions: 1 });
    expect(meal?.calories.quantityOnlySpans.find((s) => s.id === "oil")?.kcal).toBeCloseTo(17.68);
    expect(meal?.calories.totalCalorieUncertainty).toBeNull();
    expect(meal?.ranges.calibrated).toBe(false);
  });
  it("hashes object-key order deterministically and validates reproducibility metadata", () => {
    expect(digest({ b: 1, a: 2 })).toBe(digest({ a: 2, b: 1 }));
    expect(() => validateModel({ ...syntheticMetadata, promptSha256: "bad" })).toThrow();
  });
  it("maximum matching resolves coarse aliases without quantity matching", async () => {
    const d = structuredClone(syntheticDataset);
    for (const o of d.ontology) o.acceptedLabels.push("food");
    const r = await run(
      custom({
        status: "ok",
        raw: {
          version: 1,
          mainIngredientId: "a",
          ingredients: [
            { id: "a", label: "food", visibility: "visible", gramsRange: { low: 1, high: 2 } },
          ],
        },
        telemetry: syntheticTelemetry,
      }),
      d,
    );
    expect(r.aggregate.major.tp).toBe(5);
    expect(r.aggregate.weights.maeGrams).toBeGreaterThan(90);
  });
  it("empty denominator metrics stay null", async () => {
    const d = structuredClone(syntheticDataset);
    d.meals = d.meals.filter((m) => m.id === "empty");
    const r = await run(syntheticAdapter(), d);
    expect(r.aggregate.major.precision).toBeNull();
    expect(r.aggregate.major.recall).toBeNull();
    expect(r.aggregate.ranges.conditionalCoverage).toBeNull();
  });
});
