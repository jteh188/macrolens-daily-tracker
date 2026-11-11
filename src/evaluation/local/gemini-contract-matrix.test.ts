// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { localCameraFixture } from "../../../gateway/tools/local-image-fixtures.mjs";
import { decodePixels } from "../../../gateway/tools/image-pixels.mjs";
import {
  GEMINI_SMOKE_MODEL,
  inspectHostedSmokeResponse,
  prepareGeminiSmokeRequest,
} from "../../lib/hosted-vision-smoke.server";
import { GEMINI_REQUEST_DIGEST } from "./hosted-vision-once";
import {
  geminiFlatContractRequest,
  pinnedGeminiFlatContractBody,
  pinnedGeminiFlatImageContractBody,
} from "./gemini-flat-contract";
import { sanitizeLocalFile } from "./sanitize";

const abstention = { version: 1, mainIngredientId: null, ingredients: [] };
const nested = (schema?: unknown) => ({
  responseFormat: {
    text: { mimeType: "APPLICATION_JSON", ...(schema === undefined ? {} : { schema }) },
  },
});
const flat = (schema: unknown) => ({
  responseMimeType: "application/json",
  responseJsonSchema: schema,
});
const sha256 = (body: string | Uint8Array) => createHash("sha256").update(body).digest("hex");

it("serializes a reproducible offline matrix and pins the approved text-only row", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-gemini-contract-")));
  let jpeg: Uint8Array | undefined;
  try {
    const source = path.join(root, "source.jpg");
    writeFileSync(source, await localCameraFixture(6), { mode: 0o600 });
    ({ jpeg } = await sanitizeLocalFile(source, {
      node: process.execPath,
      script: path.resolve("gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
    }));
    const historical = await prepareGeminiSmokeRequest(jpeg);
    const image = historical?.contents[0]?.parts[1];
    if (!historical || !image?.inlineData) throw new Error("Missing pinned synthetic image");
    const completeSchema = historical.generationConfig.responseFormat.text.schema;
    const preferred = geminiFlatContractRequest();
    const simpleSchema = preferred.generationConfig.responseJsonSchema;
    const textOnly = { contents: preferred.contents };
    const withImage = {
      contents: preferred.contents.map((content) => ({
        ...content,
        parts: [...content.parts, image],
      })),
    };
    expect(pinnedGeminiFlatContractBody()).toBe(JSON.stringify(preferred));
    const complete = { ...nested(completeSchema), maxOutputTokens: 512 };
    const matrix = {
      "plain-text": textOnly,
      "nested-json-mode": { ...textOnly, generationConfig: nested() },
      "flat-json-mode": { ...textOnly, generationConfig: { responseMimeType: "application/json" } },
      "nested-simple-text": { ...textOnly, generationConfig: nested(simpleSchema) },
      "flat-simple-text": { ...textOnly, generationConfig: flat(simpleSchema) },
      "flat-simple-text-capped": preferred,
      "nested-simple-text-capped": {
        ...textOnly,
        generationConfig: { ...nested(simpleSchema), maxOutputTokens: 512 },
      },
      "nested-simple-image": { ...withImage, generationConfig: nested(simpleSchema) },
      "flat-simple-image": { ...withImage, generationConfig: flat(simpleSchema) },
      "nested-complete-image": { ...withImage, generationConfig: nested(completeSchema) },
      "flat-complete-image": { ...withImage, generationConfig: flat(completeSchema) },
      "nested-complete-image-capped": { ...withImage, generationConfig: complete },
      "add-thinking-minimal": {
        ...withImage,
        generationConfig: { ...complete, thinkingConfig: { thinkingLevel: "minimal" } },
      },
      "add-thinking-enum": {
        ...withImage,
        generationConfig: { ...complete, thinkingConfig: { thinkingLevel: "MINIMAL" } },
      },
      "add-temperature": { ...withImage, generationConfig: { ...complete, temperature: 0 } },
      "add-seed": { ...withImage, generationConfig: { ...complete, seed: 3101 } },
      "add-candidate-count": { ...withImage, generationConfig: { ...complete, candidateCount: 1 } },
      "m314b-rejected": historical,
    };
    expect(GEMINI_SMOKE_MODEL).toBe("gemini-3.1-flash-lite");
    expect(sha256(JSON.stringify(historical))).toBe(GEMINI_REQUEST_DIGEST);
    expect(Buffer.from(image.inlineData.data, "base64")).toEqual(Buffer.from(jpeg));
    expect(JSON.stringify(preferred)).not.toContain("inlineData");
    const textWire = pinnedGeminiFlatContractBody();
    const imageWire = await pinnedGeminiFlatImageContractBody(jpeg);
    if (!textWire || !imageWire) throw new Error("Missing pinned flat contract");
    const decoded = Buffer.from(image.inlineData.data, "base64");
    expect(image.inlineData).toEqual({ mimeType: "image/jpeg", data: decoded.toString("base64") });
    expect(decoded).toHaveLength(1325);
    expect(sha256(decoded)).toBe(
      "23e4519344613e38f4e80fb80f5625562577ba99ffa9b7e8c08c461a60205e07",
    );
    expect(await decodePixels(decoded)).toMatchObject({ width: 341, height: 512, channels: 3 });
    expect(imageWire).toBe(JSON.stringify({ ...preferred, ...withImage }));
    expect(imageWire.replace(`,${JSON.stringify(image)}`, "")).toBe(textWire);
    expect(Buffer.byteLength(imageWire)).toBe(2341);
    const changed = Uint8Array.from(jpeg);
    changed[0] = 0;
    expect(await pinnedGeminiFlatImageContractBody(changed)).toBeNull();
    expect(await pinnedGeminiFlatImageContractBody(jpeg.subarray(1))).toBeNull();
    expect(
      Object.fromEntries(
        Object.entries(matrix).map(([id, body]) => [id, sha256(JSON.stringify(body))]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "add-candidate-count": "f83d524f627c76662b7e031c9f65a6442e45813843687aa70ab175a96987677b",
        "add-seed": "925e92bafa93274cf8517b0259e57061cc19013d21e6ee043bf5fd8e0bf49422",
        "add-temperature": "1997703f07e7773f085a07a95691b04b9a06c4e88b107daede43a8748375ac8b",
        "add-thinking-enum": "1dfb6161637c426cdd819229975e4e72c30b3098c706cdad6a23930daf2aad72",
        "add-thinking-minimal": "b8af96a1d353cdc769d2d9b283fba8c86538071d1fd8de1b9e7b6bf4b1c519bb",
        "flat-complete-image": "6e25bdb2bc93cbb5f1238afac5828bcaf60ed6b7f5838b81170ceaf8240865a3",
        "flat-json-mode": "9c642d28f9052c99891269023d4e835d28360593f1fbd74f806858358b805320",
        "flat-simple-image": "9750f65149ac0385b30bc8ce09bd61138956e0b7a0c184da4de327cbea18a8cf",
        "flat-simple-text": "82ea85fe661dcf0c962795e17bd7ee42666d9172a513deae5fc3f043b08afc9a",
        "flat-simple-text-capped": "5f835408579bdf43c922398f2a1f26d7152c4bd0007be9466aa8b07181ab3661",
        "m314b-rejected": "c51c04117980b757ce6a112e6664e95b7bad8858c25b954c0cbc4401f595cbd6",
        "nested-complete-image": "7b24a2083dcd986552b8ebd88cfa614570b43ff480eeaa8cbd99b17e3b3946c4",
        "nested-complete-image-capped": "32fd6e4856b757d5324aa05861c4534f4bc6caca821d15e14e6160c1b8f9098d",
        "nested-json-mode": "f98be01eeebf263e3fa4040e8ff0037cb89119378fe1212b111d7cc549ff5d19",
        "nested-simple-image": "0a73557749d428b717299d2519fe6816418296218a07db01a9b56c11ca3466d7",
        "nested-simple-text": "11e567d143a2a897ee7070d9d47051e63ba390adcca63d764fd14723081a3184",
        "nested-simple-text-capped": "36baadc3b57f01999765af08d5d67ccc87090d316f5d85e1b37d1a0229d87098",
        "plain-text": "7be4b442d925887d6e88772804a8085ebaf8b3f4c8c25027a26d7ca2dbaa842b",
      }
    `);
  } finally {
    jpeg?.fill(0);
    rmSync(root, { recursive: true });
  }
});

it.each([
  [abstention, "valid-empty"],
  [{ version: 1, ingredients: [] }, "ingredient-schema"],
  [{ ...abstention, ingredients: [{ id: "x" }] }, "ingredient-schema"],
  [
    {
      ...abstention,
      ingredients: [
        { id: "x", label: "rice", visibility: "visible", gramsRange: { low: 20, high: 10 } },
      ],
    },
    "ingredient-quantity",
  ],
  [{ ...abstention, calories: 100 }, "unsupported-nutrition"],
])("keeps the strict parser in charge of simplified-schema output", (proposal, diagnostic) => {
  const envelope = {
    candidates: [
      {
        finishReason: "STOP",
        content: { role: "model", parts: [{ text: JSON.stringify(proposal) }] },
      },
    ],
  };
  const result = inspectHostedSmokeResponse(
    Buffer.from(JSON.stringify(envelope)),
    "gemini-generate-content",
  );
  expect(result.diagnostic).toBe(diagnostic);
  expect(result.result.ok).toBe(diagnostic === "valid-empty");
});
