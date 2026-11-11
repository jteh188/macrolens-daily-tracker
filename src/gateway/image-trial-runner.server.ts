import { safeImageDiagnostic, type ImageDiagnosticSink } from "./image-diagnostics.server";
import type { ManagedImagesBinding } from "./managed-images.server";
import { isImageFixture, type ImageFixtureId } from "./image-fixtures.server";
import { processImageFixture, type TrialImageResult } from "./image-trial.server";
import { inspectServerPng } from "../lib/image-ingress.server";
import { imageFixture } from "./image-fixtures.server";
export interface TrialAdmission {
  /** Must charge a request slot before auth/input handling, verify the signed permit and
   * commit dispatch with a durable barrier before returning ok. No automatic RPC retry. */
  admit(
    fixture: ImageFixtureId,
    token: unknown,
  ): Promise<{ ok: true; nonce: string } | { ok: false }>;
  complete(
    nonce: string,
    output: { jpeg: Uint8Array; width: number; height: number },
    stillCurrent: () => boolean,
  ): Promise<void>;
}
/** Explicit composition, unbound by default. Local tests inject image doubles.
 * HTTP adapters must charge slots even for malformed requests before invoking this.
 * A lost admission acknowledgement never triggers processing; a lost completion never refunds its dispatch count. */
export async function runImageTrial(
  fixture: unknown,
  token: unknown,
  admission: TrialAdmission,
  binding: ManagedImagesBinding | null,
  diagnostic?: ImageDiagnosticSink,
): Promise<TrialImageResult> {
  if (!isImageFixture(fixture)) return { ok: false, code: "invalid" };
  if (!inspectServerPng(imageFixture(fixture), "image/png").ok) return { ok: false, code: "input" };
  if (!binding) return { ok: false, code: "unavailable" };
  let reported = false;
  const report: ImageDiagnosticSink = (code) => {
    if (!reported) {
      reported = true;
      safeImageDiagnostic(diagnostic, code);
    }
  };
  let stage: "admission-unavailable" | "completion-unavailable" = "admission-unavailable";
  let expired = false;
  let output: Uint8Array | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = (async (): Promise<TrialImageResult> => {
    try {
      const allowed = await admission.admit(fixture, token);
      if (expired) return { ok: false, code: "timeout" };
      if (!allowed.ok) {
        report("admission-unavailable");
        return { ok: false, code: "unavailable" };
      }
      const result = await processImageFixture(fixture, binding, report);
      if (!result.ok) return result; // Unknown/failure keeps its hold; no retry.
      output = result.jpeg;
      if (expired) {
        output.fill(0);
        return { ok: false, code: "timeout" };
      }
      stage = "completion-unavailable";
      await admission.complete(allowed.nonce, result, () => !expired);
      if (expired) {
        output.fill(0);
        return { ok: false, code: "timeout" };
      }
      return result;
    } catch {
      report(stage);
      output?.fill(0);
      return { ok: false, code: "unavailable" };
    }
  })();
  try {
    return await Promise.race([
      work,
      new Promise<TrialImageResult>((resolve) => {
        timer = setTimeout(() => {
          report("pipeline-deadline");
          expired = true;
          output?.fill(0);
          resolve({ ok: false, code: "timeout" });
        }, 3000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
