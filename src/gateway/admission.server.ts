import {
  digest,
  epoch,
  exactKeys,
  sameContext,
  tag,
  validClaims,
  validContext,
  type ScanContext,
  type ScanSigner,
  type SignedClaims,
} from "./permits.server";

export const LOCAL_ADMISSION_POLICY = Object.freeze({
  version: "m35-local-v1",
  dailyGlobal: 10,
  dailySession: 3,
  dailyInvite: 5,
  consentVersion: "m35-consent-v1",
  configuration: "synthetic-offline-v1",
});
export type AdmissionPolicy = typeof LOCAL_ADMISSION_POLICY extends infer P
  ? { -readonly [K in keyof P]: P[K] }
  : never;
interface PermitRow {
  claims: SignedClaims;
  receiptNonce: string;
  consumedAt: number | null;
}
export interface AdmissionState {
  version: 1;
  policy: AdmissionPolicy;
  lastNow: number;
  permits: PermitRow[];
}
export interface AdmissionStore {
  admissionTransaction<T, S>(change: (state: S) => T): Promise<T>;
}
export type AdmissionReply =
  | { ok: false; code: "denied" | "unavailable" | "unconfigured" }
  | { ok: true; code: "issued"; permit: string }
  | { ok: true; code: "consumed" };
const denied = (): AdmissionReply => ({ ok: false, code: "denied" });
function validPolicy(p: AdmissionPolicy): boolean {
  return (
    !!p &&
    exactKeys(p, [
      "version",
      "dailyGlobal",
      "dailySession",
      "dailyInvite",
      "consentVersion",
      "configuration",
    ]) &&
    tag(p.version) &&
    tag(p.consentVersion) &&
    tag(p.configuration) &&
    [p.dailyGlobal, p.dailySession, p.dailyInvite].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 10_000,
    )
  );
}
function policyMatches(a: AdmissionPolicy, b: AdmissionPolicy): boolean {
  return (
    validPolicy(a) &&
    Object.keys(b).every((k) => a[k as keyof AdmissionPolicy] === b[k as keyof AdmissionPolicy])
  );
}
export function initialAdmissionState(
  policy: AdmissionPolicy = LOCAL_ADMISSION_POLICY,
): AdmissionState {
  if (!validPolicy(policy)) throw new Error("policy-invalid");
  return { version: 1, policy: { ...policy }, lastNow: 0, permits: [] };
}
function validState(s: AdmissionState, policy: AdmissionPolicy): boolean {
  if (
    !s ||
    !exactKeys(s, ["version", "policy", "lastNow", "permits"]) ||
    s.version !== 1 ||
    !epoch(s.lastNow) ||
    !policyMatches(s.policy, policy) ||
    !Array.isArray(s.permits) ||
    s.permits.length > 4096
  )
    return false;
  const nonces = new Set<string>(),
    receipts = new Set<string>();
  for (const row of s.permits) {
    if (
      !row ||
      !exactKeys(row, ["claims", "receiptNonce", "consumedAt"]) ||
      !validClaims(row.claims) ||
      row.claims.kind !== "permit" ||
      row.claims.consentVersion !== policy.consentVersion ||
      row.claims.configuration !== policy.configuration ||
      row.claims.issuedAt > s.lastNow ||
      !digest(row.receiptNonce) ||
      (row.consumedAt !== null &&
        (!epoch(row.consumedAt) ||
          row.consumedAt < row.claims.issuedAt ||
          row.consumedAt >= row.claims.expiresAt ||
          row.consumedAt > s.lastNow)) ||
      nonces.has(row.claims.nonce) ||
      receipts.has(row.receiptNonce)
    )
      return false;
    nonces.add(row.claims.nonce);
    receipts.add(row.receiptNonce);
  }
  return true;
}
const randomNonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
/** No HTTP exposure. Context MUST come from a future verified session/invite adapter.
 * Receipt signatures authenticate authorization; matching client JSON alone never admits.
 * A permit is admission only: it cannot authorize money, image egress or model activation. */
export function createLocalAdmission(
  store: AdmissionStore | null,
  signer: ScanSigner | null,
  suppliedPolicy: AdmissionPolicy = LOCAL_ADMISSION_POLICY,
  clock: () => number = Date.now,
  nonce: () => string = randomNonce,
) {
  const policy = { ...suppliedPolicy };
  const configured = () => store !== null && signer !== null && validPolicy(policy);
  async function transaction(
    change: (s: AdmissionState, now: number) => AdmissionReply,
  ): Promise<AdmissionReply> {
    if (!configured()) return { ok: false, code: "unconfigured" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        store!.admissionTransaction<AdmissionReply, AdmissionState>((s) => {
          const now = clock();
          if (!validState(s, policy) || !epoch(now) || now < s.lastNow) return denied();
          s.lastNow = now;
          return change(s, now);
        }),
        new Promise<AdmissionReply>((resolve) => {
          timer = setTimeout(() => resolve({ ok: false, code: "unavailable" }), 2000);
        }),
      ]);
    } catch {
      return { ok: false, code: "unavailable" };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  return {
    async issue(receipt: unknown, context: unknown): Promise<AdmissionReply> {
      if (!configured()) return { ok: false, code: "unconfigured" };
      try {
        if (!validContext(context)) return denied();
        const expected = { ...context };
        const claims = await signer!.verify(receipt, "consent");
        if (
          !claims ||
          !sameContext(claims, expected) ||
          claims.consentVersion !== policy.consentVersion ||
          claims.configuration !== policy.configuration
        )
          return denied();
        const now = clock();
        if (!epoch(now) || now < claims.issuedAt || now >= claims.expiresAt) return denied();
        const permitClaims: SignedClaims = {
          ...claims,
          kind: "permit",
          nonce: nonce(),
          issuedAt: now,
          expiresAt: Math.min(
            now + 60_000,
            claims.expiresAt,
            Math.floor(now / 86400000) * 86400000 + 86400000,
          ),
        };
        const permit = await signer!.sign(permitClaims);
        return await transaction((s, lockedNow) => {
          if (
            lockedNow < now ||
            lockedNow >= permitClaims.expiresAt ||
            s.permits.length >= 4096 ||
            s.permits.some(
              (r) => r.receiptNonce === claims.nonce || r.claims.nonce === permitClaims.nonce,
            )
          )
            return denied();
          const day = Math.floor(lockedNow / 86400000);
          const rows = s.permits.filter((r) => Math.floor(r.claims.issuedAt / 86400000) === day);
          if (
            rows.length >= policy.dailyGlobal ||
            rows.filter((r) => r.claims.session === expected.session).length >=
              policy.dailySession ||
            rows.filter((r) => r.claims.invite === expected.invite).length >= policy.dailyInvite
          )
            return denied();
          s.permits.push({ claims: permitClaims, receiptNonce: claims.nonce, consumedAt: null });
          return { ok: true, code: "issued", permit };
        });
      } catch {
        return { ok: false, code: "unavailable" };
      }
    },
    async consume(permit: unknown, context: unknown): Promise<AdmissionReply> {
      if (!configured()) return { ok: false, code: "unconfigured" };
      try {
        if (!validContext(context)) return denied();
        const expected: ScanContext = { ...context };
        const claims = await signer!.verify(permit, "permit");
        if (!claims || !sameContext(claims, expected)) return denied();
        return await transaction((s, now) => {
          if (now < claims.issuedAt || now >= claims.expiresAt) return denied();
          const row = s.permits.find((r) => r.claims.nonce === claims.nonce);
          if (
            !row ||
            row.consumedAt !== null ||
            JSON.stringify(row.claims) !== JSON.stringify(claims)
          )
            return denied();
          row.consumedAt = now;
          return { ok: true, code: "consumed" };
        });
      } catch {
        return { ok: false, code: "unavailable" };
      }
    },
  };
}
