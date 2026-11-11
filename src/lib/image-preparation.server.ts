import {
  inspectServerPng,
  matchesScanConsent,
  SERVER_IMAGE_LIMITS,
  type ImageFailure,
  type ScanConsentContext,
} from "./image-ingress.server";

export interface DecodeJob {
  result: Promise<{ jpeg: Uint8Array; width: number; height: number }>;
  /** Must stop native computation and release every buffer before resolving. */
  terminate(): Promise<void>;
}
export interface IsolatedImageDecoder {
  /** Contract only: future real adapter needs audited OS/platform enforcement, not a label. */
  isolation: "externally-terminable";
  start(input: {
    png: Uint8Array;
    width: number;
    height: number;
    maximumDecodedBytes: number;
    maximumWorkingBytes: number;
    maximumOutputBytes: number;
    maximumOutputDimension: number;
  }): DecodeJob;
}
/** Structural check of codec output, NOT an independent JPEG pixel decoder. Only baseline
 * RGB JPEG, fixed JFIF without thumbnail, tables/restart markers and a single scan are allowed. */
export function preparedJpegIsClean(bytes: Uint8Array, width: number, height: number): boolean {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length < 8 ||
    bytes.length > SERVER_IMAGE_LIMITS.outputBytes ||
    width < 1 ||
    height < 1 ||
    width > 512 ||
    height > 512 ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    bytes[0] !== 255 ||
    bytes[1] !== 216
  )
    return false;
  let at = 2,
    frame = false,
    count = 0;
  while (at + 4 <= bytes.length) {
    if (++count > 128 || bytes[at] !== 255) return false;
    const marker = bytes[at + 1],
      size = bytes[at + 2]! * 256 + bytes[at + 3]!,
      end = at + size + 2;
    if (size < 2 || end > bytes.length) return false;
    if (marker === 224) {
      if (
        size !== 16 ||
        String.fromCharCode(...bytes.subarray(at + 4, at + 9)) !== "JFIF\0" ||
        bytes[end - 2] !== 0 ||
        bytes[end - 1] !== 0
      )
        return false;
    } else if (marker === 192) {
      if (
        frame ||
        size !== 17 ||
        bytes[at + 4] !== 8 ||
        bytes[at + 5]! * 256 + bytes[at + 6]! !== height ||
        bytes[at + 7]! * 256 + bytes[at + 8]! !== width ||
        bytes[at + 9] !== 3
      )
        return false;
      frame = true;
    } else if (marker === 218) {
      if (!frame || size !== 12 || bytes[at + 4] !== 3) return false;
      at = end;
      while (at < bytes.length - 1) {
        if (bytes[at] !== 255) {
          at++;
          continue;
        }
        const next = bytes[at + 1]!;
        if (next === 0 || (next >= 208 && next <= 215)) {
          at += 2;
          continue;
        }
        return next === 217 && at + 2 === bytes.length;
      }
      return false;
    } else if (![219, 196, 221].includes(marker!)) return false;
    at = end;
  }
  return false;
}
/** No real adapter supplied by production. Per-instance decoder exclusion protects native
 * resources only; this is NOT a spend cap/global admission counter. Failed termination
 * quarantines this preparer. The durable budget/permit gate remains a separate future layer. */
export function createServerImagePreparer(
  decoder: IsolatedImageDecoder | null,
  clock: () => number = Date.now,
) {
  let active = false,
    quarantined = false;
  return {
    prepare: async (
      input: {
        bytes: unknown;
        contentType: unknown;
        consent: unknown;
        expectedConsent: ScanConsentContext;
      },
      signal?: AbortSignal,
    ): Promise<{ ok: true; jpeg: Uint8Array; width: number; height: number } | ImageFailure> => {
      if (!decoder) return { ok: false, code: "unconfigured" };
      if (active || quarantined) return { ok: false, code: "resource" };
      if (signal?.aborted) return { ok: false, code: "cancelled" };
      let job: DecodeJob | undefined,
        timer: ReturnType<typeof setTimeout> | undefined,
        removeAbort = () => {},
        envelope: Uint8Array | undefined;
      active = true;
      const outcome = await (async (): Promise<
        { ok: true; jpeg: Uint8Array; width: number; height: number } | ImageFailure
      > => {
        try {
          if (decoder.isolation !== "externally-terminable")
            return { ok: false, code: "unconfigured" };
          if (!matchesScanConsent(input.consent, input.expectedConsent, clock()))
            return { ok: false, code: "consent" };
          const inspected = inspectServerPng(input.bytes, input.contentType);
          if (!inspected.ok) return inspected;
          const e = inspected.envelope;
          envelope = e.bytes;
          job = decoder.start({
            png: e.bytes,
            width: e.width,
            height: e.height,
            maximumDecodedBytes: e.maximumDecodedBytes,
            maximumWorkingBytes: 32 * 1024 * 1024,
            maximumOutputBytes: SERVER_IMAGE_LIMITS.outputBytes,
            maximumOutputDimension: SERVER_IMAGE_LIMITS.outputDimension,
          });
          const stop = new Promise<ImageFailure>((resolve) => {
            timer = setTimeout(
              () => resolve({ ok: false, code: "timeout" }),
              SERVER_IMAGE_LIMITS.decodeMs,
            );
            const aborted = () => resolve({ ok: false, code: "cancelled" });
            signal?.addEventListener("abort", aborted, { once: true });
            removeAbort = () => signal?.removeEventListener("abort", aborted);
            if (signal?.aborted) aborted();
          });
          const result = await Promise.race([
            job.result
              .then((output) => ({ ok: true as const, output }))
              .catch(() => ({ ok: false as const, code: "decoder" as const })),
            stop,
          ]);
          if (!result.ok) return result;
          const { jpeg, width, height } = result.output;
          if (!preparedJpegIsClean(jpeg, width, height) || width > e.width || height > e.height)
            return { ok: false, code: "decoder" };
          // Copy so cleanup of the job's output cannot erase the caller's sanitized image.
          return { ok: true, jpeg: jpeg.slice(), width, height };
        } catch {
          return { ok: false, code: "decoder" };
        }
      })();
      if (timer !== undefined) clearTimeout(timer);
      removeAbort();
      if (job) {
        let grace: ReturnType<typeof setTimeout> | undefined;
        try {
          const stopped = await Promise.race([
            Promise.resolve()
              .then(() => job!.terminate())
              .then(
                () => true,
                () => false,
              ),
            new Promise<false>((r) => {
              grace = setTimeout(() => r(false), 100);
            }),
          ]);
          if (!stopped) quarantined = true;
        } catch {
          quarantined = true;
        } finally {
          if (grace !== undefined) clearTimeout(grace);
        }
      }
      try {
        envelope?.fill(0);
      } catch {
        /* Adapter may have transferred ownership. */
      }
      active = false;
      if (quarantined) {
        if (outcome.ok) outcome.jpeg.fill(0);
        return { ok: false, code: "resource" };
      }
      return outcome;
    },
  };
}
