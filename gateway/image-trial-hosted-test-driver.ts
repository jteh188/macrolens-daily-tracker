/** LOCAL TEST DRIVER ONLY. Never imported by the hosted entry or any Wrangler manifest. */
import worker, { ImageTrialLedger as HostedImageTrialLedger } from "./image-trial-hosted";
import { IMAGE_TRIAL_OBJECT, type ImageTrialEnv } from "./image-trial-config";
import type { ManagedImagesBinding } from "../src/gateway/managed-images.server";
import { ImageTrialStore } from "../src/gateway/image-trial-store.server";
import { IMAGE_TRIAL_DOUBLE_JPEGS } from "./image-trial-double";
export class ImageTrialLedger extends HostedImageTrialLedger {
  #now: number | null = null;
  #mode = "success";
  #calls = 0;
  #fault = "";
  constructor(ctx: DurableObjectState, env: ImageTrialEnv) {
    super(ctx, env, {
      clock: () => this.#now ?? Date.now(),
      images: () => this.#testImages(),
      barrier: () => this.#testBarrier(),
    });
  }
  async #testBarrier() {
    await this.ctx.storage.sync();
    if (
      this.#fault === "expire-before-input" &&
      new ImageTrialStore(this.ctx.storage)
        .snapshot()
        .dispatches.some((d) => d.status === "uncertain")
    ) {
      this.#now = (this.#now ?? Date.now()) + 60001;
      this.#fault = "";
    }
    if (this.#fault === "dispatch") {
      const state = new ImageTrialStore(this.ctx.storage).snapshot();
      if (state.dispatches.some((d) => d.status === "uncertain")) {
        this.#fault = "";
        throw new Error("M37B_PRIVATE_STORAGE_ACK");
      }
    }
  }
  #testImages(): ManagedImagesBinding | null {
    if (this.#mode === "missing") return null;
    return {
      input: (stream) => {
        this.#calls++;
        if (this.#mode === "throw") throw new Error("M37B_PRIVATE_CREDENTIAL_IMAGE");
        const bytes = new Response(stream).arrayBuffer();
        return {
          transform: () => ({
            output: async () => {
              const raw = new Uint8Array(await bytes);
              const width = new DataView(raw.buffer).getUint32(16);
              const at = raw.findIndex(
                (b, i) => b === 73 && raw[i + 1] === 68 && raw[i + 2] === 65 && raw[i + 3] === 84,
              );
              if (raw[at + 4] === 0) throw new Error("M37B_PRIVATE_INVALID_PIXELS");
              if (this.#mode === "hang") await new Promise(() => {});
              if (this.#mode === "slow") await new Promise((resolve) => setTimeout(resolve, 3200));
              let output = Uint8Array.from(
                atob(
                  IMAGE_TRIAL_DOUBLE_JPEGS[
                    width > 512 ? "wide" : width === 48 ? "transparency" : "clean"
                  ],
                ),
                (c) => c.charCodeAt(0),
              );
              if (this.#mode === "metadata")
                output = new Uint8Array([
                  ...output.subarray(0, 2),
                  255,
                  225,
                  0,
                  4,
                  65,
                  66,
                  ...output.subarray(2),
                ]);
              if (this.#mode === "oversized")
                return {
                  response: () =>
                    new Response(new Uint8Array(1048577), {
                      headers: { "content-type": "image/jpeg", "content-length": "1048577" },
                    }),
                };
              if (this.#mode === "wrong-format")
                return {
                  response: () =>
                    new Response(output, { headers: { "content-type": "image/png" } }),
                };
              return {
                response: () => new Response(output, { headers: { "content-type": "image/jpeg" } }),
              };
            },
          }),
        };
      },
    };
  }
  async control(input: {
    now?: number;
    mode?: string;
    fault?: string;
    corrupt?: boolean;
    corruptResult?: boolean;
    dropResults?: boolean;
    rollback?: boolean;
  }) {
    if (input.now !== undefined) this.#now = input.now;
    if (input.mode !== undefined) this.#mode = input.mode;
    if (input.fault !== undefined) this.#fault = input.fault;
    if (input.dropResults) this.ctx.storage.sql.exec("DROP TABLE image_trial_results");
    if (input.corruptResult)
      this.ctx.storage.sql.exec(
        "UPDATE image_trial_results SET value=?",
        JSON.stringify({ secret: "M37B_PRIVATE_STORED_PAYLOAD" }),
      );
    if (input.corrupt) this.ctx.storage.sql.exec("UPDATE image_trial SET value='{}' WHERE id=1");
    if (input.rollback) {
      try {
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec("UPDATE image_trial SET value='{}' WHERE id=1");
          this.ctx.storage.sql.exec("INSERT INTO m37b_missing_table VALUES(1)");
        });
      } catch {
        return { ok: true, rolledBack: true };
      }
    }
    await this.ctx.storage.sync();
    return { ok: true, calls: this.#calls };
  }
  async inspect() {
    return {
      calls: this.#calls,
      state: new ImageTrialStore(this.ctx.storage).snapshot(),
      stored: this.ctx.storage.sql
        .exec("SELECT value FROM image_trial_results ORDER BY operation")
        .toArray(),
    };
  }
}
type TestEnv = Omit<ImageTrialEnv, "IMAGE_TRIAL_LEDGER"> & {
  IMAGE_TRIAL_LEDGER: DurableObjectNamespace<ImageTrialLedger>;
};
export default {
  async fetch(request: Request, env: TestEnv) {
    if (new URL(request.url).pathname.startsWith("/__local/")) {
      // Test-only privileged RPCs are absent from the real hosted bundle.
      const namespace = env.IMAGE_TRIAL_LEDGER;
      const stub = namespace.getByName(IMAGE_TRIAL_OBJECT, { retry: { maxRetries: 0 } });
      return Response.json(
        request.url.endsWith("/inspect")
          ? await stub.inspect()
          : await stub.control(await request.json<Parameters<ImageTrialLedger["control"]>[0]>()),
      );
    }
    return worker.fetch(request, env);
  },
} satisfies ExportedHandler<TestEnv>;
