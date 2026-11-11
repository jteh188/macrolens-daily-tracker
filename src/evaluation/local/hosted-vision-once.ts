import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { GEMINI_GENERATE_CONTENT_URL } from "../../../gateway/tools/hosted-vision-https.mjs";
import {
  GEMINI_SMOKE_MODEL,
  HOSTED_VISION_SMOKE_RESPONSE_LIMIT,
  WORKERS_AI_SMOKE_MODEL,
  inspectHostedSmokeResponse,
  prepareGeminiSmokeRequest,
  prepareWorkersAiSmokeRequest,
} from "../../lib/hosted-vision-smoke.server";
import { inspectDirectory, syncDirectory, writeExclusive } from "./filesystem";
import { geminiError, type GeminiError } from "./gemini-error";
import {
  pinnedGeminiFlatContractBody,
  pinnedGeminiFlatImageContractBody,
} from "./gemini-flat-contract";

const AUTH_WINDOW_MS = 300_000;
const DEADLINE_MS = 8_000;
type Authorization = Readonly<{ issuedAt: number; expiresAt: number; mac: string }>;
type Format = Parameters<typeof inspectHostedSmokeResponse>[1];
const LLAMA: Format = "workers-ai-rest";
const GEMINI: Format = "gemini-generate-content";
type GrantScope = Format | "m314d" | "m314e";
type Transport = (body: string, signal: AbortSignal) => Promise<Response>;
type Observation = {
  outcome:
    | "abstained"
    | "ingredients-proposed"
    | "invalid-output"
    | "provider-error"
    | "timeout"
    | "transport-unknown";
  httpStatus: number | null;
  elapsedMs: number;
  responseBytes: number | null;
  diagnostic: ReturnType<typeof inspectHostedSmokeResponse>["diagnostic"] | null;
  inputTokens: number | null;
  outputTokens: number | null;
  providerError?: GeminiError;
  thinkingTokens?: number | null;
  totalTokens?: number | null;
  providerRay: string | null;
  finishReason: string | null;
  returnedModel: string | null;
};

export function smokeAuthorizationMac(
  key: Uint8Array,
  account: string,
  bodyDigest: string,
  issuedAt: number,
  expiresAt: number,
  scope: GrantScope = LLAMA,
) {
  const domain = {
    "workers-ai-rest": "m312-workers-free-zero-spend",
    "gemini-generate-content": "m314b-gemini-free-zero-spend",
    m314d: "m314d-gemini-free-zero-spend",
    m314e: "m314e-gemini-free-zero-spend",
  }[scope];
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        domain,
        account,
        scope === LLAMA ? WORKERS_AI_SMOKE_MODEL : GEMINI_SMOKE_MODEL,
        ...(scope === "m314d" || scope === "m314e" ? [GEMINI_GENERATE_CONTENT_URL] : []),
        bodyDigest,
        issuedAt,
        expiresAt,
      ]),
    )
    .digest("hex");
}

function authorized(
  key: Uint8Array,
  account: string,
  bodyDigest: string,
  auth: Authorization,
  now: number,
  scope: GrantScope,
) {
  if (
    key.length !== 32 ||
    !(scope === LLAMA ? /^[a-f0-9]{32}$/ : /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/).test(account) ||
    !/^[a-f0-9]{64}$/.test(auth.mac) ||
    !Number.isSafeInteger(auth.issuedAt) ||
    !Number.isSafeInteger(auth.expiresAt) ||
    now < auth.issuedAt ||
    now >= auth.expiresAt ||
    auth.expiresAt - auth.issuedAt > AUTH_WINDOW_MS
  )
    return false;
  return timingSafeEqual(
    Buffer.from(auth.mac, "hex"),
    Buffer.from(
      smokeAuthorizationMac(key, account, bodyDigest, auth.issuedAt, auth.expiresAt, scope),
      "hex",
    ),
  );
}

async function observe(
  send: Transport,
  body: string,
  signal: AbortSignal,
  started: number,
  format: Format,
): Promise<Observation> {
  const result: Observation = {
    outcome: "transport-unknown",
    httpStatus: null,
    elapsedMs: 0,
    responseBytes: null,
    diagnostic: null,
    inputTokens: null,
    outputTokens: null,
    providerRay: null,
    finishReason: null,
    returnedModel: null,
  };
  const response = await send(body, signal);
  result.httpStatus = response.status;
  const ray = response.headers.get("cf-ray");
  if (ray && /^[a-f0-9]{16,32}-[A-Z]{3}$/.test(ray)) result.providerRay = ray;
  const stream = response.body;
  const readGeminiError = format === GEMINI && !response.ok;
  if (signal.aborted || (!response.ok && !readGeminiError)) {
    void stream?.cancel().catch(() => {});
    result.outcome = signal.aborted ? "timeout" : "provider-error";
    return { ...result, elapsedMs: performance.now() - started };
  }
  if (readGeminiError) result.outcome = "provider-error";
  const bytes = new Uint8Array(HOSTED_VISION_SMOKE_RESPONSE_LIMIT);
  const reader = stream?.getReader();
  try {
    let used = 0;
    while (reader && !signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.byteLength > bytes.length - used) {
        if (readGeminiError) result.providerError = geminiError(response.status, "oversized");
        else {
          result.outcome = "invalid-output";
          result.diagnostic = "response-size";
        }
        return { ...result, elapsedMs: performance.now() - started };
      }
      bytes.set(chunk.value, used);
      used += chunk.value.byteLength;
    }
    if (signal.aborted)
      return { ...result, outcome: "timeout", elapsedMs: performance.now() - started };
    result.responseBytes = used;
    const bounded = bytes.subarray(0, used);
    if (readGeminiError) {
      result.providerError = geminiError(response.status, used ? "read" : "missing", bounded);
      return { ...result, elapsedMs: performance.now() - started };
    }
    const { result: parsed, diagnostic } = inspectHostedSmokeResponse(bounded, format);
    result.diagnostic = diagnostic;
    result.outcome = parsed.ok
      ? parsed.proposal.ingredients.length
        ? "ingredients-proposed"
        : "abstained"
      : parsed.reason === "unavailable"
        ? "provider-error"
        : "invalid-output";
    try {
      // Meter hints are optional observations. They never settle the durable attempt.
      const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bounded));
      const usage = envelope?.result?.usage;
      const tokenCount = (value: unknown) =>
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
      if (format === GEMINI) {
        const usage = envelope?.usageMetadata;
        result.inputTokens = tokenCount(usage?.promptTokenCount);
        result.outputTokens = tokenCount(usage?.candidatesTokenCount);
        result.thinkingTokens = tokenCount(usage?.thoughtsTokenCount);
        result.totalTokens = tokenCount(usage?.totalTokenCount);
        const finish = envelope?.candidates?.[0]?.finishReason;
        if (
          finish === "STOP" ||
          finish === "MAX_TOKENS" ||
          finish === "SAFETY" ||
          finish === "RECITATION"
        )
          result.finishReason = finish;
        const model = envelope?.modelVersion;
        if (
          typeof model === "string" &&
          /^gemini-3\.1-flash-lite(?:-[a-z0-9.]{1,24})?$/.test(model)
        )
          result.returnedModel = model;
      } else if (envelope?.success === true) {
        result.inputTokens = tokenCount(usage?.prompt_tokens);
        result.outputTokens = tokenCount(usage?.completion_tokens);
        const finish = envelope?.result?.finish_reason;
        if (finish === "stop" || finish === "length" || finish === "content_filter")
          result.finishReason = finish;
        if (envelope?.result?.model === WORKERS_AI_SMOKE_MODEL)
          result.returnedModel = WORKERS_AI_SMOKE_MODEL;
      }
    } catch {
      // An unparseable response has no usable metering evidence.
    }
    return { ...result, elapsedMs: performance.now() - started };
  } catch (error) {
    if (!readGeminiError || signal.aborted) throw error;
    result.providerError = geminiError(response.status, "unreadable");
    return { ...result, elapsedMs: performance.now() - started };
  } finally {
    bytes.fill(0);
    void reader?.cancel().catch(() => {});
  }
}

export const GEMINI_REQUEST_DIGEST =
  "c51c04117980b757ce6a112e6664e95b7bad8858c25b954c0cbc4401f595cbd6";
export const GEMINI_PROMPT_DIGEST =
  "c0d351d11a68b6c7a6cb3b737e14226904958787704c7a703c347630300685fe";
export const GEMINI_SCHEMA_DIGEST =
  "7da0c4ba6057862cd3795b94ac3a4792ff885ad3a3d5ac85313a48beaee01732";

export async function pinnedGeminiBody(jpeg: Uint8Array) {
  const request = await prepareGeminiSmokeRequest(jpeg);
  if (!request) return null;
  const sha = (value: string) => createHash("sha256").update(value).digest("hex");
  const body = JSON.stringify(request);
  if (
    sha(request.contents[0]?.parts[0]?.text ?? "") !== GEMINI_PROMPT_DIGEST ||
    sha(JSON.stringify(request.generationConfig.responseFormat.text.schema)) !==
      GEMINI_SCHEMA_DIGEST ||
    sha(body) !== GEMINI_REQUEST_DIGEST
  )
    return null;
  return body;
}

/** Single-operator local ledger. This module never owns credentials or a live transport. */
export async function runHostedVisionOnce(
  root: string,
  account: string,
  jpeg: Uint8Array,
  auth: Authorization,
  key: Uint8Array,
  send: Transport,
  format: Format = LLAMA,
) {
  const body =
    format === GEMINI
      ? await pinnedGeminiBody(jpeg)
      : JSON.stringify(await prepareWorkersAiSmokeRequest(jpeg));
  return runPinnedRequestOnce(root, account, body, auth, key, send, format, format);
}

export function runGeminiFlatContractOnce(
  root: string,
  account: string,
  auth: Authorization,
  key: Uint8Array,
  send: Transport,
) {
  return runPinnedRequestOnce(
    root,
    account,
    pinnedGeminiFlatContractBody(),
    auth,
    key,
    send,
    GEMINI,
    "m314d",
  );
}

/** The fixed synthetic image probe shares the same bounded admission and observation path. */
export async function runGeminiFlatImageContractOnce(
  root: string,
  account: string,
  jpeg: Uint8Array,
  auth: Authorization,
  key: Uint8Array,
  send: Transport,
) {
  return runPinnedRequestOnce(
    root,
    account,
    await pinnedGeminiFlatImageContractBody(jpeg),
    auth,
    key,
    send,
    GEMINI,
    "m314e",
  );
}

async function runPinnedRequestOnce(
  root: string,
  account: string,
  body: string | null,
  auth: Authorization,
  key: Uint8Array,
  send: Transport,
  format: Format,
  scope: GrantScope,
): Promise<
  { outcome: "preflight-denied" | "admission-denied" } | (Observation & { recorded: boolean })
> {
  if (!body || body === "null") return { outcome: "preflight-denied" };
  const bodyDigest = createHash("sha256").update(body).digest("hex");
  const now = Date.now();
  if (!authorized(key, account, bodyDigest, auth, now, scope))
    return { outcome: "preflight-denied" };
  try {
    inspectDirectory(root);
    // O_EXCL is the atomic owner election. No terminal outcome releases this file.
    writeExclusive(
      path.join(root, "dispatch.json"),
      Buffer.from(
        JSON.stringify({
          bodyDigest,
          at: new Date(now).toISOString(),
          state: "consumed-unreconciled",
        }),
      ),
    );
    syncDirectory(root);
  } catch {
    return { outcome: "admission-denied" };
  }
  // An expired grant after durable admission remains consumed without sending.
  const dispatchTime = Date.now();
  if (dispatchTime < now || dispatchTime >= auth.expiresAt) return { outcome: "admission-denied" };

  const controller = new AbortController();
  const started = performance.now();
  const failure = (outcome: "timeout" | "transport-unknown"): Observation => ({
    outcome,
    elapsedMs: performance.now() - started,
    httpStatus: null,
    responseBytes: null,
    diagnostic: null,
    inputTokens: null,
    outputTokens: null,
    providerRay: null,
    finishReason: null,
    returnedModel: null,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Observation>((resolve) => {
    timer = setTimeout(() => {
      resolve(failure("timeout"));
      controller.abort();
    }, DEADLINE_MS);
  });
  let observation: Observation;
  try {
    observation = await Promise.race([
      observe(send, body, controller.signal, started, format),
      deadline,
    ]);
  } catch {
    observation = failure(controller.signal.aborted ? "timeout" : "transport-unknown");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  try {
    writeExclusive(path.join(root, "observation.json"), Buffer.from(JSON.stringify(observation)));
    syncDirectory(root);
    return { ...observation, recorded: true };
  } catch {
    // The durable pre-dispatch marker is retained even if the observation cannot be written.
    return { ...observation, recorded: false };
  }
}
