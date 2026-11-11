import type { SyntheticEvaluationMeal } from "@/domain/types";
/** Synthetic golden cases: one duplicate, one missed ingredient, one null range and one
 * negative meal. Scenario cost/latency are invented inputs, never provider measurements. */
export const SYNTHETIC_EVALUATION: SyntheticEvaluationMeal[] = [
  {
    id: "plated",
    evidence: "synthetic",
    truth: [
      { ontologyId: "rice", grams: 100 },
      { ontologyId: "chicken", grams: 150 },
    ],
    predictions: [
      { id: "a", ontologyId: "rice", visibility: "visible", gramsRange: { low: 80, high: 120 } },
      { id: "b", ontologyId: "rice", visibility: "visible", gramsRange: { low: 90, high: 100 } },
      { id: "c", ontologyId: "oil", visibility: "possible-hidden", gramsRange: null },
    ],
    scenario: { latencyMs: 1000, costMicrodollars: 1000, successfulLog: false },
  },
  {
    id: "vegetable",
    evidence: "synthetic",
    truth: [{ ontologyId: "broccoli", grams: 50 }],
    predictions: [{ id: "a", ontologyId: "broccoli", visibility: "visible", gramsRange: null }],
    scenario: { latencyMs: 2000, costMicrodollars: 2000, successfulLog: true },
  },
  {
    id: "negative",
    evidence: "synthetic",
    truth: [],
    predictions: [],
    scenario: { latencyMs: 3000, costMicrodollars: 3000, successfulLog: false },
  },
];
