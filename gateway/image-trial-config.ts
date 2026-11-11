import type { ManagedImagesBinding } from "../src/gateway/managed-images.server";
import { IMAGE_FIXTURE_DIGESTS } from "../src/gateway/image-fixtures.server";
import { validVerificationWindow } from "../src/gateway/verification-gate.server";
import type { ImageTrialLedger } from "./image-trial-hosted";
/** Narrow the used RPC surface so real namespaces and typed local subclasses both fit;
 * no platform casts or emulated durable storage. */
type TrialNamespace = {
  idFromName: DurableObjectNamespace<ImageTrialLedger>["idFromName"];
  getByName(
    name: string,
    options?: Parameters<DurableObjectNamespace<ImageTrialLedger>["getByName"]>[1],
  ): Pick<DurableObjectStub<ImageTrialLedger>, "execute">;
};
export interface ImageTrialEnv {
  IMAGE_TRIAL_MODE?: string;
  IMAGE_TRIAL_START?: string;
  IMAGE_TRIAL_END?: string;
  IMAGE_TRIAL_AUTH_KEY?: string;
  IMAGE_TRIAL_SIGNING_KEY?: string;
  IMAGE_TRIAL_LEDGER?: TrialNamespace;
  IMAGES?: ManagedImagesBinding;
}
export const IMAGE_TRIAL_OBJECT = "m37b-isolated-image-trial-once-v1";
export const SYNTHETIC_IMAGE_CONSENT = "m37-synthetic-consent-v1";
const encoder = new TextEncoder();
export async function hexDigest(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes);
  try {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
  } finally {
    copy.fill(0);
  }
}
export async function imageTrialConfiguration(
  env: ImageTrialEnv,
  images: ManagedImagesBinding | null,
) {
  const secret = (s: unknown): s is string =>
    typeof s === "string" && /^[a-f0-9]{64}$/.test(s) && !/^(.)\1+$/.test(s);
  if (
    !env ||
    env.IMAGE_TRIAL_MODE !== "synthetic" ||
    !secret(env.IMAGE_TRIAL_AUTH_KEY) ||
    !secret(env.IMAGE_TRIAL_SIGNING_KEY) ||
    env.IMAGE_TRIAL_AUTH_KEY === env.IMAGE_TRIAL_SIGNING_KEY ||
    !/^[0-9]{1,16}$/.test(env.IMAGE_TRIAL_START ?? "") ||
    !/^[0-9]{1,16}$/.test(env.IMAGE_TRIAL_END ?? "") ||
    !images ||
    typeof images.input !== "function" ||
    !env.IMAGE_TRIAL_LEDGER ||
    typeof env.IMAGE_TRIAL_LEDGER.getByName !== "function" ||
    typeof env.IMAGE_TRIAL_LEDGER.idFromName !== "function" ||
    Object.keys(env).some(
      (k) =>
        ![
          "IMAGE_TRIAL_MODE",
          "IMAGE_TRIAL_START",
          "IMAGE_TRIAL_END",
          "IMAGE_TRIAL_AUTH_KEY",
          "IMAGE_TRIAL_SIGNING_KEY",
          "IMAGE_TRIAL_LEDGER",
          "IMAGES",
        ].includes(k),
    )
  )
    return null;
  const fingerprint = await hexDigest(
    encoder.encode(
      `macrolens-m37g-delivery-five-v1:${env.IMAGE_TRIAL_AUTH_KEY}:${env.IMAGE_TRIAL_SIGNING_KEY}:${JSON.stringify(IMAGE_FIXTURE_DIGESTS)}`,
    ),
  );
  const window = {
    start: Number(env.IMAGE_TRIAL_START),
    end: Number(env.IMAGE_TRIAL_END),
    fingerprint,
  };
  return validVerificationWindow(window) ? window : null;
}
export async function imageTrialAuthenticated(auth: string, key: string) {
  const [provided, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(auth)),
    crypto.subtle.digest("SHA-256", encoder.encode(`Bearer ${key}`)),
  ]);
  return crypto.subtle.timingSafeEqual(provided, expected);
}
export function imageTrialResponse(status: number, body: object) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
