// @vitest-environment node
import { it } from "vitest";
import { liveQuery } from "dexie";
import { makeTestFactory } from "@/test/test-db";
import { createGuestRepository } from "@/storage/guest-repository";
const sub = (name: string, fn: () => Promise<unknown>) => new Promise<void>((res) => { const t = setTimeout(() => { console.log(name, "TIMEOUT"); res(); }, 800); const s = liveQuery(fn).subscribe({ next: () => { console.log(name, "next"); clearTimeout(t); s.unsubscribe(); res(); }, error: (e) => { console.log(name, "ERR", e.name); clearTimeout(t); res(); } }); });
it("dbg", async () => {
  const s = makeTestFactory(); const db = s.open(); const repo = createGuestRepository(db);
  await repo.initializeGuest();
  await sub("plain", () => db.diaryEntries.toArray());
  await sub("tx", () => db.transaction("r", db.diaryEntries, () => db.diaryEntries.toArray()));
  await sub("tx-async", () => db.transaction("r", db.diaryEntries, db.meta, async () => { await db.meta.get("initialization"); return db.diaryEntries.toArray(); }));
  await sub("noTx", async () => { await db.meta.get("initialization"); return db.diaryEntries.toArray(); });
});
