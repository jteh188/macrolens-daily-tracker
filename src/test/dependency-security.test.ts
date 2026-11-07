// @vitest-environment node
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { FOODS } from "@/data/fixtures";

// Exercise the serializer used by the framework, rather than a separately installed test copy.
const frameworkRequire = createRequire(import.meta.resolve("@tanstack/router-core"));
const { serialize, deserialize, toJSONAsync, fromJSON, toCrossJSONAsync, fromCrossJSON } =
  frameworkRequire("seroval");
const presetRequire = createRequire(import.meta.resolve("@lovable.dev/vite-tanstack-config"));
const devtoolsRequire = createRequire(
  presetRequire.resolve("@tanstack/devtools-vite/package.json"),
);
const bundlerRequire = createRequire(
  devtoolsRequire.resolve("@tanstack/devtools-bundler-core/package.json"),
);
const editorRequire = createRequire(bundlerRequire.resolve("launch-editor"));
const { quote } = editorRequire("shell-quote");

describe("framework serialization security and compatibility", () => {
  it("uses the actual typed-array type despite an untrusted own constructor", () => {
    const bytes = new Uint8Array([1, 2, 255]);
    Object.defineProperty(bytes, "constructor", {
      value: { name: "MacroLens_UNTRUSTED_CONSTRUCTOR" },
    });
    const output = serialize(bytes);
    // Assert before evaluating the generated code, including against an unpatched version.
    expect(output).not.toContain("MacroLens_UNTRUSTED_CONSTRUCTOR");
    const restored = deserialize(output);
    expect(restored).toBeInstanceOf(Uint8Array);
    expect(Array.from(restored)).toEqual([1, 2, 255]);
  });

  it("escapes RegExp sources in script output while preserving named groups and flags", () => {
    const pattern = new RegExp("(?<name>a)|(?<=a)b|<!--|</script>", "gi");
    const output = serialize(pattern);
    expect(output).not.toContain("<");
    const restored = deserialize(output);
    expect(restored.source).toBe(pattern.source);
    expect(restored.flags).toBe(pattern.flags);
  });

  it("round-trips server-function request/response data without losing snapshot precision", async () => {
    const request = { query: "Oats & <bar>", page: 1, dataTypes: ["Foundation"] };
    expect(fromJSON(await toJSONAsync(request))).toEqual(request);
    const response = {
      ok: true,
      food: FOODS[0],
      historical: { grams: 56.69904625, measure: { quantity: 2, unit: "oz" } },
    };
    expect(fromCrossJSON(await toCrossJSONAsync(response), {})).toEqual(response);
  });
});

describe("editor shell argument security", () => {
  it.each(["\n", "\r", "\u2028", "\u2029"])(
    "rejects a line terminator after a comment token (%j)",
    (line) => {
      // Inspect quoting only; never launch a shell or editor with these arguments.
      expect(() => quote(["echo", { comment: "synthetic" }, `a${line}test`])).toThrow(TypeError);
    },
  );
  it("continues to quote ordinary arguments containing spaces", () => {
    expect(quote(["editor", "a b.ts"])).toBe("editor 'a b.ts'");
  });
});
