import { MacroLensDB } from "@/storage/db";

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
