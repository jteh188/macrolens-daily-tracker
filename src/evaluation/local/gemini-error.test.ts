// @vitest-environment node
import { expect, it } from "vitest";
import { geminiError } from "./gemini-error";

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

it.each([
  ["generation_config.response_format.text.mime_type", "response-mime", "schema"],
  ["generationConfig.responseFormat.text", "response-format", "schema"],
  ["generation_config.response_mime_type", "response-mime", "schema"],
  ["generation_config.response_json_schema.properties.private", "response-schema", "schema"],
  ["generationConfig.responseFormat.text.schema.properties.private", "response-schema", "schema"],
  ["contents[0].parts[1].inline_data.mime_type", "image", "request"],
  ["generationConfig.thinkingConfig.thinkingLevel", "generation-options", "request"],
  ["generationConfig.seed", "generation-options", "request"],
  ["contents[0].parts", "request-envelope", "request"],
  ["model", "model", "model-availability"],
  ["unknown.private-field", null, "request"],
] as const)(
  "classifies recognized field families without retaining names or descriptions",
  (field, expected, category) => {
    const result = geminiError(
      400,
      "read",
      encode({
        error: {
          code: 400,
          status: "INVALID_ARGUMENT",
          message: "private prompt or API key",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.BadRequest",
              fieldViolations: [{ field, description: "private image bytes" }],
            },
          ],
        },
      }),
    );
    expect(result).toEqual({
      body: "read",
      status: "INVALID_ARGUMENT",
      code: 400,
      field: expected,
      category,
    });
    expect(JSON.stringify(result)).not.toContain("private");
  },
);

it.each([
  [401, "UNAUTHENTICATED", "authentication"],
  [403, "PERMISSION_DENIED", "authentication"],
  [429, "RESOURCE_EXHAUSTED", "quota"],
  [404, "NOT_FOUND", "model-availability"],
  [503, "UNAVAILABLE", "provider"],
  [418, "unrecognized-private-status", "unknown"],
] as const)("allowlists status and reports HTTP %s category", (http, status, category) => {
  const result = geminiError(
    http,
    "read",
    encode({ error: { status, code: 999, message: "private" } }),
  );
  expect(result).toMatchObject({
    status: status.startsWith("unrecognized") ? null : status,
    code: null,
    category,
  });
  expect(JSON.stringify(result)).not.toContain("private");
});

it("marks malformed UTF-8, malformed envelopes and absent bodies explicitly", () => {
  for (const bytes of [new Uint8Array([0xff]), encode({ arbitrary: "private" })])
    expect(geminiError(400, "read", bytes)).toEqual({
      body: "malformed",
      status: null,
      code: null,
      field: null,
      category: "unknown",
    });
  expect(geminiError(400, "missing")).toMatchObject({ body: "missing", category: "unknown" });
});

it("does not guess a field from a bare message or unreviewed ErrorInfo", () => {
  const result = geminiError(
    400,
    "read",
    encode({
      error: {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "generationConfig.responseFormat private text",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            domain: "private",
            reason: "PRIVATE",
            metadata: { field: "generationConfig.seed" },
          },
        ],
      },
    }),
  );
  expect(result).toEqual({
    body: "read",
    status: "INVALID_ARGUMENT",
    code: 400,
    field: null,
    category: "request",
  });
});
