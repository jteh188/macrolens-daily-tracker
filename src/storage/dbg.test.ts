// @vitest-environment node
import { it } from "vitest";
import Dexie, { liveQuery } from "dexie";
import { IDBFactory, IDBKeyRange, indexedDB } from "fake-indexeddb";
const sub = (name: string, fn: () => Promise<unknown>) => new Promise<void>((res) => { const t = setTimeout(() => { console.log(name, "TIMEOUT"); res(); }, 800); const s = liveQuery(fn).subscribe({ next: () => { console.log(name, "next"); clearTimeout(t); s.unsubscribe(); res(); }, error: (e) => { console.log(name, "ERR", e.name); clearTimeout(t); res(); } }); });
it("dbg", async () => {
  const a = new Dexie("x", { indexedDB, IDBKeyRange }); a.version(1).stores({ t: "id" }); await a.open();
  await sub("sharedfactory", () => a.table("t").toArray());
  const b = new Dexie("y", { indexedDB: new IDBFactory(), IDBKeyRange }); b.version(1).stores({ t: "id" }); await b.open();
  await sub("newfactory", () => b.table("t").toArray());
  const c = new Dexie("z", { indexedDB: new IDBFactory(), IDBKeyRange }); c.version(1).stores({ t: "id" });
  await sub("newfactory-unopened", () => c.table("t").toArray());
});
