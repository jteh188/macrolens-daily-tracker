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

## Commit messages

- Format: `<type>(<area>): <specific user-visible change>`, e.g. `feat(diary): edit saved portions, meals, and dates`, `fix(diary): reject edits after another tab changes an entry`, `test(diary): cover edit persistence and transaction failures`. Substantial commits get a body explaining why, the final behavior/design, and the checks actually run. Never use vague subjects like "Changes", "Update code" or "Fix issues". Never amend/rebase/squash/force-push published history to rename commits, and no empty commits just for history.

## Architecture rules (active: Milestone 2.5)

- Personal recipes use `src/domain/recipes.ts` normalization and existing pure nutrient math; full ingredient snapshots use the shared `src/domain/food.ts` validator/copier so diary and recipe provenance stay consistent.
- `src/storage/recipe-repository.ts` runs revision-checked recipe saves/deletes through the guest repository serial queue, with recipe and retry receipt writes in one transaction; bounded receipts in the existing meta store plus an expiry watermark reject evicted operations rather than replaying them, including after clear.
- Personal recipe detail reads only provider live-query data after storage becomes ready; no browser storage in route loaders, SSR or module scope. Editors retain component-local drafts and expected revisions across live updates.

- USDA FoodData Central is the only external integration: `src/lib/usda.functions.ts` server functions → `src/lib/usda.server.ts` gateway (fixed search/detail endpoints, key in `X-Api-Key` header from `process.env` inside handlers, timeout, size caps, throttle, 429 cooldown, no retries, typed failures never thrown/logged, each carrying a fixed allowlisted diagnostic code + optional numeric HTTP status that the UI shows as a support reference after re-validating it client-side) → pure mapping in `src/domain/usda.ts` (nutrient ids, documented precedence). Requests only on explicit user action; only search terms/ids leave the browser, because diary data is local-only and the key must never reach clients.
- USDA foods are logged as local snapshots with optional `Food.source` provenance (`id usda:<fdcId>`) copied by `pickFood`; history is never refreshed from USDA and USDA foods aren't saved to My foods.
- My foods live in the `customFoods` store; saving goes through `addEntry(entry, { saveToLibrary })` (food + entry in one transaction) and logging through `logSavedFood`, which checks an already-committed operation first, then copies the stored food snapshot and never recreates a deleted food; deleting a saved food never touches diary entries, because diary history must stay stable.
- Entry edits go through `updateEntry` in the repository: a conditional update inside one transaction that compares explicit stored fields against the copy taken when editing opened, changes only grams/meal/date, and raises distinct missing/conflict errors instead of overwriting or recreating; edit drafts stay in component state and are never persisted.
- Domain types live in `src/domain/types.ts`; all nutrient math goes through pure helpers in `src/domain/nutrition.ts` so totals stay consistent across screens; storage keeps full precision, never calculated totals.
- Guest data lives in IndexedDB through Dexie only (`src/storage/db.ts` schema, `src/storage/guest-repository.ts` validated transactional operations); IndexedDB is the source of truth, UI reads via live queries in `src/state/guest-store.tsx` (provider) and `src/state/guest-context.ts` (context, `useGuest`, hooks) — no localStorage, backend, sync or in-memory fallback.
- Schema changes are additive new Dexie versions with transactional upgrades; never delete/recreate the database or auto-reset on errors, because guest data has no backup.
- Initialization uses a marker record in one transaction and never seeds diary entries; `INITIAL_ENTRIES` is test-only so production starts empty.
- No browser storage or clock access at module scope or server render; "today" comes from the injectable local clock in `src/domain/dates.ts` after mount so SSR and first client render match.
- Example foods/recipes in `src/data/fixtures.ts` are bundled read-only examples, separate from UI.
- Tests use fake-indexeddb with unique `test-` database names and delete only those.
- Component modules export only components (react-refresh rule); hooks, contexts and `cva` variant helpers live in sibling `.ts` modules (e.g. `src/state/guest-context.ts`, `src/components/ui/*-variants.ts`, `*-context.ts`) so Fast Refresh keeps working.

## Historical (Milestone 1, superseded)

- M1 used in-memory state with a fixed demo date and forbade persistence; those rules no longer apply.
