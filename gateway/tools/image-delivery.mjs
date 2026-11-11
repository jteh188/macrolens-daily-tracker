/** Authorized synthetic outputs only. Transient bounded inspection, never save/log pixels. */
import { createHash } from "node:crypto";
import { tooling, repository } from "./resolve.mjs";
import { decodePixels, transparencySamples } from "./image-pixels.mjs";
const source = (
  await tooling("esbuild").build({
    absWorkingDir: repository,
    stdin: {
      contents:
        "export { preparedJpegIsClean } from './src/lib/image-preparation.server'; export { isImageDiagnostic } from './src/gateway/image-diagnostics.server';",
      resolveDir: repository,
    },
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
  })
).outputFiles[0].text;
export const localImagePolicy = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);
const sizes = Object.freeze({
  clean: [2, 2],
  metadata: [2, 2],
  transparency: [48, 16],
  wide: [512, 256],
});
const id = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const failureCodes = [
  "envelope",
  "timeout",
  "byte-cap",
  "chunk-cap",
  "length",
  "digest",
  "jpeg-policy",
  "decode",
  "pixels",
];
class Rejected extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
/** Response comes from a fixed authenticated trial request, not an arbitrary URL. */
export async function inspectDeliveredJpeg(response, fixture, operationId) {
  let reader, timer, bytes;
  const chunks = [];
  let stopped = false;
  const work = (async () => {
    const expected = Object.hasOwn(sizes, fixture) ? sizes[fixture] : null;
    const length = response.headers.get("content-length");
    const claimedDigest = response.headers.get("x-macrolens-output-digest");
    if (
      !expected ||
      !id(operationId) ||
      response.status !== 200 ||
      response.headers.get("x-macrolens-operation-id") !== operationId ||
      !id(claimedDigest) ||
      response.headers.get("content-type") !== "image/jpeg" ||
      response.headers.get("cache-control") !== "no-store" ||
      response.headers.has("content-encoding") ||
      !response.body ||
      !length ||
      !/^\d{1,8}$/.test(length)
    )
      throw new Rejected("envelope");
    if (Number(length) > 1048576) throw new Rejected("byte-cap");
    reader = response.body.getReader();
    let total = 0;
    while (!stopped) {
      const p = await reader.read();
      if (stopped) throw new Rejected("timeout");
      if (p.done) break;
      if (!(p.value instanceof Uint8Array)) throw new Rejected("envelope");
      total += p.value.length;
      if (total > 1048576) throw new Rejected("byte-cap");
      if (chunks.length >= 128) throw new Rejected("chunk-cap");
      chunks.push(p.value.slice());
    }
    if (stopped) throw new Rejected("timeout");
    if (total !== Number(length)) throw new Rejected("length");
    bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== claimedDigest) throw new Rejected("digest");
    if (!localImagePolicy.preparedJpegIsClean(bytes, ...expected))
      throw new Rejected("jpeg-policy");
    let decoded;
    try {
      decoded = await decodePixels(bytes, 262144);
    } catch {
      throw new Rejected("decode");
    }
    if (stopped) throw new Rejected("timeout");
    if (
      decoded.width !== expected[0] ||
      decoded.height !== expected[1] ||
      decoded.channels !== 3 ||
      decoded.bytes !== expected[0] * expected[1] * 3
    )
      throw new Rejected("pixels");
    let transparencyVerified = null;
    if (fixture === "transparency") {
      const samples = await transparencySamples(bytes);
      const targets = [
        [255, 255, 255],
        [127, 127, 127],
        [255, 0, 0],
      ];
      if (stopped) throw new Rejected("timeout");
      if (samples.some((pixel, n) => pixel.some((v, c) => Math.abs(v - targets[n][c]) > 12)))
        throw new Rejected("pixels");
      transparencyVerified = true;
    }
    return {
      ok: true,
      operationId,
      outputDigest: digest,
      outputBytes: total,
      width: decoded.width,
      height: decoded.height,
      channels: decoded.channels,
      baselinePolicy: true,
      independentDecode: true,
      transparencyVerified,
    };
  })();
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          stopped = true;
          reject(new Rejected("timeout"));
        }, 5000);
      }),
    ]);
  } catch (error) {
    return {
      ok: false,
      code: error instanceof Rejected && failureCodes.includes(error.code) ? error.code : "decode",
    };
  } finally {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (reader) void reader.cancel().catch(() => undefined);
    else void response.body?.cancel().catch(() => undefined);
    bytes?.fill(0);
    for (const c of chunks) c.fill(0);
    // A late native decoder cannot return late success. No acknowledged termination claim.
    void work.then(
      () => bytes?.fill(0),
      () => bytes?.fill(0),
    );
  }
}
