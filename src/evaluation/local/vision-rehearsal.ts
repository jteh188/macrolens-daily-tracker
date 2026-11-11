import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseScanProposal } from "../../domain/scan";
import { syntheticAdapter, syntheticDataset } from "../fixtures";
import { inspectDirectory, writeExclusive } from "./filesystem";
import { sanitizeLocalFile, type LocalCodec } from "./sanitize";

const sandbox = "/usr/bin/sandbox-exec";
const python = "/opt/homebrew/bin/python3.13";
const profile = "(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)";
const outputLimit = 65536;
type Scenario = "valid" | "network" | "write" | "timeout" | "memory" | "oversize" | "invalid";
type Failure =
  | "timeout"
  | "memory-limit"
  | "monitor-unavailable"
  | "output-limit"
  | "network-blocked"
  | "isolation-unavailable"
  | "invalid-output"
  | "worker-failed"
  | "cleanup-failed";

function supervise(
  root: string,
  script: string,
  scenario: Scenario,
  digest: string,
  input: string,
) {
  return new Promise<Failure | null>((resolve) => {
    const output = Buffer.alloc(outputLimit);
    const child = spawn(sandbox, ["-p", profile, python, "-I", "-B", script, scenario, digest], {
      cwd: root,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: root,
        TMPDIR: root,
        XDG_CACHE_HOME: root,
        HF_HOME: root,
        HF_HUB_OFFLINE: "1",
        HF_HUB_DISABLE_TELEMETRY: "1",
        HF_HUB_DISABLE_IMPLICIT_TOKEN: "1",
        TRANSFORMERS_OFFLINE: "1",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let used = 0;
    let failure: Failure | null = null;
    let closed = false;
    let sampling = false;
    const stop = (reason: Failure) => {
      if (closed || failure) return;
      failure = reason;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => stop("timeout"), scenario === "timeout" ? 200 : 12000);
    const monitor = setInterval(() => {
      if (!child.pid || sampling || failure || child.exitCode !== null) return;
      sampling = true;
      execFile(
        "/bin/ps",
        ["-o", "rss=", "-p", String(child.pid)],
        { timeout: 500, maxBuffer: 128, env: { PATH: "/usr/bin:/bin", LC_ALL: "C" } },
        (error, stdout) => {
          sampling = false;
          if (closed || child.exitCode !== null || child.signalCode !== null) return;
          const kib = Number(stdout.trim());
          if (error || !Number.isSafeInteger(kib) || kib <= 0) stop("monitor-unavailable");
          else if (kib > (scenario === "memory" ? 1 : 5 * 1024 * 1024)) stop("memory-limit");
        },
      );
    }, 100);
    child.stdout.on("data", (chunk: Buffer) => {
      if (!failure) {
        if (chunk.length + used > outputLimit) stop("output-limit");
        else used += chunk.copy(output, used);
      }
      chunk.fill(0);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("error", () => stop("worker-failed"));
    child.on("close", (code) => {
      closed = true;
      clearTimeout(timer);
      clearInterval(monitor);
      let result = failure;
      if (!result) {
        if (code === 73) result = "network-blocked";
        else if (code === 76) result = "isolation-unavailable";
        else if (code !== 0) result = "worker-failed";
        else {
          try {
            const raw: unknown = JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(output.subarray(0, used)),
            );
            if (!parseScanProposal(raw)) result = "invalid-output";
          } catch {
            result = "invalid-output";
          }
        }
      }
      output.fill(0);
      resolve(result);
    });
  });
}

export async function rehearseVisionRuntime(
  codec: LocalCodec,
  generateFixture: () => Promise<Uint8Array>,
  scenario: Scenario = "valid",
  removeWorkspace = (root: string) => rmSync(root, { recursive: true }),
) {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    return { evidence: "synthetic-runtime-rehearsal", status: "worker-failed" };
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-vision-")));
  let status: Failure | "ok" = "worker-failed";
  try {
    inspectDirectory(root);
    const original = path.join(root, "original.jpg");
    const bytes = await generateFixture();
    try {
      writeExclusive(original, bytes);
    } finally {
      bytes.fill(0);
    }
    const image = await sanitizeLocalFile(original, codec);
    unlinkSync(original);
    let hash: string;
    try {
      writeExclusive(path.join(root, "fixture.jpg"), image.jpeg);
      hash = createHash("sha256").update(image.jpeg).digest("hex");
    } finally {
      image.jpeg.fill(0);
    }
    const meal = syntheticDataset.meals.find((item) => item.id === "empty");
    if (meal) {
      const attempt = await syntheticAdapter("reference").evaluate(
        { mealId: meal.id, asset: meal.asset, promptVersion: "m3-v1" },
        new AbortController().signal,
      );
      if (attempt.status === "ok") {
        const script = path.join(path.dirname(codec.script), "vision-rehearsal.py");
        status =
          (await supervise(root, script, scenario, hash, JSON.stringify(attempt.raw))) ?? "ok";
      }
    }
  } catch {
    status = "worker-failed";
  }
  try {
    removeWorkspace(root);
  } catch {
    status = "cleanup-failed";
  }
  try {
    lstatSync(root);
    status = "cleanup-failed";
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      status = "cleanup-failed";
  }
  return { evidence: "synthetic-runtime-rehearsal", status };
}
