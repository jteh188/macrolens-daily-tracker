import { tooling, repository, checkTools } from "./resolve.mjs";
checkTools();
const { build } = tooling("esbuild");
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = tooling("miniflare");
export async function createVerificationRuntime(persistence, bindings, closed = false) {
  const script = (
    await build({
      absWorkingDir: repository,
      entryPoints: [closed ? "gateway/verification-closed.ts" : "gateway/verification.ts"],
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
  class Captured extends Log {
    log(message) {
      logs.push(message);
    }
  }
  const options = convertV4MiniflareOptions({
    name: "macrolens-verifier-local-test",
    host: "127.0.0.1",
    port: 0,
    modules: true,
    script,
    cf: false,
    compatibilityDate: "2026-11-04",
    bindings,
    durableObjects: {
      VERIFICATION_LEDGER: { className: "SyntheticVerificationLedger", useSQLite: true },
    },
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
  return {
    async request(path, key, method = "POST", body) {
      const response = await mf.dispatchFetch(`http://localhost${path}`, {
        method,
        headers: {
          "content-length": String(body === undefined ? 0 : Buffer.byteLength(body)),
          ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
        },
        ...(body === undefined ? {} : { body }),
      });
      return { status: response.status, body: await response.json() };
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
