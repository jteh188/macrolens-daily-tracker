import { DurableObject } from "cloudflare:workers";
import {
  consumeVerificationSlot,
  validVerificationWindow,
  type VerificationGate,
} from "../src/gateway/verification-gate.server";
import { isScenario, SyntheticScenarios } from "./verification-scenarios";
interface VerificationEnv {
  VERIFY_MODE?: string;
  VERIFY_START?: string;
  VERIFY_END?: string;
  VERIFY_AUTH_KEY?: string;
  VERIFICATION_LEDGER?: DurableObjectNamespace<SyntheticVerificationLedger>;
}
const OBJECT = "m36b-synthetic-verification-once-v1";
const encoder = new TextEncoder();
function response(status: number, value: object) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
async function config(env: VerificationEnv) {
  if (
    env.VERIFY_MODE !== "enabled" ||
    !/^[0-9]{1,16}$/.test(env.VERIFY_START ?? "") ||
    !/^[0-9]{1,16}$/.test(env.VERIFY_END ?? "") ||
    !/^[a-f0-9]{64}$/.test(env.VERIFY_AUTH_KEY ?? "") ||
    /^(.)\1+$/.test(env.VERIFY_AUTH_KEY ?? "") ||
    !env.VERIFICATION_LEDGER ||
    typeof env.VERIFICATION_LEDGER.getByName !== "function" ||
    typeof env.VERIFICATION_LEDGER.idFromName !== "function" ||
    Object.keys(env).some(
      (k) =>
        ![
          "VERIFY_MODE",
          "VERIFY_START",
          "VERIFY_END",
          "VERIFY_AUTH_KEY",
          "VERIFICATION_LEDGER",
        ].includes(k),
    )
  )
    return null;
  const fingerprint = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(env.VERIFY_AUTH_KEY!))),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const window = { start: Number(env.VERIFY_START), end: Number(env.VERIFY_END), fingerprint };
  return validVerificationWindow(window) ? window : null;
}
export class SyntheticVerificationLedger extends DurableObject<VerificationEnv> {
  #birth = crypto.randomUUID();
  async execute(post: boolean, scenario: string | null, auth: string, bodyPresent: boolean) {
    try {
      const window = await config(this.env);
      if (
        !window ||
        this.ctx.id.toString() !== this.env.VERIFICATION_LEDGER!.idFromName(OBJECT).toString()
      )
        return { status: 503, body: { ok: false, code: "disabled" } };
      const slot = this.ctx.storage.transactionSync(() => {
        const now = Date.now(); // Trusted time inside the authoritative serialization boundary.
        const exists = this.ctx.storage.sql
          .exec("SELECT name FROM sqlite_master WHERE type='table' AND name='verification_guard'")
          .toArray().length;
        if (!exists) {
          if (now < window.start || now >= window.end)
            return { ok: false as const, code: "expired" as const };
          this.ctx.storage.sql.exec(
            "CREATE TABLE verification_guard (id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL)",
          );
          const initial: VerificationGate = {
            version: 1,
            ...window,
            lastNow: now,
            used: 0,
            closed: false,
          };
          this.ctx.storage.sql.exec(
            "INSERT INTO verification_guard VALUES (1,?)",
            JSON.stringify(initial),
          );
        }
        const value = this.ctx.storage.sql
          .exec<{ value: string }>("SELECT value FROM verification_guard WHERE id=1")
          .toArray()[0]?.value;
        if (!value || value.length > 2048) throw new Error("state-unavailable");
        const state = JSON.parse(value) as VerificationGate;
        const result = consumeVerificationSlot(state, window, now);
        if (JSON.stringify(state) !== value)
          this.ctx.storage.sql.exec(
            "UPDATE verification_guard SET value=? WHERE id=1",
            JSON.stringify(state),
          );
        return result;
      });
      await this.ctx.storage.sync();
      if (!slot.ok)
        return {
          status: slot.code === "limit" ? 429 : slot.code === "unavailable" ? 503 : 403,
          body: { ok: false, code: slot.code },
        };
      const [provided, expected] = await Promise.all([
        crypto.subtle.digest("SHA-256", encoder.encode(auth)),
        crypto.subtle.digest("SHA-256", encoder.encode(`Bearer ${this.env.VERIFY_AUTH_KEY!}`)),
      ]);
      if (!crypto.subtle.timingSafeEqual(provided, expected))
        return { status: 401, body: { ok: false, code: "denied" } };
      if (!post || bodyPresent || !scenario || !isScenario(scenario))
        return { status: 400, body: { ok: false, code: "invalid" } };
      if (scenario === "close") {
        this.ctx.storage.transactionSync(() => {
          const row = this.ctx.storage.sql
            .exec<{ value: string }>("SELECT value FROM verification_guard WHERE id=1")
            .toArray()[0]!;
          const state = JSON.parse(row.value) as VerificationGate;
          state.closed = true;
          this.ctx.storage.sql.exec(
            "UPDATE verification_guard SET value=? WHERE id=1",
            JSON.stringify(state),
          );
        });
        await this.ctx.storage.sync();
        return { status: 200, body: { ok: true, used: slot.used, closed: true } };
      }
      if (scenario === "restart") {
        await this.ctx.storage.sync();
        this.ctx.abort("M36B_SYNTHETIC_RESTART", { retryAlarm: false });
      }
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(this.env.VERIFY_AUTH_KEY!),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const signingKey = new Uint8Array(
        await crypto.subtle.sign("HMAC", key, encoder.encode("MACROLENS_M36B_ISOLATED_PERMITS_V1")),
      );
      const latest = JSON.parse(
        this.ctx.storage.sql
          .exec<{ value: string }>("SELECT value FROM verification_guard WHERE id=1")
          .toArray()[0]!.value,
      ) as VerificationGate;
      const checkedNow = Date.now();
      if (latest.closed || checkedNow >= window.end || checkedNow < latest.lastNow)
        return { status: 403, body: { ok: false, code: "closed" } };
      const result = await new SyntheticScenarios(this.ctx.storage, window.start, signingKey).run(
        scenario,
      );
      signingKey.fill(0);
      await this.ctx.storage.sync();
      return { status: 200, body: { ...result, used: slot.used, birth: this.#birth } };
    } catch {
      return { status: 503, body: { ok: false, code: "unavailable" } };
    }
  }
  override async fetch() {
    return response(410, { ok: false, code: "closed" });
  }
}
export default {
  async fetch(request: Request, env: VerificationEnv) {
    try {
      if (!(await config(env))) return response(503, { ok: false, code: "disabled" });
      const path = new URL(request.url).pathname;
      const scenario = path.startsWith("/verify/") && path.length <= 64 ? path.slice(8) : null;
      const auth = request.headers.get("authorization") ?? "";
      // All paths/methods count. Never consume, decode, store or proxy request bodies.
      const result = await env
        .VERIFICATION_LEDGER!.getByName(OBJECT, { retry: { maxRetries: 0 } })
        .execute(
          request.method === "POST",
          scenario,
          auth.length <= 256 ? auth : "",
          request.body !== null &&
            !(
              request.headers.get("content-length") === "0" &&
              !request.headers.has("transfer-encoding")
            ),
        );
      return response(result.status, result.body);
    } catch {
      return response(503, { ok: false, code: "unavailable" });
    }
  },
} satisfies ExportedHandler<VerificationEnv>;
