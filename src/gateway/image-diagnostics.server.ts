import { preparedJpegIsClean } from "../lib/image-preparation.server";
/** Fixed categories only. Never serialize a header, marker value, byte or exception. */
export const IMAGE_DIAGNOSTICS = Object.freeze([
  "response-status",
  "response-mime",
  "response-encoding",
  "response-body",
  "declared-length-syntax",
  "declared-length-cap",
  "stream-type",
  "stream-byte-cap",
  "stream-chunk-cap",
  "stream-length-mismatch",
  "jpeg-envelope",
  "jpeg-marker-boundary",
  "jpeg-segment-length",
  "jpeg-jfif",
  "jpeg-frame-layout",
  "jpeg-dimensions",
  "jpeg-components",
  "jpeg-scan-layout",
  "jpeg-metadata",
  "jpeg-unsupported-marker",
  "jpeg-nonbaseline-frame",
  "jpeg-end-or-trailing",
  "jpeg-structural-rejection",
  "output-deadline",
  "service-exception",
  "admission-unavailable",
  "completion-unavailable",
  "pipeline-deadline",
] as const);
export type ImageDiagnostic = (typeof IMAGE_DIAGNOSTICS)[number];
export type ImageDiagnosticSink = (category: ImageDiagnostic) => void;
export const isImageDiagnostic = (v: unknown): v is ImageDiagnostic =>
  typeof v === "string" && IMAGE_DIAGNOSTICS.some((c) => c === v);
export function safeImageDiagnostic(sink: ImageDiagnosticSink | undefined, code: ImageDiagnostic) {
  try {
    sink?.(code);
  } catch {
    /* Diagnostics cannot change admission or release a hold. */
  }
}
/** Diagnostic observer, NOT an acceptance predicate. The existing validator remains the
 * sole gate, unchanged. Bounded rescan explains a rejection; future drift falls back to
 * structural-rejection, never acceptance. No observed content leaves this function. */
export function rejectedJpegDiagnostic(
  bytes: Uint8Array,
  width: number,
  height: number,
): ImageDiagnostic | null {
  if (preparedJpegIsClean(bytes, width, height)) return null;
  if (bytes.length < 8 || bytes.length > 1048576 || bytes[0] !== 255 || bytes[1] !== 216)
    return "jpeg-envelope";
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 512 ||
    height > 512
  )
    return "jpeg-dimensions";
  let at = 2,
    frame = false,
    count = 0;
  while (at + 4 <= bytes.length) {
    if (++count > 128 || bytes[at] !== 255) return "jpeg-marker-boundary";
    const marker = bytes[at + 1],
      size = bytes[at + 2]! * 256 + bytes[at + 3]!,
      end = at + size + 2;
    if (size < 2 || end > bytes.length) return "jpeg-segment-length";
    if (marker === 224) {
      if (
        size !== 16 ||
        String.fromCharCode(...bytes.subarray(at + 4, at + 9)) !== "JFIF\0" ||
        bytes[end - 2] !== 0 ||
        bytes[end - 1] !== 0
      )
        return "jpeg-jfif";
    } else if (marker === 192) {
      if (frame || size !== 17 || bytes[at + 4] !== 8) {
        if (size >= 8 && bytes[at + 9] !== 3) return "jpeg-components";
        return "jpeg-frame-layout";
      }
      if (
        bytes[at + 5]! * 256 + bytes[at + 6]! !== height ||
        bytes[at + 7]! * 256 + bytes[at + 8]! !== width
      )
        return "jpeg-dimensions";
      if (bytes[at + 9] !== 3) return "jpeg-components";
      frame = true;
    } else if (marker === 218) {
      if (!frame || size !== 12 || bytes[at + 4] !== 3) return "jpeg-scan-layout";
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
        return "jpeg-end-or-trailing";
      }
      return "jpeg-end-or-trailing";
    } else if ([225, 226, 237, 254].includes(marker!)) return "jpeg-metadata";
    else if ([193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker!))
      return "jpeg-nonbaseline-frame";
    else if (![219, 196, 221].includes(marker!)) return "jpeg-unsupported-marker";
    at = end;
  }
  return "jpeg-structural-rejection";
}
