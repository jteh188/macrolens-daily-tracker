import { inspectServerPng } from "../../lib/image-ingress.server";
import { deny } from "./filesystem";
export const LOCAL_IMAGE_LIMITS = {
  inputBytes: 12 * 1024 * 1024,
  pixels: 12_582_912,
  dimension: 8192,
  outputBytes: 1048576,
  outputDimension: 512,
  segments: 512,
  deadlineMs: 5000,
} as const;
/** Bounded orientation-only TIFF reader. No GPS, strings, maker notes or thumbnail traversal. */
function orientation(bytes: Uint8Array): number {
  if (bytes.length < 6 || String.fromCharCode(...bytes.subarray(0, 6)) !== "Exif\0\0") return 1;
  const t = bytes.subarray(6);
  if (t.length < 8) return deny();
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength),
    little = t[0] === 73 && t[1] === 73;
  if ((!little && !(t[0] === 77 && t[1] === 77)) || v.getUint16(2, little) !== 42) return deny();
  const offset = v.getUint32(4, little);
  if (offset < 8 || offset + 2 > t.length) return deny();
  const count = v.getUint16(offset, little);
  if (count > 128 || offset + 2 + count * 12 + 4 > t.length) return deny();
  let result = 1,
    found = false;
  for (let i = 0; i < count; i++) {
    const at = offset + 2 + i * 12;
    if (v.getUint16(at, little) !== 274) continue;
    if (found || v.getUint16(at + 2, little) !== 3 || v.getUint32(at + 4, little) !== 1)
      return deny();
    result = v.getUint16(at + 8, little);
    found = true;
    if (result < 1 || result > 8) return deny();
  }
  return result;
}
function orientationSegment(value: number) {
  const b = new Uint8Array([
    255,
    225,
    0,
    34,
    69,
    120,
    105,
    102,
    0,
    0,
    73,
    73,
    42,
    0,
    8,
    0,
    0,
    0,
    1,
    0,
    18,
    1,
    3,
    0,
    1,
    0,
    0,
    0,
    value,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  return b;
}
/** Local camera-JPEG boundary only; existing gateway PNG/JPEG validators are unchanged. */
export function cleanLocalInput(raw: Uint8Array): {
  bytes: Uint8Array;
  width: number;
  height: number;
  format: "png" | "jpeg";
} {
  if (!raw.length || raw.length > LOCAL_IMAGE_LIMITS.inputBytes) return deny();
  if (raw[0] === 137) {
    const inspected = inspectServerPng(raw, "image/png");
    if (!inspected.ok) return deny();
    return {
      bytes: inspected.envelope.bytes,
      width: inspected.envelope.width,
      height: inspected.envelope.height,
      format: "png",
    };
  }
  if (raw[0] !== 255 || raw[1] !== 216) return deny();
  const parts: Uint8Array[] = [raw.subarray(0, 2)];
  let at = 2,
    count = 0,
    width = 0,
    height = 0,
    frame = false,
    scan = false,
    ended = false,
    orient = 1,
    exif = false;
  while (at < raw.length) {
    if (++count > LOCAL_IMAGE_LIMITS.segments || raw[at] !== 255) return deny();
    const start = at;
    while (raw[at] === 255) at++;
    const marker = raw[at++];
    if (marker === undefined) return deny();
    if (marker === 217) {
      if (!frame || !scan || at !== raw.length) return deny();
      parts.push(new Uint8Array([255, 217]));
      ended = true;
      break;
    }
    if ([0, 1, 216].includes(marker) || (marker >= 208 && marker <= 215) || at + 2 > raw.length)
      return deny();
    const size = (raw[at] ?? 0) * 256 + (raw[at + 1] ?? 0),
      end = at + size;
    if (size < 2 || end > raw.length) return deny();
    if ((marker >= 224 && marker <= 239) || marker === 254) {
      if (marker === 225 && String.fromCharCode(...raw.subarray(at + 2, at + 8)) === "Exif\0\0") {
        if (exif) return deny();
        exif = true;
        orient = orientation(raw.subarray(at + 2, end));
      }
      at = end;
      continue;
    }
    if (marker === 192 || marker === 194) {
      if (frame || size !== 17 || raw[at + 2] !== 8 || raw[at + 7] !== 3) return deny();
      height = (raw[at + 3] ?? 0) * 256 + (raw[at + 4] ?? 0);
      width = (raw[at + 5] ?? 0) * 256 + (raw[at + 6] ?? 0);
      if (
        !width ||
        !height ||
        width > 8192 ||
        height > 8192 ||
        width * height > LOCAL_IMAGE_LIMITS.pixels
      )
        return deny();
      frame = true;
    } else if (![196, 219, 221, 218].includes(marker)) return deny();
    parts.push(raw.subarray(start, end));
    at = end;
    if (marker === 218) {
      if (!frame) return deny();
      scan = true;
      const entropy = at;
      while (at < raw.length) {
        if (raw[at] !== 255) {
          at++;
          continue;
        }
        let next = at + 1;
        while (raw[next] === 255) next++;
        const code = raw[next];
        if (code === 0 || (code !== undefined && code >= 208 && code <= 215)) {
          at = next + 1;
          continue;
        }
        break;
      }
      parts.push(raw.subarray(entropy, at));
    }
  }
  if (!ended) return deny();
  parts.splice(1, 0, orientationSegment(orient));
  const bytes = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let pos = 0;
  for (const part of parts) {
    bytes.set(part, pos);
    pos += part.length;
  }
  return { bytes, width, height, format: "jpeg" };
}
