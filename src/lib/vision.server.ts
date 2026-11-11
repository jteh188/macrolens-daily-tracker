import type { VisionProvider } from "@/domain/types";

/** M3.1 has no provider transport, credentials, environment toggle or paid fallback.
 * A real adapter requires the reviewed durable budget/admission design first. */
export const disabledVisionProvider: VisionProvider = Object.freeze({
  id: "disabled",
  analyze: async () => ({ ok: false as const, reason: "disabled" as const }),
});
