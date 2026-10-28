# MacroLens Daily Tracker

## Current milestone: 2.3 — My foods library

- Add Food has **Example foods** and **My foods** tabs. My foods are searched by name (case-insensitive), sorted by name, and show the default serving and per-100g nutrients. Pick one, set grams and meal, see a live preview and log it to the date captured when the sheet opened.
- Manual entry has an unchecked **Save to My foods for reuse** option. Unchecked logs a diary-only entry as before. Checked saves the food (with the entered serving as its default) and the diary entry in one transaction: both or neither.
- Saved foods are read-only. **Delete** (with confirmation) removes only the saved food; diary entries keep their own full food copies and totals never change. A food deleted in another tab can't be logged and is never recreated.
- Settings "Clear guest data" now clears the diary and My foods and restores default goals in one transaction.
- Schema version 2 adds the empty `customFoods` store; version 1 data is kept exactly.

## Previous milestone: 2.2 — edit saved diary entries

- Diary: each entry has a separate **Edit** button. The edit sheet changes only grams, meal and date; the saved food (name, brand, per-100g values, default serving) is read-only and never replaced.
- Changes save only after the browser commits them. If another tab changes the entry, the sheet shows "This entry changed in another tab." with "Reload saved entry"; if it was deleted or cleared, "This entry is no longer available." and nothing is recreated.
- Storage schema was unchanged in 2.2 (`macrolens-guest` version 1).

## Previous milestone: 2.1 — browser-local guest storage

MacroLens saves a guest diary and goals in this browser using IndexedDB (via Dexie). Guest data is saved in this browser. It is not synced or backed up. Clearing site data removes it.

- No account, sign-in, backend, cloud database, sync, AI, camera, uploads, USDA or other network integrations, analytics or service worker.
- Foods in search and recipes are bundled read-only examples. Recipes are not saved. Meal scan is "Coming soon".
- Diary entries keep a full copy of the food (nutrients per 100 g) when logged, so later example-food changes don't alter history.
- Home always logs to today (browser local date). Diary logs to the date being viewed. The sheet shows the destination date.
- Settings: edit goals (saved in this browser) and "Clear guest data" (confirmation; deletes the diary and restores default goals 2200 kcal / 150 g protein / 240 g carbs / 70 g fat).
- Partial offline: once the app is loaded, adding, deleting and saving goals work without network. Opening or refreshing the app offline is not supported, and in-app navigation to a page that hasn't been loaded may need network.

### Storage schema (database `macrolens-guest`, version 2)

```
version 1 (kept exactly):
diaryEntries: "id, date, [date+meal]"   DiaryEntry + createdAt (epoch ms)
settings:     "id"                      { id: "guest", goals, updatedAt }
meta:         "key"                     { key: "initialization", seedVersion: 1, initializedAt }
version 2 adds:
customFoods:  "id"                      Food + isCustom: true + createdAt (epoch ms)
```

The 1→2 upgrade only adds the empty `customFoods` store (no upgrade function): no diary foods are imported and no examples are seeded. `seedVersion` stays 1.

Initialization runs in one read/write transaction over all stores and validates saved foods too. Without the marker it validates existing records, fills only missing defaults and writes the marker; it never adds diary entries. With the marker it never reseeds or overwrites. Malformed or missing records show an error; nothing is reset or deleted automatically.

Future schema changes: add `db.version(n)` with additive stores/indexes and, if needed, a transactional `.upgrade()`. Never delete or recreate the database to recover.

### Checks

```sh
bun run test      # vitest (unit, repository on fake-indexeddb, React integration, SSR)
bun run build
bun run lint
bunx tsc --noEmit
```

There is no CI workflow in this repository.

## History: Milestone 1 brief (superseded)

The original Milestone 1 brief below is kept for history. Its restrictions on persistence/IndexedDB and its "resets on refresh" wording no longer apply.

> Build MacroLens Milestone 1 only, a polished responsive mobile-first calorie and macro tracker prototype. Name project MacroLens. This is an authorized implementation, not planning.
> 
> STRICT SCOPE: React/TypeScript UI with Tailwind/shadcn; dark charcoal background, lime accents, high contrast readable cards, refined spacing and typography. Bottom navigation on mobile and appropriate desktop navigation: Home, Diary, Recipes, Settings. Fixture-only food/recipe/diary/goals data and React in-memory state. NO live AI or model calls, USDA API, authentication (not even guest auth provisioning), cloud database, Supabase/Lovable Cloud activation, backend services, external service initialization, persistence, localStorage, IndexedDB, cookies, service workers, or public deployment. Do not connect GitHub or initialize an external repository. Do not implement later milestones. Label demo data and explain changes reset on refresh.
> 
> Screens and interactions:
> Home: daily calorie consumed/goal/remaining summary and protein/carbs/fat progress; today's meal overview; prominent Add Food and Scan meal actions.
> Diary: date navigation, breakfast/lunch/dinner/snacks sections with item portions/calories/macros, meal and day totals, add buttons and removal in memory.
> Add Food flow: accessible sheet/modal with fixture search, food selection, amount in grams and meal choice, live nutrient preview, add to diary; cancel/back. Empty search state.
> Manual entry: name, serving grams, calories and protein/carbs/fat per 100g; validate required name, finite nonnegative nutrients and positive grams; choose meal and add temporary entry.
> AI scan: explicit "Coming soon — demo placeholder" screen/sheet; no camera permission, image uploads, simulated AI results or network calls. CTA to manual entry and back.
> Recipes: fixture recipe cards, detail ingredients, servings and calculated nutrient totals/per serving. No recipe database or AI generation.
> Settings: demo daily calorie/macro goal editing in memory, clear demo/reset capability, demo-only/refresh-reset notice. No sign-in.
> Ensure navigation, sheet dismissal, focused labels, keyboard access, visible focus, validation, no overflow at 375px and coherent tablet/desktop layouts.
> 
> Architecture: separate typed domain models for nutrients (kcal/protein/carbs/fat), Food with per100g nutrients, DiaryEntry with date/meal/grams/food, Recipe ingredients and servings, Goals. Typed fixtures separate from UI. Reusable pure nutrient calculation utility for grams scaling, summation and recipe per-serving calculation, with deterministic unit tests covering 100g/150g/zero, multiple entries, recipe servings and invalid negative/nonfinite/zero servings inputs. Avoid premature backend abstractions. Reuse calculation utility throughout UI to prevent inconsistent totals.
> 
> Acceptance: all four destinations work, fixture search/portion preview/manual logging update home/diary in memory, delete updates totals, scan is clearly placeholder, recipe values computed, refresh restores fixtures, no network integrations/persistence. Run unit tests and production build; perform browser checks of main flows and mobile/desktop if available. Finish with actual files implemented, tests/checks performed and results, any gaps and preview URL. Keep project UNPUBLISHED.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/cd676684-8e25-4888-b777-5886c9fd03c1).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
