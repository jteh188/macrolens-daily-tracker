import { DurableObject } from "cloudflare:workers";
import { createLocalGatewayFoundation } from "../src/gateway/foundation.server";
import { createScanSigner } from "../src/gateway/permits.server";
import { GatewaySqliteStore } from "../src/gateway/sqlite-store.server";
import type { AdmissionReply } from "../src/gateway/admission.server";

import { PROJECT_OBJECT, validateConfiguration, type GatewayEnv } from "./runtime-config";
function response(code: "disabled" | "unconfigured" | "unavailable"): Response {
  return new Response(JSON.stringify({ ok: false, code }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
export class GatewayLedger extends DurableObject<GatewayEnv> {
  #storage: DurableObjectStorage;
  #clock: () => number;
  constructor(ctx: DurableObjectState, env: GatewayEnv, clock: () => number = Date.now) {
    super(ctx, env);
    this.#storage = ctx.storage;
    this.#clock = clock;
  }
  async #run(
    operation: (
      foundation: ReturnType<typeof createLocalGatewayFoundation>,
    ) => Promise<AdmissionReply>,
  ): Promise<AdmissionReply> {
    try {
      const config = await validateConfiguration(this.env);
      if (
        !config ||
        this.ctx.id.toString() !== config.namespace.idFromName(PROJECT_OBJECT).toString()
      )
        return { ok: false, code: "unconfigured" };
      if (
        typeof this.#storage.transactionSync !== "function" ||
        typeof this.#storage.sql?.exec !== "function" ||
        typeof this.#storage.sync !== "function"
      )
        return { ok: false, code: "unavailable" };
      // Explicit control-plane bootstrap must pin this key. Rotation cannot silently invalidate
      // receipts or recreate state: a different key fails closed pending reviewed migration.
      const rows = this.#storage.sql
        .exec<{ fingerprint: string }>("SELECT fingerprint FROM gateway_runtime WHERE id=1")
        .toArray();
      if (rows.length !== 1 || rows[0]?.fingerprint !== config.fingerprint)
        return { ok: false, code: "unconfigured" };
      const store = new GatewaySqliteStore(this.#storage); // Compile against generated actual runtime types.
      const foundation = createLocalGatewayFoundation(
        store,
        createScanSigner(config.key),
        this.#clock,
      );
      config.key.fill(0);
      const result = await operation(foundation);
      // Explicit durability barrier, in addition to the platform's RPC output gate.
      await this.#storage.sync();
      return result;
    } catch {
      return { ok: false, code: "unavailable" };
    }
  }
  /** Namespace-private RPC only. Future HTTP auth must establish trusted context first. */
  async issue(receipt: unknown, trustedContext: unknown): Promise<AdmissionReply> {
    return this.#run((foundation) => foundation.admission.issue(receipt, trustedContext));
  }
  async consume(permit: unknown, trustedContext: unknown): Promise<AdmissionReply> {
    return this.#run((foundation) => foundation.admission.consume(permit, trustedContext));
  }
  override async fetch(): Promise<Response> {
    return response("disabled");
  }
}

export default {
  /** No public routes, argument/body reads, bootstrap, minting, uploads or logging. */
  async fetch(_request: Request, env: GatewayEnv): Promise<Response> {
    try {
      if (!(await validateConfiguration(env))) return response("unconfigured");
      return response("disabled");
    } catch {
      return response("unavailable");
    }
  },
} satisfies ExportedHandler<GatewayEnv>;
