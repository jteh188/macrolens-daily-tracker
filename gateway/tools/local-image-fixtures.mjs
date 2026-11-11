import { tooling } from "./resolve.mjs";
const sharp = tooling("sharp");
export async function localCameraFixture(orientation = 1) {
  return new Uint8Array(
    await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 70, g: 120, b: 200 } },
    })
      .withMetadata({
        orientation,
        exif: {
          IFD0: { ImageDescription: "SYNTHETIC PRIVATE METADATA", Artist: "SYNTHETIC ONLY" },
        },
      })
      .jpeg({ progressive: true })
      .toBuffer(),
  );
}
export async function localJpegMetadata(bytes) {
  const m = await sharp(bytes, { failOn: "warning", limitInputPixels: 262144 }).metadata();
  return {
    width: m.width,
    height: m.height,
    exif: !!m.exif,
    icc: !!m.icc,
    xmp: !!m.xmp,
    orientation: m.orientation ?? null,
  };
}
