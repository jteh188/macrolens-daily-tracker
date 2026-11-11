import type { GatewayLedger } from "./worker";
export const PROJECT_OBJECT = "macrolens-scan-project-v1";
export interface GatewayEnv {
  GATEWAY_MODE?: unknown;
  GATEWAY_SIGNING_KEY?: unknown;
  GATEWAY_LEDGER?: DurableObjectNamespace<GatewayLedger>;
}
type Configuration = {
  namespace: DurableObjectNamespace<GatewayLedger>;
  key: Uint8Array;
  fingerprint: string;
};
/** Only the local driver supplies these bindings. Checked-in configuration is disabled and
 * has no key. Validate before touching storage or serving even internal admission requests. */
export async function validateConfiguration(env: GatewayEnv): Promise<Configuration | null> {
  try {
    if (
      !env ||
      env.GATEWAY_MODE !== "local-runtime" ||
      typeof env.GATEWAY_SIGNING_KEY !== "string" ||
      !/^[a-f0-9]{64}$/.test(env.GATEWAY_SIGNING_KEY) ||
      /^(.)\1+$/.test(env.GATEWAY_SIGNING_KEY)
    )
      return null;
    if (
      Object.keys(env).some(
        (key) => !["GATEWAY_MODE", "GATEWAY_SIGNING_KEY", "GATEWAY_LEDGER"].includes(key),
      )
    )
      return null;
    const namespace = env.GATEWAY_LEDGER;
    if (
      !namespace ||
      typeof namespace.idFromName !== "function" ||
      typeof namespace.getByName !== "function"
    )
      return null;
    const key = Uint8Array.from(env.GATEWAY_SIGNING_KEY.match(/../g)!, (pair) =>
      parseInt(pair, 16),
    );
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
    return {
      namespace,
      key,
      fingerprint: Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(""),
    };
  } catch {
    return null;
  }
}
/** All internal clients use a fixed object and explicitly disable automatic stub retries. */
export function projectStub<T extends GatewayLedger>(namespace: DurableObjectNamespace<T>) {
  return namespace.getByName(PROJECT_OBJECT, { retry: { maxRetries: 0 } });
}
