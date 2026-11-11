import { digest, evaluateDataset } from "./runner";
import { validateDataset, EvaluationInputError } from "./validation";
import { aggregate, mean, percentile } from "./score";
import type { MealScore } from "./score";
import { mealClusters } from "./groups";
export type EvaluationReport = Awaited<ReturnType<typeof evaluateDataset>>;
function differences(a: MealScore[], b: MealScore[]) {
  const left = aggregate(a),
    right = aggregate(b),
    delta = (x: number | null, y: number | null) => (x === null || y === null ? null : y - x);
  const joined = a.flatMap((x) => {
    const y = b.find((y) => y.mealId === x.mealId);
    return y ? [{ a: x, b: y }] : [];
  });
  const caloriePairs = joined.filter(
    (p) => p.a.calories.absoluteErrorKcal !== null && p.b.calories.absoluteErrorKcal !== null,
  );
  const humanPairs = joined.filter(
    (p) =>
      p.a.telemetry.evidence === "recorded-observation" &&
      p.b.telemetry.evidence === "recorded-observation",
  );
  const observedCounts = humanPairs.flatMap((p) => {
    const x = p.a.telemetry.usability.correctionCount,
      y = p.b.telemetry.usability.correctionCount;
    return x !== null && y !== null ? [y - x] : [];
  });
  const observedTimes = humanPairs.flatMap((p) => {
    const x = p.a.telemetry.usability.captureToConfirmedMs,
      y = p.b.telemetry.usability.captureToConfirmedMs;
    return x !== null && y !== null ? [y - x] : [];
  });
  return {
    metrics: {
      visibleF1: delta(left.visible.f1, right.visible.f1),
      majorF1: delta(left.major.f1, right.major.f1),
      requestSuccessRate: delta(left.requestSuccessRate, right.requestSuccessRate),
      unconditionalCoverage: delta(
        left.ranges.unconditionalCoverage,
        right.ranges.unconditionalCoverage,
      ),
      conditionalWeightMaeGrams: delta(left.weights.maeGrams, right.weights.maeGrams),
      completePairMeanCalorieAbsoluteErrorKcal: mean(
        caloriePairs.flatMap((p) => {
          const x = p.a.calories.absoluteErrorKcal,
            y = p.b.calories.absoluteErrorKcal;
          return x !== null && y !== null ? [y - x] : [];
        }),
      ),
      proxyEstimatedSeconds: mean(
        joined.map(
          (p) => p.b.correctionProxy.estimatedSeconds - p.a.correctionProxy.estimatedSeconds,
        ),
      ),
      observedCorrectionCount: mean(observedCounts),
      observedCaptureToConfirmedMs: mean(observedTimes),
    },
    support: {
      meals: a.length,
      completeCaloriePairs: caloriePairs.length,
      observedCorrectionPairs: observedCounts.length,
      observedConfirmedTimePairs: observedTimes.length,
      syntheticTelemetryPairs: joined.filter(
        (p) =>
          p.a.telemetry.evidence === "synthetic-scenario" &&
          p.b.telemetry.evidence === "synthetic-scenario",
      ).length,
      leftWeightRows: left.weights.measuredRows,
      rightWeightRows: right.weights.measuredRows,
    },
    left,
    right,
  };
}
/** Compare only reports produced by this runner, on exactly the same frozen dataset/contract. */
export function compareEvaluations(
  rawDataset: unknown,
  left: EvaluationReport,
  right: EvaluationReport,
  options: { seed?: number; resamples?: number } = {},
) {
  const dataset = validateDataset(rawDataset),
    hash = digest(dataset),
    seed = options.seed ?? 3101,
    resamples = options.resamples ?? 2000;
  if (
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !Number.isSafeInteger(resamples) ||
    resamples < 100 ||
    resamples > 5000 ||
    left.datasetSha256 !== hash ||
    right.datasetSha256 !== hash ||
    left.evidence !== dataset.evidence ||
    right.evidence !== dataset.evidence ||
    left.model.id === right.model.id ||
    left.model.promptSha256 !== right.model.promptSha256 ||
    left.model.schemaSha256 !== right.model.schemaSha256 ||
    left.model.preprocessingVersion !== right.model.preprocessingVersion
  )
    throw new EvaluationInputError();
  const ids = dataset.meals.map((m) => m.id).sort();
  for (const report of [left, right])
    if (
      report.meals
        .map((m) => m.mealId)
        .sort()
        .join() !== ids.join() ||
      new Set(report.meals.map((m) => m.mealId)).size !== ids.length
    )
      throw new EvaluationInputError();
  const clusters = mealClusters(dataset.meals),
    point = differences(left.meals, right.meals);
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const samples = new Map<string, number[]>();
  for (const k of Object.keys(point.metrics)) samples.set(k, []);
  for (let i = 0; i < resamples; i++) {
    const sampledIds = clusters.flatMap(
      () => clusters[Math.floor(random() * clusters.length)] ?? [],
    );
    const select = (rows: MealScore[]) =>
      sampledIds.flatMap((id) => {
        const row = rows.find((r) => r.mealId === id);
        return row ? [row] : [];
      });
    const deltas = differences(select(left.meals), select(right.meals)).metrics;
    for (const [key, value] of Object.entries(deltas))
      if (value !== null) samples.get(key)?.push(value);
  }
  const uncertainty = Object.fromEntries(
    [...samples].map(([k, values]) => [
      k,
      {
        low: clusters.length >= 2 ? percentile(values, 0.025) : null,
        high: clusters.length >= 2 ? percentile(values, 0.975) : null,
        definedResamples: values.length,
      },
    ]),
  );
  return {
    version: 1,
    evidence: dataset.evidence,
    notice:
      dataset.evidence === "synthetic"
        ? "SYNTHETIC COMPARISON — NOT MODEL ACCURACY OR OBSERVED HUMAN EFFORT"
        : "Recorded comparison; collection/label provenance still requires audit.",
    datasetSha256: hash,
    direction: "right-minus-left",
    modelIds: [left.model.id, right.model.id],
    point,
    perMeal: [...ids].map((id) => ({
      mealId: id,
      ...differences(
        left.meals.filter((m) => m.mealId === id),
        right.meals.filter((m) => m.mealId === id),
      ),
    })),
    uncertainty: {
      method: "paired-connected-meal-group-percentile-bootstrap",
      confidence: 0.95,
      seed,
      resamples,
      clusters: clusters.length,
      intervals: uncertainty,
      warning:
        "Exploratory with a small pilot; not population proof or calibrated quantity/calorie uncertainty. Conditional metrics may have unequal support.",
    },
    separateUncertainty: {
      quantityRangesCalibrated: false,
      totalCalorieUncertainty: null,
      labelAllocationUncertaintyPropagated: false,
    },
  };
}
