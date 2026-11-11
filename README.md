# MacroLens Daily Tracker

## M3.7C — controlled attempt stopped and retired

The isolated hosted trial was stopped before any managed image dispatch because an operator counter check incorrectly expected unique concurrent status snapshots. Mandatory retirement, Images/secret removal and independent closed-route/default-deny checks passed. The check is fixed locally; the trial was not reactivated. Actual Images output verification remains incomplete. See [the controlled-stop report and usage discrepancies](docs/m3/M3.7C-controlled-stop.md).

## M3.7B — hosted synthetic adapter prepared locally

The authenticated fixed-fixture Worker/SQLite adapter is implemented and tested locally, with strict request/dispatch limits, uncertainty holds and an independently closed retirement entry. Its manifest remains disabled with no Images binding or hosted secrets. Hosted verification has not run. See [the preparation report](docs/m3/M3.7B-preparation.md) and [the exact proposed configuration and activation approval gates](docs/m3/ADR-007-hosted-synthetic-image-preparation.md).

## M3.7A — local managed-image verification foundation

A fixed synthetic PNG catalogue, injected image-processing double, bounded baseline JPEG output checks and isolated SQLite trial limits are implemented locally. No Images binding or hosted image interface is active. The ordinary gateway and retired M3.6B verifier remain unchanged; inference stays disabled. See [the completion report](docs/m3/M3.7A-completion.md) and [ADR-006, including the proposed hosted configuration and approval gates](docs/m3/ADR-006-local-managed-image-trial.md).

## M3.6B — disabled Free-tier development gateway

The account-owned [development gateway](https://macrolens-scan-gateway-dev.retired-worker-1.invalid) is deployed on confirmed Workers Free with a SQLite Durable Object namespace. All public requests are denied; images and inference remain disabled. Hosted synthetic verification completed in a separate namespace with a fixed two-minute window and 100 durable slots. The temporary interface is now retired (410) and its secret deleted. See [the final results and cleanup evidence](docs/m3/M3.6B-hosted-verification.md) and [the earlier readiness checkpoint](docs/m3/M3.6B-readiness-and-deployment.md).

## M3.6A — local Cloudflare runtime integration

The separate gateway now has actual Worker and SQLite Durable Object entry points, with local workerd tests and deployment dry-run checks. Public requests, images and inference remain disabled; no infrastructure was provisioned. See [runtime setup](gateway/README.md), [ADR-004](docs/m3/ADR-004-local-cloudflare-runtime.md) and [completion results](docs/m3/M3.6A-completion.md).

## M3.5 — local Cloudflare gateway foundation

A SQLite Durable Object-compatible budget adapter, signed single-use permits and bounded global/session/invite admission are implemented for local simulation. The separate Worker entry, managed image processing and all inference remain disabled, with zero spending authorized. No services or deployments were created. See [the local architecture and approval gates](docs/m3/ADR-003-local-cloudflare-gateway.md) and [completion results](docs/m3/M3.5-completion.md).

## M3.3 — server privacy and budget foundations

Strict bounded image validation and a shared-store budget protocol are implemented with deterministic test doubles. Production remains unconfigured: no real decoder, durable ledger service, upload route or inference provider is active. See [ADR-002 and approval alternatives](docs/m3/ADR-002-server-privacy-and-budget.md) and the [completion report with exact checks and limitations](docs/m3/M3.3-completion.md). Schema7 and the M3.2 offline review are preserved; planning budgets authorize no spending.

## M3.2 — offline ingredient review

**Scan meal → Try offline ingredient review** opens explicitly synthetic predictions for correction, editable ranges, precise confirmed quantities and optional hidden ingredients. Logging saves ordinary ingredient snapshots atomically in the local diary, preserving schema7. Real camera/photo scanning and all vision providers remain disabled. See the [completion report, validation and limitations](docs/m3/M3.2-completion.md). Run `bun run eval:synthetic` for clearly labelled synthetic scorer output; it is not measured model accuracy.

## M3.1 architecture foundation (review only)

The M2 app behavior and schema7 remain intact. Meal scanning is still unavailable; inference is disabled, with no provider calls or image transmission. See [ADR-001](docs/m3/ADR-001-meal-scan.md), the [80-meal evaluation protocol and proposed gates](docs/m3/evaluation.md), [candidate research and next decision](docs/m3/research.md), and [verification report](docs/m3/verification.md). All model candidates are researched, not tested. Planning budgets are not spending authorization.

## Current milestone: 2.8 — mass units and weighed recipe portions

- **Foods (diary log/edit) and recipe ingredients** use one shared Amount + unit control: g, kg, oz, lb, or **Default portion (N g)** — the exact frozen `defaultServingGrams` of that food snapshot (USDA's 100 g fallback is only a default portion, not a household serving). Works for example foods, My foods (manual and USDA) and USDA details. Manual food nutrition stays per 100 g.
- **Recipe diary log/edit**: servings always; g/kg/oz/lb only when the logged snapshot has an explicit **Final cooked weight**. Personal recipe editor has an optional "Final cooked weight (grams)" field (blank = servings only for future logs; yield unchanged). Weight is never inferred or summed from ingredients. Examples and older entries without a snapshot weight stay servings-only.
- Constants: 1 kg = 1000 g, 1 oz = 28.349523125 g, 1 lb = 453.59237 g. Recipe mass → servings = grams × yield ÷ final cooked weight (600 g cooked, yield 4: 150 g = 1 serving).
- **Data model**: canonical `grams` (foods/ingredients) and `servings` (recipe entries) remain the source of truth. Optional `measure: { quantity, unit }` on `FoodDiaryEntry`, `RecipeIngredient` and `RecipeDiaryEntry` records what was entered; optional `cookedWeightGrams` on `RecipeContent`/`SavedRecipeRecord`/`RecipeSnapshot`. Ingredient rows entered in plain grams store no measure. Old records stay unchanged and valid.
- **Precision policy**: full precision is stored; rounding is display-only. A measure must reproduce its canonical amount within a mixed absolute/relative tolerance of `1e-9 * max(1, |expected|, |actual|)`; unknown units, mass without a cooked weight, zero/negative/non-finite quantities, quantities above 100000, or mismatches are rejected, and malformed stored measures raise an integrity error without resetting data. Editable quantity text retains full numeric precision, including tiny positive values; summary labels alone are rounded. Unit switches re-derive the text from an unrounded canonical anchor, so repeated switches never drift; blank/invalid amounts stay invalid after switching.
- **Storage**: database version 7 retains the same stores/indexes (v1–v6 unchanged). Its atomic compatibility upgrade advances only the initialization marker from version 1 to 2, preserving initializedAt and all user records; this is not reseeding. Diary/recipe-entry edits compare `measure` too, so a unit-only change is a real edit and conflicts are detected. Recipe-log retry signatures include the measure only when present, so pre-M2.8 receipts keep validating; reused operations with a different measure reject. Personal recipe logging still revision-checks the source inside the transaction; **Reload current recipe** keeps the typed amount, unit, meal and date and re-validates them against the new basis (mass requires the new snapshot's own weight).
- Not included: cups, spoons, pieces, volume, density, USDA household portion parsing.
- Independent verification (2026-10-29): production build, explicit TypeScript check and ESLint passed (zero lint errors/warnings); **269 tests passed, zero skips**, including the production client security scan. Regression coverage includes tiny amounts, exact edit text and cooked-weight reload precision. Hosted signed-in desktop and actual 390px mobile checks passed: 2 oz food persists; switching to g preserves exact 56.69904625 g and nutrition; a 1.5 × default-portion ingredient persists; 600 g cooked-weight recipe logs 150 g = 1 serving; removing source weight leaves historic mass editing intact while future logs offer servings only; unit-only recipe edits persist. Recipe details show saved ingredient measures and optional cooked weight. Disposable test data was removed individually. Build retains framework/configuration and chunk-size notices; the app remains unpublished.

## Previous milestone: 2.7 — log recipes to the diary

- Personal and Example recipe pages have **Add to diary**: servings eaten (default 1, fractions allowed, above 0 and at most 1000), meal and date (default: today when the sheet opens), live nutrition preview and the destination shown before saving. Nothing is written until Add to diary.
- Recipe entries store servings eaten plus a frozen recipe snapshot (source, id, personal revision, name, yield, every ingredient's full food snapshot and grams, including USDA provenance). Per-serving nutrition is recomputed from that snapshot with the shared math; servings remain canonical, mass entry requires an explicit snapshot cooked weight, and no cooked weights are inferred. Editing or deleting the recipe or any saved food later never changes history.
- Diary and Home totals include food and recipe entries. Recipe rows show the recipe name, a "recipe" tag and servings eaten; editing changes servings/meal/date only.
- Logging a personal recipe re-checks it inside the save: if it changed or was deleted while the sheet was open, you get a conflict/missing message and **Reload current recipe** keeps your servings, meal and date.
- Storage: database version 5 declares the same stores/indexes (v1–v4 unchanged, seed version 1, no record rewrites). A bounded `recipe-log-receipts` record makes retries safe; clear expires all of them.
- Independent verification (2026-10-29): production build, explicit `tsc --noEmit`, and ESLint passed (zero lint errors/warnings); **240 tests passed, zero skips**, including the unchanged production browser-bundle security scan. Added coverage includes exact fractional math, mixed entries, v4→v5 migration with populated recipes and prior receipt books, bounded/evicted retries, malformed receipt source identities/revisions, rollback, source conflicts, and servings-only entry editing. The build retains framework/configuration and chunk-size notices, separate from the clean lint result.
- Signed-in hosted checks: personal-recipe logging at 1.5 servings; a second-tab source change blocks stale logging and explicit reload preserves the selected servings/date/meal; source edit and deletion leave diary nutrition unchanged after reload; editing to 0.5 servings and moving date/meal works; simultaneous diary edits block stale saves and retain drafts; Home and Diary agree on mixed food/recipe totals. At an actual 390px viewport, example logging at 0.5 servings, editing to 0.75, reload and deletion passed. Stable hosted sheet and diary content widths both measured 390px, so the transient 1px local observation did not reproduce. Disposable source recipe and all three test diary entries were removed individually and the empty diary verified after reload. No measurement units or conversions were added; work stops at M2.7 and the app remains unpublished.

## Previous milestone: 2.6 — saved USDA foods and recipe ingredients

- Recipe ingredients now include the existing USDA search, filters, pagination and safe failure references. Complete usable details are required; choose grams and preview nutrition before **Add ingredient**. Searching, selecting and adding only affect the draft, never the library or diary.
- **Save to My foods** is an independent explicit action on complete USDA details in recipe and diary flows, with pending/saved/failure/Already saved states. It needs no completed recipe or diary entry and survives draft cancellation. An existing FDC ID keeps its first full snapshot and timestamp; later lookups never overwrite it. Different IDs and same-name manual foods remain independent.
- My foods combines manual `customFoods` and USDA `savedUsdaFoods`, with USDA type/record attribution. Once loaded, both work offline for recipes and diary without another USDA request. Diary selection carries an explicit library identity and transactionally rereads the stored food; a deleted selection cannot be logged or recreated. Deleting library items never alters independent diary or recipe snapshots.
- USDA save/delete receipts use a separate validated `saved-food-receipts` meta record: at most 64 canonical operation signatures/results within a 24-hour retry window plus a monotonic eviction watermark. Receipts and library mutations commit together. Identical retries return their original result without another mutation; differing operation reuse rejects. Retained retries after deletion do not resurrect or delete a newly saved item; evicted/expired/pre-clear operations reject. A fresh deliberate save after deletion is allowed. Recipe receipts remain separate.
- **Clear guest data** atomically clears all prior collections plus saved USDA foods, restores default goals, advances the USDA receipt watermark and retains the initialization marker. No new services, secrets, dependencies, authentication, sync or publishing.

## Previous milestone: 2.5 — personal recipes

- Recipes opens **My recipes**, with case-insensitive name search and deterministic lowercase-name/id ordering. **Example recipes** remain bundled, read-only, with their existing detail links.
- Create/edit personal recipes with independent UUID ingredient snapshots. Each selection copies the complete food, brand, nutrient values and optional provenance; deleting a source food never changes the saved recipe. USDA ingredients were added in 2.6; recipe diary logging remains excluded.
- Names are trimmed, 1–120 characters; optional descriptions up to 1000; servings >0 and ≤100 (fractional allowed); preparation minutes integer 0–1440 (0 unspecified); 1–100 rows with grams >0 and ≤100000; optional instructions discard blank rows and allow at most 50 trimmed steps of ≤1000 characters. Zero nutrients are valid; nonfinite calculated totals/per-serving values are rejected. Stored values retain full precision and never include calculated totals.
- Saving commits before closing; failures retain the draft, and pending saves cannot double-submit. Cancel/close confirms discard when changed. Cross-tab updates show a conflict with **Reload saved recipe**, never replacing a draft silently. Deleted recipes cannot be recreated by stale edits. Deletion confirms and checks the expected revision too.
- Direct personal recipe links use `/recipes/personal/<id>` and load from browser storage only after mount: neutral loading, storage failure and genuinely missing are distinct. Recipe creation starts at revision 1; edits preserve ID/createdAt, advance revision and updatedAt.
- Retry design: stable operation UUID + issuance timestamp and a canonical normalized input signature are atomically recorded with each mutation. One `recipe-receipts` meta record holds at most 64 receipts (24-hour window), plus a monotonic eviction watermark. Identical retained retries succeed without another write/revision increment; differing reuse rejects. Expired/evicted attempts reject rather than resurrecting deleted recipes. A clear advances the watermark and removes receipts atomically; the initialization marker remains unchanged. This bounds metadata to 64 validated recipe-sized inputs rather than an unbounded operation log. Reload and make a fresh operation after an expired retry.
- **Clear guest data** atomically clears diary, My foods and My recipes, restores default goals, and retains the initialization marker. No seeding, migration rewriting, backend, auth, sync or publishing.

## Previous milestone: 2.4 — USDA food search

- Add Food has a third **USDA** tab beside Example foods and My foods. Type 2–100 characters and press **Search** (nothing is requested until you do). Results show description, brand and USDA data type, 20 per page (up to 50 pages), filterable to Foundation, SR Legacy, Survey (FNDDS) or Branded; Experimental is always excluded.
- Picking a result loads the full USDA record first; **Add to diary** appears only once calories, protein, carbs and fat per 100 g are all usable. Otherwise the sheet explains what's missing and offers manual entry.
- Logged USDA foods are stored locally as a complete snapshot (`id: usda:<fdcId>`) with provenance `source: { provider: "usda", fdcId, dataType, retrievedAt }`. History is never refreshed from USDA; editing changes only grams/meal/date and keeps the provenance. Explicit library saving was added in 2.6.
- Distinct states: searching, no results, missing/rejected key, rate limited, timeout, service error, unreadable response, offline. A newer search, page, selection or back ignores older responses. Offline: search needs internet; local tabs and manual entry still work; an already-loaded detail still logs locally.
- Attribution: "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central" with a link to each record (`https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients`).

### Server integration (narrow)

- Two TanStack Start server functions in `src/lib/usda.functions.ts` (CSRF middleware unchanged) call only `POST /fdc/v1/foods/search` and `GET /fdc/v1/food/{fdcId}` via `src/lib/usda.server.ts`. Input is validated server-side; only search words, page, type filter or a numeric fdcId are sent — never diary, goals or My foods.
- `USDA_API_KEY` is read inside the handler from the server environment and sent as the `X-Api-Key` header (never in a URL). It is never returned, logged, or present in client assets (`src/test/client-bundle.test.ts` scans `.output/public` and/or `dist/client`). No DEMO_KEY fallback: a missing key shows a setup message.
- Failures show a support reference such as `D-UPS-502` (`D` details / `S` search, a fixed code from `USDA_DIAG_CODES`, optional numeric HTTP status). Codes say where it failed: `TRN` server-function call threw in the browser, `RES` non-result value, `SRV` server handler exception, `UPS`/`RDR`/`NF`/`AUTH`/`RL` upstream HTTP status, `NET` upstream fetch threw, `TMO` timeout, `LEN`/`BIG` size cap, `BDY` body read failed, `JSN` not JSON, `SHP`/`IDM`/`TYP`/`DSC`/`SRC` shape or mapping. References never contain messages, payloads, queries, headers or keys.
- 8 s timeout, response caps (1 MB search, 6 MB detail — full Foundation records are ~2.5 MB), per-instance throttle (30 requests/min), cooldown after HTTP 429 honoring `Retry-After` (max 1 h), no retries. Failures are returned as typed kinds, never thrown, so nothing upstream reaches server logs.

### USDA mapping (`src/domain/usda.ts`)

Matched by FDC nutrient id (full format `nutrient.id`) or legacy nutrient number (abridged `number`), never by name or array position. Values are per 100 g for Foundation, SR Legacy, FNDDS and Branded `foodNutrients` (Branded `labelNutrients` are per serving and ignored).

| MacroLens | Precedence (id / #number, unit)                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| kcal      | 1008 / #208 Energy KCAL → 2048 / #958 Atwater Specific KCAL → 2047 / #957 Atwater General KCAL. kJ (1062) never used; representations never added. |
| protein   | 1003 / #203 G                                                                                                                                      |
| carbs     | 1005 / #205 by difference G → 1050 / #205.2 by summation G                                                                                         |
| fat       | 1004 / #204 Total lipid G → 1085 / #298 Total fat (NLEA) G                                                                                         |

First candidate with an amount wins; absent amounts fall through (missing ≠ zero; explicit 0 is valid). Unsupported unit, negative, non-finite or conflicting duplicate values make the record incomplete. Branded records count only when `servingSizeUnit` is grams (g/GRM); ml or unstated basis is incomplete. Default serving: Branded gram `servingSize` (0–5000 g), otherwise 100 g; household portions (cup, slice, piece) are never assumed to be grams. Recorded fixtures (Foundation 328637, SR Legacy 170899, Branded 2057648, trimmed) live in `src/test/fixtures/usda/`; FNDDS is synthetic.

## Previous milestone: 2.3 — My foods library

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

### Storage schema (database `macrolens-guest`, version 5)

```
version 1 (kept exactly):
diaryEntries: "id, date, [date+meal]"   DiaryEntry + createdAt (epoch ms)
settings:     "id"                      { id: "guest", goals, updatedAt }
meta:         "key"                     { key: "initialization", seedVersion: 1, initializedAt }
version 2 adds:
customFoods:  "id"                      Food + isCustom: true + createdAt (epoch ms)
version 3 adds:
recipes:      "id"                      SavedRecipeRecord (ingredient UUIDs + Food snapshots, revision, timestamps)
version 4 adds:
savedUsdaFoods: "id"                    full Food + required USDA provenance + createdAt (no custom flag)
meta also accepts independent bounded recipe-receipts and saved-food-receipts records after mutations/clear.
```

The 1→2, 2→3 and 3→4 upgrades only add empty stores (no upgrade functions): existing version declarations, diary/goals/foods/recipes/provenance and marker remain untouched; no foods or recipes are imported or seeded. `seedVersion` stays 1.

Initialization runs in one read/write transaction over all stores and validates saved foods, recipes and any retry receipts too. Without the marker it validates existing records, fills only missing defaults and writes the marker; it never adds diary entries. With the marker it never reseeds or overwrites. Malformed or missing records show an error; nothing is reset or deleted automatically.

Future schema changes: add `db.version(n)` with additive stores/indexes and, if needed, a transactional `.upgrade()`. Never delete or recreate the database to recover.

### Checks

Use Bun 1.4.4 (pinned in `package.json`). Install with the committed lockfile, then run the complete verification gate:

```sh
bun install --frozen-lockfile
bun run verify
```

`verify` stops on the first failure: TypeScript, ESLint (zero warnings), a fresh production build, then the full test suite including the production client security scan. Run focused regression tests while developing; they do not replace this final gate. Browser checks are separate and must cover affected workflows and relevant desktop/mobile layouts. Never use a user's existing guest data for test setup or cleanup.

The responsive diary regressions in the full suite require Node.js 22+ and headless Chrome. Set `CHROME_BIN` when Chrome is not at the default macOS application or `/usr/bin/google-chrome` path. The tests serve synthetic server-rendered diary markup with the freshly built production CSS on an ephemeral localhost port, use a fresh temporary profile, and clean it up. They do not open user storage. Run the production build before running the test suite directly. Optional `MACROLENS_LAYOUT_ARTIFACTS` must name an existing directory for geometry JSON and 390px screenshots. Keep full Git history available for historical-client regressions.

The GitHub Actions workflow in `.github/workflows/verify.yml` uses full-history checkout, Bun 1.4.4, Node 22 and Chrome, then runs `bun install --frozen-lockfile` and `bun run verify`. It also gates high/critical and production dependency advisories, retains the complete audit and browser evidence, and uses read-only repository permissions without deployment secrets.

### Milestone 2.9.2 — dependency verification, first batch (2026-11-05)

- Vite is patched from 8.1.5 to 8.1.6. The manifest/lockfile ranges for Dexie, Dexie React hooks and fake-indexeddb now match. The only added/removed package version is Vite; Bun rearranged existing picomatch versions without introducing another version upgrade. No application code, storage schema or historical records changed.
- The original frozen install also succeeds under Bun 1.4.4: the audit's install-failure risk was not reproduced. The range mismatch was metadata drift.
- Production build, explicit TypeScript, ESLint with zero warnings, and all 269 tests passed with no skips, including the freshly built client secret scan. Existing framework notices remain (inputValidator deprecation, tsconfig paths plugin, and inlineDynamicImports/codeSplitting).
- Local production-worker browser checks passed at desktop and 390px mobile: empty guest initialization, food logging and reload, exact 2 oz → 56.69904625 g, unit-only editing, 1.5 default-portion ingredient → 60 g, 600 g/four-serving recipe logging at 150 g = one serving, source cooked-weight removal giving future logs servings only, and historical entry editing retaining the original 600 g snapshot. No browser console errors were captured for these flows. All browser data was created on a separate local test origin; no hosted or existing user data was changed.
- The generic `vite preview` command looks for `dist/server/server.js`, whereas this build emits a Cloudflare worker. The production preview was verified with Wrangler using `.output/server/wrangler.json`; preview routing/configuration changes are outside this batch. No deployment was performed.

### Milestone 2.9.2 — recipe-clear retry protection (2026-11-05)

- Clearing guest data validates the existing personal-recipe retry book and advances its cutoff to the maximum of the current time, previous cutoff and all retained operation timestamps. Repeated clears after clock rollback cannot make expired recipe creates eligible again. Schema, receipt signatures and M2.8 snapshots/precision remain unchanged.
- Three new regression cases failed against the original implementation and passed after the fix: repeated cross-client clearing after clock rollback, clearing with retained operations newer than the clock, and rejecting malformed receipts without discarding data. The existing failed-clear test also verifies receipt rollback.
- Focused storage checks: 45 tests passed. Full `bun run verify`: TypeScript, zero-warning ESLint, fresh production build and all 272 tests across 28 files passed with no skips, including the fresh client security scan and existing M2.8 regressions. Browser checks were not repeated for this repository-only change; prior first-batch desktop/mobile checks remain recorded above. No hosted data was accessed or deployment performed.

### Milestone 2.9.2 — ordinary food retry protection (2026-11-05)

- Entry deletion and guest-data clearing atomically retain identity-only `deleted-entry:<id>` tombstones in the existing meta store. `addEntry` and `logSavedFood` reject those IDs with `EntryMissingError` before writing diary or library data. New IDs remain usable; committed retries of entries still present keep their existing behavior. Historical food/recipe snapshots, M2.8 measures and all Dexie version declarations remain unchanged.
- Ordinary food calls carry no issuance timestamp, so the bounded timestamp/watermark receipt convention cannot safely expire their IDs. Tombstones contain only IDs, survive repeated clearing/clock rollback and are intentionally not evicted; storage grows with deleted IDs. A future bounded design would require timestamped operations throughout the callers. Deletions made by older builds before this protection have no recoverable identity history.
- Three new cases reproduced resurrection before the fix. Seven new regression cases cover deletion/clear across clients and reopen, atomic manual-food saving, saved-food logging, exact ounce metadata, clock rollback, retention beyond 64 deletions, and failed identity/delete/clear writes. The existing clear test now checks its retained identity explicitly.
- Verification: Bun 1.4.4 frozen install passed without dependency changes; full `bun run verify` passed TypeScript, zero-warning ESLint, a fresh production build and all 279 tests across 28 files (no skips), including the fresh client security scan and existing M2.8 snapshot/unit/migration regressions. Browser checks were not repeated for this storage-only change. No GitHub push, Lovable change or deployment was performed.

### Milestone 2.9.2 — nutrition and unit boundaries (2026-11-05)

- Nutrition scaling avoids losing representable results when dividing very small grams underflows. Recipe diary nutrition retries an equivalent arithmetic order only when its ordinary intermediate overflows or underflows, preserving finite eaten portions without clamping genuinely overflowing results. Display rounding no longer turns large finite macronutrients into Infinity. Normal arithmetic and full-precision storage remain unchanged; no new serving or quantity caps were added.
- All diary creation/edit paths check the destination day's nutrients through its date index inside the existing write transaction. Non-finite daily totals reject before library/entry/receipt mutations; concurrent clients cannot both pass an overflowing addition. Existing recipe-total and per-serving overflow validation remains intact. No migrations or historical snapshots were rewritten; already-overflowing aggregates created by older builds are not automatically repaired.
- Unit switches retain the canonical anchor through over-limit, zero-underflow or infinite target quantities. Such target drafts remain invalid to submit, but switching back recovers the exact amount; typing still discards the anchor. Measure comparisons now reject non-finite canonical values and zero-underflow conversions rather than treating them as within tolerance.
- Nine focused regression cases reproduced the original defects before fixes. Additional cases cover subnormal recipe precision, infinite unit conversion recovery, concurrent writes and recipe sum validation with tiny legitimate yields.
- Verification: Bun 1.4.4 frozen install passed without dependency changes. Full `bun run verify` passed TypeScript, zero-warning ESLint, fresh production build and all 292 tests in 28 files with no skips, including 13 new regressions, the fresh client security scan and existing M2.8 snapshot/unit/migration coverage. Existing framework build notices remain. No browser checks were repeated for this domain/storage-only change; no GitHub push, Lovable change or deployment occurred.

### Milestone 2.9.2 — targeted unused-code and receipt cleanup (2026-11-05)

- Removed the unreferenced scaffold `ui/carousel.tsx`, `ui/input-otp.tsx` and `ui/resizable.tsx` plus their only direct dependencies (`embla-carousel-react`, `input-otp`, `react-resizable-panels`). Bun also pruned Embla's two exclusive transitive packages. Checked source import references, dynamic imports, file-route conventions, tests and configuration; these modules were not entry points, routes, registry loaders or persisted data definitions. No retained dependency version changed. Removed one unused `Meal` type import and one unused test variable identified by TypeScript's extra unused-symbol checks.
- Extracted only identical post-write receipt sorting, 64-receipt eviction, 24-hour expiry and monotonic watermark advancement into `storage/retry-receipts.ts`. The three repositories retain their own validated record keys, canonical signatures, replay results, clock checks, mutation logic and transaction boundaries. No schema, migration, historical snapshot, measure or tombstone changes.
- Four focused retention cases cover the newest 64, timestamp ties at eviction, the exact retry-window cutoff, and clock rollback without lowering the watermark; retained signature/result fields are unchanged. Existing repository regressions cover replay, stale resurrection, failed writes, clearing, cross-client behavior and M2.8 compatibility.
- Deferred candidates: other unreferenced scaffold islands (for example chart/Recharts, calendar/day-picker, form/react-hook-form, and sidebar/use-mobile) need another bounded removal batch with their dependency closures checked. `parseServings` and `roundNutrients` currently have test-only consumers; decide their intended domain API status before removing tests or exports. Compiler unused-local/parameter checks do not establish that every exported symbol is unused.
- Preserve framework entry points (`server.ts`, `start.ts`, router and generated route tree), CSS imports, and plugins supplied by the Lovable Vite preset even without ordinary inbound application imports. Broader receipt validation/transaction/clear consolidation is deferred: different canonical signatures, saved-food result semantics, clock guards and historical compatibility require separate review. Similarly, shared UI/domain validators and formatting have different responsibilities/tolerances; no blanket merging was attempted. Tombstone growth, whole-database refresh cost and corruption recovery remain separate design work.
- Verification: Bun 1.4.4 frozen install passed (530 installs/581 packages, no further changes). Full `bun run verify` passed TypeScript, zero-warning ESLint, fresh production build and all 296 tests across 29 files with no skips, including four new receipt-retention regressions and the fresh client security scan. Additional TypeScript unused-local/parameter checks passed. Browser checks were not repeated for removed unreachable UI and the storage-only consolidation. Existing framework build notices remain. No GitHub push, Lovable change or deployment occurred.

### Milestone 2.9.4 — dependency security remediation (2026-11-05)

- Started clean at `62e40c8c536a62212600ddf8f321f44b0b9d7391`, preserving all five M2.9 commits. Baseline: the M2.9.3 review and refreshed registry audits. Full audit: 23 package/advisory records across ten package names, 19 unique advisories (one critical, ten high, eight moderate). Production-only audit: seven records/unique advisories across five package names (five high, two moderate).
- Applied the lowest compatible fixes selected by Bun's inspected remediation plan. Transitive fixes remain inside every parent's declared range; no new overrides or framework upgrades. Updated the Vitest parent to exact 4.1.12 so its seven pinned internal packages update together. React, React DOM, TanStack framework packages, Vite, Nitro, Dexie and the existing Rolldown override remain unchanged.

| Dependency | Before | After |
|---|---|---|
| @hookform/resolvers | 5.5.7 | removed |
| @standard-schema/utils | 0.3.0 | removed |
| @vitest/expect | 4.1.11 | 4.1.12 |
| @vitest/mocker | 4.1.11 | 4.1.12 |
| @vitest/pretty-format | 4.1.11 | 4.1.12 |
| @vitest/runner | 4.1.11 | 4.1.12 |
| @vitest/snapshot | 4.1.11 | 4.1.12 |
| @vitest/spy | 4.1.11 | 4.1.12 |
| @vitest/utils | 4.1.11 | 4.1.12 |
| brace-expansion | 1.1.16, 5.0.8 | 1.1.21, 5.0.12 |
| js-yaml | 4.3.0 | 4.3.2 |
| launch-editor | 2.14.1 | 2.14.2 |
| nanoid | 3.3.16 | 3.3.18 |
| seroval | 1.6.8 | 1.6.11 |
| shell-quote | 1.10.0 | 1.11.0 |
| source-map-js | 1.2.1 | 1.2.2 |
| vitest | 4.1.11 | 4.1.12 |
| zod | 3.25.76, 4.6.5 | 4.6.6 |

- Zod 3.25.76 was an unused direct dependency, not migrated to a new API. Source/static and dynamic imports, routes, tests, configuration and the existing form wrapper have no Zod or `@hookform/resolvers` consumers. Removed those manifest dependencies; Bun pruned the resolver's exclusive `@standard-schema/utils`. The remaining framework plugin/generator consumers already required Zod 4: their 4.6.5 copies patch to 4.6.6 and deduplicate at the root. No major override was introduced.
- Final full audit: **one record/unique moderate advisory in one package; zero high/critical**. Final production-only audit: **zero records/advisories**. Production-only classification is a dependency graph filter, not independent proof about deployed code. Advisory feeds can change; these are completed registry queries on the review date. Keep the committed lockfile and use frozen installation.
- Deferred [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249): dev `typescript-eslint@8.65.0` → parser/typescript-estree 8.65.0 → `minimatch@10.2.6` (required `^10.2.2`). The advisory covers >=7 <11.0.1 and describes pattern amplification at optimizationLevel >=2. Registry review found same-major TypeScript-ESLint releases through latest stable 8.72.1 still requiring `^10.2.2`; a parent update does not remove the finding. No compatible patched 10.x version was returned by the audit plan. Forcing 11.0.1 would violate the parent's major range, so defer to a supported parent fix/backport. This is a lint/tool path; no application/user-facing glob-input path was identified, and production-only audit omits it. Keep tooling local and process only trusted repository/config inputs; do not regard that as removing the advisory.
- Added eight regression checks against the framework-resolved Seroval and preset/editor-resolved shell-quote: typed arrays ignore an untrusted own constructor; RegExp output escapes raw '<' and preserves groups/flags; request/response JSON serialization preserves data and exact historical quantity precision; all four line terminators after shell comment tokens reject; ordinary argument quoting remains supported. These tests never launch a shell/editor with malicious arguments. Relevant [Seroval typed-array](https://github.com/advisories/GHSA-f86p-h4j2-7qgj), [RegExp](https://github.com/advisories/GHSA-9wx9-5pv9-3349) and [shell-quote](https://github.com/advisories/GHSA-pqg4-j6r4-53mv) advisory fixes are now present. USDA gateway and SSR regressions passed. Serialization checks exercise the transport codec APIs, not live hosted HTTP endpoints; Windows editor behavior was not executed on this macOS machine.
- Verification passed: Bun 1.4.4 frozen install (525 installs/578 packages; no further changes), TypeScript, zero-warning ESLint, fresh production build and **304 tests across 30 files with no skips**, including the fresh client secret-boundary scan and existing M2.1–M2.8 snapshot/migration/unit/retry regressions. Focused serialization/USDA gateway/SSR checks: 17 passed. No application logic, database/migration, historical snapshot, API security boundary or quantity behavior changed. Existing framework build notices remain.
- Remaining deployment risks from M2.9.3 remain unverified: actual secret binding/rotation, hosted headers/CSRF proxy behavior, public API abuse budgets, logging/telemetry controls and deployed versions. Zero production-only advisories is not a general security guarantee. Browser eviction, recovery/export design and tombstone growth remain separate storage work. No push, Lovable mutation, deployment or M3 work occurred.

### Milestone 2.9 — old-client compatibility fence (2026-11-07)

- Release blocker reproduced in four pre-fix cases using actual M2.8 source at `5a8beaa`: open clients could restore deleted/cleared entries, and automatically reopened or restarted old clients remained able to write against the shared v6 database.
- Added **schema version 7** with the identical stores/indexes; historical versions 1–6 are unchanged. The upgrade transaction validates the existing initialization marker and changes only its `seedVersion` compatibility field **1 → 2**, retaining its timestamp and any additional fields. No diary, food, recipe, setting, measurement, snapshot, receipt, expiry watermark or tombstone is rewritten. Fresh/uninitialized databases use marker version 2 through normal initialization and never seed diary history. Corrupt legacy markers fail with an integrity error, aborting the upgrade without a reset.
- A native versionchange makes the older UI close its connection and request refresh. The marker change is also necessary: Dexie 4's default handler allows automatic reopening at a newer native version, and an old repository caller can ignore failed initialization. Actual M2.8 methods validate marker version 1 inside their transactions, so they now reject before writing even after such reopening. Current initialization also closes its connection before rejecting an unsupported future schema.
- An uncooperative older connection can block the upgrade. The new UI stays loading, rejects mutations and tells users to close other MacroLens tabs, then refresh. No forced close, lower-version fallback or reset occurs. Writes that commit on v6 before the upgrade are preserved. The blocked notice clears after the connection closes and the upgrade succeeds. The old UI/restarted old build must load the updated application before accessing a v7 database; do not downgrade/delete the database to bypass the fence.
- Added ten historical-storage cases plus two provider lifecycle cases: open older tab before delete/clear; automatic reopen; ignored failed initialization; restarted writer; blocked upgrade and intervening writes; M2.8 and pre-fence M2.9 full-store preservation; clock rollback/stale retries; transaction abort with version/marker/data rollback; corrupt marker preservation; fresh uninitialized database; blocked/refresh guidance and mutation gating. Existing migration assertions now allow only the intentional marker compatibility change and continue comparing all other serialized bytes. Future-version tests use a version newer than the current declaration.
- Historical tests read trusted source from the pinned Git objects `5a8beaa2fef85c9598e4612cfd4cf22ca1a898ee` and `afdfd793cb08493802854c94f5be1b4dcda7020b`, including their original domain/repository code, using the installed unchanged Dexie dependency. Test/CI checkouts must contain these objects (use a full-history checkout); missing historical code fails rather than skipping or substituting a simulated writer.
- Native Chrome 156 supplement: five disposable `test-fence-native-*` scenarios passed for close-on-versionchange deletion/clear, default automatic reopening, blocked upgrade and transaction abort. Restarted legacy clients were rejected; current clock-rollback retries stayed blocked. The failed native upgrade retained native version 60 and its complete pre-upgrade dump; successful upgrades used native version 70 and changed only the marker.
- Verification: Bun 1.4.4 frozen install passed without dependency changes. Full `bun run verify`: **316 tests in 31 files passed, no skips**, TypeScript, zero-warning ESLint, fresh production build and fresh client security scan passed. Focused historical-storage/provider suite: 20 passed. Existing framework build notices remain. No other release findings were changed: the small populated 390px diary overflow and previously documented deployment/security/storage limitations remain separate work. Dependency advisories were not refreshed in this compatibility-only batch.
- Compatibility scope: this fences the tested M2.8 and marker-v1 repository protocol; it cannot defend against arbitrary same-origin/native IndexedDB code that edits the marker or ignores the repository protocol. A blocked older connection must close before v7 can take effect. Browser eviction/manual site-data deletion can still remove local-only data; pre-fix deletions without tombstones cannot be reconstructed. No garbage collection or historical-data repair was introduced. No push, Lovable mutation, deployment or M3 work occurred.

### Milestone 2.9 — final mobile diary layout (2026-11-07)

- Reproduced the previously observed 390px viewport / 391px document width with the same representative short-name meal data; long labels expanded the document to 539px. The grid meal cards retained an intrinsic automatic minimum width. Added only `min-w-0` to those cards so existing flex wrapping and name truncation can operate within the available track width. No totals, labels, DOM ordering, button behavior, storage or measurement logic changed; no overflow-hiding workaround was added.
- Added 18 native Chrome regressions: short/long names at 320, 360, 375, 390, 414, 430, 768, 1024 and 1280px. They render the actual diary route and AppShell with synthetic data and production CSS; navigation is inert. Assertions measure document/card/header/button bounds and retain four meal/Add controls, five Edit/Remove controls and the original nutrient/calorie values. The original layout failed 11 of these cases; all 18 pass after the fix. Screenshots were inspected at 390px. This is layout/accessibility-presence coverage, not a substitute for hydrated workflow or assistive-technology testing.
- Pinned Bun 1.4.4 frozen install passed unchanged. Full `bun run verify`: **334 tests across 32 files passed with no skips**, TypeScript, zero-warning ESLint, production build and fresh client security scan passed, including the actual historical-code schema 7 regressions. Schema 7, compatibility marker 2, migrations, snapshots, receipts, tombstones and old-writer protections are unchanged in this batch. The seven prior local M2.9 commits remain intact.
- Fresh dependency checks: one known moderate minimatch tooling advisory; production-only audit returns zero advisories, and the high/critical gate passes. The JSON audit output still lists the known moderate finding. Existing deployment-only security controls, live USDA key configuration, local-only backup/recovery, tombstone growth and whole-history refresh costs remain as documented. No new local release blocker was identified. CI/browser availability and hosted-environment checks must be verified before merge/deployment; no CI workflow or hosted setting was installed by this preparation batch.

### Milestone 2.6 verification (2026-10-29)

- Changed storage: `src/storage/db.ts`, `saved-usda-repository.ts`, `guest-repository.ts`; provider/context: `src/state/guest-store.tsx`, `guest-context.ts`; UI: `RecipeEditor.tsx`, `RecipeUsdaPicker.tsx`, `SaveUsdaFood.tsx`, `UsdaSearch.tsx`, `AddFoodSheet.tsx`, Settings clear confirmation. New repository/UI tests plus updated schema/clear expectations in existing regressions; README, AGENTS and roadmap updated. Server gateway, key handling, CSRF, nutrient mapping and production security test remain unchanged.
- Independent verification of implementation `ba978f3d57e5358e50fb966c10e3dd565efe844b`: **production build passed, TypeScript passed, 211 tests passed with zero skips**, including the unchanged production client security scan against `.output/public`. This resolves the Lovable sandbox's missing-build-artifact failure (210 passed, one failed there). ESLint has zero errors/warnings. The build retains framework deprecation/configuration and bundle-size notices.
- ESLint: **zero errors, zero warnings**. Local Chromium desktop (1280×1800) and mobile (390×844): live USDA search/filter/detail, explicit independent save, draft ingredient insertion, recipe save/direct-link reload/edit, offline saved-food reuse for recipe and diary, and UI-only cleanup of disposable recipe/food/entry all passed; no page errors or horizontal overflow. Fresh browser contexts contained only test-created data; no actual user storage was inspected or cleared. Cross-client deletion, retry/rollback, incomplete/stale detail guards and draft retention are covered by tests.
- Signed-in hosted desktop checks passed: live USDA recipe search/filter/detail; explicit save with Already saved state; recipe cancellation preserves the separately saved food without creating a recipe; library persistence after reload; reuse in another recipe and diary without a new search; deletion from My foods leaves recipe/diary snapshots and totals unchanged after reload. Disposable food, diary entry and recipe were removed individually. Mobile/offline browser checks are local-only as described above. The implementation was downloaded from connected GitHub main; the verification record is committed separately without rewriting history. The app remains unpublished.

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
