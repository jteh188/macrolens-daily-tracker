// @vitest-environment node
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import {
  localCameraFixture,
  localJpegMetadata,
} from "../../gateway/tools/local-image-fixtures.mjs";
import { decodePixels } from "../../gateway/tools/image-pixels.mjs";
import { sanitizeLocalFile } from "../evaluation/local/sanitize";
import {
  HOSTED_VISION_SMOKE_FIXTURE,
  HOSTED_VISION_SMOKE_RESPONSE_LIMIT,
  parseWorkersAiSmokeResponse,
  inspectHostedSmokeResponse,
  prepareGeminiSmokeRequest,
  prepareWorkersAiSmokeRequest,
} from "./hosted-vision-smoke.server";

it("encodes only the pinned, independently decoded synthetic JPEG", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m311-")));
  try {
    const file = path.join(root, "synthetic.jpg");
    writeFileSync(file, await localCameraFixture(6), { mode: 0o600 });
    const { jpeg } = await sanitizeLocalFile(file, {
      node: process.execPath,
      script: path.resolve("gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
    });
    const { width, height, bytes } = HOSTED_VISION_SMOKE_FIXTURE;
    expect(jpeg.length).toBe(bytes);
    expect(await localJpegMetadata(jpeg)).toEqual({
      width,
      height,
      exif: false,
      icc: false,
      xmp: false,
      orientation: null,
    });
    expect(await decodePixels(jpeg)).toEqual({
      width,
      height,
      channels: 3,
      bytes: width * height * 3,
    });

    const pending = prepareWorkersAiSmokeRequest(jpeg);
    const original = Buffer.from(jpeg);
    const scanByte = jpeg.length - 3;
    jpeg[scanByte] = jpeg[scanByte]! ^ 1;
    expect(await pending).toMatchObject({
      image: `data:image/jpeg;base64,${original.toString("base64")}`,
      max_tokens: 512,
      temperature: 0,
      stream: false,
      seed: 3101,
    });
    expect(await prepareWorkersAiSmokeRequest(jpeg)).toBeNull();
    expect(await prepareWorkersAiSmokeRequest(jpeg.subarray(1))).toBeNull();
    expect(await prepareGeminiSmokeRequest(jpeg)).toBeNull();

    const payload = await prepareGeminiSmokeRequest(original);
    const localTransport = vi.fn(async (_body: string) => geminiReply(JSON.stringify(proposal)));
    expect(
      inspectHostedSmokeResponse(
        await localTransport(JSON.stringify(payload)),
        "gemini-generate-content",
      ),
    ).toEqual({ diagnostic: "valid-empty", result: { ok: true, proposal } });
    expect(localTransport).toHaveBeenCalledOnce();
    expect(payload).toMatchObject({
      contents: [
        {
          parts: [
            { text: expect.stringContaining("ScanProposal v1") },
            { inlineData: { mimeType: "image/jpeg", data: original.toString("base64") } },
          ],
        },
      ],
      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: 512,
        responseFormat: {
          text: {
            mimeType: "APPLICATION_JSON",
            schema: {
              additionalProperties: false,
              required: ["version", "mainIngredientId", "ingredients"],
              properties: {
                version: { enum: [1] },
                mainIngredientId: { type: ["string", "null"] },
                ingredients: {
                  maxItems: 30,
                  items: {
                    properties: {
                      gramsRange: { type: ["object", "null"], required: ["low", "high"] },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  } finally {
    rmSync(root, { recursive: true });
  }
});

const proposal = { version: 1, mainIngredientId: null, ingredients: [] };
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const response = (value: unknown) => encode({ success: true, result: value });

it("normalizes a deterministic REST response with the existing strict parser", () => {
  expect(parseWorkersAiSmokeResponse(response({ response: JSON.stringify(proposal) }))).toEqual({
    ok: true,
    proposal,
  });
});

it.each([
  response({ response: JSON.stringify({ ...proposal, calories: 123 }) }),
  response({ response: "```json\n{}\n```" }),
  response({ response: JSON.stringify(proposal), tool_calls: [{ name: "untrusted" }] }),
  response({ response: proposal }),
  new Uint8Array([0xff]),
  new Uint8Array(HOSTED_VISION_SMOKE_RESPONSE_LIMIT + 1),
])("rejects unsafe or invalid response bytes", (body) => {
  expect(parseWorkersAiSmokeResponse(body)).toEqual({ ok: false, reason: "invalid-output" });
});

it("drops provider error text", () => {
  expect(
    parseWorkersAiSmokeResponse(encode({ success: false, errors: [{ message: "private" }] })),
  ).toEqual({ ok: false, reason: "unavailable" });
});

const ingredient = {
  id: "rice",
  label: "rice",
  visibility: "visible",
  gramsRange: { low: 50, high: 100 },
};
const withRow = (row: unknown) => ({ ...proposal, ingredients: [row] });
const modelText = (raw: unknown) => response({ response: JSON.stringify(raw) });

it.each([
  ["provider-envelope", encode({ success: true, result: {} })],
  ["provider-envelope", new Uint8Array([0xff])],
  ["provider-envelope", new TextEncoder().encode("{")],
  ["provider-rejected", encode({ success: false, errors: [{ message: "private" }] })],
  ["json-syntax", response({ response: "private prose" })],
  ["ingredient-schema", modelText(withRow({ ...ingredient, id: "bad id" }))],
  ["ingredient-schema", modelText({ ...withRow(ingredient), mainIngredientId: "missing" })],
  ["ingredient-quantity", modelText(withRow({ ...ingredient, gramsRange: { low: 30, high: 1 } }))],
  ["ingredient-quantity", modelText(withRow({ ...ingredient, gramsRange: 2 }))],
  ["unsupported-nutrition", modelText(withRow({ ...ingredient, fdc_id: 7 }))],
  ["unsupported-nutrition", modelText({ ...proposal, calories: 900 })],
  ["valid-empty", modelText(proposal)],
  ["valid-ingredients", modelText(withRow(ingredient))],
  ["response-size", new Uint8Array(HOSTED_VISION_SMOKE_RESPONSE_LIMIT + 1)],
] as const)("classifies %s without returning generated text", (diagnostic, bytes) => {
  const inspected = inspectHostedSmokeResponse(bytes, "workers-ai-rest");
  expect(inspected.diagnostic).toBe(diagnostic);
  expect(JSON.stringify(inspected)).not.toContain("private");
});

function geminiReply(text: string, finishReason = "STOP") {
  return encode({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason }] });
}

it("enforces the same strict parser for a Gemini structured-output response", () => {
  const parse = (body: Uint8Array) => inspectHostedSmokeResponse(body, "gemini-generate-content");
  expect(parse(geminiReply(JSON.stringify(withRow(ingredient)))).diagnostic).toBe(
    "valid-ingredients",
  );
  expect(parse(geminiReply(JSON.stringify(withRow({ ...ingredient, fat: 1 })))).diagnostic).toBe(
    "unsupported-nutrition",
  );
  expect(parse(geminiReply(JSON.stringify(proposal), "MAX_TOKENS")).diagnostic).toBe(
    "provider-envelope",
  );
  expect(
    parse(
      encode({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: JSON.stringify(proposal), thought: true }] },
          },
        ],
      }),
    ).diagnostic,
  ).toBe("provider-envelope");
});
