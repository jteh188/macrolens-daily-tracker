// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT = path.resolve(__dirname, "../../dist/client");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

// Runs against the latest `bun run build` output; skipped when no build exists yet.
describe.skipIf(!existsSync(CLIENT))("client build assets", () => {
  it("never contain the USDA key name, key header, upstream host or server env access", () => {
    const hits = files(CLIENT).filter((f) => {
      const s = readFileSync(f, "utf8");
      return /USDA_API_KEY|X-Api-Key|api\.nal\.usda\.gov|process\.env\[/.test(s);
    });
    expect(hits).toEqual([]);
  });
});
