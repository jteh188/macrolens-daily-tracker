import type { Food } from "../domain/types";
import type {
  EvaluationDataset,
  EvaluationAdapter,
  AdapterAttempt,
  ModelMetadata,
  AttemptTelemetry,
} from "./contracts";
import { digest } from "./runner";
const food = (id: string, kcal: number): Food => ({
  id,
  name: id,
  per100g: { kcal, protein: 0, carbs: 0, fat: 0 },
  defaultServingGrams: 100,
  isCustom: true,
});
const rice = food("rice", 130),
  oil = food("oil", 884),
  chicken = food("chicken", 165);
const meal = (
  id: string,
  rows: { id: string; food: Food; grams: number; hidden?: boolean }[],
): EvaluationDataset["meals"][number] => ({
  id,
  split: "development",
  stratum: rows.length ? "mixed" : "negative",
  groups: { recipeFamily: id, batch: id, session: id, nearDuplicate: id },
  asset: { kind: "synthetic-no-image", id, sha256: null, width: null, height: null, bytes: null },
  provenance: { source: "synthetic", licenseRef: "synthetic-v1", acquiredDate: "2030-01-01" },
  consent: {
    recordRef: "synthetic-no-person",
    version: "v1",
    purpose: "evaluation",
    providerIds: ["synthetic"],
    expiresAt: "2035-01-01",
    withdrawn: false,
  },
  labelReview: { annotators: 1, adjudicated: true },
  mainTruthId: rows.find((r) => !r.hidden)?.id ?? null,
  truth: rows.map((r) => ({
    id: r.id,
    ontologyId: r.food.id,
    visibility: r.hidden ? "hidden" : "visible",
    majorVisible: !r.hidden,
    grams: r.grams,
    weightEligible: true,
    preparation: "as-served",
    food: r.food,
    weighing: {
      method: "synthetic",
      resolutionGrams: 1,
      recordRef: "synthetic-record",
      allocationRange: null,
    },
  })),
});
export const syntheticDataset: EvaluationDataset = {
  version: 1,
  id: "synthetic-contract-v1",
  evidence: "synthetic",
  ontologyVersion: "food-alias-v1",
  preprocessingVersion: "m37-strict-v1",
  ontology: [rice, oil, chicken].map((f) => ({ id: f.id, acceptedLabels: [f.id], food: f })),
  meals: [
    meal("rice-oil", [
      { id: "rice", food: rice, grams: 150 },
      { id: "oil", food: oil, grams: 10, hidden: true },
    ]),
    meal("chicken", [{ id: "chicken", food: chicken, grams: 100 }]),
    meal("empty", []),
    meal("missing-range", [{ id: "rice", food: rice, grams: 100 }]),
    meal("duplicate", [{ id: "rice", food: rice, grams: 100 }]),
    meal("failure", [{ id: "chicken", food: chicken, grams: 100 }]),
  ],
};
export const syntheticTelemetry: AttemptTelemetry = {
  evidence: "synthetic-scenario",
  inferenceLatencyMs: 120,
  cost: { estimatedMicrodollars: 200, reservedMicrodollars: 300, actualMicrodollars: 150 },
  usability: { correctionCount: null, captureToConfirmedMs: null, correctConfirmedLog: false },
};
export const syntheticMetadata: ModelMetadata = {
  id: "synthetic-reference",
  providerId: "synthetic",
  revision: "hand-authored-v1",
  evidence: "synthetic",
  promptSha256: digest("m3-v1"),
  schemaSha256: digest("ScanProposal-v1"),
  preprocessingVersion: "m37-strict-v1",
  runtimeRef: "offline-replay-v1",
  hardwareRef: "not-inference",
  licenseOrTermsRef: "synthetic-v1",
  tariffRef: "scenario-only",
  artifactSha256s: [],
  temperature: 0,
  seed: 3101,
  maxOutputTokens: 2048,
};
export function syntheticAdapter(variant: "reference" | "stress" = "reference"): EvaluationAdapter {
  return {
    mode: "synthetic",
    metadata: { ...syntheticMetadata, id: `synthetic-${variant}` },
    async evaluate(input) {
      const m = syntheticDataset.meals.find((m) => m.id === input.mealId);
      if (!m) return { status: "missing-record", telemetry: structuredClone(syntheticTelemetry) };
      if (variant === "stress" && m.id === "failure")
        return { status: "timeout", telemetry: structuredClone(syntheticTelemetry) };
      const ingredients = m.truth
        .filter((t) => variant === "reference" || t.visibility !== "hidden")
        .map((t) => ({
          id: t.id,
          label: t.ontologyId,
          visibility: t.visibility === "hidden" ? "possible-hidden" : "visible",
          gramsRange:
            variant === "stress" && m.id === "missing-range"
              ? null
              : { low: t.grams * 0.9, high: t.grams * 1.1 },
        }));
      if (variant === "stress" && m.id === "duplicate")
        ingredients.push({
          id: "extra",
          label: "rice",
          visibility: "visible",
          gramsRange: { low: 90, high: 110 },
        });
      const raw = { version: 1, mainIngredientId: m.mainTruthId, ingredients };
      return { status: "ok", raw, telemetry: structuredClone(syntheticTelemetry) };
    },
  };
}
/** Offline record replay only; it does not load images or instantiate inference providers. */
export function recordedAdapter(
  metadata: ModelMetadata,
  records: ReadonlyMap<string, AdapterAttempt>,
): EvaluationAdapter {
  return {
    mode: "recorded",
    metadata: structuredClone(metadata),
    async evaluate(input) {
      return structuredClone(
        records.get(input.mealId) ?? {
          status: "missing-record",
          telemetry: {
            ...syntheticTelemetry,
            evidence: "recorded-observation",
            inferenceLatencyMs: null,
            cost: {
              estimatedMicrodollars: null,
              reservedMicrodollars: null,
              actualMicrodollars: null,
            },
          },
        },
      );
    },
  };
}
