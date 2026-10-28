/**
 * USDA FoodData Central (FDC) — pure validation and normalization.
 * Shared by the server functions (authoritative) and tests. No I/O, no clock, no secrets.
 *
 * Mapping (see README "USDA mapping"). Nutrients are matched by FDC nutrient id
 * (full format `nutrient.id`) or legacy nutrient number (abridged/search `number`/`nutrientNumber`),
 * never by array position or name. All four macro values are per 100 g of the food.
 *
 *   kcal    1008 (#208 "Energy", KCAL) → 2048 (#958 Atwater Specific, KCAL) → 2047 (#957 Atwater General, KCAL)
 *   protein 1003 (#203, G)
 *   fat     1004 (#204 Total lipid, G) → 1085 (#298 Total fat NLEA, G)
 *   carbs   1005 (#205 by difference, G) → 1050 (#205.2 by summation, G)
 *
 * The first candidate present with an amount wins; energy representations are never added,
 * kJ (1062/#268) is never used. A present candidate with an unsupported unit, a negative or
 * non-finite amount, or conflicting duplicate amounts rejects the record. Missing ≠ zero:
 * an absent amount falls through to the next candidate; an explicit 0 is valid.
 *
 * Branded foods are per 100 g only when servingSizeUnit is grams (g/GRM); a volume basis
 * (ml/MLT) or unknown basis is rejected — millilitres are never assumed to be grams.
 * Default serving: Branded gram serving size when unambiguous, otherwise 100 g.
 */
import type { Food, FoodSource, Nutrients, UsdaDataType } from "./types";
import { USDA_DATA_TYPES } from "./types";

export const USDA_PAGE_SIZE = 20;
export const USDA_MAX_PAGE = 50;
export const USDA_QUERY_MIN = 2;
export const USDA_QUERY_MAX = 100;
export type UsdaTypeFilter = "all" | UsdaDataType;

export const usdaRecordUrl = (fdcId: number) =>
  `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`;

export type UsdaErrorKind =
  | "invalid-query"
  | "missing-key"
  | "key-rejected"
  | "rate-limited"
  | "timeout"
  | "unavailable"
  | "bad-response"
  | "not-found"
  | "offline";

export const USDA_ERROR_MESSAGES: Record<UsdaErrorKind, string> = {
  "invalid-query": `Enter ${USDA_QUERY_MIN}–${USDA_QUERY_MAX} characters to search USDA.`,
  "missing-key":
    "USDA search isn't set up yet: the app owner needs to add a USDA API key. Example foods, My foods and manual entry still work.",
  "key-rejected":
    "USDA rejected this app's API key. The app owner needs to check it. Local foods and manual entry still work.",
  "rate-limited":
    "Too many USDA searches right now. Wait a minute and try again, or use local foods or manual entry.",
  timeout: "USDA took too long to respond. Try again in a moment.",
  unavailable: "USDA FoodData Central is unavailable right now. Try again later.",
  "bad-response": "USDA sent a response MacroLens couldn't read. Try again later.",
  "not-found": "USDA no longer has this food. Pick another result.",
  offline:
    "You're offline. USDA search needs an internet connection — Example foods, My foods and manual entry still work.",
};

/**
 * Fixed, allowlisted diagnostic codes saying WHERE a USDA request failed. They are chosen by
 * code paths, never derived from exception messages, payloads, queries, headers or keys, so
 * they are safe to show in the UI as a support reference.
 */
export const USDA_DIAG_CODES = {
  /** Browser: the server-function call itself threw (transport or uncaught server error). */
  TRN: "server function call failed",
  /** Browser: the server function returned something that isn't a USDA result. */
  RES: "unexpected server function result",
  /** Server: the handler threw before producing a result. */
  SRV: "server handler exception",
  INP: "input rejected by server validation",
  KEY: "API key not configured on the server",
  AUTH: "upstream rejected the API key",
  THR: "per-instance request throttle",
  CDN: "cooldown after upstream 429",
  RL: "upstream HTTP 429",
  NF: "upstream HTTP 404",
  UPS: "upstream non-success HTTP status",
  RDR: "upstream redirect (not followed)",
  NET: "upstream fetch threw (network/runtime)",
  TMO: "upstream request timed out",
  LEN: "declared response size over cap",
  BIG: "streamed response size over cap",
  BDY: "reading the response body failed",
  JSN: "response body is not JSON",
  SHP: "response JSON has an unexpected shape",
  IDM: "response is for a different fdcId",
  TYP: "unsupported USDA data type",
  DSC: "record has no description",
  SRC: "detail provenance doesn't match the selected result",
  OFF: "browser reports offline",
} as const;
export type UsdaDiagCode = keyof typeof USDA_DIAG_CODES;

export const isUsdaDiagCode = (v: unknown): v is UsdaDiagCode =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(USDA_DIAG_CODES, v);
const isHttpStatus = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 100 && v <= 599;

/** `code`/`status` are optional diagnostics; `status` is only ever a numeric HTTP status. */
export type UsdaFailure = { ok: false; kind: UsdaErrorKind; code?: UsdaDiagCode; status?: number };

export const usdaFailure = (
  kind: UsdaErrorKind,
  code: UsdaDiagCode,
  status?: number,
): UsdaFailure =>
  isHttpStatus(status) ? { ok: false, kind, code, status } : { ok: false, kind, code };

const ERROR_KINDS = new Set<string>(Object.keys(USDA_ERROR_MESSAGES));

/**
 * Re-validate a failure that crossed the server-function boundary: unknown kinds become
 * "unavailable", and anything other than an allowlisted code / numeric HTTP status is dropped.
 */
export function sanitizeFailure(raw: unknown): UsdaFailure {
  if (!raw || typeof raw !== "object") return usdaFailure("unavailable", "RES");
  const r = raw as { kind?: unknown; code?: unknown; status?: unknown };
  const kind =
    typeof r.kind === "string" && ERROR_KINDS.has(r.kind) ? (r.kind as UsdaErrorKind) : null;
  if (!kind) return usdaFailure("unavailable", "RES");
  if (!isUsdaDiagCode(r.code)) return { ok: false, kind };
  return usdaFailure(kind, r.code, r.status as number | undefined);
}

/** Short support reference, e.g. "D-UPS-502" (D = details, S = search). Never contains user data. */
export function usdaReference(op: "S" | "D", f: Pick<UsdaFailure, "code" | "status">): string {
  const code = isUsdaDiagCode(f.code) ? f.code : "UNK";
  return isHttpStatus(f.status) ? `${op}-${code}-${f.status}` : `${op}-${code}`;
}

export interface UsdaSearchItem {
  fdcId: number;
  description: string;
  brand?: string;
  dataType: UsdaDataType;
}
export type UsdaSearchResult =
  | {
      ok: true;
      items: UsdaSearchItem[];
      page: number;
      totalPages: number;
      totalHits: number;
    }
  | UsdaFailure;

export type UsdaDetailResult =
  | { ok: true; status: "complete"; food: Food }
  | {
      ok: true;
      status: "incomplete";
      fdcId: number;
      description: string;
      dataType: UsdaDataType;
      problems: string[];
    }
  | UsdaFailure;

export interface UsdaSearchInput {
  query: string;
  page: number;
  dataType: UsdaTypeFilter;
}

/** Loosely-typed upstream JSON object: every field we read is optional and unknown. */
interface Raw {
  query?: unknown;
  page?: unknown;
  dataType?: unknown;
  foods?: unknown;
  fdcId?: unknown;
  description?: unknown;
  brandName?: unknown;
  brandOwner?: unknown;
  totalHits?: unknown;
  totalPages?: unknown;
  nutrient?: unknown;
  id?: unknown;
  number?: unknown;
  nutrientNumber?: unknown;
  nutrientId?: unknown;
  unitName?: unknown;
  amount?: unknown;
  value?: unknown;
  servingSize?: unknown;
  servingSizeUnit?: unknown;
  foodNutrients?: unknown;
}
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object";
export const isUsdaDataType = (v: unknown): v is UsdaDataType =>
  typeof v === "string" && (USDA_DATA_TYPES as readonly string[]).includes(v);
export const isFdcId = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** Trim + bounds check. Returns null when invalid. Never throws. */
export function parseSearchInput(raw: unknown): UsdaSearchInput | null {
  if (!isObj(raw) || typeof raw.query !== "string") return null;
  const query = raw.query.trim().replace(/\s+/g, " ");
  if (query.length < USDA_QUERY_MIN || query.length > USDA_QUERY_MAX) return null;
  const page = raw.page === undefined ? 1 : raw.page;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > USDA_MAX_PAGE)
    return null;
  const dataType = raw.dataType === undefined ? "all" : raw.dataType;
  if (dataType !== "all" && !isUsdaDataType(dataType)) return null;
  return { query, page, dataType };
}

/** Request body for POST /foods/search; Experimental is always excluded. */
export const searchRequestBody = (i: UsdaSearchInput) => ({
  query: i.query,
  pageSize: USDA_PAGE_SIZE,
  pageNumber: i.page,
  dataType: i.dataType === "all" ? [...USDA_DATA_TYPES] : [i.dataType],
});

const cleanText = (v: unknown, max = 200): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim().replace(/\s+/g, " ");
  return t ? t.slice(0, max).trim() : undefined;
};

export function normalizeSearch(json: unknown, page: number): UsdaSearchResult {
  if (!isObj(json) || !Array.isArray(json.foods)) return usdaFailure("bad-response", "SHP");
  const items: UsdaSearchItem[] = [];
  for (const f of json.foods.slice(0, USDA_PAGE_SIZE)) {
    if (!isObj(f) || !isFdcId(f.fdcId) || !isUsdaDataType(f.dataType)) continue;
    const description = cleanText(f.description);
    if (!description) continue;
    const brand = cleanText(f.brandName) ?? cleanText(f.brandOwner);
    items.push({ fdcId: f.fdcId, description, dataType: f.dataType, ...(brand ? { brand } : {}) });
  }
  const totalHits = isFdcId(json.totalHits) || json.totalHits === 0 ? json.totalHits : 0;
  const rawPages = typeof json.totalPages === "number" && json.totalPages > 0 ? json.totalPages : 1;
  const totalPages = Math.max(1, Math.min(Math.floor(rawPages), USDA_MAX_PAGE));
  return { ok: true, items, page, totalPages, totalHits: totalHits as number };
}

type Unit = "kcal" | "g";
interface Target {
  key: keyof Nutrients;
  label: string;
  unit: Unit;
  /** [nutrient id, legacy number] in precedence order. */
  candidates: Array<[number, string]>;
}
export const NUTRIENT_MAP: readonly Target[] = [
  {
    key: "kcal",
    label: "calories",
    unit: "kcal",
    candidates: [
      [1008, "208"],
      [2048, "958"],
      [2047, "957"],
    ],
  },
  { key: "protein", label: "protein", unit: "g", candidates: [[1003, "203"]] },
  {
    key: "carbs",
    label: "carbohydrate",
    unit: "g",
    candidates: [
      [1005, "205"],
      [1050, "205.2"],
    ],
  },
  {
    key: "fat",
    label: "fat",
    unit: "g",
    candidates: [
      [1004, "204"],
      [1085, "298"],
    ],
  },
];

const NUMBER_TO_ID = new Map(NUTRIENT_MAP.flatMap((t) => t.candidates.map(([id, n]) => [n, id])));

interface Reading {
  amount: unknown;
  unit: unknown;
}

/** Group readings by nutrient id, accepting full (`nutrient.id`) and abridged (`number`) shapes. */
function readings(list: unknown[]): Map<number, Reading[]> {
  const out = new Map<number, Reading[]>();
  for (const fn of list) {
    if (!isObj(fn)) continue;
    let id: number | undefined;
    let unit: unknown;
    if (isObj(fn.nutrient)) {
      if (isFdcId(fn.nutrient.id)) id = fn.nutrient.id;
      else if (typeof fn.nutrient.number === "string") id = NUMBER_TO_ID.get(fn.nutrient.number);
      unit = fn.nutrient.unitName;
    } else {
      const num = typeof fn.number === "string" ? fn.number : fn.nutrientNumber;
      if (isFdcId(fn.nutrientId)) id = fn.nutrientId;
      else if (typeof num === "string") id = NUMBER_TO_ID.get(num);
      unit = fn.unitName;
    }
    if (id === undefined) continue;
    const amount = fn.amount !== undefined ? fn.amount : fn.value;
    const arr = out.get(id) ?? [];
    arr.push({ amount, unit });
    out.set(id, arr);
  }
  return out;
}

const unitOk = (u: unknown, want: Unit) =>
  typeof u === "string" && (want === "kcal" ? u.toLowerCase() === "kcal" : u.toLowerCase() === "g");

export function mapNutrients(
  foodNutrients: unknown,
): { ok: true; per100g: Nutrients } | { ok: false; problems: string[] } {
  if (!Array.isArray(foodNutrients)) return { ok: false, problems: ["no nutrient data"] };
  const byId = readings(foodNutrients);
  const problems: string[] = [];
  const per100g = {} as Nutrients;
  for (const t of NUTRIENT_MAP) {
    let found = false;
    for (const [id] of t.candidates) {
      const rs = (byId.get(id) ?? []).filter((r) => r.amount !== null && r.amount !== undefined);
      if (rs.length === 0) continue; // missing → next candidate (missing is not zero)
      if (rs.some((r) => !unitOk(r.unit, t.unit))) {
        problems.push(`${t.label} uses an unsupported unit`);
      } else if (rs.some((r) => typeof r.amount !== "number" || !Number.isFinite(r.amount))) {
        problems.push(`${t.label} is not a valid number`);
      } else if (rs.some((r) => (r.amount as number) < 0)) {
        problems.push(`${t.label} is negative`);
      } else if (new Set(rs.map((r) => r.amount)).size > 1) {
        problems.push(`${t.label} has conflicting values`);
      } else {
        per100g[t.key] = rs[0]!.amount as number;
      }
      found = true;
      break;
    }
    if (!found) problems.push(`${t.label} is missing`);
  }
  return problems.length ? { ok: false, problems } : { ok: true, per100g };
}

const GRAM_UNITS = new Set(["g", "grm", "gram", "grams"]);

/** Normalize a /food/{fdcId} response into a complete Food snapshot or an explained incompletion. */
export function normalizeDetail(
  json: unknown,
  expectedFdcId: number,
  retrievedAt: number,
): UsdaDetailResult {
  if (!isObj(json)) return usdaFailure("bad-response", "SHP");
  if (json.fdcId !== expectedFdcId) return usdaFailure("bad-response", "IDM");
  if (!isUsdaDataType(json.dataType)) return usdaFailure("not-found", "TYP");
  const dataType = json.dataType;
  const description = cleanText(json.description);
  if (!description) return usdaFailure("bad-response", "DSC");
  const problems: string[] = [];
  let servingGrams = 100;
  if (dataType === "Branded") {
    const unit = typeof json.servingSizeUnit === "string" ? json.servingSizeUnit.toLowerCase() : "";
    if (!GRAM_UNITS.has(unit)) {
      problems.push(
        unit
          ? `values are per 100 ${unit} (a volume or non-gram basis), not per 100 g`
          : "the label basis (grams or millilitres) is not stated",
      );
    } else if (
      typeof json.servingSize === "number" &&
      Number.isFinite(json.servingSize) &&
      json.servingSize > 0 &&
      json.servingSize <= 5000
    ) {
      servingGrams = json.servingSize;
    }
  }
  const mapped = mapNutrients(json.foodNutrients);
  if (!mapped.ok) problems.push(...mapped.problems);
  if (problems.length || !mapped.ok)
    return {
      ok: true,
      status: "incomplete",
      fdcId: expectedFdcId,
      description,
      dataType,
      problems,
    };
  const brand = cleanText(json.brandName) ?? cleanText(json.brandOwner);
  const source: FoodSource = { provider: "usda", fdcId: expectedFdcId, dataType, retrievedAt };
  const food: Food = {
    id: `usda:${expectedFdcId}`,
    name: description,
    ...(brand ? { brand } : {}),
    per100g: mapped.per100g,
    defaultServingGrams: servingGrams,
    source,
  };
  return { ok: true, status: "complete", food };
}
