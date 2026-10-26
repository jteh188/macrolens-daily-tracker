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

## Architecture rules
- Domain types live in `src/domain/types.ts`; all nutrient math goes through pure helpers in `src/domain/nutrition.ts` so totals stay consistent across screens.
- Fixture data lives in `src/data/fixtures.ts`, separate from UI; app state is in-memory React context (`src/state/demo-store.tsx`) — Milestone 1 forbids persistence, backend, and network calls.
- Demo "today" is a fixed date constant so server and browser render identically.
