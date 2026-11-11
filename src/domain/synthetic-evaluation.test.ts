import { describe, expect, it } from "vitest";
import { scoreSyntheticMeals } from "./synthetic-evaluation";
import { SYNTHETIC_EVALUATION } from "@/data/synthetic-evaluation";

const fixture = () => structuredClone(SYNTHETIC_EVALUATION);
describe("synthetic-only offline evaluator", () => {
  it("matches frozen golden counts, exposes omissions/null ranges and counts failure costs", () => {
    const result = scoreSyntheticMeals(fixture());
    expect(result).toMatchObject({
      evidence: "synthetic-only; no real model accuracy or measured cost/latency",
      tp: 2,
      fp: 1,
      fn: 1,
      precision: 2 / 3,
      recall: 2 / 3,
      weightMaeGrams: 0,
      intervalCount: 1,
      conditionalCoverage: 1,
      unconditionalCoverage: 1 / 3,
      meanIntervalWidthGrams: 40,
      meanIntervalScore80: 40,
      hiddenSuggestions: 1,
      scenarioCostPerSuccessfulLogUsd: 0.006,
      scenarioLatencyP95Ms: 3000,
    });
    expect(result.missingEstimatedMassFraction).toBeCloseTo(2 / 3);
  });
  it("is deterministic under input reorder, never mutates labels and penalizes narrow wrong ranges", () => {
    const input = fixture();
    const original = structuredClone(input);
    expect(scoreSyntheticMeals([...input].reverse())).toEqual(scoreSyntheticMeals(input));
    input[0]!.predictions.reverse();
    expect(scoreSyntheticMeals(input)).toEqual(scoreSyntheticMeals(original));
    input[0]!.predictions.find((r) => r.id === "a")!.gramsRange = { low: 120, high: 130 };
    const result = scoreSyntheticMeals(input);
    expect(result.meanIntervalScore80).toBe(210);
    expect(result.weightMaeGrams).toBe(25);
    expect(result.unconditionalCoverage).toBe(0);
    expect(original).toEqual(fixture());
  });
  it("keeps undefined metrics null and zero successes distinct from zero cost", () => {
    const negative = fixture()[2]!;
    const result = scoreSyntheticMeals([negative]);
    expect(result.precision).toBeNull();
    expect(result.recall).toBeNull();
    expect(result.scenarioCostPerSuccessfulLogUsd).toBeNull();
    expect(result.conditionalCoverage).toBeNull();
  });
  it("rejects mislabeled real evidence, invalid numbers, duplicates and invalid intervals", () => {
    const cases = [
      (m: ReturnType<typeof fixture>) => {
        Object.assign(m[0]!, { evidence: "real" });
      },
      (m: ReturnType<typeof fixture>) => {
        m[0]!.truth.push(m[0]!.truth[0]!);
      },
      (m: ReturnType<typeof fixture>) => {
        m[0]!.predictions.push(m[0]!.predictions[0]!);
      },
      (m: ReturnType<typeof fixture>) => {
        m[0]!.scenario.costMicrodollars = NaN;
      },
      (m: ReturnType<typeof fixture>) => {
        m[0]!.predictions[0]!.gramsRange = { low: 2, high: 1 };
      },
    ];
    for (const change of cases) {
      const input = fixture();
      change(input);
      expect(() => scoreSyntheticMeals(input)).toThrow();
    }
    expect(() => scoreSyntheticMeals([])).toThrow();
  });
});
