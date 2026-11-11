import { inspectServerPng, SERVER_IMAGE_LIMITS } from "../lib/image-ingress.server";
import { preparedJpegIsClean } from "../lib/image-preparation.server";
import {
  rejectedJpegDiagnostic,
  safeImageDiagnostic,
  type ImageDiagnostic,
  type ImageDiagnosticSink,
} from "./image-diagnostics.server";
import type { ManagedImagesBinding } from "./managed-images.server";
import { imageFixture, isImageFixture } from "./image-fixtures.server";

export const IMAGE_TRIAL_TRANSFORM = Object.freeze({
  width: 512,
  height: 512,
  fit: "scale-down" as const,
});
export const IMAGE_TRIAL_OUTPUT = Object.freeze({
  format: "image/jpeg" as const,
  quality: 80,
  anim: false,
  background: "#ffffff",
});
export type TrialImageResult =
  | { ok: true; jpeg: Uint8Array; width: number; height: number }
  | { ok: false; code: "invalid" | "input" | "output" | "timeout" | "unavailable" };
/** Explicitly injected only. No environment reader, default binding, fetch or retry.
 * Caller deadlines do NOT guarantee vendor cancellation or bounded decoder working memory.
 * The caller must commit durable dispatch before invoking, and retain uncertain holds. */
export async function processImageFixture(
  id: unknown,
  binding: ManagedImagesBinding | null,
  diagnostic?: ImageDiagnosticSink,
): Promise<TrialImageResult> {
  if (!isImageFixture(id)) return { ok: false, code: "invalid" };
  const checked = inspectServerPng(imageFixture(id), "image/png");
  if (!checked.ok) return { ok: false, code: "input" };
  if (!binding) return { ok: false, code: "unavailable" };
  let reported = false;
  const fail = (
    code: "output" | "timeout" | "unavailable",
    category: ImageDiagnostic,
  ): TrialImageResult => {
    if (!reported) {
      reported = true;
      safeImageDiagnostic(diagnostic, category);
    }
    return { ok: false, code };
  };
  const envelope = checked.envelope;
  let stopped = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const chunks: Uint8Array[] = [];
  const work = (async (): Promise<TrialImageResult> => {
    try {
      const output = await binding
        .input(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(envelope.bytes);
              controller.close();
            },
          }),
        )
        .transform(IMAGE_TRIAL_TRANSFORM)
        .output(IMAGE_TRIAL_OUTPUT);
      const response = output.response();
      if (stopped) {
        void response.body?.cancel().catch(() => undefined);
        return fail("timeout", "output-deadline");
      }
      const length = response.headers.get("content-length");
      const responseFailure: ImageDiagnostic | null = !response.ok
        ? "response-status"
        : response.headers.get("content-type") !== "image/jpeg"
          ? "response-mime"
          : response.headers.has("content-encoding")
            ? "response-encoding"
            : !response.body
              ? "response-body"
              : length !== null && !/^\d{1,8}$/.test(length)
                ? "declared-length-syntax"
                : length !== null && Number(length) > SERVER_IMAGE_LIMITS.outputBytes
                  ? "declared-length-cap"
                  : null;
      if (responseFailure) {
        void response.body?.cancel().catch(() => undefined);
        return fail("output", responseFailure);
      }
      reader = response.body!.getReader();
      let total = 0;
      while (!stopped) {
        const part = await reader.read();
        if (stopped) return fail("timeout", "output-deadline");
        if (part.done) break;
        if (!(part.value instanceof Uint8Array)) return fail("output", "stream-type");
        total += part.value.length;
        if (total > SERVER_IMAGE_LIMITS.outputBytes) return fail("output", "stream-byte-cap");
        if (chunks.length >= 128) return fail("output", "stream-chunk-cap");
        chunks.push(part.value.slice());
      }
      if (length !== null && Number(length) !== total)
        return fail("output", "stream-length-mismatch");
      const jpeg = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        jpeg.set(chunk, offset);
        offset += chunk.length;
      }
      const scale = Math.min(1, 512 / envelope.width, 512 / envelope.height);
      const width = Math.max(1, Math.round(envelope.width * scale));
      const height = Math.max(1, Math.round(envelope.height * scale));
      if (!preparedJpegIsClean(jpeg, width, height)) {
        const category = rejectedJpegDiagnostic(jpeg, width, height) ?? "jpeg-structural-rejection";
        jpeg.fill(0);
        return fail("output", category);
      }
      return { ok: true, jpeg, width, height };
    } catch {
      return fail("unavailable", "service-exception");
    }
  })();
  try {
    return await Promise.race([
      work,
      new Promise<TrialImageResult>((resolve) => {
        timer = setTimeout(() => {
          stopped = true;
          resolve(fail("timeout", "output-deadline"));
        }, 3000);
      }),
    ]);
  } finally {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    if (reader) void reader.cancel().catch(() => undefined);
    for (const chunk of chunks) chunk.fill(0);
    // Input remains owned by the managed service until its promise settles; do not claim
    // erasure/termination. A late promise is handled, but can never return a late success.
    void work.then(() => {
      try {
        envelope.bytes.fill(0);
      } catch {
        /* Service may own transferred input. */
      }
    });
  }
}
