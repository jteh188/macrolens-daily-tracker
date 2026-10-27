import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { MacroLensDB } from "@/storage/db";

let n = 0;
/** Disposable TEST database on its own fake IndexedDB factory. Never touches the real guest DB name. */
export function makeTestFactory() {
  const factory = new IDBFactory();
  const name = `test-macrolens-${++n}-${Date.now()}`;
  const open = () => new MacroLensDB(name, { indexedDB: factory, IDBKeyRange });
  return { factory, name, open };
}

export async function deleteTestDb(db: MacroLensDB) {
  if (!db.name.startsWith("test-")) throw new Error("Refusing to delete a non-test database");
  db.close();
  await db.delete();
}
