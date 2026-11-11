/** M3.7D only: fixed account/Worker, reviewed synthetic fixtures, unconditional retirement. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, symlinkSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tooling, repository, checkTools } from "./resolve.mjs";
import { imageTrialLifecycle } from "./image-hosted-operation.mjs";
import { imageTrialSequence } from "./image-trial-sequence.mjs";
checkTools();
if (!process.argv.includes("--authorized-m37d-free-trial"))
  throw new Error("explicit-authorization-required");
const account = "00000000000000000000000000000003",
  target = "macrolens-image-trial-m37d";
const endpoint = `https://${target}.retired-worker-1.invalid`,
  ordinary = "https://macrolens-scan-gateway-dev.retired-worker-1.invalid";
const directory = path.join(repository, ".wrangler/m37d-verification");
mkdirSync(directory, { recursive: true });
const logDirectory = mkdtempSync(path.join(tmpdir(), "macrolens-m37d-logs-")),
  logSink = path.join(logDirectory, "wrangler.log");
symlinkSync("/dev/null", logSink);
const cli = path.join(path.dirname(tooling.resolve("wrangler/package.json")), "bin/wrangler.js");
let auth = randomBytes(32).toString("hex"),
  signing = randomBytes(32).toString("hex");
const evidence = {
  milestone: "M3.7D",
  account,
  target,
  endpoint,
  beganAt: new Date().toISOString(),
  preflight: JSON.parse(
    readFileSync(path.join(repository, ".wrangler/m37d-preflight.json"), "utf8"),
  ),
  steps: [],
  checks: {},
  requests: [],
  versions: [],
  cleanup: {},
  outcome: null,
};
if (
  evidence.preflight.account !== account ||
  evidence.preflight.workersFree !== true ||
  evidence.preflight.noPaymentMethod !== true ||
  evidence.preflight.imagesBindingOfferedWithoutUpgrade !== true ||
  evidence.preflight.transformationsAllowance - evidence.preflight.transformationsUsed < 10 ||
  Date.now() - Date.parse(evidence.preflight.observedAt) > 1200000
)
  throw new Error("fresh-account-preflight-required");
const evidenceFile = "/private/tmp/macrolens-m37d-hosted.json";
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
let requestSequence = 0;
async function call(name, { key = auth, method = "POST", headers = {}, body } = {}) {
  const started = Date.now();
  const requestId = `d${String(++requestSequence).padStart(3, "0")}`;
  let response;
  try {
    response = await fetch(endpoint + name, {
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
  } catch {
    evidence.requests.push({
      requestId,
      path: name,
      terminalState: "transport-unknown",
      status: null,
      latencyMs: Date.now() - started,
    });
    save();
    throw new Error("request-transport-unknown");
  }
  const value = await response.json().catch(() => ({ ok: false, code: "non-json" }));
  if (JSON.stringify(value).includes(auth) || JSON.stringify(value).includes(signing))
    throw new Error("private-value-exposure");
  evidence.requests.push({
    requestId,
    terminalState: "http-response",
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
  () =>
    imageTrialSequence({
      request: call,
      record: (name, ok) => check(ok, name),
      snapshot: (body) => {
        evidence.applicationSnapshot = body;
        save();
      },
      counters: (value) => {
        evidence.controlCounterEvidence = value;
        save();
      },
      now: Date.now,
      end: () => windowEnd,
      waitUntil: async (target) => {
        while (Date.now() < target) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(20000, target - Date.now())));
          console.log("Fixed expiry wait; no managed retries or window changes.");
        }
      },
    }),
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
