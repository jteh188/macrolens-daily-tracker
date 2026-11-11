import { expect, it, vi } from "vitest";
import { disabledVisionProvider } from "./vision.server";

it("denies inference without network access, even when input and cancellation vary", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network forbidden"));
  try {
    const controller = new AbortController();
    for (const jpeg of [new Uint8Array(), new Uint8Array([255, 216, 255])]) {
      expect(
        await disabledVisionProvider.analyze({ jpeg, promptVersion: "m3-v1" }, controller.signal),
      ).toEqual({ ok: false, reason: "disabled" });
      controller.abort();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});
