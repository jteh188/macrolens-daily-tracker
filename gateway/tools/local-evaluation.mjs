/** No genuine creation/import/activation command exists. Node is required for native SQLite. */
import { homedir } from "node:os";
import path from "node:path";
import { tooling, repository } from "./resolve.mjs";
try {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["inspect", "rehearse", "vision-rehearse"].includes(args[0]))
    throw Error();
  const { build } = tooling("esbuild");
  const entry =
    args[0] === "inspect"
      ? 'export {inspectProposedWorkspace} from "./src/evaluation/local/workspace-check";'
      : args[0] === "vision-rehearse"
        ? 'export {rehearseVisionRuntime} from "./src/evaluation/local/vision-rehearsal";'
        : 'export {rehearseLocalWorkspace} from "./src/evaluation/local/rehearsal";';
  const built = await build({
    absWorkingDir: repository,
    stdin: { contents: entry, resolveDir: repository },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node22",
    external: ["node:*"],
  });
  const module = await import(
    `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
  );
  if (args[0] === "inspect")
    console.log(JSON.stringify(module.inspectProposedWorkspace(homedir()), null, 2));
  else {
    const { localCameraFixture } = await import("./local-image-fixtures.mjs");
    const codec = {
      node: process.execPath,
      script: path.join(repository, "gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env.MACROLENS_CLOUDFLARE_TOOLS ?? "/private/tmp/macrolens-build-tools",
    };
    const rehearse = module.rehearseVisionRuntime ?? module.rehearseLocalWorkspace;
    const result = await rehearse(codec, () => localCameraFixture(6));
    console.log(JSON.stringify(result, null, 2));
    if (args[0] === "vision-rehearse" && result.status !== "ok") process.exitCode = 1;
  }
} catch {
  console.error("local-evaluation-command-rejected");
  process.exitCode = 1;
}
