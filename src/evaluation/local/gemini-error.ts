const statuses = [
  "CANCELLED",
  "UNKNOWN",
  "INVALID_ARGUMENT",
  "DEADLINE_EXCEEDED",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED",
  "FAILED_PRECONDITION",
  "ABORTED",
  "OUT_OF_RANGE",
  "UNIMPLEMENTED",
  "INTERNAL",
  "UNAVAILABLE",
  "DATA_LOSS",
  "UNAUTHENTICATED",
] as const;
type CanonicalStatus = (typeof statuses)[number];
type Field =
  | "response-format"
  | "response-mime"
  | "response-schema"
  | "image"
  | "generation-options"
  | "model"
  | "request-envelope";
type ErrorClass =
  "authentication" | "quota" | "schema" | "model-availability" | "request" | "provider" | "unknown";
type BodyState = "read" | "missing" | "malformed" | "oversized" | "unreadable";

export type GeminiError = {
  body: BodyState;
  status: CanonicalStatus | null;
  code: number | null;
  field: Field | null;
  category: ErrorClass;
};

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function fieldCategory(value: unknown): Field | null {
  if (typeof value !== "string" || value.length > 256) return null;
  // Google may name a Proto field or its JSON equivalent. Never return the path.
  const field = value.replace(/_/g, "").toLowerCase();
  if (/^generationconfig\.responseformat(?:\.text)?$/.test(field)) return "response-format";
  if (/^generationconfig\.(?:responseformat\.text\.mimetype|responsemimetype)$/.test(field))
    return "response-mime";
  if (
    /^generationconfig\.(?:responseformat\.text\.schema|responsejsonschema|responseschema)(?:\.|\[|$)/.test(
      field,
    )
  )
    return "response-schema";
  if (/^contents\[\d+\]\.parts\[\d+\]\.inlinedata(?:\.(?:mimetype|data))?$/.test(field))
    return "image";
  if (
    /^generationconfig\.(?:thinkingconfig(?:\.thinkinglevel)?|candidatecount|maxoutputtokens|temperature|seed)$/.test(
      field,
    )
  )
    return "generation-options";
  if (field === "model") return "model";
  if (/^contents(?:\[\d+\](?:\.parts(?:\[\d+\](?:\.text)?)?)?)?$/.test(field))
    return "request-envelope";
  return null;
}

function knownField(details: unknown) {
  if (!Array.isArray(details)) return null;
  for (const detail of details) {
    if (
      !record(detail) ||
      detail["@type"] !== "type.googleapis.com/google.rpc.BadRequest" ||
      !Array.isArray(detail["fieldViolations"])
    )
      continue;
    for (const violation of detail["fieldViolations"]) {
      const field = record(violation) ? fieldCategory(violation["field"]) : null;
      if (field) return field;
    }
  }
  return null;
}

export function geminiError(httpStatus: number, body: BodyState, bytes?: Uint8Array): GeminiError {
  let error: Record<string, unknown> | undefined;
  if (body === "read" && bytes) {
    try {
      const envelope: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (record(envelope) && record(envelope["error"])) error = envelope["error"];
      else body = "malformed";
    } catch {
      body = "malformed";
    }
  }

  const status = statuses.find((item) => item === error?.["status"]) ?? null;
  const code =
    error?.["code"] === httpStatus && httpStatus >= 400 && httpStatus <= 599 ? httpStatus : null;
  const field = knownField(error?.["details"]);
  let category: ErrorClass = "unknown";
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    status === "UNAUTHENTICATED" ||
    status === "PERMISSION_DENIED"
  )
    category = "authentication";
  else if (httpStatus === 429 || status === "RESOURCE_EXHAUSTED") category = "quota";
  else if (field === "response-format" || field === "response-mime" || field === "response-schema")
    category = "schema";
  else if (field === "model" || status === "NOT_FOUND") category = "model-availability";
  else if (field || status === "INVALID_ARGUMENT" || status === "FAILED_PRECONDITION")
    category = "request";
  else if (httpStatus >= 500 && httpStatus <= 599) category = "provider";
  return { body, status, code, field, category };
}
