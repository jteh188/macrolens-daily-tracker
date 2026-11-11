/** Explicitly authorized M3.6B operation only. Secret exists only in this process's memory
 * and Cloudflare's secret binding; never in files, arguments, logs, or evidence JSON. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tooling, repository, checkTools } from "./resolve.mjs";
checkTools();
if (!process.argv.includes("--authorized-hosted-run"))
  throw new Error("explicit-hosted-authorization-required");
const cli = path.join(path.dirname(tooling.resolve("wrangler/package.json")), "bin/wrangler.js");
const target = "macrolens-synthetic-verifier-dev";
const account = "00000000000000000000000000000003";
const endpoint = `https://${target}.retired-worker-1.invalid`;
const ordinary = "https://macrolens-scan-gateway-dev.retired-worker-1.invalid";
const output = "/private/tmp/macrolens-m36b-hosted-verification-final.json";
const directory = path.join(repository, ".wrangler/m36b-verification");
mkdirSync(directory, { recursive: true });
// Wrangler treats a path without a .log suffix as a directory. Redirect its real
// file sink to the OS null device without persisting payloads or credential material.
const logDirectory = mkdtempSync(path.join(tmpdir(), "macrolens-verifier-logs-"));
const logSink = path.join(logDirectory, "wrangler.log");
symlinkSync("/dev/null", logSink);
let authentication = randomBytes(32).toString("hex");
const evidence = {
  target,
  account,
  endpoint,
  beganAt: new Date().toISOString(),
  steps: [],
  checks: {},
  cleanup: {},
  versions: [],
  successful: false,
};
const save = () => writeFileSync(output, JSON.stringify(evidence, null, 2));
function command(args, input) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: repository,
    encoding: "utf8",
    input,
    timeout: 60000,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: logSink },
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.status !== 0) throw new Error("cloudflare-command-failed");
  return result.stdout;
}
function assert(condition, name) {
  if (!condition) throw new Error(`assertion:${name}`);
  evidence.checks[name] = true;
}
async function call(name, key = authentication, method = "POST") {
  const response = await fetch(`${endpoint}/verify/${name}`, {
    method,
    headers: {
      ...(method === "POST" ? { "content-length": "0" } : {}),
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
    },
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const body = await response.json();
  if (JSON.stringify(body).includes(authentication)) throw new Error("secret-exposure");
  return { status: response.status, body };
}
const closedConfig = {
  name: target,
  account_id: account,
  main: path.join(repository, "gateway/verification-closed.ts"),
  compatibility_date: "2026-11-04",
  workers_dev: true,
  preview_urls: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  },
  vars: { VERIFY_MODE: "disabled", VERIFY_START: "0", VERIFY_END: "0" },
  durable_objects: {
    bindings: [{ name: "VERIFICATION_LEDGER", class_name: "SyntheticVerificationLedger" }],
  },
  migrations: [
    { tag: "m36b-isolated-verifier-v1", new_sqlite_classes: ["SyntheticVerificationLedger"] },
  ],
};
const closedFile = path.join(directory, "closed.json"),
  activeFile = path.join(directory, "active.json");
writeFileSync(closedFile, JSON.stringify(closedConfig, null, 2));
function deploy(config) {
  const result = command([
    "deploy",
    "--config",
    config,
    "--no-autoconfig",
    "--no-upload-source-maps",
  ]);
  const version = result.match(/Current Version ID: ([a-f0-9-]+)/)?.[1];
  if (version) evidence.versions.push(version);
}
let deployed = false,
  secretStored = false;
try {
  // Confirm intended account before any mutation. Never use a temporary preview account.
  const identity = command(["whoami"]);
  assert(identity.includes(account), "intendedAccount");
  deploy(closedFile);
  deployed = true;
  evidence.steps.push("initial-closed-deployment");
  save();
  // A failed acknowledgement can still mean the upload committed: always attempt deletion.
  secretStored = true;
  command(
    ["secret", "bulk", "--config", closedFile],
    JSON.stringify({ VERIFY_AUTH_KEY: authentication }),
  );
  evidence.steps.push("secret-created-from-memory-stdin");
  const start = Date.now(),
    end = start + 120000; // Two minutes, stricter than the approved15minute ceiling.
  evidence.window = { start, end, maximumMilliseconds: 120000 };
  const active = {
    ...closedConfig,
    main: path.join(repository, "gateway/verification.ts"),
    vars: { VERIFY_MODE: "enabled", VERIFY_START: String(start), VERIFY_END: String(end) },
  };
  writeFileSync(activeFile, JSON.stringify(active, null, 2));
  deploy(activeFile);
  evidence.steps.push("active-deployment");
  save();
  assert((await call("ping", null)).status === 401, "missingAuthenticationDenied");
  assert((await call("ping", "0".repeat(64))).status === 401, "wrongAuthenticationDenied");
  assert((await call("ping", authentication, "GET")).status === 400, "invalidMethodCounted");
  assert((await call("boot")).body.fresh === true, "explicitSyntheticBootstrap");
  const a = await Promise.all(Array.from({ length: 5 }, () => call("reserve-a")));
  assert(a.filter((r) => r.body.ok).length === 1, "concurrentReservationOneOwner");
  assert((await call("reserve-b")).body.ok === true, "secondReservation");
  assert((await call("reserve-c")).body.code === "limit", "monthlyBudgetExhaustion");
  const dispatch = await Promise.all(Array.from({ length: 5 }, () => call("dispatch-a")));
  assert(dispatch.filter((r) => r.body.ok).length === 1, "singleDispatchOwner");
  const issued = await Promise.all(Array.from({ length: 5 }, () => call("issue-a")));
  assert(issued.filter((r) => r.body.ok).length === 1, "signedConsentReplayConcurrency");
  const consumed = await Promise.all(Array.from({ length: 5 }, () => call("consume-a")));
  assert(consumed.filter((r) => r.body.ok).length === 1, "signedPermitSingleConsumption");
  for (const scenario of ["permit-checks", "budget-checks", "failures"]) {
    const reply = await call(scenario);
    assert(reply.status === 200 && reply.body.ok === true, scenario);
    evidence.steps.push({ scenario, checks: reply.body.checks });
  }
  const before = await call("snapshot");
  assert(before.body.ok === true, "preRestartSnapshot");
  const restart = await call("restart");
  assert(
    restart.status === 503 && restart.body.code === "unavailable",
    "explicitActorResetSanitized",
  );
  const after = await call("snapshot");
  assert(after.body.stateDigest === before.body.stateDigest, "durableStateSurvivesActorReset");
  assert(after.body.birth !== before.body.birth, "newActorInstance");
  assert(after.body.used === before.body.used + 2, "requestCounterSurvivesActorReset");
  const remaining = 100 - after.body.used;
  const burst = await Promise.all(Array.from({ length: remaining + 5 }, () => call("ping")));
  const admitted = burst.filter((r) => r.status === 200);
  assert(admitted.length === remaining, "authoritative100RequestLimit");
  assert(
    burst.filter((r) => r.status === 429 && r.body.code === "limit").length === 5,
    "concurrentExcessDenied",
  );
  assert(new Set(admitted.map((r) => r.body.used)).size === remaining, "uniqueConcurrentSlots");
  assert(Math.max(...admitted.map((r) => r.body.used)) === 100, "limitSaturatesAt100");
  evidence.admittedRequests = 100;
  evidence.excessRequestsDenied = 5;
  save();
  console.log(
    "Hosted state, authentication, concurrency, permit, rollback and100-slot checks passed. Waiting for the fixed two-minute expiry.",
  );
  while (Date.now() < end + 2000) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(30000, end + 2000 - Date.now())));
    console.log("Fixed server-side expiry wait in progress; no requests or inference retries.");
  }
  const expired = await call("ping");
  assert(expired.status === 403 && expired.body.code === "expired", "actualHostedWindowExpiry");
  evidence.steps.push("absolute-window-expiry-confirmed");
  evidence.successful = true;
} catch (error) {
  evidence.failure =
    error instanceof Error && /^assertion:[a-zA-Z0-9-]+$/.test(error.message)
      ? error.message
      : "hosted-verification-failed";
  process.exitCode = 1;
} finally {
  // Cleanup is unconditional, including on any failed test or network exception.
  if (deployed) {
    try {
      deploy(closedFile);
      evidence.cleanup.closedDeployment = true;
    } catch {
      evidence.cleanup.closedDeployment = false;
      process.exitCode = 1;
    }
  }
  if (secretStored) {
    try {
      command(
        ["secret", "bulk", "--config", closedFile],
        JSON.stringify({ VERIFY_AUTH_KEY: null }),
      );
      evidence.cleanup.secretDeleted = true;
    } catch {
      evidence.cleanup.secretDeleted = false;
      process.exitCode = 1;
    }
  }
  try {
    const secretList = JSON.parse(command(["secret", "list", "--config", closedFile]));
    evidence.cleanup.noSecrets = secretList.length === 0;
    const checks = await Promise.all([
      call("boot"),
      call("snapshot"),
      call("issue-a"),
      call("restart"),
      call("ping", null),
      call("ping", "0".repeat(64)),
    ]);
    evidence.cleanup.independentHttpClosed = checks.every(
      (r) => r.status === 410 && r.body.code === "closed",
    );
    const ordinaryChecks = [];
    for (const pathname of ["/", "/scan", "/permits/issue"]) {
      const response = await fetch(ordinary + pathname, {
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      const body = await response.json();
      ordinaryChecks.push(
        response.status === 503 &&
          body.code === "unconfigured" &&
          response.headers.get("cache-control") === "no-store",
      );
    }
    evidence.cleanup.ordinaryDefaultDeny = ordinaryChecks.every(Boolean);
    if (!Object.values(evidence.cleanup).every(Boolean)) process.exitCode = 1;
  } catch {
    evidence.cleanup.independentVerification = false;
    process.exitCode = 1;
  }
  evidence.finishedAt = new Date().toISOString();
  authentication = "";
  rmSync(logDirectory, { recursive: true, force: true });
  save();
  console.log(JSON.stringify(evidence, null, 2));
}
