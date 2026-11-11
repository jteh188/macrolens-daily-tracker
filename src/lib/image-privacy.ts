/** Offline prototype, not wired to a picker/camera/provider. PNG-only deliberately limits
 * decoder surface. Re-encoding strips metadata, not visible private content. */
export function inspectReviewPng(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length > 1_048_576 || bytes.length < 45) throw new Error("PNG must be at most 1 MiB.");
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((v, i) => bytes[i] === v))
    throw new Error("Only static PNG fixtures are supported.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8,
    width = 0,
    height = 0,
    imageData = false,
    ended = false;
  while (at + 12 <= bytes.length) {
    const size = view.getUint32(at);
    const end = at + 12 + size;
    if (end > bytes.length) throw new Error("Invalid PNG chunk.");
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (["acTL", "fcTL", "fdAT"].includes(type)) throw new Error("Animated PNG is unsupported.");
    if (at === 8 && type !== "IHDR") throw new Error("PNG header missing.");
    if (type === "IHDR") {
      if (at !== 8 || size !== 13) throw new Error("Invalid PNG header.");
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 1_048_576)
        throw new Error("PNG exceeds the one-megapixel decode bound.");
    }
    if (type === "IDAT") imageData = true;
    if (type === "IEND") {
      if (size !== 0 || end !== bytes.length) throw new Error("PNG trailing data is unsupported.");
      ended = true;
      break;
    }
    at = end;
  }
  if (!width || !imageData || !ended) throw new Error("Incomplete PNG.");
  return { width, height };
}

let processing = false;
/** At most one bounded rasterization in flight; no object URL, file name, persistence or network.
 * Browser decode cannot be forcibly interrupted. Keep the gate held until it settles even if
 * caller aborts; this prototype does not claim an enforceable decoder runtime deadline. */
export async function sanitizeReviewPng(input: Blob, signal?: AbortSignal): Promise<Blob> {
  if (processing) throw new Error("Image processing is already in progress.");
  if (input.size > 1_048_576 || input.type !== "image/png")
    throw new Error("Choose a PNG fixture at most 1 MiB.");
  if (signal?.aborted) throw new Error("Image processing cancelled.");
  processing = true;
  let bitmap: ImageBitmap | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    const bytes = new Uint8Array(await input.arrayBuffer());
    const expected = inspectReviewPng(bytes);
    if (signal?.aborted) throw new Error("Image processing cancelled.");
    bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    if (signal?.aborted) throw new Error("Image processing cancelled.");
    if (bitmap.width !== expected.width || bitmap.height !== expected.height)
      throw new Error("Decoded size mismatch.");
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image rasterization unavailable.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const output = await new Promise<Blob>((resolve, reject) =>
      canvas!.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Image encoding failed."))),
        "image/jpeg",
        0.85,
      ),
    );
    if (signal?.aborted) throw new Error("Image processing cancelled.");
    if (output.type !== "image/jpeg" || output.size > 1_048_576)
      throw new Error("Unexpected encoded output.");
    return output;
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    processing = false;
  }
}
