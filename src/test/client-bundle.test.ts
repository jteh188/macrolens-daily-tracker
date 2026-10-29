// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_DIRS = [".output/public", "dist/client"]
  .map((dir) => path.resolve(__dirname, "../..", dir))
  .filter((dir) => existsSync(dir));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

// Build first: Nitro emits .output/public locally; other environments emit dist/client.
describe("client build assets", () => {
  it("never contain the USDA key name, key header, upstream host or server env access", () => {
    const assets = CLIENT_DIRS.flatMap(files);
    expect(
      assets.some((file) => /\.[cm]?js$/.test(file)),
      "No production browser JavaScript found. Run the production build before testing.",
    ).toBe(true);
    const hits = assets.filter((f) => {
      const s = readFileSync(f, "utf8");
      return /USDA_API_KEY|X-Api-Key|api\.nal\.usda\.gov|process\.env\[/.test(s);
    });
    expect(hits).toEqual([]);
  });
});
