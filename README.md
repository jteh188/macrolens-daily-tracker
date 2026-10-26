# MacroLens Daily Tracker

Build MacroLens Milestone 1 only, a polished responsive mobile-first calorie and macro tracker prototype. Name project MacroLens. This is an authorized implementation, not planning.

STRICT SCOPE: React/TypeScript UI with Tailwind/shadcn; dark charcoal background, lime accents, high contrast readable cards, refined spacing and typography. Bottom navigation on mobile and appropriate desktop navigation: Home, Diary, Recipes, Settings. Fixture-only food/recipe/diary/goals data and React in-memory state. NO live AI or model calls, USDA API, authentication (not even guest auth provisioning), cloud database, Supabase/Lovable Cloud activation, backend services, external service initialization, persistence, localStorage, IndexedDB, cookies, service workers, or public deployment. Do not connect GitHub or initialize an external repository. Do not implement later milestones. Label demo data and explain changes reset on refresh.

Screens and interactions:
Home: daily calorie consumed/goal/remaining summary and protein/carbs/fat progress; today's meal overview; prominent Add Food and Scan meal actions.
Diary: date navigation, breakfast/lunch/dinner/snacks sections with item portions/calories/macros, meal and day totals, add buttons and removal in memory.
Add Food flow: accessible sheet/modal with fixture search, food selection, amount in grams and meal choice, live nutrient preview, add to diary; cancel/back. Empty search state.
Manual entry: name, serving grams, calories and protein/carbs/fat per 100g; validate required name, finite nonnegative nutrients and positive grams; choose meal and add temporary entry.
AI scan: explicit "Coming soon — demo placeholder" screen/sheet; no camera permission, image uploads, simulated AI results or network calls. CTA to manual entry and back.
Recipes: fixture recipe cards, detail ingredients, servings and calculated nutrient totals/per serving. No recipe database or AI generation.
Settings: demo daily calorie/macro goal editing in memory, clear demo/reset capability, demo-only/refresh-reset notice. No sign-in.
Ensure navigation, sheet dismissal, focused labels, keyboard access, visible focus, validation, no overflow at 375px and coherent tablet/desktop layouts.

Architecture: separate typed domain models for nutrients (kcal/protein/carbs/fat), Food with per100g nutrients, DiaryEntry with date/meal/grams/food, Recipe ingredients and servings, Goals. Typed fixtures separate from UI. Reusable pure nutrient calculation utility for grams scaling, summation and recipe per-serving calculation, with deterministic unit tests covering 100g/150g/zero, multiple entries, recipe servings and invalid negative/nonfinite/zero servings inputs. Avoid premature backend abstractions. Reuse calculation utility throughout UI to prevent inconsistent totals.

Acceptance: all four destinations work, fixture search/portion preview/manual logging update home/diary in memory, delete updates totals, scan is clearly placeholder, recipe values computed, refresh restores fixtures, no network integrations/persistence. Run unit tests and production build; perform browser checks of main flows and mobile/desktop if available. Finish with actual files implemented, tests/checks performed and results, any gaps and preview URL. Keep project UNPUBLISHED.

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
