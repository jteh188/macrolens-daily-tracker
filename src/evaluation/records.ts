import { openSync, closeSync, fstatSync, readSync } from "node:fs";
import {
  object,
  identity,
  list,
  oneOf,
  validateModel,
  validateTelemetry,
  EvaluationInputError,
} from "./validation";
import { recordedAdapter } from "./fixtures";
import type { AdapterAttempt } from "./contracts";
/** Bounded offline JSON input, never a photo loader or URL fetcher. */
export function readEvaluationJson(file: string): unknown {
  if (/^[a-z]+:\/\//i.test(file)) throw new EvaluationInputError();
  const cap = 2 * 1024 * 1024,
    fd = openSync(file, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > cap) throw new EvaluationInputError();
    const buffer = Buffer.alloc(cap + 1);
    let offset = 0,
      n = 0;
    do {
      n = readSync(fd, buffer, offset, buffer.length - offset, null);
      offset += n;
    } while (n > 0 && offset < buffer.length);
    if (offset > cap) throw new EvaluationInputError();
    try {
      return JSON.parse(buffer.subarray(0, offset).toString("utf8"));
    } catch {
      throw new EvaluationInputError();
    }
  } finally {
    closeSync(fd);
  }
}
export function parseRecordedAdapter(value: unknown) {
  const envelope = object(value, ["version", "model", "records"]);
  if (envelope["version"] !== 1) throw new EvaluationInputError();
  const metadata = validateModel(envelope["model"]);
  if (metadata.evidence !== "recorded-model") throw new EvaluationInputError();
  const records = new Map<string, AdapterAttempt>();
  for (const value of list(envelope["records"])) {
    const row = object(value, ["mealId", "attempt"]),
      mealId = identity(row["mealId"]);
    if (records.has(mealId)) throw new EvaluationInputError();
    const raw = row["attempt"];
    if (!raw || typeof raw !== "object" || !("status" in raw)) throw new EvaluationInputError();
    const status = oneOf(raw.status, [
      "ok",
      "unavailable",
      "cancelled",
      "timeout",
      "missing-record",
    ]);
    const attempt = object(
      raw,
      status === "ok" ? ["status", "raw", "telemetry"] : ["status", "telemetry"],
    );
    const telemetry = validateTelemetry(attempt["telemetry"]);
    if (telemetry.evidence !== "recorded-observation") throw new EvaluationInputError();
    records.set(
      mealId,
      status === "ok" ? { status, raw: attempt["raw"], telemetry } : { status, telemetry },
    );
  }
  return recordedAdapter(metadata, records);
}
