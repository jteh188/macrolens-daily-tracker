import { it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseRecordedAdapter, readEvaluationJson } from "./records";
import { syntheticDataset, syntheticMetadata, syntheticTelemetry } from "./fixtures";
import { evaluateDataset } from "./runner";
const envelope = () => ({
  version: 1,
  model: { ...syntheticMetadata, evidence: "recorded-model" },
  records: [
    {
      mealId: "empty",
      attempt: {
        status: "ok",
        raw: { version: 1, mainIngredientId: null, ingredients: [] },
        telemetry: { ...structuredClone(syntheticTelemetry), evidence: "recorded-observation" },
      },
    },
  ],
});
it("replays independently recorded outputs through the same metrics contract", async () => {
  const d = structuredClone(syntheticDataset);
  d.evidence = "labeled-photo";
  d.meals = d.meals.filter((m) => m.id === "empty");
  for (const m of d.meals) {
    m.asset = {
      kind: "sanitized-photo",
      id: "photo-private-ref",
      sha256: "a".repeat(64),
      width: 32,
      height: 32,
      bytes: 100,
    };
    m.provenance = {
      source: "owned",
      licenseRef: "private-consent-ref",
      acquiredDate: "2030-01-01",
    };
  }
  const report = await evaluateDataset(d, parseRecordedAdapter(envelope()), {
    recordedAt: "2030-01-02T00:00:00Z",
  });
  expect(report.evidence).toBe("labeled-photo");
  expect(report.aggregate.requestSuccessRate).toBe(1);
  expect(report.disclaimer).toContain("independent review");
  expect(JSON.stringify(report)).not.toContain("private-consent-ref");
});
it("rejects duplicate recorded meal operations", () => {
  const e = envelope();
  e.records.push(...e.records);
  expect(() => parseRecordedAdapter(e)).toThrow("invalid-evaluation-input");
});
it("rejects synthetic observation telemetry in recorded runs", () => {
  const e = envelope();
  const r = e.records[0];
  if (!r) throw Error("fixture");
  r.attempt.telemetry.evidence = "synthetic-scenario";
  expect(() => parseRecordedAdapter(e)).toThrow();
});
it("never reads URL inputs and bounds local JSON reads", () => {
  expect(() => readEvaluationJson("https://example.invalid/photo")).toThrow(
    "invalid-evaluation-input",
  );
  const dir = mkdtempSync(path.join(tmpdir(), "m38-records-"));
  try {
    const file = path.join(dir, "input.json");
    writeFileSync(file, '{"version":1}');
    expect(readEvaluationJson(file)).toEqual({ version: 1 });
    writeFileSync(file, Buffer.alloc(2 * 1024 * 1024 + 1));
    expect(() => readEvaluationJson(file)).toThrow();
    writeFileSync(file, "not-json");
    expect(() => readEvaluationJson(file)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
