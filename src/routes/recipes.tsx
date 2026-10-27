import { createFileRoute, Link } from "@tanstack/react-router";
import { Clock, Users } from "lucide-react";
import { ExampleNotice, MacroInline } from "@/components/macro/MacroBits";
import { RECIPES } from "@/data/fixtures";
import { fmtKcal, recipePerServing } from "@/domain/nutrition";

export const Route = createFileRoute("/recipes")({
  head: () => ({
    meta: [
      { title: "Recipes — MacroLens" },
      {
        name: "description",
        content: "Example recipes with calculated calories and macros per serving.",
      },
      { property: "og:title", content: "Recipes — MacroLens" },
      {
        property: "og:description",
        content: "Example recipes with calculated calories and macros per serving.",
      },
    ],
  }),
  component: RecipesPage,
});

function RecipesPage() {
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-bold">Recipes</h1>
      <ul className="grid gap-4 sm:grid-cols-2">
        {RECIPES.map((r) => {
          const ps = recipePerServing(r);
          return (
            <li key={r.id}>
              <Link
                to="/recipes/$recipeId"
                params={{ recipeId: r.id }}
                className="block h-full rounded-3xl border border-border bg-card p-5 transition-colors hover:border-primary"
              >
                <h2 className="font-display text-lg font-bold">{r.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{r.description}</p>
                <div className="mt-4 flex items-end justify-between gap-3">
                  <div className="text-xs text-muted-foreground">
                    <span className="mr-3 inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" aria-hidden />
                      {r.minutes} min
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" aria-hidden />
                      {r.servings} servings
                    </span>
                    {ps && <MacroInline n={ps} className="mt-1" />}
                  </div>
                  {ps && (
                    <p className="tabular text-right font-display text-xl font-bold text-primary">
                      {fmtKcal(ps.kcal)}
                      <span className="block text-[11px] font-medium text-muted-foreground">
                        kcal/serving
                      </span>
                    </p>
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      <ExampleNotice>Recipes are bundled examples and are not saved.</ExampleNotice>
    </div>
  );
}
