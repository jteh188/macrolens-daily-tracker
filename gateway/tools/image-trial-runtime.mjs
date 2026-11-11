import { tooling, repository, checkTools } from "./resolve.mjs";
checkTools();
const { build } = tooling("esbuild");
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = tooling("miniflare");
let script;
export async function createImageTrialRuntime(persistence, bindings = {}, omitNamespace = false) {
  script ??= (
    await build({
      absWorkingDir: repository,
      entryPoints: ["gateway/image-trial-local-driver.ts"],
      bundle: true,
      write: false,
      format: "esm",
      target: "es2022",
      platform: "browser",
      external: ["cloudflare:workers"],
    })
  ).outputFiles[0].text;
  const logs = [];
  let outbound = 0;
  class CapturedLog extends Log {
    log(message) {
      logs.push(message);
    }
  }
  const options = convertV4MiniflareOptions({
    name: "macrolens-image-trial-local-test",
    host: "127.0.0.1",
    port: 0,
    modules: true,
    cf: false,
    script,
    compatibilityDate: "2026-11-04",
    bindings,
    durableObjects: omitNamespace
      ? {}
      : { IMAGE_TRIAL_LEDGER: { className: "LocalImageTrialLedger", useSQLite: true } },
    durableObjectsPersist: persistence,
    log: new CapturedLog(LogLevel.INFO),
    outboundService: () => {
      outbound++;
      return new Response("blocked", { status: 403 });
    },
  });
  // Miniflare 5 no longer preserves the v4 durableObjectsPersist option.
  options.resourcePersistencePath = persistence;
  options.telemetry = { enabled: false };
  options.enableDevRegistry = false;
  options.logRequests = false;
  const mf = new Miniflare(options);
  try {
    await mf.ready;
  } catch (error) {
    await mf.dispose();
    throw error;
  }
  return {
    async command(input) {
      const response = await mf.dispatchFetch("http://localhost/", {
        method: "POST",
        body: JSON.stringify(input),
        headers: { "content-type": "application/json" },
      });
      return response.json();
    },
    async dispose() {
      await mf.dispose();
    },
    get logs() {
      return logs;
    },
    get outbound() {
      return outbound;
    },
  };
}
