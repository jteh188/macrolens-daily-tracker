// @vitest-environment node
import { expect, it } from "vitest";
import { createScanSigner, tag, validClaims, validContext } from "./permits.server";
import { trialContext } from "./image-trial-store.server";
import { IMAGE_FIXTURE_DIGESTS, isImageFixture } from "./image-fixtures.server";
it("keeps every complete fixture digest in a valid, distinct delivery context", async () => {
  const signer = createScanSigner(new Uint8Array(32).fill(7));
  for (const [id, hash] of Object.entries(IMAGE_FIXTURE_DIGESTS)) {
    if (!isImageFixture(id)) throw new Error("test-catalogue");
    const delivery = trialContext(id, true);
    const ordinary = trialContext(id);
    expect(delivery.configuration).toBe(`m37g-out-v1-${hash}`);
    expect(delivery.configuration).toHaveLength(76);
    expect(delivery.configuration.endsWith(hash)).toBe(true);
    expect(delivery.configuration).not.toBe(ordinary.configuration);
    expect(validContext(delivery)).toBe(true);
    const claims = {
      ...delivery,
      version: 1 as const,
      kind: "permit" as const,
      nonce: "a".repeat(64),
      issuedAt: 1000,
      expiresAt: 61000,
    };
    expect(validClaims(claims)).toBe(true);
    expect(await signer.verify(await signer.sign(claims), "permit")).toEqual(claims);
  }
});
it.each([0, 80, 81])(
  "enforces actual signer tag/context boundary at %i characters",
  async (length) => {
    const signer = createScanSigner(new Uint8Array(32).fill(8));
    const context = { ...trialContext("clean", true), configuration: "x".repeat(length) };
    expect(tag(context.configuration)).toBe(length === 80);
    expect(validContext(context)).toBe(length === 80);
    const claims = {
      ...context,
      version: 1 as const,
      kind: "permit" as const,
      nonce: "b".repeat(64),
      issuedAt: 1000,
      expiresAt: 61000,
    };
    expect(validClaims(claims)).toBe(length === 80);
    if (length === 80)
      expect(await signer.verify(await signer.sign(claims), "permit")).toEqual(claims);
    else await expect(signer.sign(claims)).rejects.toThrow("token-invalid");
  },
);
it("rejects the original 81-character delivery tag without weakening signature validation", async () => {
  const signer = createScanSigner(new Uint8Array(32).fill(9));
  const claims = {
    ...trialContext("wide", true),
    configuration: `m37g-delivery-v1-${IMAGE_FIXTURE_DIGESTS.wide}`,
    version: 1 as const,
    kind: "permit" as const,
    nonce: "c".repeat(64),
    issuedAt: 1000,
    expiresAt: 61000,
  };
  expect(claims.configuration).toHaveLength(81);
  expect(validClaims(claims)).toBe(false);
  await expect(signer.sign(claims)).rejects.toThrow("token-invalid");
  const valid = { ...claims, configuration: trialContext("wide", true).configuration };
  const token = await signer.sign(valid);
  const parts = token.split(".");
  // Rewrite signed payload without re-signing: shortening/truncating/substituting cannot authorize.
  const payload = JSON.parse(Buffer.from(parts[0]!, "base64url").toString());
  payload.configuration = payload.configuration.slice(0, -1);
  const tampered = Buffer.from(JSON.stringify(payload)).toString("base64url") + "." + parts[1];
  expect(await signer.verify(tampered, "permit")).toBeNull();
});
