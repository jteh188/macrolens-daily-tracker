import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Optional existing tools root avoids installation in constrained local environments.
// Never resolve from a browser or from application runtime configuration.
const root = process.env.MACROLENS_CLOUDFLARE_TOOLS;
export const tooling = createRequire(
  root ? path.join(path.resolve(root), "package.json") : new URL("./package.json", import.meta.url),
);
export const repository = fileURLToPath(new URL("../../", import.meta.url));
export function checkTools() {
  for (const [name, version] of Object.entries({
    wrangler: "4.158.0",
    miniflare: "5.20261104.0-beta",
    esbuild: "0.28.2",
    workerd: "1.20261104.1",
  })) {
    if (tooling(`${name}/package.json`).version !== version)
      throw new Error("gateway-tools-version-mismatch");
  }
}
