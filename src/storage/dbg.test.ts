// @vitest-environment node
import "fake-indexeddb/auto";
import { it } from "vitest";
import Dexie, { liveQuery } from "dexie";
const sub = (name: string, fn: () => Promise<unknown>) => new Promise<void>((res) => { const t = setTimeout(() => { console.log(name, "TIMEOUT"); res(); }, 800); const s = liveQuery(fn).subscribe({ next: () => { console.log(name, "next"); clearTimeout(t); s.unsubscribe(); res(); }, error: (e) => { console.log(name, "ERR", e.name); clearTimeout(t); res(); } }); });
it("dbg", async () => {
  await sub("const", async () => 1);
  const db = new Dexie("x"); db.version(1).stores({ t: "id" }); await db.open();
  await sub("global", () => db.table("t").toArray());
});
