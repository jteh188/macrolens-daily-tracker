import { preparedJpegIsClean } from "../lib/image-preparation.server";
import { digest } from "./permits.server";

/** Pure Web API boundary: no Cloudflare types, binding configuration or platform imports.
 * One-shot synthetic output only. Never stores bytes for retrieval or another request. */
export function imageTrialOutputResponse(
  status: number,
  body: {
    ok?: unknown;
    operationId?: unknown;
    outputDigest?: unknown;
    deliveryExpiresAt?: unknown;
    width?: unknown;
    height?: unknown;
  },
  output: Uint8Array,
) {
  let owned: Uint8Array<ArrayBuffer> | undefined;
  const unavailable = () =>
    Response.json(
      { ok: false, code: "unavailable" },
      {
        status: 503,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
      },
    );
  try {
    // Reject oversized transfers before allocating another buffer. Keep the original cap.
    if (
      typeof body.deliveryExpiresAt !== "number" ||
      Date.now() >= body.deliveryExpiresAt ||
      status !== 200 ||
      !digest(body.operationId) ||
      !digest(body.outputDigest) ||
      typeof body.width !== "number" ||
      typeof body.height !== "number" ||
      output.length > 1048576
    )
      return unavailable();

    // Copy any ArrayBufferLike view into an explicit, unshared, owned ArrayBuffer.
    // Validate exactly that snapshot, not a possibly mutable source or its unused bytes.
    const buffer = new ArrayBuffer(output.byteLength);
    owned = new Uint8Array(buffer);
    owned.set(output);
    if (
      !preparedJpegIsClean(owned, body.width, body.height) ||
      Date.now() >= body.deliveryExpiresAt
    )
      return unavailable();
    // Response copies this BufferSource in the supported Web API runtimes. Clear both
    // owned inputs after construction; response bytes remain transient until consumed.
    return new Response(buffer, {
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(owned.length),
        "cache-control": "no-store",
        pragma: "no-cache",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "x-macrolens-operation-id": body.operationId,
        "x-macrolens-output-digest": body.outputDigest,
      },
    });
  } finally {
    owned?.fill(0);
    output.fill(0);
  }
}
