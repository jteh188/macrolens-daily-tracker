import type { Food } from "../domain/types";
import { foodProblem, pickFood } from "../domain/food";
import type {
  EvaluationDataset,
  EvaluationMeal,
  TruthIngredient,
  ModelMetadata,
  AttemptTelemetry,
} from "./contracts";
export class EvaluationInputError extends Error {
  constructor() {
    super("invalid-evaluation-input");
  }
}
const bad = (): never => {
  throw new EvaluationInputError();
};
export const object = (v: unknown, keys: string[]): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return bad();
  if (Object.keys(v).sort().join() !== [...keys].sort().join()) return bad();
  return Object.fromEntries(Object.entries(v));
};
export const text = (v: unknown, max = 120): string =>
  typeof v === "string" && v.length > 0 && v.length <= max && v.trim() === v ? v : bad();
export const identity = (v: unknown): string => {
  const s = text(v, 80);
  return /^[a-zA-Z0-9_-]+$/.test(s) ? s : bad();
};
export const number = (v: unknown, max = 1e12): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : bad();
export const integer = (v: unknown, max = 1e12): number => {
  const n = number(v, max);
  return Number.isSafeInteger(n) ? n : bad();
};
export const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : bad());
export const list = (v: unknown, max = 100): unknown[] =>
  Array.isArray(v) && v.length <= max ? v : bad();
export function oneOf<T extends string>(v: unknown, values: readonly T[]): T {
  const found = values.find((x) => x === v);
  return found ?? bad();
}
export const hash = (v: unknown): string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : bad();
const isFood = (v: unknown): v is Food => foodProblem(v) === null;
const food = (v: unknown): Food | null => {
  if (v === null) return null;
  if (!isFood(v)) return bad();
  text(v.name);
  if (v.brand !== undefined) text(v.brand);
  for (const n of Object.values(v.per100g)) number(n, 1e6);
  return pickFood(v);
};
const date = (v: unknown): string => {
  const s = text(v);
  if (
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s.slice(0, 10)
  )
    return bad();
  return s;
};
const unique = (items: string[]) => {
  if (new Set(items).size !== items.length) bad();
  return items;
};
const range = (v: unknown) => {
  if (v === null) return null;
  const r = object(v, ["low", "high"]);
  const low = number(r["low"], 100000),
    high = number(r["high"], 100000);
  if (low > high || high === 0) return bad();
  return { low, high };
};
function truth(v: unknown): TruthIngredient {
  const r = object(v, [
    "id",
    "ontologyId",
    "visibility",
    "majorVisible",
    "grams",
    "weightEligible",
    "preparation",
    "food",
    "weighing",
  ]);
  const w = object(r["weighing"], ["method", "resolutionGrams", "recordRef", "allocationRange"]);
  const row: TruthIngredient = {
    id: identity(r["id"]),
    ontologyId: identity(r["ontologyId"]),
    visibility: oneOf(r["visibility"], ["visible", "hidden", "ambiguous"]),
    majorVisible: bool(r["majorVisible"]),
    grams: number(r["grams"], 100000),
    weightEligible: bool(r["weightEligible"]),
    preparation: oneOf(r["preparation"], ["raw", "cooked", "as-served"]),
    food: food(r["food"]),
    weighing: {
      method: oneOf(w["method"], ["synthetic", "direct", "allocation", "excluded"]),
      resolutionGrams: number(w["resolutionGrams"], 100000),
      recordRef: identity(w["recordRef"]),
      allocationRange: range(w["allocationRange"]),
    },
  };
  if (
    row.grams <= 0 ||
    (row.majorVisible && row.visibility !== "visible") ||
    (row.weightEligible && row.weighing.method === "excluded")
  )
    return bad();
  if (
    row.weighing.allocationRange &&
    (row.grams < row.weighing.allocationRange.low || row.grams > row.weighing.allocationRange.high)
  )
    return bad();
  return row;
}
function meal(v: unknown): EvaluationMeal {
  const r = object(v, [
    "id",
    "split",
    "stratum",
    "groups",
    "asset",
    "provenance",
    "consent",
    "labelReview",
    "mainTruthId",
    "truth",
  ]);
  const g = object(r["groups"], ["recipeFamily", "batch", "session", "nearDuplicate"]),
    a = object(r["asset"], ["kind", "id", "sha256", "width", "height", "bytes"]),
    p = object(r["provenance"], ["source", "licenseRef", "acquiredDate"]),
    c = object(r["consent"], [
      "recordRef",
      "version",
      "purpose",
      "providerIds",
      "expiresAt",
      "withdrawn",
    ]),
    l = object(r["labelReview"], ["annotators", "adjudicated"]);
  const m: EvaluationMeal = {
    id: identity(r["id"]),
    split: oneOf(r["split"], ["development", "calibration", "test"]),
    stratum: identity(r["stratum"]),
    groups: {
      recipeFamily: identity(g["recipeFamily"]),
      batch: identity(g["batch"]),
      session: identity(g["session"]),
      nearDuplicate: identity(g["nearDuplicate"]),
    },
    asset: {
      kind: oneOf(a["kind"], ["synthetic-no-image", "sanitized-photo"]),
      id: identity(a["id"]),
      sha256: a["sha256"] === null ? null : hash(a["sha256"]),
      width: a["width"] === null ? null : integer(a["width"], 4096),
      height: a["height"] === null ? null : integer(a["height"], 4096),
      bytes: a["bytes"] === null ? null : integer(a["bytes"], 1048576),
    },
    provenance: {
      source: oneOf(p["source"], ["synthetic", "owned", "volunteer"]),
      licenseRef: identity(p["licenseRef"]),
      acquiredDate: date(p["acquiredDate"]),
    },
    consent: {
      recordRef: identity(c["recordRef"]),
      version: identity(c["version"]),
      purpose: oneOf(c["purpose"], ["evaluation"]),
      providerIds: unique(list(c["providerIds"], 30).map(identity)),
      expiresAt: date(c["expiresAt"]),
      withdrawn: bool(c["withdrawn"]),
    },
    labelReview: { annotators: integer(l["annotators"], 100), adjudicated: bool(l["adjudicated"]) },
    mainTruthId: r["mainTruthId"] === null ? null : identity(r["mainTruthId"]),
    truth: list(r["truth"], 30).map(truth),
  };
  unique(m.truth.map((t) => t.id));
  unique(m.truth.map((t) => `${t.visibility}_${t.ontologyId}`));
  if (
    m.mainTruthId !== null &&
    !m.truth.some((t) => t.id === m.mainTruthId && t.visibility === "visible")
  )
    return bad();
  if (
    !m.labelReview.adjudicated ||
    m.labelReview.annotators < 1 ||
    m.consent.withdrawn ||
    m.consent.providerIds.length === 0
  )
    return bad();
  if (
    m.asset.kind === "synthetic-no-image" &&
    [m.asset.sha256, m.asset.width, m.asset.height, m.asset.bytes].some((x) => x !== null)
  )
    return bad();
  if (
    m.asset.kind === "sanitized-photo" &&
    (!m.asset.sha256 ||
      !m.asset.width ||
      !m.asset.height ||
      !m.asset.bytes ||
      m.asset.width * m.asset.height > 1048576)
  )
    return bad();
  return m;
}
export function validateDataset(value: unknown): EvaluationDataset {
  const d = object(value, [
    "version",
    "id",
    "evidence",
    "ontologyVersion",
    "preprocessingVersion",
    "ontology",
    "meals",
  ]);
  if (d["version"] !== 1) return bad();
  const result: EvaluationDataset = {
    version: 1,
    id: identity(d["id"]),
    evidence: oneOf(d["evidence"], ["synthetic", "labeled-photo"]),
    ontologyVersion: identity(d["ontologyVersion"]),
    preprocessingVersion: identity(d["preprocessingVersion"]),
    ontology: list(d["ontology"], 200).map((v) => {
      const o = object(v, ["id", "acceptedLabels", "food"]);
      const acceptedLabels = unique(list(o["acceptedLabels"], 30).map((x) => text(x)));
      if (!acceptedLabels.length) return bad();
      return { id: identity(o["id"]), acceptedLabels, food: food(o["food"]) };
    }),
    meals: list(d["meals"]).map(meal),
  };
  if (!result.meals.length || !result.ontology.length) return bad();
  unique(result.ontology.map((o) => o["id"]));
  unique(result.meals.map((m) => m.id));
  unique(result.meals.map((m) => m.asset.id));
  const groups = new Map<string, string>();
  for (const m of result.meals) {
    for (const [kind, id] of [
      ...Object.entries(m.groups),
      ...(m.asset.sha256 ? [["image-sha256", m.asset.sha256]] : []),
    ]) {
      const key = `${kind}:${id}`,
        previous = groups.get(key);
      if (previous && previous !== m.split) return bad();
      groups.set(key, m.split);
    }
    for (const t of m.truth) {
      if (!result.ontology.some((o) => o["id"] === t.ontologyId)) return bad();
      if (t.weighing.method === "allocation" && t.weightEligible && !t.weighing.allocationRange)
        return bad();
      if (
        result.evidence === "labeled-photo" &&
        (t.weighing.method === "synthetic" ||
          t.weighing.resolutionGrams <= 0 ||
          (t.food !== null && !t.food.source))
      )
        return bad();
    }
    if (
      (result.evidence === "synthetic") !== (m.asset.kind === "synthetic-no-image") ||
      (result.evidence === "synthetic") !== (m.provenance.source === "synthetic")
    )
      return bad();
  }
  return result;
}
export function validateModel(value: unknown): ModelMetadata {
  const r = object(value, [
    "id",
    "providerId",
    "revision",
    "evidence",
    "promptSha256",
    "schemaSha256",
    "preprocessingVersion",
    "runtimeRef",
    "hardwareRef",
    "licenseOrTermsRef",
    "tariffRef",
    "artifactSha256s",
    "temperature",
    "seed",
    "maxOutputTokens",
  ]);
  return {
    id: identity(r["id"]),
    providerId: identity(r["providerId"]),
    revision: text(r["revision"]),
    evidence: oneOf(r["evidence"], ["synthetic", "recorded-model"]),
    promptSha256: hash(r["promptSha256"]),
    schemaSha256: hash(r["schemaSha256"]),
    preprocessingVersion: identity(r["preprocessingVersion"]),
    runtimeRef: identity(r["runtimeRef"]),
    hardwareRef: identity(r["hardwareRef"]),
    licenseOrTermsRef: identity(r["licenseOrTermsRef"]),
    tariffRef: identity(r["tariffRef"]),
    artifactSha256s: unique(list(r["artifactSha256s"], 20).map(hash)),
    temperature: number(r["temperature"], 2),
    seed: r["seed"] === null ? null : integer(r["seed"]),
    maxOutputTokens: integer(r["maxOutputTokens"], 16384) || bad(),
  };
}
export function validateTelemetry(value: unknown): AttemptTelemetry {
  const r = object(value, ["evidence", "inferenceLatencyMs", "cost", "usability"]),
    c = object(r["cost"], ["estimatedMicrodollars", "reservedMicrodollars", "actualMicrodollars"]),
    u = object(r["usability"], ["correctionCount", "captureToConfirmedMs", "correctConfirmedLog"]);
  const telemetry: AttemptTelemetry = {
    evidence: oneOf(r["evidence"], ["synthetic-scenario", "recorded-observation"]),
    inferenceLatencyMs:
      r["inferenceLatencyMs"] === null ? null : number(r["inferenceLatencyMs"], 3600000),
    cost: {
      estimatedMicrodollars:
        c["estimatedMicrodollars"] === null ? null : integer(c["estimatedMicrodollars"]),
      reservedMicrodollars:
        c["reservedMicrodollars"] === null ? null : integer(c["reservedMicrodollars"]),
      actualMicrodollars:
        c["actualMicrodollars"] === null ? null : integer(c["actualMicrodollars"]),
    },
    usability: {
      correctionCount: u["correctionCount"] === null ? null : integer(u["correctionCount"], 10000),
      captureToConfirmedMs:
        u["captureToConfirmedMs"] === null ? null : number(u["captureToConfirmedMs"], 86400000),
      correctConfirmedLog: bool(u["correctConfirmedLog"]),
    },
  };
  if (
    telemetry.usability.correctConfirmedLog !==
    (telemetry.usability.captureToConfirmedMs !== null)
  )
    return bad();
  return telemetry;
}
