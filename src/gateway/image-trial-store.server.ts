import type { SqliteStorage } from "./sqlite-store.server";
import {
  consumeVerificationSlot,
  validVerificationWindow,
  type VerificationGate,
  type VerificationWindow,
} from "./verification-gate.server";
import { digest, sameContext, type ScanSigner } from "./permits.server";
import {
  IMAGE_FIXTURE_DIGESTS,
  isImageFixture,
  type ImageFixtureId,
} from "./image-fixtures.server";
export const trialContext = (fixture: ImageFixtureId, delivery = false) => ({
  session: "a".repeat(64),
  invite: "b".repeat(64),
  operation: "ingredient-review" as const,
  consentVersion: "m37-synthetic-consent-v1",
  configuration: `${delivery ? "m37g-out-v1" : "m37-v1"}-${IMAGE_FIXTURE_DIGESTS[fixture]}`,
});
interface Dispatch {
  nonce: string;
  slot: number;
  fixture: ImageFixtureId;
  status: "uncertain" | "complete";
}
interface State {
  guard: VerificationGate;
  dispatches: Dispatch[];
}
/** Isolated trial only. Native transactionSync required. Missing/corrupt state never resets.
 * All requests must consume a slot BEFORE auth/routing. Dispatch is then committed BEFORE
 * managed I/O; uncertainty blocks further work, survives restarts and never refunds quota. */
export class ImageTrialStore {
  constructor(
    private readonly storage: SqliteStorage,
    private readonly maximumDispatches: 5 | 10 = 10,
  ) {}
  bootstrap(window: VerificationWindow, now: number) {
    if (
      !validVerificationWindow(window) ||
      !Number.isSafeInteger(now) ||
      now < window.start ||
      now >= window.end
    )
      throw new Error("trial-unavailable");
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS image_trial (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)",
      );
      if (this.storage.sql.exec("SELECT id FROM image_trial").toArray().length)
        throw new Error("trial-unavailable");
      this.storage.sql.exec(
        "INSERT INTO image_trial VALUES(1,?)",
        JSON.stringify({
          guard: { version: 1, ...window, lastNow: now, used: 0, closed: false },
          dispatches: [],
        }),
      );
    });
  }
  private change<T>(fn: (state: State) => T): T {
    return this.storage.transactionSync(() => {
      const rows = this.storage.sql
        .exec<{ value: string }>("SELECT value FROM image_trial WHERE id=1")
        .toArray();
      const text = rows[0]?.value;
      if (rows.length !== 1 || !text || text.length > 8192) throw new Error("trial-unavailable");
      const s = JSON.parse(text) as State;
      if (
        !s ||
        Object.keys(s).sort().join() !== "dispatches,guard" ||
        !Array.isArray(s.dispatches) ||
        s.dispatches.length > 10 ||
        !s.guard ||
        !validVerificationWindow(s.guard) ||
        consumeVerificationSlot({ ...s.guard, used: 0, closed: false }, s.guard, s.guard.lastNow)
          .code === "unavailable" ||
        !Number.isInteger(s.guard.used) ||
        s.guard.used < 0 ||
        s.guard.used > 100 ||
        typeof s.guard.closed !== "boolean" ||
        s.dispatches.some(
          (d) =>
            !d ||
            Object.keys(d).sort().join() !== "fixture,nonce,slot,status" ||
            !digest(d.nonce) ||
            !isImageFixture(d.fixture) ||
            !Number.isInteger(d.slot) ||
            d.slot < 1 ||
            d.slot > s.guard.used ||
            !["uncertain", "complete"].includes(d.status),
        ) ||
        new Set(s.dispatches.map((d) => d.nonce)).size !== s.dispatches.length ||
        new Set(s.dispatches.map((d) => d.slot)).size !== s.dispatches.length
      )
        throw new Error("trial-unavailable");
      const result = fn(s);
      this.storage.sql.exec("UPDATE image_trial SET value=? WHERE id=1", JSON.stringify(s));
      return result;
    });
  }
  slot(window: VerificationWindow, now: number) {
    try {
      return this.change((s) => consumeVerificationSlot(s.guard, window, now));
    } catch {
      return { ok: false as const, code: "unavailable" };
    }
  }
  async dispatch(
    window: VerificationWindow,
    now: () => number,
    slot: number,
    fixture: unknown,
    token: unknown,
    signer: ScanSigner,
    delivery = false,
  ) {
    try {
      const claims = await signer.verify(token, "permit");
      if (
        !isImageFixture(fixture) ||
        !claims ||
        !sameContext(claims, trialContext(fixture, delivery))
      )
        return { ok: false as const, code: "denied" };
      return this.change((s) => {
        const time = now(); // Evaluate authoritative time AFTER asynchronous signature verification.
        const probe = consumeVerificationSlot({ ...s.guard, used: 0 }, window, time);
        if (!probe.ok) {
          if (probe.code === "expired") {
            s.guard.closed = true;
            s.guard.lastNow = time;
          }
          return { ok: false as const, code: "denied" };
        }
        s.guard.lastNow = time;
        if (
          !Number.isInteger(slot) ||
          slot < 1 ||
          slot > s.guard.used ||
          claims.issuedAt > time ||
          claims.expiresAt <= time ||
          claims.expiresAt > window.end ||
          s.dispatches.length >= this.maximumDispatches ||
          s.dispatches.some(
            (d) => d.nonce === claims.nonce || d.slot === slot || d.status === "uncertain",
          )
        )
          return { ok: false as const, code: "denied" };
        s.dispatches.push({ nonce: claims.nonce, slot, fixture, status: "uncertain" });
        return { ok: true as const, nonce: claims.nonce, expiresAt: claims.expiresAt };
      });
    } catch {
      return { ok: false as const, code: "unavailable" };
    }
  }
  /** Only trusted local orchestration calls this after validated successful completion.
   * Timeout/failure/late completion never invokes it. Not an HTTP reconciliation endpoint. */
  complete(window: VerificationWindow, now: number, nonce: string) {
    return this.change((s) => {
      const probe = consumeVerificationSlot({ ...s.guard, used: 0 }, window, now);
      if (!probe.ok) {
        if (probe.code === "expired") {
          s.guard.closed = true;
          s.guard.lastNow = now;
        }
        return { ok: false };
      }
      s.guard.lastNow = now;
      const record = s.dispatches.find((d) => d.nonce === nonce);
      if (!record) throw new Error("trial-unavailable");
      record.status = "complete";
      return { ok: true };
    });
  }
  snapshot() {
    return this.change((s) => structuredClone(s));
  }
  /** Server control plane only; no request-slot refund, window renewal or hold release. */
  open(window: VerificationWindow, now: number) {
    return this.change((s) => {
      const probe = consumeVerificationSlot({ ...s.guard, used: 0 }, window, now);
      if (probe.ok) s.guard.lastNow = now;
      else if (probe.code === "expired") {
        s.guard.closed = true;
        s.guard.lastNow = now;
      }
      return probe.ok;
    });
  }
  close() {
    return this.change((s) => {
      s.guard.closed = true;
      return { ok: true };
    });
  }
}
