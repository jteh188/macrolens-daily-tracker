import type { Food, ScanProposal } from "../domain/types";
export type Evidence = "synthetic" | "labeled-photo";
export type Split = "development" | "calibration" | "test";
export interface OntologyItem {
  id: string;
  acceptedLabels: string[];
  food: Food | null;
}
export interface TruthIngredient {
  id: string;
  ontologyId: string;
  visibility: "visible" | "hidden" | "ambiguous";
  majorVisible: boolean;
  grams: number;
  weightEligible: boolean;
  preparation: "raw" | "cooked" | "as-served";
  food: Food | null;
  weighing: {
    method: "synthetic" | "direct" | "allocation" | "excluded";
    resolutionGrams: number;
    recordRef: string;
    allocationRange: { low: number; high: number } | null;
  };
}
export interface EvaluationMeal {
  id: string;
  split: Split;
  stratum: string;
  groups: { recipeFamily: string; batch: string; session: string; nearDuplicate: string };
  asset: {
    kind: "synthetic-no-image" | "sanitized-photo";
    id: string;
    sha256: string | null;
    width: number | null;
    height: number | null;
    bytes: number | null;
  };
  provenance: {
    source: "synthetic" | "owned" | "volunteer";
    licenseRef: string;
    acquiredDate: string;
  };
  consent: {
    recordRef: string;
    version: string;
    purpose: "evaluation";
    providerIds: string[];
    expiresAt: string;
    withdrawn: boolean;
  };
  labelReview: { annotators: number; adjudicated: boolean };
  mainTruthId: string | null;
  truth: TruthIngredient[];
}
export interface EvaluationDataset {
  version: 1;
  id: string;
  evidence: Evidence;
  ontologyVersion: string;
  preprocessingVersion: string;
  ontology: OntologyItem[];
  meals: EvaluationMeal[];
}
export interface ModelMetadata {
  id: string;
  providerId: string;
  revision: string;
  evidence: "synthetic" | "recorded-model";
  promptSha256: string;
  schemaSha256: string;
  preprocessingVersion: string;
  runtimeRef: string;
  hardwareRef: string;
  licenseOrTermsRef: string;
  tariffRef: string;
  artifactSha256s: string[];
  temperature: number;
  seed: number | null;
  maxOutputTokens: number;
}
export interface AttemptTelemetry {
  evidence: "synthetic-scenario" | "recorded-observation";
  inferenceLatencyMs: number | null;
  cost: {
    estimatedMicrodollars: number | null;
    reservedMicrodollars: number | null;
    actualMicrodollars: number | null;
  };
  usability: {
    correctionCount: number | null;
    captureToConfirmedMs: number | null;
    correctConfirmedLog: boolean;
  };
}
export type AdapterAttempt =
  | { status: "ok"; raw: unknown; telemetry: AttemptTelemetry }
  | {
      status: "unavailable" | "cancelled" | "timeout" | "missing-record";
      telemetry: AttemptTelemetry;
    };
/** Intentionally contains neither labels, nutrient snapshots, consent identities nor weights. */
export interface BlindEvaluationInput {
  mealId: string;
  asset: EvaluationMeal["asset"];
  promptVersion: "m3-v1";
}
/** Offline only. Future real API output must be collected under separate approval, then replayed. */
export interface EvaluationAdapter {
  readonly mode: "synthetic" | "recorded";
  readonly metadata: ModelMetadata;
  evaluate(input: BlindEvaluationInput, signal: AbortSignal): Promise<AdapterAttempt>;
}
export type Failure =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "missing-record"
  | "adapter-exception"
  | "invalid-output"
  | "invalid-telemetry";
export interface ValidatedAttempt {
  proposal: ScanProposal | null;
  failure: Failure | null;
  telemetry: AttemptTelemetry;
}
