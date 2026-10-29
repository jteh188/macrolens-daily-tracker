import { createFileRoute, Link } from "@tanstack/react-router";
import { Clock, Users, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GuestGate } from "@/components/macro/GuestGate";
import { RecipeEditor } from "@/components/macro/RecipeEditor";
import { useGuest } from "@/state/guest-context";
import { ExampleNotice, MacroInline } from "@/components/macro/MacroBits";
import { RECIPES } from "@/data/fixtures";
import { fmtKcal, recipePerServing } from "@/domain/nutrition";

export const Route = createFileRoute("/recipes")({
  head: () => ({
    meta: [
      { title: "Recipes — MacroLens" },
      {
        name: "description",
        content: "Personal and example recipes with calculated calories and macros per serving.",
      },
      { property: "og:title", content: "Recipes — MacroLens" },
      {
        property: "og:description",
        content: "Personal and example recipes with calculated calories and macros per serving.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RecipesPage,
});

function RecipesPage() {
  const guest = useGuest();
  const [tab, setTab] = useState("mine");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const recipes = guest.recipes.filter((r) =>
    r.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-bold">Recipes</h1>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="mine">My recipes</TabsTrigger>
          <TabsTrigger value="examples">Example recipes</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "mine" ? (
        <GuestGate>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Input
                aria-label="Search My recipes"
                placeholder="Search My recipes"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button onClick={() => setCreating(true)}>
                <Plus />
                Create recipe
              </Button>
            </div>
            {!recipes.length ? (
              <p className="py-8 text-center text-muted-foreground">
                {guest.recipes.length ? "No matching recipes." : "No personal recipes yet."}
              </p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {recipes.map((r) => {
                  const ps = recipePerServing(r);
                  return (
                    <li key={r.id}>
                      <Link
                        to="/recipes/personal/$recipeId"
                        params={{ recipeId: r.id }}
                        className="block h-full rounded-lg border border-border bg-card p-5 hover:border-primary"
                      >
                        <h2 className="break-words font-display text-lg font-bold">{r.name}</h2>
                        {r.description && (
                          <p className="mt-1 break-words text-sm text-muted-foreground">
                            {r.description}
                          </p>
                        )}
                        <p className="mt-3 text-xs text-muted-foreground">
                          {r.servings} servings{r.minutes > 0 ? ` · ${r.minutes} min` : ""}
                        </p>
                        {ps && (
                          <>
                            <MacroInline n={ps} className="mt-2" />
                            <p className="mt-2 font-display text-xl font-bold text-primary">
                              {fmtKcal(ps.kcal)}{" "}
                              <span className="text-xs text-muted-foreground">kcal/serving</span>
                            </p>
                          </>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </GuestGate>
      ) : (
        <>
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
        </>
      )}
      {creating && (
        <RecipeEditor onClose={() => setCreating(false)} onSaved={() => setCreating(false)} />
      )}
    </div>
  );
}
