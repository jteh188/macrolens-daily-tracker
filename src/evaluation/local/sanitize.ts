import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { preparedJpegIsClean } from "../../lib/image-preparation.server";
import { readPrivate, deny } from "./filesystem";
import { cleanLocalInput, LOCAL_IMAGE_LIMITS } from "./image-input";
export interface LocalCodec {
  node: string;
  script: string;
  toolsRoot: string;
}
/** Source bytes remain in memory. Child must exit before callback; V8 heap flag is NOT a native memory cap. */
export async function sanitizeLocalFile(file: string, codec: LocalCodec) {
  let raw: Buffer | undefined, clean: Uint8Array | undefined, output: Buffer | undefined;
  try {
    raw = readPrivate(file, LOCAL_IMAGE_LIMITS.inputBytes);
    const inspected = cleanLocalInput(raw);
    clean = inspected.bytes;
    output = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile(
        codec.node,
        ["--max-old-space-size=96", codec.script],
        {
          env: { PATH: "/usr/bin:/bin", MACROLENS_CLOUDFLARE_TOOLS: codec.toolsRoot },
          timeout: LOCAL_IMAGE_LIMITS.deadlineMs,
          killSignal: "SIGKILL",
          maxBuffer: 1048576 + 12,
          encoding: "buffer",
        },
        (error, stdout) => {
          if (error) {
            stdout.fill(0);
            reject(new Error("local-codec-failed"));
          } else resolve(stdout);
        },
      );
      child.stderr?.resume();
      child.stdin?.on("error", () => {});
      child.stdin?.end(clean);
    });
    if (output.length < 12) return deny();
    const width = output.readUInt32BE(0),
      height = output.readUInt32BE(4),
      size = output.readUInt32BE(8),
      jpeg = output.subarray(12);
    if (
      size !== jpeg.length ||
      !preparedJpegIsClean(jpeg, width, height) ||
      (width > inspected.width && width > inspected.height) ||
      (height > inspected.height && height > inspected.width)
    )
      return deny();
    return {
      jpeg: Uint8Array.from(jpeg),
      sourceSha256: createHash("sha256").update(raw).digest("hex"),
      width,
      height,
    };
  } catch {
    return deny();
  } finally {
    raw?.fill(0);
    clean?.fill(0);
    output?.fill(0);
  }
}
