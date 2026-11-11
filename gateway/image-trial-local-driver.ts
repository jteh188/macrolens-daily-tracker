/** LOCAL TEST DRIVER ONLY. Never referenced by a Wrangler manifest. No Images binding. */
import { DurableObject } from "cloudflare:workers";
import { ImageTrialStore } from "../src/gateway/image-trial-store.server";
import { createScanSigner } from "../src/gateway/permits.server";
import type { VerificationWindow } from "../src/gateway/verification-gate.server";
interface Env {
  IMAGE_TRIAL_LEDGER: DurableObjectNamespace<LocalImageTrialLedger>;
}
export class LocalImageTrialLedger extends DurableObject<Env> {
  async command(input: {
    action: string;
    window: VerificationWindow;
    now: number;
    slot: number;
    fixture: unknown;
    token: unknown;
    nonce: string;
  }) {
    try {
      const store = new ImageTrialStore(this.ctx.storage);
      let result: unknown;
      if (input.action === "boot") {
        store.bootstrap(input.window, input.now);
        result = { ok: true };
      } else if (input.action === "slot") result = store.slot(input.window, input.now);
      else if (input.action === "dispatch")
        result = await store.dispatch(
          input.window,
          () => input.now,
          input.slot,
          input.fixture,
          input.token,
          createScanSigner(new Uint8Array(32).fill(37)),
        );
      else if (input.action === "complete")
        result = store.complete(input.window, input.now, input.nonce);
      else if (input.action === "snapshot") result = store.snapshot();
      else if (input.action === "rollback") {
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec("UPDATE image_trial SET value='{}' WHERE id=1");
          this.ctx.storage.sql.exec("INSERT INTO m37_nonexistent_table VALUES(1)");
        });
      } else if (input.action === "corrupt") {
        this.ctx.storage.sql.exec("UPDATE image_trial SET value='{}' WHERE id=1");
        result = { ok: true };
      } else return { ok: false, code: "invalid" };
      await this.ctx.storage.sync();
      return result;
    } catch {
      return { ok: false, code: "unavailable" };
    }
  }
}
export default {
  async fetch(request: Request, env: Env) {
    try {
      const input = await request.json<Parameters<LocalImageTrialLedger["command"]>[0]>();
      const result = await env.IMAGE_TRIAL_LEDGER.getByName("m37-local-only", {
        retry: { maxRetries: 0 },
      }).command(input);
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    } catch {
      return Response.json({ ok: false, code: "unavailable" });
    }
  },
} satisfies ExportedHandler<Env>;
