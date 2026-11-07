import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import type { MacroLensDB } from "@/storage/db";
import type { GuestRepository } from "@/storage/guest-repository";

const revisions = {
  m28: "5a8beaa2fef85c9598e4612cfd4cf22ca1a898ee",
  m29: "afdfd793cb08493802854c94f5be1b4dcda7020b",
};
const externalRequire = createRequire(import.meta.url);
const cache = new Map<string, { exports: Record<string, unknown> }>();

/** Test-only: execute the actual pinned historical source, including its domain helpers.
 * Uses installed Dexie (unchanged since M2.8). Full Git history is required in CI.
 * Only trusted tracked source at the two fixed commits is evaluated, never stored/user data. */
function load(revision: string, file: string): Record<string, unknown> {
  const key = `${revision}:${file}`;
  const cached = cache.get(key);
  if (cached) return cached.exports;
  const source = execFileSync("git", ["show", key], { encoding: "utf8" });
  const compiled = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  cache.set(key, module);
  const require = (specifier: string) => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/"))
      return externalRequire(specifier);
    const target = specifier.startsWith("@/")
      ? `src/${specifier.slice(2)}`
      : path.posix.join(path.posix.dirname(file), specifier);
    return load(revision, `${target}.ts`);
  };
  new Function("require", "exports", "module", compiled)(require, module.exports, module);
  return module.exports;
}

export function historicalStorage(version: keyof typeof revisions) {
  const revision = revisions[version];
  return {
    MacroLensDB: load(revision, "src/storage/db.ts")["MacroLensDB"] as new (
      name: string,
    ) => MacroLensDB,
    createGuestRepository: load(revision, "src/storage/guest-repository.ts")[
      "createGuestRepository"
    ] as (db: MacroLensDB, now?: () => number) => GuestRepository,
  };
}
