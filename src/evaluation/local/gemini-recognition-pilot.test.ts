// @vitest-environment node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { localCameraFixture } from "../../../gateway/tools/local-image-fixtures.mjs";
import { inspectScanProposal } from "../../domain/scan";
import { syntheticDataset, syntheticTelemetry } from "../fixtures";
import { scoreMeal } from "../score";
import { geminiFlatContractRequest } from "./gemini-flat-contract";
import {
  GEMINI_RECOGNITION_PROMPT,
  inspectGeminiRecognitionPilotResponse,
  prepareGeminiRecognitionPilot,
} from "./gemini-recognition-pilot";
import { sanitizeLocalFile } from "./sanitize";

const rice = { id: "a", label: "rice", visibility: "visible", gramsRange: null };
const proposal = { version: 1, mainIngredientId: "a", ingredients: [rice] };
const envelope = (text: string) =>
  Buffer.from(
    JSON.stringify({
      candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text }] } }],
    }),
  );
const inspect = (value: unknown) =>
  inspectGeminiRecognitionPilotResponse(envelope(JSON.stringify(value)));

it("reproduces a blinded synthetic request and rejects unverified images", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m315-")));
  let jpeg: Uint8Array | undefined;
  try {
    const source = path.join(root, "synthetic.jpg");
    writeFileSync(source, await localCameraFixture(6), { mode: 0o600 });
    const sanitized = await sanitizeLocalFile(source, {
      node: process.execPath,
      script: path.resolve("gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
    });
    jpeg = sanitized.jpeg;
    const asset = {
      sha256: createHash("sha256").update(jpeg).digest("hex"),
      bytes: jpeg.length,
      width: sanitized.width,
      height: sanitized.height,
      privateLabel: "ground-truth-canary",
      privateGrams: 987654,
    };
    const request = prepareGeminiRecognitionPilot(jpeg, asset);
    if (!request) throw new Error("Synthetic request rejected");
    expect(request.sha256).toBe("7ce24fcf9fc5aebc30e62feb4ad440506ddc88946f04d8bfca72a4a0efb9c4d0");
    const wire = JSON.parse(request.body);
    expect(wire.contents).toEqual([
      {
        role: "user",
        parts: [
          { text: GEMINI_RECOGNITION_PROMPT },
          { inlineData: { mimeType: "image/jpeg", data: Buffer.from(jpeg).toString("base64") } },
        ],
      },
    ]);
    expect(request.body).not.toMatch(/ground-truth-canary|987654|tools|cachedContent/);
    const { responseJsonSchema, ...settings } = wire.generationConfig;
    expect(settings).toEqual({ responseMimeType: "application/json", maxOutputTokens: 512 });
    expect(responseJsonSchema.properties.ingredients.items.required).toEqual(Object.keys(rice));
    expect(responseJsonSchema.properties.ingredients.items.properties.gramsRange).toEqual({
      type: "null",
    });
    expect(prepareGeminiRecognitionPilot(jpeg, { ...asset, width: asset.width + 1 })).toBeNull();
    expect(prepareGeminiRecognitionPilot(jpeg, { ...asset, sha256: "0".repeat(64) })).toBeNull();
    const truncated = jpeg.subarray(0, jpeg.length - 1);
    expect(
      prepareGeminiRecognitionPilot(truncated, {
        ...asset,
        bytes: truncated.length,
        sha256: createHash("sha256").update(truncated).digest("hex"),
      }),
    ).toBeNull();
  } finally {
    jpeg?.fill(0);
    rmSync(root, { recursive: true });
  }
});

it("requires all strict nonempty row fields and reuses existing scoring", () => {
  const priorFields =
    geminiFlatContractRequest().generationConfig.responseJsonSchema.properties.ingredients.items
      .properties;
  expect(Object.keys(priorFields)).toEqual(["id"]);
  expect(inspectScanProposal({ ...proposal, ingredients: [{ id: "a" }] })).toBe(
    "ingredient-schema",
  );
  const result = inspect(proposal);
  expect(result).toMatchObject({ diagnostic: "valid-ingredients", outcome: "accepted" });
  const meal = syntheticDataset.meals[0];
  if (result.outcome !== "accepted" || !meal) throw new Error("Missing accepted synthetic row");
  const score = scoreMeal(syntheticDataset, meal, {
    proposal: result.proposal,
    failure: null,
    telemetry: syntheticTelemetry,
  });
  expect(score.visible).toEqual({ tp: 1, fp: 0, fn: 0 });
  expect(score.hidden).toEqual({ truth: 1, matched: 0, suggestions: 0 });
  expect(score.mainCorrect).toBe(true);
  expect(score.weights.absoluteErrorsGrams).toEqual([]);
});

it("accepts abstention and classifies malformed, oversized and unsupported output", () => {
  expect(inspect({ version: 1, mainIngredientId: null, ingredients: [] })).toMatchObject({
    diagnostic: "valid-empty",
    outcome: "accepted",
  });
  expect(inspectGeminiRecognitionPilotResponse(envelope("{"))).toEqual({
    diagnostic: "json-syntax",
    outcome: "rejected",
  });
  expect(inspectGeminiRecognitionPilotResponse(Buffer.from("{}"))).toEqual({
    diagnostic: "provider-envelope",
    outcome: "rejected",
  });
  expect(inspectGeminiRecognitionPilotResponse(new Uint8Array(65537))).toEqual({
    diagnostic: "response-size",
    outcome: "rejected",
  });
  expect(inspect({ ...proposal, ingredients: [{ ...rice, fdcId: 123 }] })).toEqual({
    diagnostic: "unsupported-nutrition",
    outcome: "rejected",
  });
  expect(inspect({ ...proposal, ingredients: [{ ...rice, calories: 200 }] })).toEqual({
    diagnostic: "unsupported-nutrition",
    outcome: "rejected",
  });
  expect(
    inspect({ ...proposal, ingredients: [{ ...rice, gramsRange: { low: 1, high: 2 } }] }),
  ).toEqual({
    diagnostic: "valid-ingredients",
    outcome: "outside-recognition-scope",
  });
  expect(
    inspect({
      ...proposal,
      mainIngredientId: null,
      ingredients: [{ ...rice, visibility: "possible-hidden" }],
    }),
  ).toEqual({
    diagnostic: "valid-ingredients",
    outcome: "outside-recognition-scope",
  });
});

it("keeps the pilot outside the credential-bearing launcher", () => {
  const canary = "fictional-recognition-credential";
  const result = spawnSync(
    process.execPath,
    ["gateway/tools/gemini-vision-operator.mjs", "--m315", "--single-approved-dispatch"],
    { input: canary, encoding: "utf8", timeout: 5000 },
  );
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).not.toContain(canary);
});
