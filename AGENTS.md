<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture rules (active: Milestone 2.1)
- Domain types live in `src/domain/types.ts`; all nutrient math goes through pure helpers in `src/domain/nutrition.ts` so totals stay consistent across screens; storage keeps full precision, never calculated totals.
- Guest data lives in IndexedDB through Dexie only (`src/storage/db.ts` schema, `src/storage/guest-repository.ts` validated transactional operations); IndexedDB is the source of truth, UI reads via live queries in `src/state/guest-store.tsx` — no localStorage, backend, sync or in-memory fallback.
- Schema changes are additive new Dexie versions with transactional upgrades; never delete/recreate the database or auto-reset on errors, because guest data has no backup.
- Initialization uses a marker record in one transaction and never seeds diary entries; `INITIAL_ENTRIES` is test-only so production starts empty.
- No browser storage or clock access at module scope or server render; "today" comes from the injectable local clock in `src/domain/dates.ts` after mount so SSR and first client render match.
- Example foods/recipes in `src/data/fixtures.ts` are bundled read-only examples, separate from UI.
- Tests use fake-indexeddb with unique `test-` database names and delete only those.

## Historical (Milestone 1, superseded)
- M1 used in-memory state with a fixed demo date and forbade persistence; those rules no longer apply.
