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

## Architecture rules (active: Milestone 2.8)

- Units live only in pure `src/domain/units.ts` (converters, measure validation, quantity drafts with an unrounded canonical anchor) and the shared `QuantityField` control. Canonical grams/servings stay the source of truth; optional `measure` metadata must reproduce them within `MEASURE_TOLERANCE`, and recipe mass units exist only when the snapshot carries an explicit `cookedWeightGrams`, because history must stay reproducible without inferred densities or yields.
- Persisted comparisons (entry edits, receipts) include `measure`; signatures append it only when present so older receipts keep validating.

- Diary entries are a discriminated union: kindless/`kind:"food"` gram entries (legacy shape, written unchanged) and `kind:"recipe"` servings entries holding a frozen `RecipeSnapshot` (source personal/example, recipeId, personal revision, name, yield, full ingredient food+grams). Nutrition is always recomputed from the snapshot via `entryNutrients` in `src/domain/nutrition.ts`; no totals stored, canonical servings retained and mass inputs converted only using the snapshot’s explicit cooked weight, because history must stay reproducible and independent of later recipe/library changes.
- Recipe logging goes through `src/storage/recipe-log-repository.ts`: personal sources are re-read and revision-checked inside the write transaction; examples come from bundled fixtures inside the repository (never seeded). The operation id is the entry id; bounded receipts (`recipe-log-receipts` meta record + watermark, extended by clear past every receipt) make committed retries succeed without rereading sources and prevent resurrection after delete/clear.
- `updateEntry` dispatches by entry kind: grams/meal/date for food, servings/meal/date for recipes; mismatched change shapes are rejected.

- Personal recipes use `src/domain/recipes.ts` normalization and existing pure nutrient math; full ingredient snapshots use the shared `src/domain/food.ts` validator/copier so diary and recipe provenance stay consistent.
- `src/storage/recipe-repository.ts` runs revision-checked recipe saves/deletes through the guest repository serial queue, with recipe and retry receipt writes in one transaction; bounded receipts in the existing meta store plus an expiry watermark reject evicted operations rather than replaying them, including after clear.
- Personal recipe detail reads only provider live-query data after storage becomes ready; no browser storage in route loaders, SSR or module scope. Editors retain component-local drafts and expected revisions across live updates.

- USDA FoodData Central is the only external integration: `src/lib/usda.functions.ts` server functions → `src/lib/usda.server.ts` gateway (fixed search/detail endpoints, key in `X-Api-Key` header from `process.env` inside handlers, timeout, size caps, throttle, 429 cooldown, no retries, typed failures never thrown/logged, each carrying a fixed allowlisted diagnostic code + optional numeric HTTP status that the UI shows as a support reference after re-validating it client-side) → pure mapping in `src/domain/usda.ts` (nutrient ids, documented precedence). Requests only on explicit user action; only search terms/ids leave the browser, because diary data is local-only and the key must never reach clients.
- USDA diary/recipe ingredients use full `pickFood` snapshots; history never refreshes. Recipe controls reuse the USDA hook/panels without nested forms, preserving stale-response guards. Both flows share independent `SaveUsdaFood`, so draft cancellation cannot cancel committed library saves.
- My foods unifies manual `customFoods` and provenance-required `savedUsdaFoods` without custom flag misuse. Manual atomic saving remains `addEntry(entry, { saveToLibrary })`; USDA save/delete uses `saved-usda-repository.ts` with separate bounded atomic receipts/watermark, preserving first snapshots and rejecting stale resurrection. `logSavedFood` takes explicit library identity (manual default), checks committed entry retry first, then rereads/copies the library snapshot transactionally. Source deletion never touches diary/recipes.
- Entry edits go through `updateEntry` in the repository: a conditional update inside one transaction that compares explicit stored fields against the copy taken when editing opened, changes only grams (or servings for recipe entries)/meal/date, and raises distinct missing/conflict errors instead of overwriting or recreating; edit drafts stay in component state and are never persisted.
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
