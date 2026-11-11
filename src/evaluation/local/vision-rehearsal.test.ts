// @vitest-environment node
import { rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { localCameraFixture } from "../../../gateway/tools/local-image-fixtures.mjs";
import { rehearseVisionRuntime } from "./vision-rehearsal";

const codec = {
  node: process.execPath,
  script: path.resolve("gateway/tools/local-image-codec.mjs"),
  toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
};
const fixture = () => localCameraFixture(6);

describe.skipIf(process.platform !== "darwin" || process.arch !== "arm64")(
  "native arm64 synthetic vision worker",
  () => {
    it.each([
      ["valid", "ok"],
      ["write", "ok"],
      ["network", "network-blocked"],
      ["memory", "memory-limit"],
      ["timeout", "timeout"],
      ["invalid", "invalid-output"],
      ["oversize", "output-limit"],
    ] as const)("%s produces %s", async (scenario, status) => {
      expect(await rehearseVisionRuntime(codec, fixture, scenario)).toEqual({
        evidence: "synthetic-runtime-rehearsal",
        status,
      });
    });

    it("fails closed when owned scratch cleanup fails", async () => {
      let scratch: string | undefined;
      try {
        const result = await rehearseVisionRuntime(codec, fixture, "valid", (root) => {
          scratch = root;
          throw new Error("simulated deletion failure");
        });
        expect(result.status).toBe("cleanup-failed");
      } finally {
        if (scratch) rmSync(scratch, { recursive: true });
      }
    });
  },
);
