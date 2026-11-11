// @vitest-environment node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tooling } from "../../../gateway/tools/resolve.mjs";
import { localCameraFixture } from "../../../gateway/tools/local-image-fixtures.mjs";
import { prepareWorkersAiSmokeRequest } from "../../lib/hosted-vision-smoke.server";
import { sanitizeLocalFile } from "./sanitize";
import {
  GEMINI_FLAT_CONTRACT_DIGEST,
  GEMINI_FLAT_IMAGE_CONTRACT_DIGEST,
  pinnedGeminiFlatContractBody,
  pinnedGeminiFlatImageContractBody,
} from "./gemini-flat-contract";
import { geminiError } from "./gemini-error";
import {
  GEMINI_REQUEST_DIGEST,
  pinnedGeminiBody,
  runGeminiFlatContractOnce,
  runGeminiFlatImageContractOnce,
  runHostedVisionOnce,
  smokeAuthorizationMac,
} from "./hosted-vision-once";

const account = "1".repeat(32);
const key = new Uint8Array(32).fill(3);
let root: string;
let jpeg: Uint8Array;
let body: string;

beforeEach(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m312-test-")));
  const source = path.join(root, "source.jpg");
  writeFileSync(source, await localCameraFixture(6), { mode: 0o600 });
  ({ jpeg } = await sanitizeLocalFile(source, {
    node: process.execPath,
    script: path.resolve("gateway/tools/local-image-codec.mjs"),
    toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
  }));
  body = JSON.stringify(await prepareWorkersAiSmokeRequest(jpeg));
});

afterEach(() => {
  vi.useRealTimers();
  jpeg?.fill(0);
  rmSync(root, { recursive: true });
});

function grant(issuedAt = Date.now(), expiresAt = issuedAt + 60_000, digestBody = body) {
  const digest = createHash("sha256").update(digestBody).digest("hex");
  return {
    issuedAt,
    expiresAt,
    mac: smokeAuthorizationMac(key, account, digest, issuedAt, expiresAt),
  };
}

function ok() {
  return Response.json({
    success: true,
    result: {
      response: '{"version":1,"mainIngredientId":null,"ingredients":[]}',
      usage: { prompt_tokens: 40, completion_tokens: 8 },
    },
  });
}

it("binds authorization to the fixed body, account, fixture and unexpired window", async () => {
  const send = vi.fn(async () => ok());
  expect(await runHostedVisionOnce(root, account, jpeg, grant(0, 1), key, send)).toEqual({
    outcome: "preflight-denied",
  });
  expect(
    await runHostedVisionOnce(
      root,
      account,
      jpeg,
      grant(Date.now(), Date.now() + 600_000),
      key,
      send,
    ),
  ).toEqual({ outcome: "preflight-denied" });
  expect(
    await runHostedVisionOnce(
      root,
      account,
      jpeg,
      grant(Date.now(), Date.now() + 10_000, "changed"),
      key,
      send,
    ),
  ).toEqual({ outcome: "preflight-denied" });
  expect(await runHostedVisionOnce(root, "2".repeat(32), jpeg, grant(), key, send)).toEqual({
    outcome: "preflight-denied",
  });
  expect(await runHostedVisionOnce(root, account, jpeg.subarray(1), grant(), key, send)).toEqual({
    outcome: "preflight-denied",
  });
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(path.join(root, "dispatch.json"))).toBe(false);
});

it("commits before sending, admits one concurrent contender and denies subsequent invocations", async () => {
  const send = vi.fn(async (raw: string) => {
    expect(raw).toBe(body);
    expect(readFileSync(path.join(root, "dispatch.json"), "utf8")).toContain(
      "consumed-unreconciled",
    );
    return ok();
  });
  const results = await Promise.all(
    [1, 2].map(() => runHostedVisionOnce(root, account, jpeg, grant(), key, send)),
  );
  expect(results).toContainEqual({ outcome: "admission-denied" });
  expect(results).toContainEqual(
    expect.objectContaining({
      outcome: "abstained",
      recorded: true,
      inputTokens: 40,
      outputTokens: 8,
    }),
  );
  expect(await runHostedVisionOnce(root, account, jpeg, grant(), key, send)).toEqual({
    outcome: "admission-denied",
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(readFileSync(path.join(root, "observation.json"), "utf8")).not.toContain("ingredients");
});

it.each(["workers-ai-rest", "gemini-generate-content", "m314d", "m314e"] as const)(
  "denies %s replay in a fresh Node process",
  async (format) => {
    const project = format === "workers-ai-rest" ? account : geminiProject;
    const auth =
      format === "workers-ai-rest"
        ? grant()
        : format === "m314d"
          ? flatGrant()
          : format === "m314e"
            ? flatGrant("m314e", GEMINI_FLAT_IMAGE_CONTRACT_DIGEST)
            : geminiGrant();
    if (format === "m314d") {
      await runGeminiFlatContractOnce(root, project, auth, key, async () =>
        geminiReply(JSON.stringify(proposal)),
      );
    } else if (format === "m314e") {
      await runGeminiFlatImageContractOnce(root, project, jpeg, auth, key, async () =>
        geminiReply(JSON.stringify(proposal)),
      );
    } else {
      await runHostedVisionOnce(root, project, jpeg, auth, key, async () => ok(), format);
    }
    const { outputFiles } = await tooling("esbuild").build({
      stdin: {
        contents: `
        import { readFileSync } from "node:fs";
        import { runGeminiFlatContractOnce, runGeminiFlatImageContractOnce, runHostedVisionOnce } from "./src/evaluation/local/hosted-vision-once";
        const { root, account, jpeg, auth, key, format } = JSON.parse(readFileSync(0, "utf8"));
        const denySend = () => { throw new Error("unexpected dispatch"); };
        const result = format === "m314d"
          ? await runGeminiFlatContractOnce(root, account, auth, Buffer.from(key, "hex"), denySend)
          : format === "m314e"
            ? await runGeminiFlatImageContractOnce(root, account, Buffer.from(jpeg, "base64"), auth, Buffer.from(key, "hex"), denySend)
            : await runHostedVisionOnce(root, account, Buffer.from(jpeg, "base64"), auth,
              Buffer.from(key, "hex"), denySend, format);
        process.stdout.write(JSON.stringify(result));
      `,
        resolveDir: process.cwd(),
      },
      bundle: true,
      platform: "node",
      format: "esm",
      write: false,
    });
    const result = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", outputFiles[0].text],
      {
        input: JSON.stringify({
          root,
          account: project,
          format,
          jpeg: Buffer.from(jpeg).toString("base64"),
          auth,
          key: Buffer.from(key).toString("hex"),
        }),
        encoding: "utf8",
        timeout: 5000,
      },
    );
    expect(JSON.parse(result)).toEqual({ outcome: "admission-denied" });
  },
);

it("keeps the dispatch consumed on transport errors and lost observation writes", async () => {
  const send = vi.fn(async () => {
    writeFileSync(path.join(root, "observation.json"), "existing");
    throw new Error("private provider body");
  });
  expect(await runHostedVisionOnce(root, account, jpeg, grant(), key, send)).toMatchObject({
    outcome: "transport-unknown",
    recorded: false,
  });
  expect(await runHostedVisionOnce(root, account, jpeg, grant(), key, send)).toEqual({
    outcome: "admission-denied",
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it("aborts at eight seconds and consumes the attempt even if transport ignores abort", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let capture!: (signal: AbortSignal) => void;
  const sent = new Promise<AbortSignal>((resolve) => {
    capture = resolve;
  });
  const send = vi.fn((_body: string, signal: AbortSignal) => {
    capture(signal);
    return new Promise<Response>(() => {});
  });
  const pending = runHostedVisionOnce(root, account, jpeg, grant(), key, send);
  const signal = await sent;
  await vi.advanceTimersByTimeAsync(8000);
  expect(await pending).toMatchObject({ outcome: "timeout", recorded: true });
  expect(signal.aborted).toBe(true);
  expect(await runHostedVisionOnce(root, account, jpeg, grant(), key, send)).toEqual({
    outcome: "admission-denied",
  });
});

it.each([
  ["malformed", () => new Response("{"), "invalid-output"],
  ["provider error", () => new Response("private", { status: 403 }), "provider-error"],
] as const)("classifies %s without retaining its body", async (_label, reply, outcome) => {
  expect(
    await runHostedVisionOnce(root, account, jpeg, grant(), key, async () => reply()),
  ).toMatchObject({ outcome, recorded: true });
  expect(readFileSync(path.join(root, "observation.json"), "utf8")).not.toContain("private");
});

it("cancels a streamed response as soon as the byte limit is exceeded", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(65536));
      controller.enqueue(new Uint8Array(1));
    },
    cancel,
  });
  expect(
    await runHostedVisionOnce(root, account, jpeg, grant(), key, async () => new Response(stream)),
  ).toMatchObject({ outcome: "invalid-output" });
  expect(cancel).toHaveBeenCalledOnce();
});

const geminiProject = "macrolens-demo";
const operatorProject = "gen-lang-client-0979456528";
const geminiFormat = "gemini-generate-content";
function geminiGrant(project = geminiProject) {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 60_000;
  return {
    issuedAt,
    expiresAt,
    mac: smokeAuthorizationMac(
      key,
      project,
      GEMINI_REQUEST_DIGEST,
      issuedAt,
      expiresAt,
      geminiFormat,
    ),
  };
}

const proposal = { version: 1, mainIngredientId: null, ingredients: [] };
function geminiReply(text: string, finishReason = "STOP") {
  return Response.json({
    candidates: [{ finishReason, content: { role: "model", parts: [{ text }] } }],
    usageMetadata: {
      promptTokenCount: 201,
      candidatesTokenCount: 20,
      thoughtsTokenCount: 8,
      totalTokenCount: 229,
    },
    modelVersion: "gemini-3.1-flash-lite",
  });
}

function flatGrant(
  scope: "m314d" | "m314e" | typeof geminiFormat = "m314d",
  digest = GEMINI_FLAT_CONTRACT_DIGEST,
) {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 60_000;
  return {
    issuedAt,
    expiresAt,
    mac: smokeAuthorizationMac(key, geminiProject, digest, issuedAt, expiresAt, scope),
  };
}

it.each(["m314d", "m314e"] as const)(
  "admits the exact %s flat probe once over loopback and rejects the previous grant scope",
  async (scope) => {
    const image = scope === "m314e";
    const wire = image
      ? await pinnedGeminiFlatImageContractBody(jpeg)
      : pinnedGeminiFlatContractBody();
    const digest = image ? GEMINI_FLAT_IMAGE_CONTRACT_DIGEST : GEMINI_FLAT_CONTRACT_DIGEST;
    const run = (
      auth: ReturnType<typeof flatGrant>,
      send: (body: string, signal: AbortSignal) => Promise<Response>,
    ) =>
      image
        ? runGeminiFlatImageContractOnce(root, geminiProject, jpeg, auth, key, send)
        : runGeminiFlatContractOnce(root, geminiProject, auth, key, send);
    if (!wire) throw new Error("missing approved probe");
    const calls: string[] = [];
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      calls.push(body);
      res.writeHead(body === wire ? 200 : 400, { "content-type": "application/json" });
      res.end(await geminiReply(JSON.stringify(proposal)).text());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("loopback fixture unavailable");
      const send = (body: string, signal: AbortSignal) =>
        fetch(`http://127.0.0.1:${address.port}/`, {
          method: "POST",
          body,
          signal,
          redirect: "error",
        });
      expect(await run(flatGrant(image ? "m314d" : geminiFormat, digest), send)).toEqual({
        outcome: "preflight-denied",
      });
      const results = await Promise.all([1, 2].map(() => run(flatGrant(scope, digest), send)));
      expect(results).toContainEqual({ outcome: "admission-denied" });
      expect(results).toContainEqual(
        expect.objectContaining({
          outcome: "abstained",
          httpStatus: 200,
          diagnostic: "valid-empty",
          recorded: true,
        }),
      );
      expect(calls).toEqual([wire]);
      expect(readFileSync(path.join(root, "dispatch.json"), "utf8")).toContain(digest);
      expect(readFileSync(path.join(root, "observation.json"), "utf8")).not.toContain(
        "mainIngredientId",
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);

it("pins the Gemini request and admits only one authenticated synthetic send", async () => {
  const payload = await pinnedGeminiBody(jpeg);
  expect(typeof payload).toBe("string");
  expect(await pinnedGeminiBody(jpeg.subarray(1))).toBeNull();
  const send = vi.fn(async (wire: string) => {
    expect(wire).toBe(payload);
    expect(readFileSync(path.join(root, "dispatch.json"), "utf8")).toContain(GEMINI_REQUEST_DIGEST);
    return geminiReply(JSON.stringify(proposal));
  });
  expect(
    await runHostedVisionOnce(
      root,
      geminiProject,
      jpeg,
      geminiGrant("different-project"),
      key,
      send,
      geminiFormat,
    ),
  ).toEqual({ outcome: "preflight-denied" });
  expect(send).not.toHaveBeenCalled();
  const current = geminiGrant();
  const oldMac = createHmac("sha256", key)
    .update(
      JSON.stringify([
        "m314-gemini-free-zero-spend",
        geminiProject,
        "gemini-3.1-flash-lite",
        GEMINI_REQUEST_DIGEST,
        current.issuedAt,
        current.expiresAt,
      ]),
    )
    .digest("hex");
  expect(
    await runHostedVisionOnce(
      root,
      geminiProject,
      jpeg,
      { ...current, mac: oldMac },
      key,
      send,
      geminiFormat,
    ),
  ).toEqual({ outcome: "preflight-denied" });
  expect(send).not.toHaveBeenCalled();
  const outcomes = await Promise.all(
    [1, 2].map(() =>
      runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat),
    ),
  );
  expect(outcomes).toContainEqual({ outcome: "admission-denied" });
  expect(outcomes).toContainEqual(
    expect.objectContaining({
      outcome: "abstained",
      diagnostic: "valid-empty",
      inputTokens: 201,
      outputTokens: 20,
      thinkingTokens: 8,
      totalTokens: 229,
      returnedModel: "gemini-3.1-flash-lite",
      finishReason: "STOP",
    }),
  );
  expect(send).toHaveBeenCalledOnce();
  expect(readFileSync(path.join(root, "observation.json"), "utf8")).not.toContain(
    "mainIngredientId",
  );
});

it.each(["B", "D", "E"])(
  "isolates the M3.14%s CLI grant and retires it without touching the prior ledger",
  (phase) => {
    const support = path.join(root, "Library", "Application Support");
    const original = path.join(
      support,
      phase === "B" ? "MacroLensM314" : phase === "D" ? "MacroLensM314B" : "MacroLensM314D",
    );
    const trial = path.join(support, `MacroLensM314${phase}`);
    const flags = phase === "B" ? [] : [`--m314${phase.toLowerCase()}`];
    const priorRecord = path.join(original, "dispatch.json");
    mkdirSync(original, { recursive: true, mode: 0o700 });
    writeFileSync(priorRecord, "consumed-prior-trial", { mode: 0o600 });
    const marker = "fictional-credential-secret-12345";
    const fingerprint = createHash("sha256").update(marker).digest("hex");
    const launch = (args: string[], input = "") =>
      spawnSync(process.execPath, ["gateway/tools/gemini-vision-operator.mjs", ...flags, ...args], {
        env: { ...process.env, HOME: root },
        input,
        encoding: "utf8",
        timeout: 10_000,
      });
    const create = ["--write-approved-grant", operatorProject, fingerprint];
    expect(launch(["--write-approved-grant", "wrong-project", fingerprint]).status).toBe(1);
    expect(existsSync(trial)).toBe(false);
    expect(launch(create).status).toBe(0);
    expect(statSync(trial).mode & 0o777).toBe(0o700);
    const grant = path.join(trial, "grant.json");
    expect(statSync(grant).mode & 0o777).toBe(0o600);
    expect(readFileSync(grant, "utf8")).not.toContain(marker);
    expect(launch(create).status).toBe(1);
    const rejected = launch(["--single-approved-dispatch"], `${marker}-wrong`);
    expect(rejected.status).toBe(1);
    expect(rejected.stdout + rejected.stderr).not.toContain(marker);
    expect(existsSync(path.join(trial, "dispatch.json"))).toBe(false);
    expect(launch(["--retire-grant"]).status).toBe(0);
    expect(existsSync(grant)).toBe(false);
    expect(launch(["--single-approved-dispatch"], marker).status).toBe(1);
    expect(readFileSync(priorRecord, "utf8")).toBe("consumed-prior-trial");
  },
);

it.each([
  ["malformed model JSON", () => geminiReply("private prose"), "invalid-output", "json-syntax"],
  [
    "incompatible schema",
    () => geminiReply('{"ingredients":[]}'),
    "invalid-output",
    "ingredient-schema",
  ],
  [
    "nonterminal result",
    () => geminiReply(JSON.stringify(proposal), "MAX_TOKENS"),
    "invalid-output",
    "provider-envelope",
  ],
  ["body over cap", () => new Response(new Uint8Array(65537)), "invalid-output", "response-size"],
  [
    "provider error",
    () => new Response("private provider error", { status: 429 }),
    "provider-error",
    null,
  ],
] as const)("records sanitized Gemini %s", async (_case, reply, outcome, diagnostic) => {
  expect(
    await runHostedVisionOnce(
      root,
      geminiProject,
      jpeg,
      geminiGrant(),
      key,
      async () => reply(),
      geminiFormat,
    ),
  ).toMatchObject({ outcome, diagnostic, recorded: true });
  expect(readFileSync(path.join(root, "observation.json"), "utf8")).not.toContain("private");
});

it("keeps a Gemini attempt consumed if observation storage fails", async () => {
  const send = vi.fn(async () => {
    writeFileSync(path.join(root, "observation.json"), "existing");
    return geminiReply(JSON.stringify(proposal));
  });
  expect(
    await runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat),
  ).toMatchObject({ outcome: "abstained", recorded: false });
  expect(
    await runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat),
  ).toEqual({ outcome: "admission-denied" });
  expect(send).toHaveBeenCalledOnce();
});

const schemaKeywords = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "maxItems",
  "enum",
  "minimum",
  "maximum",
]);
function supportedSchema(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, entry]) => {
    if (!schemaKeywords.has(key)) return false;
    if (key === "items") return supportedSchema(entry);
    if (key === "properties")
      return (
        !!entry &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        Object.values(entry).every(supportedSchema)
      );
    return true;
  });
}

it("exercises the corrected wire and malformed variants through a loopback-only REST fixture", async () => {
  const correct = await pinnedGeminiBody(jpeg);
  if (!correct) throw new Error("pinned body unavailable");
  const calls: number[] = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const incoming = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const part = incoming.contents?.[0]?.parts?.[1]?.inlineData;
    const text = incoming.generationConfig?.responseFormat?.text;
    const field =
      part?.mimeType !== "image/jpeg" || typeof part?.data !== "string"
        ? "contents"
        : text?.mimeType !== "APPLICATION_JSON"
          ? "generation_config.response_format.text.mime_type"
          : !supportedSchema(text.schema)
            ? "generation_config.response_format.text.schema"
            : null;
    calls.push(field ? 400 : 200);
    res.writeHead(field ? 400 : 200, { "content-type": "application/json" });
    res.end(
      field
        ? JSON.stringify({
            error: {
              code: 400,
              status: "INVALID_ARGUMENT",
              message: "private body",
              details: [
                {
                  "@type": "type.googleapis.com/google.rpc.BadRequest",
                  fieldViolations: [{ field }],
                },
              ],
            },
          })
        : await geminiReply(JSON.stringify(proposal)).text(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("loopback fixture unavailable");
    const send = (payload: string, signal: AbortSignal) =>
      fetch(`http://127.0.0.1:${address.port}/`, {
        method: "POST",
        body: payload,
        redirect: "error",
        signal,
      });
    for (const [payload, field] of [
      [correct.replace('"APPLICATION_JSON"', '"application/json"'), "response-mime"],
      [
        correct.replace('"id":{"type":"string"}', '"id":{"type":"string","pattern":"unsafe"}'),
        "response-schema",
      ],
      ["{}", "request-envelope"],
    ] as const) {
      const response = await send(payload, new AbortController().signal);
      expect(response.status).toBe(400);
      const parsed = geminiError(
        response.status,
        "read",
        new Uint8Array(await response.arrayBuffer()),
      );
      expect(parsed.field).toBe(field);
      expect(JSON.stringify(parsed)).not.toContain("private");
    }
    expect(
      await runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat),
    ).toMatchObject({ outcome: "abstained", diagnostic: "valid-empty", recorded: true });
    expect(
      await runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat),
    ).toEqual({ outcome: "admission-denied" });
    expect(calls).toEqual([400, 400, 400, 200]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

it.each(["image-smoke", "m314e"])(
  "keeps HTTP status and cancels a Gemini error body over the cap for %s",
  async (scope) => {
    const cancel = vi.fn();
    const oversized = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(65536));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    const send = vi.fn(async () => new Response(oversized, { status: 400 }));
    expect(
      await (scope === "m314e"
        ? runGeminiFlatImageContractOnce(
            root,
            geminiProject,
            jpeg,
            flatGrant("m314e", GEMINI_FLAT_IMAGE_CONTRACT_DIGEST),
            key,
            send,
          )
        : runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat)),
    ).toMatchObject({
      outcome: "provider-error",
      httpStatus: 400,
      responseBytes: null,
      recorded: true,
      providerError: {
        body: "oversized",
        status: null,
        code: null,
        field: null,
        category: "unknown",
      },
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each(["image-smoke", "m314e"])(
  "persists only the allowlisted Gemini HTTP error observation for %s",
  async (scope) => {
    const raw = JSON.stringify({
      error: {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "fictional-secret and private provider content",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.BadRequest",
            fieldViolations: [
              {
                field: "generation_config.response_format.text.mime_type",
                description: "fictional-secret",
              },
            ],
          },
        ],
      },
    });
    const send = vi.fn(async () => new Response(raw, { status: 400 }));
    expect(
      await (scope === "m314e"
        ? runGeminiFlatImageContractOnce(
            root,
            geminiProject,
            jpeg,
            flatGrant("m314e", GEMINI_FLAT_IMAGE_CONTRACT_DIGEST),
            key,
            send,
          )
        : runHostedVisionOnce(root, geminiProject, jpeg, geminiGrant(), key, send, geminiFormat)),
    ).toMatchObject({
      outcome: "provider-error",
      httpStatus: 400,
      responseBytes: Buffer.byteLength(raw),
      recorded: true,
      providerError: {
        body: "read",
        status: "INVALID_ARGUMENT",
        code: 400,
        field: "response-mime",
        category: "schema",
      },
    });
    const stored = readFileSync(path.join(root, "observation.json"), "utf8");
    expect(stored).not.toMatch(
      /fictional-secret|generation_config|fieldViolations|private provider/,
    );
    expect(send).toHaveBeenCalledOnce();
  },
);

it("runs the M3.14E credential launcher against a single deterministic loopback response", async () => {
  const support = path.join(root, "Library", "Application Support");
  const trial = path.join(support, "MacroLensM314E");
  const marker = "fictional-local-credential-314e";
  const fingerprint = createHash("sha256").update(marker).digest("hex");
  const cli = ["gateway/tools/gemini-vision-operator.mjs", "--m314e"];
  const env = { ...process.env, HOME: root, TMPDIR: root };
  mkdirSync(support, { recursive: true, mode: 0o700 });
  const create = spawnSync(
    process.execPath,
    [...cli, "--write-approved-grant", operatorProject, fingerprint],
    { env, encoding: "utf8", timeout: 5000 },
  );
  expect(create.status).toBe(0);
  const calls: { body: string; key: string | string[] | undefined; admitted: boolean }[] = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({
      body: Buffer.concat(chunks).toString("utf8"),
      key: req.headers["x-goog-api-key"],
      admitted: existsSync(path.join(trial, "dispatch.json")),
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(await geminiReply(JSON.stringify(proposal)).text());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("loopback fixture unavailable");
    // Intercept the fixed HTTPS destination only in the child test process.
    // The production launcher has no endpoint override.
    const preload = `
      import http from "node:http";
      import https from "node:https";
      import { syncBuiltinESMExports } from "node:module";
      https.request = (url, options, cb) => {
        if (url !== "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent") throw Error();
        return http.request("http://127.0.0.1:${address.port}/", options, cb);
      };
      syncBuiltinESMExports();
    `;
    const launcher = () =>
      new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            "--import",
            "data:text/javascript;base64," + Buffer.from(preload).toString("base64"),
            ...cli,
            "--single-approved-dispatch",
          ],
          { env, timeout: 10_000 },
        );
        let output = "";
        child.stdout.on("data", (chunk) => {
          output += chunk;
        });
        child.stderr.on("data", (chunk) => {
          output += chunk;
        });
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, output }));
        child.stdin.end(marker);
      });
    const first = await launcher();
    expect(first.code).toBe(0);
    expect(first.output).not.toContain(marker);
    expect(JSON.parse(first.output)).toMatchObject({
      outcome: "abstained",
      httpStatus: 200,
      diagnostic: "valid-empty",
      recorded: true,
    });
    const replay = await launcher();
    expect(replay.code).toBe(1);
    expect(JSON.parse(replay.output)).toEqual({ outcome: "admission-denied" });
    expect(calls).toEqual([
      { body: await pinnedGeminiFlatImageContractBody(jpeg), key: marker, admitted: true },
    ]);
    expect(readFileSync(path.join(trial, "observation.json"), "utf8")).not.toMatch(
      /mainIngredientId|fictional-local/,
    );
    const retire = spawnSync(process.execPath, [...cli, "--retire-grant"], {
      env,
      encoding: "utf8",
      timeout: 5000,
    });
    expect(retire.status).toBe(0);
    expect(existsSync(path.join(trial, "grant.json"))).toBe(false);
    expect(existsSync(path.join(trial, "dispatch.json"))).toBe(true);
    expect(readdirSync(root).some((name) => name.startsWith("macrolens-m314e-live-"))).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}, 15_000);
