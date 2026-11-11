// Independent native pixel codec, TEST ONLY, already installed in the isolated tools root.
import { tooling } from "./resolve.mjs";
const sharp = tooling("sharp");
if (sharp.versions.sharp !== "0.35.5") throw new Error("image-codec-version-mismatch");
export async function jpegForPng(bytes) {
  return new Uint8Array(
    await sharp(bytes)
      .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality: 80, progressive: false })
      .toBuffer(),
  );
}
export async function decodePixels(bytes, limitInputPixels = 1048576) {
  const { data, info } = await sharp(bytes, { failOn: "warning", limitInputPixels })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels, bytes: data.length };
}

/** Local synthetic compositing assertions only; never a hosted diagnostic payload. */
export async function transparencySamples(bytes) {
  const { data, info } = await sharp(bytes, { failOn: "warning", limitInputPixels: 262144 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== 48 || info.height !== 16 || info.channels !== 3)
    throw new Error("local-sample-layout");
  return [8, 24, 40].map((x) => Array.from(data.subarray((8 * 48 + x) * 3, (8 * 48 + x) * 3 + 3)));
}
