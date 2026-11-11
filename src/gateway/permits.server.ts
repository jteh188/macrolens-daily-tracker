/** Server-only signing primitive. Separate consent/permit domains prevent token substitution.
 * No environment reader, default key, browser signer, logging, or automatic key generation. */
export interface ScanContext {
  session: string;
  invite: string;
  operation: "ingredient-review";
  consentVersion: string;
  configuration: string;
}
export interface SignedClaims extends ScanContext {
  version: 1;
  kind: "consent" | "permit";
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}
export const contextKeys = ["session", "invite", "operation", "consentVersion", "configuration"];
export function exactKeys(value: object, keys: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}
export const digest = (s: unknown): s is string =>
  typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export const tag = (s: unknown): s is string =>
  typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
export const epoch = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 8_000_000_000_000;
export function validContext(value: unknown): value is ScanContext {
  if (!value || typeof value !== "object" || !exactKeys(value, contextKeys)) return false;
  const c = value as ScanContext;
  return (
    digest(c.session) &&
    digest(c.invite) &&
    c.operation === "ingredient-review" &&
    tag(c.consentVersion) &&
    tag(c.configuration)
  );
}
export function sameContext(a: ScanContext, b: ScanContext): boolean {
  return contextKeys.every((key) => a[key as keyof ScanContext] === b[key as keyof ScanContext]);
}
export function validClaims(value: unknown): value is SignedClaims {
  if (
    !value ||
    typeof value !== "object" ||
    !exactKeys(value, [...contextKeys, "version", "kind", "nonce", "issuedAt", "expiresAt"])
  )
    return false;
  const c = value as SignedClaims;
  const context = {
    session: c.session,
    invite: c.invite,
    operation: c.operation,
    consentVersion: c.consentVersion,
    configuration: c.configuration,
  };
  return (
    validContext(context) &&
    c.version === 1 &&
    ["consent", "permit"].includes(c.kind) &&
    digest(c.nonce) &&
    epoch(c.issuedAt) &&
    epoch(c.expiresAt) &&
    c.expiresAt > c.issuedAt &&
    c.expiresAt - c.issuedAt <= (c.kind === "consent" ? 300_000 : 60_000)
  );
}
function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function unbase64(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("token-invalid");
  const bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );
  if (base64(bytes) !== text) throw new Error("token-invalid");
  return bytes;
}
export function createScanSigner(secret: Uint8Array) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error("key-unconfigured");
  const key = crypto.subtle.importKey(
    "raw",
    new Uint8Array(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return {
    async sign(claims: SignedClaims): Promise<string> {
      if (!validClaims(claims)) throw new Error("token-invalid");
      const payload = base64(new TextEncoder().encode(JSON.stringify(claims)));
      const bytes = new TextEncoder().encode(`macrolens-m35:${claims.kind}:${payload}`);
      return `${payload}.${base64(new Uint8Array(await crypto.subtle.sign("HMAC", await key, bytes)))}`;
    },
    async verify(token: unknown, kind: SignedClaims["kind"]): Promise<SignedClaims | null> {
      try {
        if (typeof token !== "string" || token.length > 2048) return null;
        const parts = token.split(".");
        if (parts.length !== 2) return null;
        const payload = parts[0]!,
          signature = unbase64(parts[1]!);
        if (
          signature.length !== 32 ||
          !(await crypto.subtle.verify(
            "HMAC",
            await key,
            signature,
            new TextEncoder().encode(`macrolens-m35:${kind}:${payload}`),
          ))
        )
          return null;
        const claims: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(unbase64(payload)),
        );
        return validClaims(claims) && claims.kind === kind ? claims : null;
      } catch {
        return null;
      }
    },
  };
}
export type ScanSigner = ReturnType<typeof createScanSigner>;
/** Trusted authority helper only, NOT a browser consent endpoint. Future authentication must
 * verify session/invite and capture the displayed consent before calling this. Signing a
 * browser's unchecked assertion would violate this boundary. No such route exists in M3.5. */
export async function signVerifiedConsent(
  signer: ScanSigner,
  verifiedContext: ScanContext,
  now: number,
  nonce: string,
): Promise<string> {
  if (!validContext(verifiedContext)) throw new Error("consent-invalid");
  return signer.sign({
    ...verifiedContext,
    version: 1,
    kind: "consent",
    nonce,
    issuedAt: now,
    expiresAt: now + 300_000,
  });
}
