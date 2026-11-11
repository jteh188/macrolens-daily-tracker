/** Shape of a future Cloudflare Images byte binding. No instance is installed or invoked.
 * Managed service boundary: NOT the M3.3 32 MiB/acknowledged-termination decoder contract.
 * A caller deadline cannot demonstrate cancellation of vendor-side processing. */
export interface ManagedImagesBinding {
  input(stream: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height: number; fit: "scale-down" }): {
      output(options: { format: "image/jpeg"; quality: number }): Promise<{
        response(): Response;
      }>;
    };
  };
}
/** Intentionally accepts no binding or image: there is no enable flag or transmission path.
 * Future implementation needs metadata/output verification, retention and cancellation review. */
export const disabledManagedImages = Object.freeze({
  boundary: "managed-service-no-local-memory-or-termination-guarantee" as const,
  async prepare(): Promise<{ ok: false; code: "disabled" }> {
    return { ok: false, code: "disabled" };
  },
});
