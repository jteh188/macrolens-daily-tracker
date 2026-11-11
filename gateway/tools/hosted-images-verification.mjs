/** M3.7C only: fixed account/Worker, reviewed synthetic fixtures, unconditional retirement. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tooling, repository, checkTools } from "./resolve.mjs";
import { imageTrialLifecycle, concurrentStatusDelta } from "./image-hosted-operation.mjs";
checkTools();
if (!process.argv.includes("--authorized-m37c-free-trial"))
  throw new Error("explicit-authorization-required");
const account = "00000000000000000000000000000003",
  target = "macrolens-image-trial-dev";
const endpoint = `https://${target}.retired-worker-1.invalid`,
  ordinary = "https://macrolens-scan-gateway-dev.retired-worker-1.invalid";
const directory = path.join(repository, ".wrangler/m37c-verification");
mkdirSync(directory, { recursive: true });
const logDirectory = mkdtempSync(path.join(tmpdir(), "macrolens-m37c-logs-")),
  logSink = path.join(logDirectory, "wrangler.log");
symlinkSync("/dev/null", logSink);
const cli = path.join(path.dirname(tooling.resolve("wrangler/package.json")), "bin/wrangler.js");
let auth = randomBytes(32).toString("hex"),
  signing = randomBytes(32).toString("hex");
const evidence = {
  milestone: "M3.7C",
  account,
  target,
  endpoint,
  beganAt: new Date().toISOString(),
  preflight: {
    workersFree: true,
    noPaymentMethod: true,
    transformationsUsed: 0,
    transformationsAllowance: 5000,
    workerRequestsToday: 135,
    workerDailyAllowance: 100000,
    imagesBindingOfferedWithoutUpgrade: true,
  },
  steps: [],
  checks: {},
  requests: [],
  versions: [],
  cleanup: {},
  outcome: null,
};
const evidenceFile = "/private/tmp/macrolens-m37c-hosted.json";
const save = () => writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));
function command(args, input) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: repository,
    encoding: "utf8",
    input,
    timeout: 60000,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: logSink },
  });
  if (result.status !== 0) throw new Error("cloudflare-control-operation-failed");
  const version = result.stdout.match(/Current Version ID: ([a-f0-9-]+)/)?.[1];
  if (version) evidence.versions.push(version);
  return result.stdout;
}
const closedConfig = {
  name: target,
  account_id: account,
  main: path.join(repository, "gateway/image-trial-retired.ts"),
  compatibility_date: "2026-11-04",
  workers_dev: true,
  preview_urls: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  },
  vars: { IMAGE_TRIAL_MODE: "disabled", IMAGE_TRIAL_START: "0", IMAGE_TRIAL_END: "0" },
  durable_objects: { bindings: [{ name: "IMAGE_TRIAL_LEDGER", class_name: "ImageTrialLedger" }] },
  migrations: [{ tag: "m37-hosted-v1", new_sqlite_classes: ["ImageTrialLedger"] }],
};
const closedFile = path.join(directory, "retired.json"),
  activeFile = path.join(directory, "active.json");
writeFileSync(closedFile, JSON.stringify(closedConfig, null, 2));
const deploy = (file) =>
  command(["deploy", "--config", file, "--no-autoconfig", "--no-upload-source-maps"]);
function check(ok, name) {
  evidence.checks[name] = Boolean(ok);
  save();
  if (!ok) throw new Error("verification-check-failed");
}
async function call(name, { key = auth, method = "POST", headers = {}, body } = {}) {
  const started = Date.now();
  const response = await fetch(endpoint + name, {
    method,
    headers: {
      ...(method === "POST"
        ? { "content-length": String(body === undefined ? 0 : Buffer.byteLength(body)) }
        : {}),
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      ...headers,
    },
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const value = await response.json().catch(() => ({ ok: false, code: "non-json" }));
  if (JSON.stringify(value).includes(auth) || JSON.stringify(value).includes(signing))
    throw new Error("private-value-exposure");
  evidence.requests.push({
    path: name,
    status: response.status,
    code: typeof value.code === "string" ? value.code : null,
    latencyMs: Date.now() - started,
    noStore: response.headers.get("cache-control") === "no-store",
    ...(typeof value.operationId === "string" ? { operationId: value.operationId } : {}),
  });
  save();
  return {
    status: response.status,
    body: value,
    noStore: response.headers.get("cache-control") === "no-store",
  };
}
const mint = (fixture) =>
  call(`/trial/permits/${fixture}`, {
    headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
  });
const image = (fixture, permit) =>
  call(`/trial/images/${fixture}`, { headers: { "x-macrolens-scan-permit": permit } });
let windowEnd = 0;
const result = await imageTrialLifecycle(
  {
    async provisionClosed() {
      deploy(closedFile);
      evidence.steps.push("isolated-retired-worker-provisioned");
      save();
      console.log("New isolated Worker provisioned closed; no Images binding.");
    },
    async putSecrets() {
      command(
        ["secret", "bulk", "--config", closedFile],
        JSON.stringify({ IMAGE_TRIAL_AUTH_KEY: auth, IMAGE_TRIAL_SIGNING_KEY: signing }),
      );
      evidence.steps.push("two-cloudflare-test-secrets-installed");
      save();
    },
    async activate() {
      const start = Date.now(),
        end = start + 120000;
      windowEnd = end;
      evidence.window = {
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        durationMs: 120000,
      };
      const active = {
        ...closedConfig,
        main: path.join(repository, "gateway/image-trial-hosted.ts"),
        vars: {
          IMAGE_TRIAL_MODE: "synthetic",
          IMAGE_TRIAL_START: String(start),
          IMAGE_TRIAL_END: String(end),
        },
        images: { binding: "IMAGES" },
      };
      writeFileSync(activeFile, JSON.stringify(active, null, 2));
      save();
      console.log(
        `Recorded fixed UTC window BEFORE activation: ${evidence.window.start} through ${evidence.window.end}`,
      );
      deploy(activeFile);
      evidence.steps.push("fixed-window-images-binding-activated");
      save();
      console.log("Fixed-window harness activated; starting synthetic checks.");
    },
    async retire() {
      if (windowEnd && Date.now() < windowEnd) {
        try {
          await call("/trial/close");
        } catch {
          /* Replacement remains mandatory. */
        }
      }
      deploy(closedFile);
      evidence.steps.push("independent-retirement-artifact-deployed");
      save();
      console.log("Retirement artifact deployed without Images binding.");
    },
    async deleteSecrets() {
      command(
        ["secret", "bulk", "--config", closedFile],
        JSON.stringify({ IMAGE_TRIAL_AUTH_KEY: null, IMAGE_TRIAL_SIGNING_KEY: null }),
      );
      evidence.steps.push("both-current-test-secrets-deleted");
      save();
    },
    async verifyClosed() {
      const secrets = JSON.parse(command(["secret", "list", "--config", closedFile]));
      evidence.cleanup.currentSecretsEmpty = secrets.length === 0;
      const probes = [];
      for (const name of ["/trial/status", "/trial/permits/clean", "/trial/images/clean"])
        for (const key of [auth, null, "wrong"]) {
          const r = await call(name, { key });
          probes.push(r.status === 410 && r.body.code === "closed" && r.noStore);
        }
      evidence.cleanup.operatorClosedProbes = probes.every(Boolean);
      const ordinaryProbes = [];
      for (const name of ["/", "/scan", "/permits/issue"]) {
        const r = await fetch(ordinary + name, {
            redirect: "error",
            signal: AbortSignal.timeout(12000),
          }),
          b = await r.json();
        ordinaryProbes.push(
          r.status === 503 &&
            b.code === "unconfigured" &&
            r.headers.get("cache-control") === "no-store",
        );
      }
      evidence.cleanup.ordinaryDefaultDeny = ordinaryProbes.every(Boolean);
      save();
      return Object.values(evidence.cleanup).every(Boolean);
    },
  },
  async () => {
    check((await call("/trial/status", { key: null })).status === 401, "missingAuthDenied");
    check((await call("/trial/status", { key: "wrong" })).status === 401, "wrongAuthDenied");
    check((await call("/trial/status", { method: "GET" })).status === 400, "wrongMethodDenied");
    check(
      (await call("/trial/status", { body: "synthetic-invalid-body" })).status === 400,
      "bodyDeniedWithoutImageUpload",
    );
    check((await call("/trial/permits/clean")).status === 403, "unsignedConsentDenied");
    const permit = await mint("clean");
    check(permit.status === 200, "authenticatedSyntheticPermit");
    if (permit.body.expiresAt >= windowEnd - 1000)
      return { completed: false, reason: "insufficient-window-for-independent-permit-expiry" };
    check((await image("metadata", permit.body.permit)).status === 403, "fixtureMismatchDenied");
    check((await image("clean", permit.body.permit + "A")).status === 403, "tamperedPermitDenied");
    const beforeBurst = await call("/trial/status");
    const statuses = await Promise.all(Array.from({ length: 5 }, () => call("/trial/status")));
    const afterBurst = await call("/trial/status");
    evidence.controlCounterEvidence = {
      before: beforeBurst.body.used,
      snapshots: statuses.map((r) => r.body.used),
      after: afterBurst.body.used,
    };
    check(
      statuses.every((r) => r.status === 200),
      "concurrentControlRequests",
    );
    check(
      beforeBurst.status === 200 &&
        afterBurst.status === 200 &&
        concurrentStatusDelta(beforeBurst.body.used, statuses, afterBurst.body.used),
      "authoritativeConcurrentRequestDelta",
    );
    console.log(
      "Authentication, consent, fixture binding and concurrent control checks passed; waiting for fixed permit expiry.",
    );
    while (Date.now() <= permit.body.expiresAt + 100) {
      await new Promise((r) =>
        setTimeout(r, Math.min(20000, permit.body.expiresAt + 101 - Date.now())),
      );
      console.log("Fixed permit-expiry wait; no transformation requests or retries.");
    }
    check((await image("clean", permit.body.permit)).status === 403, "actualSignedPermitExpiry");
    for (const id of [
      "truncated",
      "oversized",
      "bad-crc",
      "overpixels",
      "overdimension",
      "too-many-chunks",
      "animated",
    ])
      check((await image(id, "")).body.code === "input", `invalid-${id}-before-managed-processing`);
    if (Date.now() > windowEnd - 15000)
      return { completed: false, reason: "window-safety-reserve" };
    const p = await mint("clean");
    check(p.status === 200, "freshPermitAfterExpiry");
    const duplicates = await Promise.all(
      Array.from({ length: 5 }, () => image("clean", p.body.permit)),
    );
    const status = await call("/trial/status");
    evidence.applicationSnapshot = status.body;
    save();
    const success = duplicates.filter((r) => r.status === 200);
    check(success.length <= 1, "duplicateRequestsNeverProduceMultipleSuccesses");
    check(
      status.status === 200 && status.body.dispatches === 1,
      "oneDurableDispatchForConcurrentDuplicates",
    );
    if (success.length !== 1) {
      console.log(
        "Managed processing did not pass the strict output gate; stopping and retiring without retries.",
      );
      return {
        completed: false,
        reason: "managed-call-failed-strict-gate",
        responses: duplicates.map((r) => ({ status: r.status, code: r.body.code ?? null })),
        reservedDispatches: 1,
      };
    }
    check((await image("clean", p.body.permit)).status === 403, "successfulPermitReplayDenied");
    for (const id of ["metadata", "wide"]) {
      if (Date.now() > windowEnd - 15000)
        return { completed: false, reason: "window-safety-reserve" };
      const p = await mint(id);
      check(p.status === 200, `permit-${id}`);
      const r = await image(id, p.body.permit);
      if (r.status !== 200) {
        evidence.applicationSnapshot = (await call("/trial/status")).body;
        save();
        return { completed: false, reason: `strict-output-failure-${id}` };
      }
      check(
        r.body.width === (id === "wide" ? 512 : 2) && r.body.height === (id === "wide" ? 256 : 2),
        `dimensions-${id}`,
      );
      check(r.body.outputBytes <= 1048576 && r.noStore, `output-size-no-store-${id}`);
    }
    const bad = await mint("bad-deflate");
    check(bad.status === 200, "bad-deflate-permit");
    const rejected = await image("bad-deflate", bad.body.permit);
    evidence.applicationSnapshot = (await call("/trial/status")).body;
    save();
    return {
      completed: false,
      reason: "malformed-decode-case-completed-or-failed-closed",
      badDeflateStatus: rejected.status,
      badDeflateCode: rejected.body.code ?? null,
      scopeLimitations: [
        "metadata-only response prevents independent hosted pixel decoding",
        "no transparency fixture in approved catalogue",
        "no hosted SQL fault injection endpoint",
      ],
    };
  },
);
evidence.outcome = result.outcome;
evidence.lifecycleFailed = result.failure;
evidence.cleanup = { ...evidence.cleanup, ...result.cleanup };
evidence.finishedAt = new Date().toISOString();
auth = "";
signing = "";
rmSync(logDirectory, { recursive: true, force: true });
rmSync(activeFile, { force: true });
save();
console.log(JSON.stringify(evidence, null, 2));
if (result.failure || Object.values(evidence.cleanup).some((v) => v !== true)) process.exitCode = 1;
