/** Server-only, unbound foundations. No route, decoder implementation, persistence or egress. */
export const IMAGE_SERVER_BOUNDARY = "MACROLENS_IMAGE_SERVER_BOUNDARY_V1";
export const SERVER_IMAGE_LIMITS = Object.freeze({
  inputBytes: 1_048_576,
  pixels: 1_048_576,
  dimension: 4096,
  chunks: 128,
  outputDimension: 512,
  outputBytes: 1_048_576,
  bodyMs: 2000,
  decodeMs: 3000,
});
export type ImageCode =
  | "type"
  | "size"
  | "structure"
  | "checksum"
  | "resource"
  | "body"
  | "timeout"
  | "cancelled"
  | "decoder"
  | "unconfigured"
  | "consent";
export type ImageFailure = { ok: false; code: ImageCode };
interface PngEnvelope {
  bytes: Uint8Array;
  width: number;
  height: number;
  maximumDecodedBytes: number;
  removedMetadataChunks: number;
}
export type PngInspection = { ok: true; envelope: PngEnvelope } | ImageFailure;
const failure = (code: ImageCode): ImageFailure => ({ ok: false, code });
class InvalidImage extends Error {
  constructor(readonly code: ImageCode) {
    super("Image rejected");
  }
}
const reject = (code: ImageCode): never => {
  throw new InvalidImage(code);
};
const crcTable = Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let b = 0; b < 8; b++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function pngCrc(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/** Strict static PNG8 RGB/RGBA subset. Ancillary metadata is dropped without decompressing it.
 * This is NOT pixel validation or re-encoding; returned bytes are never provider-ready. */
export function inspectServerPng(raw: unknown, contentType: unknown): PngInspection {
  try {
    if (contentType !== "image/png" || !(raw instanceof Uint8Array)) return failure("type");
    if (raw.length > SERVER_IMAGE_LIMITS.inputBytes) return failure("size");
    if (raw.length < 45 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => raw[i] === v))
      return failure("type");
    const bytes = raw.slice(),
      view = new DataView(bytes.buffer);
    const kept: Uint8Array[] = [bytes.slice(0, 8)];
    let at = 8,
      count = 0,
      width = 0,
      height = 0,
      channels = 0,
      idat = false,
      idatClosed = false,
      ended = false,
      removed = 0,
      compressed = 0;
    while (at + 12 <= bytes.length) {
      if (++count > SERVER_IMAGE_LIMITS.chunks) reject("resource");
      const size = view.getUint32(at),
        end = at + size + 12;
      if (end > bytes.length) reject("structure");
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (!/^[A-Za-z]{4}$/.test(type) || type[2] !== type[2]!.toUpperCase()) reject("structure");
      if (pngCrc(bytes.subarray(at + 4, end - 4)) !== view.getUint32(end - 4)) reject("checksum");
      if (at === 8 && type !== "IHDR") reject("structure");
      if (type === "IHDR") {
        if (at !== 8 || size !== 13) reject("structure");
        width = view.getUint32(at + 8);
        height = view.getUint32(at + 12);
        const depth = bytes[at + 16],
          color = bytes[at + 17];
        channels = color === 2 ? 3 : color === 6 ? 4 : 0;
        if (
          width < 1 ||
          height < 1 ||
          width > 4096 ||
          height > 4096 ||
          width * height > SERVER_IMAGE_LIMITS.pixels
        )
          reject("resource");
        if (
          depth !== 8 ||
          !channels ||
          bytes[at + 18] !== 0 ||
          bytes[at + 19] !== 0 ||
          bytes[at + 20] !== 0
        )
          reject("type");
        kept.push(bytes.slice(at, end));
      } else if (type === "IDAT") {
        if (!width || idatClosed) reject("structure");
        idat = true;
        compressed += size;
        kept.push(bytes.slice(at, end));
      } else if (type === "IEND") {
        if (size !== 0 || end !== bytes.length || !idat || compressed === 0) reject("structure");
        kept.push(bytes.slice(at, end));
        ended = true;
        break;
      } else {
        if (
          ![
            "tEXt",
            "iTXt",
            "zTXt",
            "eXIf",
            "iCCP",
            "pHYs",
            "tIME",
            "sRGB",
            "gAMA",
            "cHRM",
          ].includes(type)
        )
          reject("type");
        if (idat) idatClosed = true;
        removed++;
      }
      at = end;
    }
    if (!ended) reject("structure");
    const output = new Uint8Array(kept.reduce((n, b) => n + b.length, 0));
    let offset = 0;
    for (const b of kept) {
      output.set(b, offset);
      offset += b.length;
    }
    return {
      ok: true,
      envelope: {
        bytes: output,
        width,
        height,
        maximumDecodedBytes: (width * channels + 1) * height,
        removedMetadataChunks: removed,
      },
    };
  } catch (e) {
    return failure(e instanceof InvalidImage ? e.code : "structure");
  }
}
/** Reject length lies and slow/trickling/over-chunked bodies. A future proxy must cap bytes
 * before the app as well: application validation cannot bound transport-buffer allocations. */
export async function readBoundedImageBody(
  stream: ReadableStream<Uint8Array> | null,
  declaredLength: string | null,
  signal?: AbortSignal,
): Promise<{ ok: true; bytes: Uint8Array } | ImageFailure> {
  if (
    declaredLength !== null &&
    (!/^\d{1,8}$/.test(declaredLength) || Number(declaredLength) > SERVER_IMAGE_LIMITS.inputBytes)
  )
    return failure("size");
  if (!stream) return failure("body");
  if (signal?.aborted) return failure("cancelled");
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    finished = false,
    total = 0;
  const chunks: Uint8Array[] = [];
  let cancel: () => void = () => {};
  try {
    reader = stream.getReader();
    const deadline = new Promise<ImageFailure>((resolve) => {
      timer = setTimeout(() => {
        finished = true;
        resolve(failure("timeout"));
      }, SERVER_IMAGE_LIMITS.bodyMs);
      cancel = () => {
        finished = true;
        resolve(failure("cancelled"));
      };
      signal?.addEventListener("abort", cancel, { once: true });
    });
    const reading = (async (): Promise<{ ok: true; bytes: Uint8Array } | ImageFailure> => {
      try {
        while (!finished) {
          const next = await reader!.read();
          if (finished) return failure("cancelled");
          if (next.done) break;
          if (!(next.value instanceof Uint8Array)) return failure("body");
          total += next.value.length;
          if (total > SERVER_IMAGE_LIMITS.inputBytes) return failure("size");
          if (chunks.length >= SERVER_IMAGE_LIMITS.chunks) return failure("resource");
          chunks.push(next.value.slice());
        }
        if (declaredLength !== null && total !== Number(declaredLength)) return failure("size");
        const bytes = new Uint8Array(total);
        let at = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, at);
          at += chunk.length;
        }
        return { ok: true, bytes };
      } catch {
        return failure("body");
      }
    })();
    return await Promise.race([reading, deadline]);
  } catch {
    return failure("body");
  } finally {
    finished = true;
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    for (const chunk of chunks) chunk.fill(0);
    if (reader) {
      void reader.cancel().catch(() => undefined);
      try {
        reader.releaseLock();
      } catch {
        /* Pending read may still settle; never log payloads. */
      }
    }
  }
}

export interface ScanConsentContext {
  providerId: string;
  termsVersion: string;
  requestBindingHash: string;
}
export interface ScanConsent extends ScanConsentContext {
  explicitlyGranted: true;
  issuedAt: number;
  expiresAt: number;
}
/** Context/TTL validation only, NOT signature or user-authentication verification.
 * A future private permit verifier must authenticate this before any third-party transmission. */
export function matchesScanConsent(
  raw: unknown,
  expected: ScanConsentContext,
  now: number,
): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const c = raw as ScanConsent;
  return (
    Object.keys(c).sort().join(",") ===
      "expiresAt,explicitlyGranted,issuedAt,providerId,requestBindingHash,termsVersion" &&
    c.explicitlyGranted === true &&
    /^[a-f0-9]{64}$/.test(c.requestBindingHash) &&
    c.requestBindingHash === expected.requestBindingHash &&
    c.providerId === expected.providerId &&
    c.termsVersion === expected.termsVersion &&
    Number.isSafeInteger(now) &&
    Number.isSafeInteger(c.issuedAt) &&
    Number.isSafeInteger(c.expiresAt) &&
    c.issuedAt >= 0 &&
    c.issuedAt <= now &&
    c.expiresAt > now &&
    c.expiresAt - c.issuedAt <= 600000
  );
}
