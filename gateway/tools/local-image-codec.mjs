/** Local subprocess only. No URLs, filenames, credentials or exception text accepted/emitted. */
import { tooling } from "./resolve.mjs";
const sharp = tooling("sharp");
sharp.cache(false);
sharp.concurrency(1);
const cap = 12 * 1024 * 1024,
  chunks = [];
let total = 0;
try {
  if (sharp.versions.sharp !== "0.35.5") throw Error();
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > cap + 36) throw Error();
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks);
  for (const c of chunks) c.fill(0);
  try {
    const { data, info } = await sharp(input, {
      failOn: "warning",
      limitInputPixels: 12_582_912,
      sequentialRead: true,
    })
      .autoOrient()
      .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .toColourspace("srgb")
      .jpeg({ quality: 85, progressive: false })
      .toBuffer({ resolveWithObject: true });
    try {
      if (data.length > 1048576 || info.channels !== 3) throw Error();
      const header = Buffer.alloc(12);
      header.writeUInt32BE(info.width, 0);
      header.writeUInt32BE(info.height, 4);
      header.writeUInt32BE(data.length, 8);
      await new Promise((resolve, reject) =>
        process.stdout.write(Buffer.concat([header, data]), (e) =>
          e ? reject(Error()) : resolve(),
        ),
      );
    } finally {
      data.fill(0);
    }
  } finally {
    input.fill(0);
  }
} catch {
  for (const c of chunks) c.fill(0);
  process.exitCode = 1;
}
