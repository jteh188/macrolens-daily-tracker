# Milestone 2.8

- [x] Shared pure unit helpers (g/kg/oz/lb/default portion; recipe mass via explicit final cooked weight) and one shared Amount + unit control.
- [x] Food diary log/edit, recipe ingredients (examples, My foods, USDA), recipe diary log/edit use the shared control; optional final cooked weight in the recipe editor.
- [x] Version 6 storage; optional measure/cookedWeightGrams validated against canonical amounts; edits/receipts include measures.
- [x] Pure, repository, migration (v5→v6), concurrency and React tests; lint 0/0; localhost desktop/mobile flows.
- [x] Independent production build, explicit TypeScript, clean ESLint and 269 passing tests with zero skips, including bundle security scan. Hosted desktop and actual 390px mobile checks cover exact unit switching, persistence, cooked-weight snapshots, source weight removal and unit-only edits; disposable data removed individually. Added precision regressions and ingredient/cooked-weight detail display.
- [x] Stop at M2.8; project unpublished.

# Milestone 2.7

- [x] Recipe diary entries (discriminated union) with frozen snapshots; shared nutrition dispatch.
- [x] Add to diary on personal and example recipes; servings/meal/date; conflict/missing reload.
- [x] Version 5 storage, bounded log receipts, clear extension, servings-only recipe entry edits.
- [x] Tests, docs, lint/types; localhost desktop/mobile flows.
- [x] Independent production build, explicit TypeScript, clean ESLint, and 240 passing tests with zero skips (including production bundle security scan).
- [x] Hosted desktop: personal logging, source-change conflict/reload, immutable history after source edit/deletion, serving/date/meal edits, concurrent diary edit protection, and mixed Home/Diary totals. Hosted 390px: example fractional logging/edit/reload/removal, no horizontal overflow in stable sheet/diary. Disposable data removed individually.
- [x] Strengthened receipt identity/revision validation; covered eviction without resurrection and populated v4 recipes/receipt books surviving migration byte-for-byte. Fixed formatting of a new edit test. Implementation baseline `9eab857c3b8b6da234ad512fb01d9ea01a885d27`; verification fix follows as a separate descriptive commit.
- [x] Stop at M2.7. M2.8 measurement units/conversions remain deferred; project unpublished.

# Milestone 2.6

- [x] Add version 4 USDA saved-food storage, bounded atomic receipts and unified saved-food logging.
- [x] Reuse USDA search/details in recipes; add independent explicit library saving in both flows.
- [x] Cover migrations, immutable snapshots, offline reuse, retries, rollback and UI draft retention.
- [x] Update documentation; lint zero errors/warnings; automatic build/type signal reports build OK; localhost desktop/mobile live USDA save, direct-link/reload, recipe edits, offline recipe/diary reuse and disposable-data cleanup verified with zero page errors/overflow.
- [x] Independent production verification (2026-10-29) at implementation SHA `ba978f3d57e5358e50fb966c10e3dd565efe844b`: production build passed, explicit TypeScript check passed, all 211 tests passed with zero skips (including the unchanged browser-bundle security scan), and ESLint had zero errors/warnings.
- [x] Signed-in hosted desktop verification: live USDA recipe search/filter/detail; independent save and Already saved state; cancelled recipe draft makes no recipe while the library food survives reload; saved-food reuse in a new recipe and diary without another search; source deletion leaves both snapshots and totals unchanged after reload. Only disposable test food, diary entry and recipe were removed.
- [x] Implementation downloaded from the connected GitHub main branch; verification documentation follows in a descriptive commit. App remains unpublished. Mobile/offline browser checks were performed by Lovable locally; hosted checks above were desktop/online. Production build retains framework deprecation/configuration and bundle-size notices, separate from the clean lint result.

## Milestone 2.5 verification

- [x] Add validated recipe snapshots and additive version 3 storage with bounded retry receipts.
- [x] Add personal recipe list, editor, detail, conflict/reload and deletion flows.
- [x] Cover validation, arithmetic, migration, persistence, failures, concurrency and SSR.
- [x] Update documentation; verify lint, automatic build/type checks, and localhost desktop/mobile flows.
- [x] Independent production verification (2026-10-29): build passed; 193 tests passed with no skips, including the client security scan of `.output/public`; TypeScript passed; lint had zero errors/warnings. The scan also supports `dist/client` and fails with an actionable message if no browser JavaScript build exists.
- [x] Signed-in hosted desktop checks: create, save, exact decimal quantities after direct-link reload, fractional servings, edit, cross-tab conflict with draft retention/reload, and cross-tab deletion without resurrection. Disposable recipe removed; bundled examples retained.
- [x] Implementation synced to GitHub at `7cab7360a4b9b920c79da03a06451a0a5a8ed269`; verification follow-up contains the security-test path fix and this record.

Mobile flows were verified by Lovable at localhost (390px). The signed-in hosted checks above were desktop checks; the in-app browser viewport override did not change its actual 1280px width. Production build succeeded with framework deprecation/configuration and chunk-size notices; these are distinct from the clean ESLint result. The app remains unpublished.
