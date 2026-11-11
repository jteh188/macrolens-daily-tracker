import { createHash } from "node:crypto";
import { parseScanProposal } from "../domain/scan";
import type {
  AdapterAttempt,
  AttemptTelemetry,
  EvaluationAdapter,
  Failure,
  ValidatedAttempt,
} from "./contracts";
import {
  validateDataset,
  validateModel,
  validateTelemetry,
  EvaluationInputError,
} from "./validation";
import { aggregate, scoreMeal } from "./score";
export const digest = (value: unknown): string =>
  createHash("sha256").update(canonical(value)).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const emptyTelemetry = (synthetic: boolean): AttemptTelemetry => ({
  evidence: synthetic ? "synthetic-scenario" : "recorded-observation",
  inferenceLatencyMs: null,
  cost: { estimatedMicrodollars: null, reservedMicrodollars: null, actualMicrodollars: null },
  usability: { correctionCount: null, captureToConfirmedMs: null, correctConfirmedLog: false },
});
export async function evaluateDataset(
  rawDataset: unknown,
  adapter: EvaluationAdapter,
  options?: { timeoutMs?: number; recordedAt: string },
) {
  const dataset = validateDataset(rawDataset),
    model = validateModel(adapter.metadata),
    timeoutMs = options?.timeoutMs ?? 1000,
    recordedAt = options?.recordedAt ?? "2030-01-01T00:00:00Z";
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000 ||
    !Number.isFinite(Date.parse(recordedAt))
  )
    throw new EvaluationInputError();
  const synthetic = dataset.evidence === "synthetic";
  if (!synthetic && !options) throw new EvaluationInputError();
  if (
    synthetic !== (adapter.mode === "synthetic") ||
    synthetic !== (model.evidence === "synthetic") ||
    model.preprocessingVersion !== dataset.preprocessingVersion
  )
    throw new EvaluationInputError();
  for (const meal of dataset.meals)
    if (
      !meal.consent.providerIds.includes(model.providerId) ||
      Date.parse(meal.consent.expiresAt) <= Date.parse(recordedAt)
    )
      throw new EvaluationInputError();
  const rows: ReturnType<typeof scoreMeal>[] = [];
  for (const meal of [...dataset.meals].sort((a, b) => a.id.localeCompare(b.id))) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt: ValidatedAttempt = {
      proposal: null,
      failure: null,
      telemetry: emptyTelemetry(synthetic),
    };
    try {
      const result = await Promise.race([
        Promise.resolve().then(() =>
          adapter.evaluate(
            { mealId: meal.id, asset: { ...meal.asset }, promptVersion: "m3-v1" },
            controller.signal,
          ),
        ),
        new Promise<AdapterAttempt>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("deadline"));
          }, timeoutMs);
        }),
      ]);
      try {
        attempt.telemetry = validateTelemetry(result.telemetry);
        if ((attempt.telemetry.evidence === "synthetic-scenario") !== synthetic)
          throw new EvaluationInputError();
      } catch {
        attempt.failure = "invalid-telemetry";
        attempt.telemetry = emptyTelemetry(synthetic);
      }
      if (!attempt.failure) {
        if (result.status === "ok") {
          attempt.proposal = parseScanProposal(result.raw);
          if (!attempt.proposal) attempt.failure = "invalid-output";
        } else {
          const allowed: Failure[] = ["unavailable", "cancelled", "timeout", "missing-record"];
          attempt.failure = allowed.find((x) => x === result.status) ?? "invalid-output";
        }
      }
      if (attempt.failure) {
        attempt.proposal = null;
        attempt.telemetry.usability = {
          correctionCount: null,
          captureToConfirmedMs: null,
          correctConfirmedLog: false,
        };
      }
    } catch {
      attempt.failure = controller.signal.aborted ? "timeout" : "adapter-exception";
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
    rows.push(scoreMeal(dataset, meal, attempt));
  }
  return {
    version: 1,
    evidence: dataset.evidence,
    disclaimer: synthetic
      ? "SYNTHETIC SCENARIOS ONLY — NOT MODEL ACCURACY, OBSERVED LATENCY OR BILLED COST"
      : "Recorded model outputs; label provenance and collection authorization require independent review.",
    datasetId: dataset.id,
    datasetSha256: digest(dataset),
    model,
    recordedAt: recordedAt,
    aggregate: aggregate(rows),
    slices: {
      split: Object.fromEntries(
        [...new Set(rows.map((r) => r.split))]
          .sort()
          .map((k) => [k, aggregate(rows.filter((r) => r.split === k))]),
      ),
      stratum: Object.fromEntries(
        [...new Set(rows.map((r) => r.stratum))]
          .sort()
          .map((k) => [k, aggregate(rows.filter((r) => r.stratum === k))]),
      ),
    },
    meals: rows,
  };
}
