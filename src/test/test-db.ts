import { MacroLensDB, SEED_VERSION } from "@/storage/db";

let n = 0;
/**
 * Disposable TEST database with a unique "test-" name on the fake IndexedDB
 * installed by src/test/setup.ts. Never touches the real guest DB name.
 */
export function makeTestFactory() {
  const name = `test-macrolens-${++n}-${Date.now()}`;
  const open = () => new MacroLensDB(name);
  return { name, open };
}

export async function deleteTestDb(db: MacroLensDB) {
  if (!db.name.startsWith("test-")) throw new Error("Refusing to delete a non-test database");
  db.close();
  await db.delete();
}

/** Expected serialized store dump after the v7 marker-only compatibility upgrade. */
export function fencedStoreDump(before: Record<string, string>): Record<string, string> {
  if (!before["meta"]) return before;
  const rows = JSON.parse(before["meta"]) as { key: string; seedVersion?: number }[];
  return {
    ...before,
    meta: JSON.stringify(
      rows.map((r) => (r.key === "initialization" ? { ...r, seedVersion: SEED_VERSION } : r)),
    ),
  };
}
