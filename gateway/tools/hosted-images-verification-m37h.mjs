import { operatorRequestOptions } from "./operator-request.mjs";
/** M3.7H only: fixed account/Worker, reviewed synthetic fixtures, unconditional retirement. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, symlinkSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tooling, repository, checkTools } from "./resolve.mjs";
import { imageTrialLifecycle } from "./image-hosted-operation.mjs";
import { deliveredImageSequence, readTrialControl } from "./image-delivered-sequence.mjs";
import { createImageHostedRuntime } from "./image-hosted-runtime.mjs";
checkTools();
const rehearsal = process.argv.includes("--rehearse-local");
if (!rehearsal && !process.argv.includes("--authorized-m37h-free-trial"))
  throw new Error("explicit-authorization-required");
const account = "00000000000000000000000000000003",
  target = "macrolens-image-trial-m37h";
const endpoint = `https://${target}.retired-worker-1.invalid`,
  ordinary = "https://macrolens-scan-gateway-dev.retired-worker-1.invalid";
const directory = path.join(repository, ".wrangler/m37h-verification");
mkdirSync(directory, { recursive: true });
const logDirectory = mkdtempSync(path.join(tmpdir(), "macrolens-m37h-logs-")),
  logSink = path.join(logDirectory, "wrangler.log");
symlinkSync("/dev/null", logSink);
const cli = path.join(path.dirname(tooling.resolve("wrangler/package.json")), "bin/wrangler.js");
let auth = randomBytes(32).toString("hex"),
  signing = randomBytes(32).toString("hex");
const evidence = {
  milestone: "M3.7H",
  rehearsal,
  account,
  target,
  endpoint,
  beganAt: new Date().toISOString(),
  preflight: rehearsal
    ? { localOnly: true }
    : JSON.parse(readFileSync(path.join(repository, ".wrangler/m37h-preflight.json"), "utf8")),
  attestations: [],
  steps: [],
  checks: {},
  requests: [],
  versions: [],
  cleanup: {},
  outcome: null,
};
if (
  !rehearsal &&
  (evidence.preflight.account !== account ||
    evidence.preflight.workersFree !== true ||
    evidence.preflight.permissionsVerified !== true ||
    evidence.preflight.newNameUnused !== true ||
    evidence.preflight.localGatePassed !== true ||
    !Number.isInteger(evidence.preflight.transformationsAllowance) ||
    !Number.isInteger(evidence.preflight.transformationsUsed) ||
    evidence.preflight.transformationsUsed < 0 ||
    !Number.isFinite(Date.parse(evidence.preflight.observedAt)) ||
    Date.now() < Date.parse(evidence.preflight.observedAt) ||
    evidence.preflight.noPaymentMethod !== true ||
    evidence.preflight.imagesBindingOfferedWithoutUpgrade !== true ||
    evidence.preflight.transformationsAllowance - evidence.preflight.transformationsUsed < 5 ||
    Date.now() - Date.parse(evidence.preflight.observedAt) > 1200000)
)
  throw new Error("fresh-account-preflight-required");
const evidenceFile = rehearsal
  ? "/private/tmp/macrolens-m37h-rehearsal.json"
  : "/private/tmp/macrolens-m37h-hosted.json";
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
  migrations: [{ tag: "m37h-isolated-v1", new_sqlite_classes: ["ImageTrialLedger"] }],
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
let localRuntime,
  localStart = 0;
const localPersistence = mkdtempSync(path.join(tmpdir(), "macrolens-m37h-operator-"));
const responseRecords = new WeakMap();
async function callRaw(name, { key = auth, method = "POST", headers = {}, body } = {}) {
  const started = Date.now();
  const record = {
    requestId: `h${String(++requestSequence).padStart(3, "0")}`,
    path: name,
    sentAt: new Date(started).toISOString(),
    terminalState: "pending",
  };
  evidence.requests.push(record);
  save();
  try {
    const response = rehearsal
      ? await localRuntime.requestRaw(name, key === null ? undefined : key, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
        })
      : await fetch(endpoint + name, operatorRequestOptions({ key, method, headers, body }));
    Object.assign(record, {
      status: response.status,
      headersLatencyMs: Date.now() - started,
      terminalState: "http-response",
      noStore: response.headers.get("cache-control") === "no-store",
    });
    responseRecords.set(response, record);
    save();
    return response;
  } catch {
    Object.assign(record, {
      status: null,
      terminalState: "transport-unknown",
      headersLatencyMs: Date.now() - started,
    });
    save();
    throw new Error("request-transport-unknown");
  }
}
async function call(name, options = {}) {
  const response = await callRaw(name, options);
  const body = await readTrialControl(response);
  const record = responseRecords.get(response);
  if (
    typeof body.code === "string" &&
    ["closed", "unconfigured", "unavailable"].includes(body.code)
  )
    record.code = body.code;
  save();
  return {
    status: response.status,
    body,
    noStore: response.headers.get("cache-control") === "no-store",
  };
}
let windowEnd = 0;
const result = await imageTrialLifecycle(
  {
    async provisionClosed() {
      if (rehearsal) {
        const dry = { ...closedConfig, account_id: undefined, workers_dev: false };
        const dryFile = path.join(directory, "local-package.json");
        writeFileSync(dryFile, JSON.stringify(dry));
        command([
          "deploy",
          "--dry-run",
          "--config",
          dryFile,
          "--outdir",
          path.join(directory, "closed-package"),
        ]);
        const activeDry = {
          ...dry,
          main: path.join(repository, "gateway/image-trial-hosted.ts"),
          images: { binding: "IMAGES" },
        };
        writeFileSync(dryFile, JSON.stringify(activeDry));
        command([
          "deploy",
          "--dry-run",
          "--config",
          dryFile,
          "--outdir",
          path.join(directory, "active-package"),
        ]);
        localRuntime = await createImageHostedRuntime(localPersistence, {}, "retired");
        check(
          (await call("/trial/outputs/clean", { key: null })).status === 410,
          "provisionedClosed",
        );
      } else deploy(closedFile);
      evidence.steps.push("isolated-retired-worker-provisioned");
      save();
      console.log("New isolated Worker provisioned closed; no Images binding.");
    },
    async putSecrets() {
      if (!rehearsal)
        command(
          ["secret", "bulk", "--config", closedFile],
          JSON.stringify({ IMAGE_TRIAL_AUTH_KEY: auth, IMAGE_TRIAL_SIGNING_KEY: signing }),
        );
      evidence.steps.push("two-cloudflare-test-secrets-installed");
      save();
    },
    async activate() {
      const start = Date.now(),
        end = start + 180000;
      windowEnd = end;
      evidence.window = {
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        durationMs: 180000,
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
      if (rehearsal) {
        await localRuntime.dispose();
        localStart = start;
        localRuntime = await createImageHostedRuntime(localPersistence, {
          ...active.vars,
          IMAGE_TRIAL_AUTH_KEY: auth,
          IMAGE_TRIAL_SIGNING_KEY: signing,
        });
        await localRuntime.control({ now: start });
      } else deploy(activeFile);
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
      if (rehearsal) {
        evidence.localCalls = (await localRuntime.inspect()).calls;
        evidence.localActiveEgress = localRuntime.outbound;
        check(evidence.localActiveEgress === 0, "rehearsalNoExternalCalls");
        await localRuntime.dispose();
        localRuntime = await createImageHostedRuntime(localPersistence, {}, "retired");
      } else deploy(closedFile);
      evidence.steps.push("independent-retirement-artifact-deployed");
      save();
      console.log("Retirement artifact deployed without Images binding.");
    },
    async deleteSecrets() {
      if (!rehearsal)
        command(
          ["secret", "bulk", "--config", closedFile],
          JSON.stringify({ IMAGE_TRIAL_AUTH_KEY: null, IMAGE_TRIAL_SIGNING_KEY: null }),
        );
      evidence.steps.push("both-current-test-secrets-deleted");
      save();
    },
    async verifyClosed() {
      const secrets = rehearsal
        ? []
        : JSON.parse(command(["secret", "list", "--config", closedFile]));
      evidence.cleanup.currentSecretsEmpty = secrets.length === 0;
      const probes = [];
      for (const name of [
        "/trial/status",
        "/trial/permits/clean",
        "/trial/images/clean",
        "/trial/output-permits/clean",
        "/trial/outputs/clean",
      ])
        for (const key of [auth, null, "wrong"]) {
          const r = await call(name, { key });
          probes.push(r.status === 410 && r.body.code === "closed" && r.noStore);
        }
      evidence.cleanup.operatorClosedProbes = probes.every(Boolean);
      const ordinaryProbes = [];
      for (const name of rehearsal ? [] : ["/", "/scan", "/permits/issue"]) {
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
      if (rehearsal)
        evidence.ordinaryProbeScope = "not sent; ordinary runtime covered by full local suite";
      save();
      return Object.values(evidence.cleanup).every(Boolean);
    },
  },
  () =>
    deliveredImageSequence({
      requestRaw: callRaw,
      observation: (safe, response) => {
        Object.assign(responseRecords.get(response), safe);
        save();
      },
      attestation: (value) => {
        evidence.attestations.push(value);
        save();
      },
      record: (name, ok) => check(ok, name),
      snapshot: (body) => {
        evidence.applicationSnapshot = body;
        save();
      },
      counters: (value) => {
        evidence.controlCounterEvidence = value;
        save();
      },
      now: () => (rehearsal ? localStart + 60100 : Date.now()),
      end: () => windowEnd,
      waitUntil: async (target) => {
        if (rehearsal) {
          await localRuntime.control({ now: target });
          return;
        }
        while (Date.now() < target) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(20000, target - Date.now())));
          console.log("Fixed expiry wait; no managed retries or window changes.");
        }
      },
    }),
);
if (rehearsal) {
  evidence.localEgress = localRuntime.outbound;
  await localRuntime.dispose();
}
rmSync(localPersistence, { recursive: true, force: true });
evidence.outcome = result.outcome
  ? {
      ...result.outcome,
      hostedIndependentDecode:
        !rehearsal && evidence.attestations.some((a) => a.ok && a.independentDecode),
      independentlyVerifiedOutputs: evidence.attestations.filter((a) => a.ok && a.independentDecode)
        .length,
    }
  : null;
evidence.lifecycleFailed = result.failure;
evidence.cleanup = { ...evidence.cleanup, ...result.cleanup };
evidence.finishedAt = new Date().toISOString();
auth = "";
signing = "";
rmSync(logDirectory, { recursive: true, force: true });
rmSync(activeFile, { force: true });
save();
console.log(
  JSON.stringify(
    {
      evidenceFile,
      outcome: evidence.outcome,
      cleanup: evidence.cleanup,
      requests: evidence.requests.length,
      attestations: evidence.attestations.length,
    },
    null,
    2,
  ),
);
if (result.failure || Object.values(evidence.cleanup).some((v) => v !== true)) process.exitCode = 1;
