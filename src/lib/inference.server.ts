import { createInferenceBudget } from "./inference-budget.server";
import { createServerImagePreparer } from "./image-preparation.server";
import { disabledVisionProvider } from "./vision.server";

/** Production composition is permanently unconfigured in M3.3. No env enable flag,
 * credentials, native decoder, durable storage or provider SDK can be selected here. */
export const inferenceFoundation = Object.freeze({
  provider: disabledVisionProvider,
  budget: createInferenceBudget(null, null),
  images: createServerImagePreparer(null),
});
/** Future route-safe response helper; deliberately takes no Request and reads no photo body.
 * No route is installed. Deployment/proxy logs must be audited before one is introduced. */
export function disabledInferenceResponse(): Response {
  return new Response(JSON.stringify({ ok: false, code: "disabled" }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
