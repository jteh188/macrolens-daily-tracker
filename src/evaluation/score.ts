import { scaleNutrients } from "../domain/nutrition";
import { quantityCalorieSpan } from "../domain/scan";
import type { ScanIngredientProposal } from "../domain/types";
import type {
  EvaluationDataset,
  EvaluationMeal,
  ValidatedAttempt,
  TruthIngredient,
} from "./contracts";
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export const ratio = (a: number, b: number) => (b ? a / b : null);
export const mean = (xs: number[]) =>
  ratio(
    xs.reduce((a, b) => a + b, 0),
    xs.length,
  );
export function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? ((s[Math.floor((s.length - 1) / 2)] ?? 0) + (s[Math.floor(s.length / 2)] ?? 0)) / 2
    : null;
}
export function percentile(xs: number[], q: number) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted.length ? (sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? null) : null;
}
export function scoreMeal(
  dataset: EvaluationDataset,
  meal: EvaluationMeal,
  attempt: ValidatedAttempt,
) {
  const predictions = [...(attempt.proposal?.ingredients ?? [])].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const truth = [...meal.truth].sort(
    (a, b) => Number(b.majorVisible) - Number(a.majorVisible) || a.id.localeCompare(b.id),
  );
  const candidates = (p: ScanIngredientProposal) =>
    dataset.ontology
      .filter((o) => o.acceptedLabels.some((l) => normalize(l) === normalize(p.label)))
      .map((o) => o.id);
  const compatible = (p: ScanIngredientProposal, t: TruthIngredient) =>
    candidates(p).includes(t.ontologyId) &&
    (p.visibility === "visible" ? t.visibility === "visible" : t.visibility === "hidden");
  // Maximum cardinality bipartite matching; major targets get first choice. No gram-based matching.
  const assigned = new Map<string, TruthIngredient>();
  function augment(t: TruthIngredient, seen: Set<string>): boolean {
    for (const p of predictions) {
      if (seen.has(p.id) || !compatible(p, t)) continue;
      seen.add(p.id);
      const old = assigned.get(p.id);
      if (!old || augment(old, seen)) {
        assigned.set(p.id, t);
        return true;
      }
    }
    return false;
  }
  for (const t of truth.filter((t) => t.visibility !== "ambiguous")) augment(t, new Set());
  const matchedTruth = new Set([...assigned.values()].map((t) => t.id));
  const visible = truth.filter((t) => t.visibility === "visible"),
    major = visible.filter((t) => t.majorVisible);
  const ambiguous = predictions.filter(
    (p) =>
      !assigned.has(p.id) &&
      truth.some((t) => t.visibility === "ambiguous" && candidates(p).includes(t.ontologyId)),
  );
  const falsePositives = predictions.filter(
    (p) => p.visibility === "visible" && !assigned.has(p.id) && !ambiguous.includes(p),
  ).length;
  const majorTP = major.filter((t) => matchedTruth.has(t.id)).length;
  const eligible = truth.filter((t) => t.weightEligible && t.visibility !== "ambiguous");
  const errors: number[] = [],
    relativeErrors: number[] = [],
    widths: number[] = [],
    relativeWidths: number[] = [],
    intervalScores: number[] = [];
  let covered = 0,
    matchedMass = 0,
    missingMass = 0,
    knownCalorieError = 0,
    knownTruthKcal = 0,
    missingHighCalorie = 0,
    unknownCalorieRows = 0,
    quantityEdits = 0;
  const sensitivity: { id: string; span: number; error: number }[] = [];
  for (const t of eligible) {
    const p = predictions.find((p) => assigned.get(p.id)?.id === t.id),
      r = p?.gramsRange;
    if (!r) {
      missingMass += t.grams;
      quantityEdits += p ? 1 : 0;
    } else {
      const midpoint = (r.low + r.high) / 2,
        error = Math.abs(midpoint - t.grams);
      errors.push(error);
      relativeErrors.push(error / t.grams);
      matchedMass += t.grams;
      const width = r.high - r.low;
      widths.push(width);
      relativeWidths.push(width / t.grams);
      covered += Number(r.low <= t.grams && t.grams <= r.high);
      intervalScores.push(width + 10 * Math.max(r.low - t.grams, t.grams - r.high, 0));
      quantityEdits += Number(error > Math.max(10, t.grams * 0.2));
    }
  }
  for (const t of truth.filter((t) => t.visibility !== "ambiguous")) {
    const p = predictions.find((p) => assigned.get(p.id)?.id === t.id),
      r = p?.gramsRange;
    if (!t.food || !t.weightEligible || (p && !r)) {
      unknownCalorieRows++;
      continue;
    }
    const kcal = scaleNutrients(t.food.per100g, t.grams).kcal;
    knownTruthKcal += kcal;
    if (!p && kcal >= 50) missingHighCalorie++;
    const error = scaleNutrients(
      t.food.per100g,
      Math.abs((r ? (r.low + r.high) / 2 : 0) - t.grams),
    ).kcal;
    knownCalorieError += error;
    if (p && r) {
      const span = quantityCalorieSpan(r, t.food);
      if (span !== null) sensitivity.push({ id: p.id, span, error });
    }
  }
  for (const p of predictions.filter((p) => !assigned.has(p.id) && !ambiguous.includes(p))) {
    const choices = candidates(p),
      o = choices.length === 1 ? dataset.ontology.find((o) => o.id === choices[0]) : null;
    if (!o?.food || !p.gramsRange) unknownCalorieRows++;
    else
      knownCalorieError += scaleNutrients(
        o.food.per100g,
        (p.gramsRange.low + p.gramsRange.high) / 2,
      ).kcal;
  }
  const additions = truth.filter(
    (t) => t.visibility !== "ambiguous" && !matchedTruth.has(t.id),
  ).length;
  const removals = predictions.filter((p) => !assigned.has(p.id) && !ambiguous.includes(p)).length;
  const mappingSearches = predictions.filter((p) => candidates(p).length !== 1).length;
  const topTwo = [...sensitivity]
    .sort((a, b) => b.span - a.span || a.id.localeCompare(b.id))
    .slice(0, 2);
  return {
    mealId: meal.id,
    split: meal.split,
    stratum: meal.stratum,
    failure: attempt.failure,
    visible: {
      tp: visible.filter((t) => matchedTruth.has(t.id)).length,
      fp: falsePositives,
      fn: visible.filter((t) => !matchedTruth.has(t.id)).length,
    },
    major: { tp: majorTP, fp: falsePositives, fn: major.length - majorTP },
    hidden: {
      truth: truth.filter((t) => t.visibility === "hidden").length,
      matched: truth.filter((t) => t.visibility === "hidden" && matchedTruth.has(t.id)).length,
      suggestions: predictions.filter((p) => p.visibility === "possible-hidden").length,
    },
    ambiguousPredictions: ambiguous.length,
    weights: {
      absoluteErrorsGrams: errors,
      relativeErrors,
      matchedTruthGrams: matchedMass,
      unestimatedTruthGrams: missingMass,
      eligible: eligible.length,
    },
    ranges: {
      covered,
      estimated: widths.length,
      eligible: eligible.length,
      widthsGrams: widths,
      relativeWidths,
      intervalScores80: intervalScores,
      calibrated: false,
    },
    calories: {
      knownAbsoluteErrorKcal: knownCalorieError,
      knownTruthKcal,
      knownCalorieWeightedRelativeError: ratio(knownCalorieError, knownTruthKcal),
      absoluteErrorKcal: unknownCalorieRows === 0 ? knownCalorieError : null,
      unknownRows: unknownCalorieRows,
      missingHighCalorie,
      highCalorieThresholdKcal: 50,
      quantityOnlySpans: sensitivity.map(({ id, span }) => ({ id, kcal: span })),
      totalCalorieUncertainty: null,
      topTwoQuantityPriorityErrorKcal: topTwo.reduce((n, p) => n + p.error, 0),
    },
    correctionProxy: {
      version: "actions-v1",
      additions,
      removals,
      quantityEdits,
      mappingSearches,
      count: additions + removals + quantityEdits + mappingSearches,
      estimatedSeconds:
        additions * 12 +
        removals * 4 +
        quantityEdits * 8 +
        mappingSearches * 15 +
        predictions.length,
      measured: false,
    },
    mainCorrect:
      meal.mainTruthId === null
        ? attempt.proposal?.mainIngredientId === null
        : assigned.get(attempt.proposal?.mainIngredientId ?? "")?.id === meal.mainTruthId,
    telemetry: attempt.telemetry,
  };
}
export type MealScore = ReturnType<typeof scoreMeal>;
export function aggregate(rows: MealScore[]) {
  const sum = (f: (r: MealScore) => number) => rows.reduce((n, r) => n + f(r), 0);
  const prf = (kind: "major" | "visible") => {
    const tp = sum((r) => r[kind].tp),
      fp = sum((r) => r[kind].fp),
      fn = sum((r) => r[kind].fn);
    return {
      tp,
      fp,
      fn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      f1: ratio(2 * tp, 2 * tp + fp + fn),
    };
  };
  const errors = rows.flatMap((r) => r.weights.absoluteErrorsGrams),
    relative = rows.flatMap((r) => r.weights.relativeErrors);
  const successful = sum((r) => Number(r.failure === null));
  const knownCosts = rows.flatMap((r) =>
    r.telemetry.cost.actualMicrodollars === null ? [] : [r.telemetry.cost.actualMicrodollars],
  );
  const costsComplete = knownCosts.length === rows.length;
  const billed = knownCosts.reduce((a, b) => a + b, 0),
    logs = sum((r) => Number(r.telemetry.usability.correctConfirmedLog));
  return {
    meals: rows.length,
    successfulScans: successful,
    requestSuccessRate: ratio(successful, rows.length),
    major: prf("major"),
    hidden: {
      truth: sum((r) => r.hidden.truth),
      matched: sum((r) => r.hidden.matched),
      suggestions: sum((r) => r.hidden.suggestions),
    },
    visible: prf("visible"),
    weights: {
      maeGrams: mean(errors),
      medianAbsoluteRelativeError: median(relative),
      massWeightedAbsoluteRelativeError: ratio(
        errors.reduce((a, b) => a + b, 0),
        sum((r) => r.weights.matchedTruthGrams),
      ),
      measuredRows: errors.length,
      unestimatedTruthGrams: sum((r) => r.weights.unestimatedTruthGrams),
    },
    ranges: {
      conditionalCoverage: ratio(
        sum((r) => r.ranges.covered),
        sum((r) => r.ranges.estimated),
      ),
      unconditionalCoverage: ratio(
        sum((r) => r.ranges.covered),
        sum((r) => r.ranges.eligible),
      ),
      meanWidthGrams: mean(rows.flatMap((r) => r.ranges.widthsGrams)),
      meanRelativeWidth: mean(rows.flatMap((r) => r.ranges.relativeWidths)),
      meanIntervalScore80: mean(rows.flatMap((r) => r.ranges.intervalScores80)),
      calibrated: false,
    },
    calories: {
      knownAbsoluteErrorKcal: sum((r) => r.calories.knownAbsoluteErrorKcal),
      knownTruthKcal: sum((r) => r.calories.knownTruthKcal),
      knownCalorieWeightedRelativeError: ratio(
        sum((r) => r.calories.knownAbsoluteErrorKcal),
        sum((r) => r.calories.knownTruthKcal),
      ),
      completeMeals: sum((r) => Number(r.calories.absoluteErrorKcal !== null)),
      missingHighCalorie: sum((r) => r.calories.missingHighCalorie),
      totalCalorieUncertainty: null,
    },
    corrections: {
      proxyCount: sum((r) => r.correctionProxy.count),
      meanEstimatedSeconds: mean(rows.map((r) => r.correctionProxy.estimatedSeconds)),
      measuredCorrectionCount: mean(
        rows.flatMap((r) =>
          r.telemetry.evidence !== "recorded-observation" ||
          r.telemetry.usability.correctionCount === null
            ? []
            : [r.telemetry.usability.correctionCount],
        ),
      ),
      confirmedEntries: logs,
      observedConfirmedEntries: sum((r) =>
        Number(
          r.telemetry.evidence === "recorded-observation" &&
            r.telemetry.usability.correctConfirmedLog,
        ),
      ),
      observedCorrectionRecords: sum((r) =>
        Number(
          r.telemetry.evidence === "recorded-observation" &&
            r.telemetry.usability.correctionCount !== null,
        ),
      ),
      syntheticScenarioCorrectionRecords: sum((r) =>
        Number(
          r.telemetry.evidence === "synthetic-scenario" &&
            r.telemetry.usability.correctionCount !== null,
        ),
      ),
      meanCaptureToConfirmedMs: mean(
        rows.flatMap((r) =>
          r.telemetry.evidence !== "recorded-observation" ||
          r.telemetry.usability.captureToConfirmedMs === null
            ? []
            : [r.telemetry.usability.captureToConfirmedMs],
        ),
      ),
    },
    latency: {
      p50Ms: percentile(
        rows.flatMap((r) =>
          r.telemetry.inferenceLatencyMs === null ? [] : [r.telemetry.inferenceLatencyMs],
        ),
        0.5,
      ),
      p95Ms: percentile(
        rows.flatMap((r) =>
          r.telemetry.inferenceLatencyMs === null ? [] : [r.telemetry.inferenceLatencyMs],
        ),
        0.95,
      ),
      meanMs: mean(
        rows.flatMap((r) =>
          r.telemetry.inferenceLatencyMs === null ? [] : [r.telemetry.inferenceLatencyMs],
        ),
      ),
      unknown: sum((r) => Number(r.telemetry.inferenceLatencyMs === null)),
    },
    cost: {
      unit: "microdollars",
      knownActual: billed,
      unknownActualRequests: rows.length - knownCosts.length,
      estimated: sum((r) => r.telemetry.cost.estimatedMicrodollars ?? 0),
      unknownEstimates: sum((r) => Number(r.telemetry.cost.estimatedMicrodollars === null)),
      reserved: sum((r) => r.telemetry.cost.reservedMicrodollars ?? 0),
      unknownReservations: sum((r) => Number(r.telemetry.cost.reservedMicrodollars === null)),
      actualPerSuccessfulScan: costsComplete ? ratio(billed, successful) : null,
      actualPerConfirmedEntry: costsComplete ? ratio(billed, logs) : null,
    },
    failureCounts: Object.fromEntries(
      [...new Set(rows.flatMap((r) => (r.failure ? [r.failure] : [])))]
        .sort()
        .map((k) => [k, rows.filter((r) => r.failure === k).length]),
    ),
  };
}
