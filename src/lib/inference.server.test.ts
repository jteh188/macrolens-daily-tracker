import { expect, it, vi } from "vitest";
import { inferenceFoundation, disabledInferenceResponse } from "./inference.server";
it("keeps production unconfigured regardless of environment/consent, with no fetch or body processing", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network forbidden"));
  const logger = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(
      await inferenceFoundation.budget.reserve({
        requestHash: "a".repeat(64),
        bindingHash: "b".repeat(64),
        tariffVersion: "any",
        estimatedMicrodollars: 0,
        maximumMicrodollars: 0,
      }),
    ).toEqual({ ok: false, code: "unconfigured" });
    expect(
      await inferenceFoundation.provider.analyze(
        { jpeg: new Uint8Array(), promptVersion: "m3-v1" },
        new AbortController().signal,
      ),
    ).toEqual({ ok: false, reason: "disabled" });
    const unread = {
      get bytes() {
        throw new Error("PRIVATE_BODY_SHOULD_NOT_BE_READ");
      },
      contentType: "image/png",
      consent: null,
      expectedConsent: {
        providerId: "any",
        termsVersion: "any",
        requestBindingHash: "a".repeat(64),
      },
    };
    expect(await inferenceFoundation.images.prepare(unread)).toEqual({
      ok: false,
      code: "unconfigured",
    });
    const response = disabledInferenceResponse();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: false, code: "disabled" });
    expect(network).not.toHaveBeenCalled();
    expect(logger).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
    logger.mockRestore();
  }
});
