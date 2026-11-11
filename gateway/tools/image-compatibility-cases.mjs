// Offline-only encoder controls. These are NOT captured Cloudflare outputs or route fixtures.
import { tooling } from "./resolve.mjs";
const sharp = tooling("sharp");
if (sharp.versions.sharp !== "0.35.5") throw new Error("image-codec-version-mismatch");
export async function wideCompatibilityControls(png) {
  const base = () =>
    sharp(png)
      .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" });
  return {
    baseline: new Uint8Array(await base().jpeg({ quality: 80, progressive: false }).toBuffer()),
    progressive: new Uint8Array(await base().jpeg({ quality: 80, progressive: true }).toBuffer()),
    grayscale: new Uint8Array(
      await base().toColourspace("b-w").jpeg({ quality: 80, progressive: false }).toBuffer(),
    ),
    metadata: new Uint8Array(
      await base().withMetadata().jpeg({ quality: 80, progressive: false }).toBuffer(),
    ),
    square: new Uint8Array(
      await sharp(png)
        .resize(512, 512, { fit: "fill" })
        .jpeg({ quality: 80, progressive: false })
        .toBuffer(),
    ),
  };
}
