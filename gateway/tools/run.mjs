import { spawnSync } from "node:child_process";
import { tooling, repository, checkTools } from "./resolve.mjs";
import path from "node:path";
checkTools();
const command = process.argv[2];
const common = ["--config", "gateway/wrangler.jsonc"];
const args =
  command === "types"
    ? ["types", "gateway/runtime.generated.d.ts", ...common]
    : command === "dry-run"
      ? [
          "deploy",
          "--dry-run",
          "--outdir",
          path.join(repository, ".wrangler/m36a-dry-run"),
          ...common,
        ]
      : null;
if (!args) throw new Error("local-command-invalid");
const cli = path.join(path.dirname(tooling.resolve("wrangler/package.json")), "bin/wrangler.js");
const commands =
  command === "dry-run"
    ? [
        args,
        [
          "deploy",
          "--dry-run",
          "--config",
          "gateway/wrangler.image-trial.jsonc",
          "--outdir",
          path.join(repository, ".wrangler/m37a-dry-run"),
        ],
        [
          "deploy",
          "--dry-run",
          "--config",
          "gateway/wrangler.image-hosted.jsonc",
          "--outdir",
          path.join(repository, ".wrangler/m37b-dry-run"),
        ],
        [
          "deploy",
          "--dry-run",
          "--config",
          "gateway/wrangler.image-targeted.jsonc",
          "--outdir",
          path.join(repository, ".wrangler/m37f-dry-run"),
        ],
      ]
    : [args];
for (const commandArgs of commands) {
  const result = spawnSync(process.execPath, [cli, ...commandArgs], {
    cwd: repository,
    stdio: "inherit",
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_LOG_PATH: path.join(repository, ".wrangler/m36a-tools.log"),
    },
  });
  process.exitCode = result.status ?? 1;
  if (process.exitCode !== 0) break;
}
