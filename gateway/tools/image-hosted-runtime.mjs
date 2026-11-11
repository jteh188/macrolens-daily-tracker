import { tooling, repository, checkTools } from "./resolve.mjs";
checkTools();
const { build } = tooling("esbuild");
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = tooling("miniflare");
export async function createImageHostedRuntime(persistence, bindings, entry = "test") {
  const filename =
    entry === "retired"
      ? "image-trial-retired.ts"
      : entry === "production"
        ? "image-trial-hosted.ts"
        : "image-trial-hosted-test-driver.ts";
  const script = (
    await build({
      absWorkingDir: repository,
      entryPoints: [`gateway/${filename}`],
      bundle: true,
      write: false,
      format: "esm",
      target: "es2022",
      platform: "browser",
      external: ["cloudflare:workers"],
    })
  ).outputFiles[0].text;
  let outbound = 0;
  const logs = [];
  class Captured extends Log {
    log(message) {
      logs.push(message);
    }
  }
  const options = convertV4MiniflareOptions({
    name: "macrolens-m37b-local-only",
    host: "127.0.0.1",
    port: 0,
    modules: true,
    script,
    cf: false,
    compatibilityDate: "2026-11-04",
    bindings,
    durableObjects: { IMAGE_TRIAL_LEDGER: { className: "ImageTrialLedger", useSQLite: true } },
    outboundService: () => {
      outbound++;
      return new Response("blocked", { status: 403 });
    },
    log: new Captured(LogLevel.INFO),
  });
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
  const requestRaw = (path, key, options = {}) =>
    mf.dispatchFetch(`http://localhost${path}`, {
      method: options.method ?? "POST",
      headers: {
        "content-length": String(options.body === undefined ? 0 : Buffer.byteLength(options.body)),
        ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: options.body }),
    });
  return {
    requestRaw,
    bundle: script,
    async request(path, key, options = {}) {
      const response = await mf.dispatchFetch(`http://localhost${path}`, {
        method: options.method ?? "POST",
        headers: {
          "content-length": String(
            options.body === undefined ? 0 : Buffer.byteLength(options.body),
          ),
          ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: options.body }),
      });
      return {
        status: response.status,
        body: await response.json(),
        headers: Object.fromEntries(response.headers),
      };
    },
    async control(input) {
      const r = await mf.dispatchFetch("http://localhost/__local/control", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return r.json();
    },
    async inspect() {
      const r = await mf.dispatchFetch("http://localhost/__local/inspect", { method: "POST" });
      return r.json();
    },
    dispose: () => mf.dispose(),
    get outbound() {
      return outbound;
    },
    get logs() {
      return logs;
    },
  };
}
