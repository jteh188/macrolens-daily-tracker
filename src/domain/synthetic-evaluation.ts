import type { SyntheticEvaluationMeal } from "./types";

const safeNumber = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1e12;
const identity = (s: string) => typeof s === "string" && /^[a-z0-9_-]{1,80}$/.test(s);
/** Offline, synthetic-only scorer; no model imports or inference route. Matching uses frozen
 * ontology IDs (not a model's claimed nutrition). Truth rows aggregate repeated ingredients.
 * Exact identity one-to-one matching in ID order; duplicate predictions are false positives. */
export function scoreSyntheticMeals(meals: SyntheticEvaluationMeal[]) {
  if (!Array.isArray(meals) || !meals.length || meals.length > 100)
    throw new Error("Choose 1–100 synthetic meals.");
  let tp = 0,
    fp = 0,
    fn = 0,
    matchedWeight = 0,
    truthWeight = 0,
    missingWeight = 0;
  let absoluteError = 0,
    weightEstimates = 0,
    covered = 0,
    intervalCount = 0,
    intervalWidth = 0,
    intervalScore = 0;
  let suggestions = 0,
    costs = 0,
    successes = 0;
  const latencies: number[] = [],
    percentages: number[] = [];
  const mealIds = new Set<string>();
  for (const meal of meals) {
    if (
      meal.evidence !== "synthetic" ||
      !identity(meal.id) ||
      mealIds.has(meal.id) ||
      !Array.isArray(meal.truth) ||
      !Array.isArray(meal.predictions) ||
      meal.truth.length > 30 ||
      meal.predictions.length > 30
    )
      throw new Error("Invalid synthetic meal manifest.");
    mealIds.add(meal.id);
    if (
      !meal.scenario ||
      !safeNumber(meal.scenario.latencyMs) ||
      !Number.isSafeInteger(meal.scenario.costMicrodollars) ||
      !safeNumber(meal.scenario.costMicrodollars) ||
      typeof meal.scenario.successfulLog !== "boolean"
    )
      throw new Error("Invalid synthetic scenario.");
    costs += meal.scenario.costMicrodollars;
    successes += Number(meal.scenario.successfulLog);
    latencies.push(meal.scenario.latencyMs);
    const truth = new Map<string, number>();
    for (const row of meal.truth) {
      if (
        !identity(row.ontologyId) ||
        truth.has(row.ontologyId) ||
        !safeNumber(row.grams) ||
        row.grams <= 0 ||
        row.grams > 100_000
      )
        throw new Error("Invalid or duplicate truth label.");
      truth.set(row.ontologyId, row.grams);
      truthWeight += row.grams;
    }
    const predictedIds = new Set<string>();
    for (const row of meal.predictions) {
      if (
        !identity(row.id) ||
        predictedIds.has(row.id) ||
        (row.ontologyId !== null && !identity(row.ontologyId)) ||
        !["visible", "possible-hidden"].includes(row.visibility)
      )
        throw new Error("Invalid prediction identity.");
      predictedIds.add(row.id);
      const r = row.gramsRange;
      if (
        r !== null &&
        (!safeNumber(r.low) ||
          !safeNumber(r.high) ||
          r.high <= 0 ||
          r.high > 100_000 ||
          r.low > r.high)
      )
        throw new Error("Invalid interval.");
    }
    for (const row of [...meal.predictions].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    )) {
      if (row.visibility === "possible-hidden") {
        suggestions++;
        continue;
      }
      const grams = row.ontologyId === null ? undefined : truth.get(row.ontologyId);
      if (grams === undefined) {
        fp++;
        continue;
      }
      tp++;
      truth.delete(row.ontologyId!);
      const range = row.gramsRange;
      if (range) {
        const error = Math.abs((range.low + range.high) / 2 - grams);
        absoluteError += error;
        percentages.push(error / grams);
        matchedWeight += grams;
        weightEstimates++;
        const width = range.high - range.low;
        covered += Number(grams >= range.low && grams <= range.high);
        intervalCount++;
        intervalWidth += width;
        intervalScore += width + 10 * Math.max(range.low - grams, grams - range.high, 0);
      } else missingWeight += grams;
    }
    fn += truth.size;
    missingWeight += [...truth.values()].reduce((a, b) => a + b, 0);
  }
  const divide = (n: number, d: number) => (d ? n / d : null);
  const percentile = (values: number[], p: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return null;
    if (p === 0.5 && sorted.length % 2 === 0)
      return (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
    return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? null;
  };
  return {
    evidence: "synthetic-only; no real model accuracy or measured cost/latency" as const,
    meals: meals.length,
    tp,
    fp,
    fn,
    visibleTruthCount: tp + fn,
    precision: divide(tp, tp + fp),
    recall: divide(tp, tp + fn),
    f1: divide(2 * tp, 2 * tp + fp + fn),
    weightEstimateCount: weightEstimates,
    weightMaeGrams: divide(absoluteError, weightEstimates),
    medianAbsolutePercentageError: percentile(percentages, 0.5),
    massWeightedAbsoluteError: divide(absoluteError, matchedWeight),
    missingEstimatedMassFraction: divide(missingWeight, truthWeight),
    intervalCount,
    covered,
    conditionalCoverage: divide(covered, intervalCount),
    unconditionalCoverage: divide(covered, tp + fn),
    meanIntervalWidthGrams: divide(intervalWidth, intervalCount),
    meanIntervalScore80: divide(intervalScore, intervalCount),
    conditionalCalibrationGap80: intervalCount ? covered / intervalCount - 0.8 : null,
    hiddenSuggestions: suggestions,
    scenarioLatencyP50Ms: percentile(latencies, 0.5),
    scenarioLatencyP95Ms: percentile(latencies, 0.95),
    scenarioSuccessfulLogs: successes,
    scenarioCostPerSuccessfulLogUsd: successes ? costs / 1e6 / successes : null,
  };
}
