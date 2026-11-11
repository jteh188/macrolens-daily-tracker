import { createHash } from "node:crypto";
import { prepareGeminiSmokeRequest } from "../../lib/hosted-vision-smoke.server";

export const GEMINI_FLAT_CONTRACT_DIGEST =
  "5f835408579bdf43c922398f2a1f26d7152c4bd0007be9466aa8b07181ab3661";
export const GEMINI_FLAT_IMAGE_CONTRACT_DIGEST =
  "8438d1612082457091028d4a1060a3f72e1ee86643b7a2beacfbaf151bca6ef1";

export function geminiFlatContractRequest() {
  return {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: 'For this contract check, return exactly {"version":1,"mainIngredientId":null,"ingredients":[]} as JSON.',
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          version: { type: "integer" },
          mainIngredientId: { type: ["string", "null"] },
          ingredients: {
            type: "array",
            items: { type: "object", properties: { id: { type: "string" } } },
          },
        },
        required: ["version", "mainIngredientId", "ingredients"],
      },
      maxOutputTokens: 512,
    },
  };
}

export function pinnedGeminiFlatContractBody() {
  const body = JSON.stringify(geminiFlatContractRequest());
  return createHash("sha256").update(body).digest("hex") === GEMINI_FLAT_CONTRACT_DIGEST
    ? body
    : null;
}

export async function pinnedGeminiFlatImageContractBody(jpeg: Uint8Array) {
  const imagePart = (await prepareGeminiSmokeRequest(jpeg))?.contents[0]?.parts[1];
  if (!imagePart?.inlineData) return null;
  const textRequest = geminiFlatContractRequest();
  const body = JSON.stringify({
    ...textRequest,
    contents: textRequest.contents.map((content) => ({
      ...content,
      parts: [...content.parts, imagePart],
    })),
  });
  return createHash("sha256").update(body).digest("hex") === GEMINI_FLAT_IMAGE_CONTRACT_DIGEST
    ? body
    : null;
}
